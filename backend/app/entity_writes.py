"""Shared asset writes, soft deletion and release-gate decisions."""

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from . import attachments
from .approval_rules import deletion_blocked, needs_release_gate
from .intelligence import RULE_SET_VERSION, decision, validate_project, validate_transformer
from .models import ChangeLog, Project, Record, Transformer, utcnow
from .persistence import audit, dump
from .record_registry import RELEASE_REQUIRES_TRANSFORMER
from .request_auth import fail
from .request_models import ProjectPatch


def guard_intelligence(findings, ident, confirmations=0, override_reason=None):
    result = decision(findings, confirmations, override_reason, ident["membership"].role == "ADMIN")
    if not result["allowed"]:
        code = "ENGINEERING_DATA_REJECTED" if result["errors"] else "ENGINEERING_REVIEW_REQUIRED"
        fail(422, code, "Engineering guardrails rejected this data" if result["errors"] else "Engineering review and two administrator confirmations are required", result)
    return result


def persist_validation(row, result):
    row.validation_status = result["outcome"]
    row.validation_state = result
    row.validation_rule_set = result.get("rule_set_version", RULE_SET_VERSION)

def update_asset(db, ident, row, changes: dict, *, source: str):
    """Validate and write a locked project or transformer in the caller's transaction."""
    entity = "project" if isinstance(row, Project) else "transformer"
    version = changes.get("base_version")
    if version is None:
        fail(409, "VERSION_CONFLICT", "base_version is required for asset updates", {"current": dump(row)})
    if version != row.version:
        fail(409, "VERSION_CONFLICT", f"{entity.title()} was changed on the server", {"current": dump(row)})
    # A null payload leaves the stored object unchanged. Null keys inside it are retained.
    if changes.get("payload") is not None and not isinstance(changes["payload"], dict):
        fail(422, "INVALID_PAYLOAD", "Payload must be an object")
    payload = {**(row.payload or {}), **(changes.get("payload") or {})}
    fields = ("name", "status") if entity == "project" else ("tag", "status", "project_id")
    limits = {"name": 200, "tag": 120, "status": 40, "project_id": 36}
    for key in fields:
        if key not in changes:
            continue
        value = changes[key]
        if value is None and key == "project_id":
            continue
        if not isinstance(value, str) or not value.strip() or len(value) > limits[key]:
            fail(422, "INVALID_FIELD", f"{key} must be nonblank text of at most {limits[key]} characters")
    field, alias = ("name", "title") if entity == "project" else ("tag", "tagNumber")
    if field in changes and alias in (row.payload or {}) and alias not in (changes.get("payload") or {}):
        payload[alias] = changes[field]
    if entity == "transformer" and "tag" in changes and db.scalar(select(Transformer.id).where(
            Transformer.tenant_id == row.tenant_id, Transformer.tag == changes["tag"], Transformer.id != row.id)):
        fail(409, "DUPLICATE_TAG", "Transformer tag already exists")
    if entity == "transformer" and changes.get("project_id") is not None and not db.scalar(select(Project.id).where(
            Project.id == changes["project_id"], Project.tenant_id == ident["tenant"].id, Project.deleted_at.is_(None))):
        fail(404, "PROJECT_NOT_FOUND", "Project is outside scope")
    if attachments.references_deleted_file(db, row.tenant_id, entity, row.id, payload):
        fail(409, "ATTACHMENT_DELETED", "Upload the deleted file again before referencing it")
    try:
        controls = ProjectPatch.model_validate({key: changes[key] for key in
                    ("override_confirmations", "override_reason") if key in changes})
    except ValueError:
        fail(422, "INVALID_OVERRIDE", "Invalid override confirmations or reason")
    validate = validate_project if entity == "project" else validate_transformer
    reason = controls.override_reason
    guard = guard_intelligence(validate(payload), ident, controls.override_confirmations, reason)
    for key in fields:
        if key in changes:
            setattr(row, key, changes[key])
    row.payload = payload
    persist_validation(row, guard)
    row.version += 1
    db.flush()
    data = dump(row)
    db.add(ChangeLog(tenant_id=row.tenant_id, entity_type=entity, entity_id=row.id, kind="update",
                     version=row.version, payload=data, actor_id=ident["user"].id))
    audit_details = {"guardrail": guard}
    if guard["overridden"]:
        audit_details["override_reason"] = reason.strip()
    if source == "sync":
        audit_details["source"] = "client_sync"
    audit(db, ident, f"{entity}.update" if source == "direct" else "sync.accept", entity, row.id, audit_details)
    return data

def commit_asset_update(db, ident, row, body):
    try:
        data = update_asset(db, ident, row, body.model_dump(exclude_unset=True), source="direct")
        db.commit()
        return data
    except IntegrityError:
        db.rollback()
        fail(409, "DUPLICATE_TAG", "Transformer tag already exists")


def delete_entity(db, ident, row, entity_type: str, base_version: int | None, source: str):
    """Emit one tombstone for a tenant-owned entity; repeat deletes are harmless."""
    if row.created_by != ident["user"].id and ident["membership"].role != "ADMIN":
        fail(403, "NOT_OWNER", "Only the creator or an administrator can delete this item")
    if row.deleted_at is not None:
        return dump(row)
    if isinstance(row, Record) and deletion_blocked(row.record_type, row.status, row.payload, roles=actor_roles(ident)):
        fail(422, "RECORD_LOCKED", "An approved record cannot be deleted. Supersede, close or revoke it instead")
    if base_version is not None and row.version != base_version:
        fail(409, "VERSION_CONFLICT", "Item has changed on the server", {"current": dump(row)})
    before = dump(row)
    row.deleted_at = utcnow()
    row.version += 1
    db.flush()
    tombstone = dump(row)
    db.add(ChangeLog(tenant_id=row.tenant_id, entity_type=entity_type, entity_id=row.id,
                     kind="delete", version=row.version, payload=tombstone,
                     actor_id=ident["user"].id))
    details = {"version": row.version, "before": before, "after": tombstone}
    if source == "sync":
        details["source"] = "client_sync"
    audit(db, ident, f"{source}.delete", entity_type, row.id, details)
    return tombstone


def actor_roles(ident) -> set[str]:
    """Roles held by the caller. ADMIN counts only as the primary role."""
    return {ident["membership"].role, *(set(ident["membership"].extra_roles or []) - {"ADMIN"})}


def ensure_release_gate(db, ident, record_type: str, transformer_id: str | None, status: str):
    if not needs_release_gate(record_type, status):
        return
    if not transformer_id:
        if record_type in RELEASE_REQUIRES_TRANSFORMER:
            fail(422, "TRANSFORMER_REQUIRED", "A transformer is required before this record can be released")
        return
    transformer = db.scalar(select(Transformer).where(Transformer.id == transformer_id, Transformer.tenant_id == ident["tenant"].id, Transformer.deleted_at.is_(None)))
    if not transformer:
        fail(404, "TRANSFORMER_NOT_FOUND", "Transformer is outside scope")
    if transformer.validation_status != "ACCEPTED":
        fail(423, "RELEASE_GATE_BLOCKED", "Release is blocked until transformer validation is accepted", {"validation_status": transformer.validation_status, "validation_state": transformer.validation_state})
