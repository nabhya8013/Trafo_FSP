from datetime import timedelta
import json
import logging
import os
from hashlib import sha256
import smtplib
from pathlib import Path
from random import uniform
from secrets import token_urlsafe
from time import sleep
from uuid import uuid4
from argon2 import PasswordHasher
from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm import Session as DBSession
from . import access, attachments
from .config import get_settings
from .db import Base, engine, get_db
from .models import AuditEvent, AuthToken, ChangeLog, Project, RateLimit, Record, Session, Tenant, TenantMembership, Transformer, User, utcnow, uid
from .sync_idempotency import claim_sync_operation
from .mfa import consume_totp, matching_counter, new_secret, totp_code  # noqa: F401 (totp_code is used by tests)
from .intelligence import RULE_SET_VERSION, decision, validate_project, validate_transformer
from .approval_rules import (WORKFLOWS, authenticated_review, canonical_status, changed_fields, deletion_blocked, is_approval, may_update,
                             needs_release_gate, record_authors, status_key)
from .record_validation import validate_record
from .record_fields import InvalidRecordField, normalize_record_body, normalize_sync_data
from .record_registry import RECORD_TYPES, RELEASE_REQUIRES_TRANSFORMER
from .record_schemas import validate_payload
from .policy import GRANTABLE_ROLES, PROJECT_WRITE_ROLES, TRANSFORMER_WRITE_ROLES, can_write_type, has_role

settings = get_settings()
app = FastAPI(title="Transformer FSP API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-CSRF-Token"],
)
logger = logging.getLogger("transformer_fsp.api")
ph = PasswordHasher()
_dev_mailbox: list[dict[str, str]] = []

@app.middleware("http")
async def security_middleware(request: Request, call_next):
    request_id = str(uuid4())
    request.state.request_id = request_id
    content_length = request.headers.get("content-length")
    if content_length and content_length.isdigit() and int(content_length) > settings.max_request_bytes:
        return JSONResponse(status_code=413, content={"detail": {"code": "REQUEST_TOO_LARGE", "message": "Request exceeds the configured limit"}}, headers={"X-Request-ID": request_id})
    try:
        response = await call_next(request)
    except Exception:
        logger.exception("Unhandled API error request_id=%s method=%s path=%s", request_id, request.method, request.url.path)
        return JSONResponse(status_code=500, content={"detail": {"code": "INTERNAL_ERROR", "message": "An unexpected server error occurred", "request_id": request_id}}, headers={"X-Request-ID": request_id})
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    response.headers.setdefault("X-Request-ID", request_id)
    if settings.app_env == "production":
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    return response

from .request_auth import auth, fail, role, write_auth
from .request_models import (
    AccountDeactivate, Credentials, DeleteInput, EmailVerification, ManagedUserAssignmentInput,
    ManagedUserExtraRolesInput, ManagedUserInput, ManagedUserRoleInput, MfaDisable, MfaEnroll,
    MfaVerify, PasswordChange, PasswordReset, PasswordResetRequest, ProjectInput, ProjectPatch,
    RecordInput, RecordPatch, SyncBatch, TransformerInput, TransformerPatch,
)

def dump(obj):
    out = {}
    for c in obj.__table__.columns:
        value = getattr(obj, c.name)
        out[c.name] = value.isoformat() if hasattr(value, "isoformat") else value
    return out
def audit(db, ident, action, entity_type, entity_id=None, details=None):
    db.add(AuditEvent(tenant_id=ident["tenant"].id, actor_id=ident["user"].id, action=action, entity_type=entity_type, entity_id=entity_id, details=details or {}, request_id=str(uuid4())))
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
    audit(db, ident, f"{source}.delete", entity_type, row.id,
          {"version": row.version, "before": before, "after": tombstone})
    return tombstone
def actor_roles(ident) -> set[str]:
    """Roles held by the caller. ADMIN counts only as the primary role."""
    return {ident["membership"].role, *(set(ident["membership"].extra_roles or []) - {"ADMIN"})}
def can_update_record(row: Record, ident, status: str, payload: dict, scope_changed: bool = False) -> bool:
    """Allow creator edits, shared field records and the workflow steps of approval_rules."""
    roles = actor_roles(ident)
    before = dict(row.payload or {})
    after = dict(payload)
    if may_update(row.record_type, owner=row.created_by == ident["user"].id, actor_id=ident["user"].id, roles=roles,
                  can_write=can_write_type(ident["membership"].role, ident["membership"].extra_roles, row.record_type),
                  before=before, after=after, previous_status=row.status, status=status, scope_changed=scope_changed):
        return True
    if row.record_type == "vacuumLogs" and roles & {"PLANT_HEAD", "QA_INSPECTOR"}:
        if changed_fields(before, after) == {"resultOverride"} and status == row.status:
            return not scope_changed
    return False
def require_type_write(ident, record_type: str):
    if record_type not in ALLOWED_TYPES: fail(422, "UNKNOWN_RECORD_TYPE", "Record type is not registered")
    if not can_write_type(ident["membership"].role, ident["membership"].extra_roles, record_type):
        fail(403, "FORBIDDEN", "Insufficient permission")
def normalize_body(record_type: str, body, *, creating: bool):
    try:
        normalize_record_body(record_type, body, creating=creating)
    except InvalidRecordField as exc:
        fail(422, "INVALID_RECORD", "Record fields are not valid", {"schema": str(exc)})
def approval_context(db, ident, row: Record, status: str) -> dict:
    """Roles and content authors for validate_record. History is read only when approving or reviewing."""
    authors = set()
    review_verified = False
    if (row.record_type == "vacuumLogs" or is_approval(row.record_type, row.status, status)
            or row.record_type in {"documents", "protectionSettings"} and status_key(status) == "REVIEWED"):
        history = db.execute(select(ChangeLog.actor_id, ChangeLog.payload).where(
            ChangeLog.tenant_id == row.tenant_id, ChangeLog.entity_type == row.record_type,
            ChangeLog.entity_id == row.id).order_by(ChangeLog.sequence)).all()
        authors = record_authors(row.record_type, row.created_by, row.payload or {}, history)
        if row.record_type in {"documents", "protectionSettings"}:
            reviews = db.execute(select(AuditEvent.actor_id, AuditEvent.details).where(
                AuditEvent.tenant_id == row.tenant_id, AuditEvent.entity_type == row.record_type,
                AuditEvent.entity_id == row.id, AuditEvent.action == "record.review")).all()
            proofs = {(actor, details.get("version")) for actor, details in reviews
                      if status_key(details.get("to")) == "REVIEWED"}
            review_verified = authenticated_review(row.record_type, row, history, proofs)
    return {"actor_roles": actor_roles(ident), "authors": authors, "review_verified": review_verified}
def audit_transition(db, ident, row: Record, previous_status: str):
    """Record every approval and every step of a controlled workflow, on both write paths."""
    if status_key(previous_status) == status_key(row.status):
        return
    approval = is_approval(row.record_type, previous_status, row.status)
    if approval or row.record_type in WORKFLOWS:
        action = ("record.review" if row.record_type in {"documents", "protectionSettings"}
                  and status_key(row.status) == "REVIEWED" else "record.approve" if approval else "record.transition")
        audit(db, ident, action, row.record_type, row.id,
              {"from": previous_status, "to": row.status, "version": row.version})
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
def send_email(to: str, subject: str, body: str):
    if settings.smtp_host:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=5) as smtp:
            smtp.sendmail(settings.smtp_from, [to], f"From: {settings.smtp_from}\nTo: {to}\nSubject: {subject}\n\n{body}")
    else:
        _dev_mailbox.append({"to": to, "subject": subject, "body": body})
def check_rate_limit(db: DBSession, key: str, limit: int = 5, code: str = "RATE_LIMITED") -> RateLimit:
    now = utcnow()
    row = db.get(RateLimit, key)
    if not row:
        row = RateLimit(key=key, attempts=0)
        db.add(row)
        db.flush()
    blocked = row.blocked_until.replace(tzinfo=now.tzinfo) if row.blocked_until and row.blocked_until.tzinfo is None else row.blocked_until
    if blocked and blocked > now:
        fail(429, code, "Too many requests; try again later")
    return row
def record_rate_limit(db: DBSession, row: RateLimit, limit: int = 5):
    row.attempts += 1
    row.blocked_until = utcnow() + timedelta(seconds=min(60, 2 ** min(row.attempts, 5))) if row.attempts >= limit else None
    db.commit()
def clear_rate_limit(db: DBSession, key: str):
    row = db.get(RateLimit, key)
    if row:
        db.delete(row)
        db.commit()
def issue_auth_token(db, user: User, purpose: str) -> str:
    raw = token_urlsafe(32)
    db.add(AuthToken(user_id=user.id, purpose=purpose, token_hash=sha256(raw.encode()).hexdigest(), expires_at=utcnow() + timedelta(minutes=settings.auth_token_ttl_minutes)))
    return raw
def consume_auth_token(db, raw: str, purpose: str):
    row = db.scalar(select(AuthToken).where(AuthToken.token_hash == sha256(raw.encode()).hexdigest(), AuthToken.purpose == purpose, AuthToken.used_at.is_(None)))
    expires = row.expires_at.replace(tzinfo=utcnow().tzinfo) if row and row.expires_at.tzinfo is None else (row.expires_at if row else None)
    if not row or expires <= utcnow(): fail(400, "INVALID_TOKEN", "Token is invalid or expired")
    row.used_at = utcnow()
    return row

def invalidate_password_reset_tokens(db, user_id):
    db.query(AuthToken).filter(AuthToken.user_id == user_id, AuthToken.purpose == "password_reset",
                               AuthToken.used_at.is_(None)).update({AuthToken.used_at: utcnow()})
def reauthenticate(db: DBSession, ident, password: str, otp: str | None = None, require_otp: bool = False):
    """Check the password (and code) again before an account security change.

    A failure commits only the attempt counter. On success nothing is committed:
    a commit would end the transaction that carries the PostgreSQL tenant setting,
    and the audit event the caller adds next would be refused by row security.
    """
    user = ident["user"]
    # One attempt at a time per account, so parallel guesses are all counted.
    db.execute(select(User.id).where(User.id == user.id).with_for_update())
    rate = check_rate_limit(db, f"reauth:{user.id}")
    try: valid = ph.verify(user.password_hash, password)
    except Exception: valid = False
    if not valid:
        record_rate_limit(db, rate)
        fail(401, "INVALID_PASSWORD", "Current password is incorrect")
    if require_otp and not consume_totp(db, user, otp):
        record_rate_limit(db, rate)
        fail(422, "INVALID_MFA_CODE", "A valid, unused authenticator code is required")
    db.delete(rate)
@app.on_event("startup")
def startup():
    if settings.app_env != "production":
        Base.metadata.create_all(engine)
    elif os.getenv("ADMIN_EMAIL") or os.getenv("ADMIN_PASSWORD"):
        from .seed import bootstrap_admin
        bootstrap_admin()
    Path(settings.upload_dir).mkdir(parents=True, exist_ok=True)
@app.get("/health/live")
def live(): return {"status": "ok"}
@app.get("/health/ready")
def ready(db: DBSession = Depends(get_db)):
    try: db.execute(select(1)); return {"status": "ready", "database": "ok"}
    except Exception: raise HTTPException(503, {"status": "not_ready"})

@app.get("/portal")
def account_portal():
    response = FileResponse(Path(__file__).with_name("portal.html"), media_type="text/html")
    response.headers["Content-Security-Policy"] = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
    response.headers["Cache-Control"] = "no-store"
    return response

@app.get("/portal/portal.js")
def account_portal_script():
    return FileResponse(Path(__file__).with_name("portal.js"), media_type="text/javascript")

@app.get("/portal/portal.css")
def account_portal_style():
    return FileResponse(Path(__file__).with_name("portal.css"), media_type="text/css")

@app.post("/api/v1/auth/login")
def login(body: Credentials, response: Response, db: DBSession = Depends(get_db)):
    key = body.email.strip().lower()[:320]
    rate = check_rate_limit(db, f"login:{key}")
    user = db.scalar(select(User).where(User.email == body.email.strip().lower()))
    try: valid = bool(user and user.is_active and ph.verify(user.password_hash, body.password))
    except Exception: valid = False
    if not valid:
        record_rate_limit(db, rate)
        fail(401, "INVALID_LOGIN", "Invalid email or password")
    if user.mfa_enabled and not consume_totp(db, user, body.otp):
        record_rate_limit(db, rate)
        fail(401, "MFA_REQUIRED", "A valid authenticator code is required")
    clear_rate_limit(db, f"login:{key}")
    membership = db.scalar(select(TenantMembership).where(TenantMembership.user_id == user.id)); tenant = db.get(Tenant, membership.tenant_id) if membership else None
    if not tenant: fail(403, "NO_TENANT", "User has no tenant access")
    sid, csrf = token_urlsafe(32), token_urlsafe(24)
    db.add(Session(id=sid, user_id=user.id, tenant_id=tenant.id, csrf_token=csrf, expires_at=utcnow() + timedelta(hours=settings.session_ttl_hours))); db.commit()
    response.set_cookie(
        settings.session_cookie,
        sid,
        httponly=True,
        secure=settings.app_env == "production",
        samesite=settings.session_cookie_samesite,
        max_age=settings.session_ttl_hours * 3600,
    )
    return {"id": user.id, "email": user.email, "display_name": user.display_name, "tenant": {"id": tenant.id, "name": tenant.name}, "role": membership.role, "extra_roles": membership.extra_roles or [], "assigned_transformer_id": membership.assigned_transformer_id, "csrf_token": csrf}
@app.post("/api/v1/auth/logout")
def logout(response: Response, ident=Depends(write_auth), db: DBSession = Depends(get_db)):
    ident["session"].revoked_at = utcnow(); db.commit(); response.delete_cookie(settings.session_cookie); return {"ok": True}
@app.get("/api/v1/auth/me")
def me(ident=Depends(auth)): return {"id": ident["user"].id, "email": ident["user"].email, "tenant": {"id": ident["tenant"].id, "name": ident["tenant"].name}, "role": ident["membership"].role, "extra_roles": ident["membership"].extra_roles or [], "assigned_transformer_id": ident["membership"].assigned_transformer_id, "csrf_token": ident["session"].csrf_token}

def managed_user_view(user: User, membership: TenantMembership) -> dict:
    return {"id": user.id, "email": user.email, "display_name": user.display_name,
            "role": membership.role, "extra_roles": membership.extra_roles or [], "assigned_transformer_id": membership.assigned_transformer_id, "is_active": user.is_active, "created_at": user.created_at.isoformat()}

@app.get("/api/v1/admin/users")
def list_managed_users(ident=Depends(role("ADMIN")), db: DBSession = Depends(get_db)):
    rows = db.execute(select(User, TenantMembership).join(
        TenantMembership, TenantMembership.user_id == User.id
    ).where(TenantMembership.tenant_id == ident["tenant"].id).order_by(User.created_at)).all()
    return {"items": [managed_user_view(user, membership) for user, membership in rows]}

@app.get("/api/v1/ptw/assignees")
def list_ptw_assignees(ident=Depends(role("ADMIN", "SAFETY_OFFICER")), db: DBSession = Depends(get_db)):
    rows = db.execute(select(User, TenantMembership).join(
        TenantMembership, TenantMembership.user_id == User.id
    ).where(TenantMembership.tenant_id == ident["tenant"].id, User.is_active.is_(True))
      .order_by(User.display_name, User.id)).all()
    eligible = {"MANUFACTURER_ENGINEER", "QA_INSPECTOR", "THIRD_PARTY_INSPECTOR"}
    return {"items": [{"id": user.id, "fullName": user.display_name or user.email,
                       "role": membership.role if membership.role in eligible else
                       sorted(set(membership.extra_roles or []) & eligible)[0]} for user, membership in rows
                      if has_role(membership.role, membership.extra_roles, eligible)]}

@app.post("/api/v1/admin/users", status_code=201)
def create_managed_user(body: ManagedUserInput, response: Response, ident=Depends(role("ADMIN")), db: DBSession = Depends(get_db)):
    email = body.email.strip().lower()
    if email.count("@") != 1 or " " in email or "." not in email.split("@")[1]:
        fail(422, "INVALID_EMAIL", "A valid email address is required")
    if db.scalar(select(User.id).where(User.email == email)):
        fail(409, "EMAIL_EXISTS", "An account with that email already exists")
    name = body.display_name.strip()
    if not name:
        fail(422, "INVALID_NAME", "A display name is required")
    password = token_urlsafe(24)
    user = User(email=email, display_name=name, password_hash=ph.hash(password))
    db.add(user)
    try:
        db.flush()
        membership = TenantMembership(tenant_id=ident["tenant"].id, user_id=user.id, role=body.role)
        db.add(membership)
        audit(db, ident, "user.create", "user", user.id, {"role": body.role})
        db.commit()
    except IntegrityError:
        db.rollback()
        fail(409, "EMAIL_EXISTS", "An account with that email already exists")
    response.headers["Cache-Control"] = "no-store"
    return {"user": managed_user_view(user, membership), "temporary_password": password}

def scoped_managed_user(db: DBSession, ident: dict, user_id: str) -> User:
    row = db.scalar(select(User).join(
        TenantMembership, TenantMembership.user_id == User.id
    ).where(User.id == user_id, TenantMembership.tenant_id == ident["tenant"].id))
    if not row or user_id == ident["user"].id:
        fail(404, "USER_NOT_FOUND", "Tester account not found")
    return row

@app.patch("/api/v1/admin/users/{user_id}/role")
def update_managed_user_role(user_id: str, body: ManagedUserRoleInput, ident=Depends(role("ADMIN")), db: DBSession = Depends(get_db)):
    user = scoped_managed_user(db, ident, user_id)
    membership = db.scalar(select(TenantMembership).where(TenantMembership.user_id == user.id, TenantMembership.tenant_id == ident["tenant"].id))
    old_role = membership.role
    if old_role != body.role:
        membership.role = body.role
        for session in db.scalars(select(Session).where(Session.user_id == user.id, Session.tenant_id == ident["tenant"].id, Session.revoked_at.is_(None))):
            session.revoked_at = utcnow()
        audit(db, ident, "user.role_change", "user", user.id, {"old_role": old_role, "new_role": body.role})
        db.commit()
    return {"user": managed_user_view(user, membership)}

@app.put("/api/v1/admin/users/{user_id}/extra-roles")
def update_managed_user_extra_roles(user_id: str, body: ManagedUserExtraRolesInput, ident=Depends(role("ADMIN")), db: DBSession = Depends(get_db)):
    user = scoped_managed_user(db, ident, user_id)
    membership = db.scalar(select(TenantMembership).where(TenantMembership.user_id == user.id, TenantMembership.tenant_id == ident["tenant"].id))
    roles = set(body.roles)
    if not roles <= GRANTABLE_ROLES or body.role in roles or len(roles) != len(body.roles):
        fail(422, "INVALID_ROLE_GRANT", "Choose distinct supplementary roles other than the primary role")
    before = set(membership.extra_roles or [])
    old_role = membership.role
    if before != roles or old_role != body.role:
        membership.role = body.role
        membership.extra_roles = sorted(roles)
        for session in db.scalars(select(Session).where(Session.user_id == user.id, Session.tenant_id == ident["tenant"].id, Session.revoked_at.is_(None))):
            session.revoked_at = utcnow()
        audit(db, ident, "user.roles_change", "user", user.id, {"old_role": old_role, "new_role": body.role, "added": sorted(roles - before), "revoked": sorted(before - roles)})
        db.commit()
    return {"user": managed_user_view(user, membership)}

@app.put("/api/v1/admin/users/{user_id}/assigned-transformer")
def update_managed_user_assignment(user_id: str, body: ManagedUserAssignmentInput, ident=Depends(role("ADMIN")), db: DBSession = Depends(get_db)):
    user = scoped_managed_user(db, ident, user_id)
    membership = db.scalar(select(TenantMembership).where(TenantMembership.user_id == user.id, TenantMembership.tenant_id == ident["tenant"].id))
    if body.transformer_id is not None and not db.scalar(select(Transformer.id).where(
        Transformer.id == body.transformer_id, Transformer.tenant_id == ident["tenant"].id, Transformer.deleted_at.is_(None))):
        fail(404, "TRANSFORMER_NOT_FOUND", "Transformer is outside scope")
    old_id = membership.assigned_transformer_id
    if old_id != body.transformer_id:
        membership.assigned_transformer_id = body.transformer_id
        for session in db.scalars(select(Session).where(Session.user_id == user.id, Session.tenant_id == ident["tenant"].id, Session.revoked_at.is_(None))):
            session.revoked_at = utcnow()
        audit(db, ident, "user.assigned_transformer_change", "user", user.id, {"old_transformer_id": old_id, "new_transformer_id": body.transformer_id})
        db.commit()
    return {"user": managed_user_view(user, membership)}

@app.post("/api/v1/admin/users/{user_id}/reset-password")
def reset_managed_user_password(user_id: str, response: Response, ident=Depends(role("ADMIN")), db: DBSession = Depends(get_db)):
    user = scoped_managed_user(db, ident, user_id)
    password = token_urlsafe(24)
    user.password_hash = ph.hash(password)
    invalidate_password_reset_tokens(db, user.id)
    for session in db.scalars(select(Session).where(Session.user_id == user.id, Session.revoked_at.is_(None))):
        session.revoked_at = utcnow()
    audit(db, ident, "user.password_reset", "user", user.id)
    db.commit()
    response.headers["Cache-Control"] = "no-store"
    return {"temporary_password": password}

@app.post("/api/v1/admin/users/{user_id}/deactivate")
def deactivate_managed_user(user_id: str, ident=Depends(role("ADMIN")), db: DBSession = Depends(get_db)):
    user = scoped_managed_user(db, ident, user_id)
    user.is_active = False
    for session in db.scalars(select(Session).where(Session.user_id == user.id, Session.revoked_at.is_(None))):
        session.revoked_at = utcnow()
    audit(db, ident, "user.deactivate", "user", user.id)
    db.commit()
    return {"ok": True}
@app.post("/api/v1/auth/mfa/enroll")
def enroll_mfa(body: MfaEnroll, ident=Depends(write_auth), db: DBSession = Depends(get_db)):
    user = ident["user"]
    reauthenticate(db, ident, body.current_password, body.otp, require_otp=user.mfa_enabled)
    # The active secret keeps protecting the account until the new one is verified.
    secret = user.mfa_pending_secret = new_secret()
    audit(db, ident, "auth.mfa_enroll", "user", user.id, {"replaces_active": user.mfa_enabled})
    db.commit()
    label = f"Transformer FSP:{user.email}"
    issuer = "Transformer FSP"
    uri = f"otpauth://totp/{label}?secret={secret}&issuer={issuer}&algorithm=SHA1&digits=6&period=30"
    return {"secret": secret, "otpauth_uri": uri, "enabled": user.mfa_enabled, "pending": True}
@app.post("/api/v1/auth/mfa/verify")
def verify_mfa(body: MfaVerify, ident=Depends(write_auth), db: DBSession = Depends(get_db)):
    user = ident["user"]
    db.execute(select(User.id).where(User.id == user.id).with_for_update())
    rate = check_rate_limit(db, f"reauth:{user.id}")
    counter = matching_counter(user.mfa_pending_secret, body.otp)
    if counter is None:
        record_rate_limit(db, rate)
        fail(422, "INVALID_MFA_CODE", "Invalid authenticator code")
    audit(db, ident, "auth.mfa_enable", "user", user.id, {"replaced_active": user.mfa_enabled})
    user.mfa_secret, user.mfa_pending_secret, user.mfa_last_counter = user.mfa_pending_secret, None, counter
    user.mfa_enabled = True
    db.delete(rate)
    db.commit()
    return {"ok": True, "enabled": True}
@app.post("/api/v1/auth/mfa/disable")
def disable_mfa(body: MfaDisable, ident=Depends(write_auth), db: DBSession = Depends(get_db)):
    user = ident["user"]
    if not user.mfa_enabled: fail(409, "MFA_NOT_ENABLED", "Two-step login is not enabled")
    reauthenticate(db, ident, body.current_password, body.otp, require_otp=True)
    user.mfa_enabled = False
    user.mfa_secret = user.mfa_pending_secret = None
    audit(db, ident, "auth.mfa_disable", "user", user.id)
    db.commit()
    return {"ok": True, "enabled": False}
@app.get("/api/v1/auth/sessions")
def sessions(request: Request, ident=Depends(auth), db: DBSession = Depends(get_db)):
    now = utcnow()
    current_sid = request.cookies.get(settings.session_cookie)
    rows = db.scalars(select(Session).where(
        Session.user_id == ident["user"].id,
        Session.tenant_id == ident["tenant"].id,
        Session.revoked_at.is_(None),
        Session.expires_at > now,
    ).order_by(Session.expires_at.desc())).all()
    return {"items": [{"id": row.id, "current": row.id == current_sid, "expires_at": row.expires_at.isoformat()} for row in rows]}
@app.post("/api/v1/auth/sessions/{session_id}/revoke")
def revoke_session(session_id: str, response: Response, request: Request, ident=Depends(write_auth), db: DBSession = Depends(get_db)):
    row = db.scalar(select(Session).where(
        Session.id == session_id,
        Session.user_id == ident["user"].id,
        Session.tenant_id == ident["tenant"].id,
        Session.revoked_at.is_(None),
    ))
    if not row: fail(404, "SESSION_NOT_FOUND", "Session not found or already revoked")
    row.revoked_at = utcnow()
    audit(db, ident, "auth.session_revoke", "session", row.id, {"current": request.cookies.get(settings.session_cookie) == row.id})
    db.commit()
    if request.cookies.get(settings.session_cookie) == row.id: response.delete_cookie(settings.session_cookie)
    return {"ok": True}
@app.post("/api/v1/auth/password")
def change_password(body: PasswordChange, ident=Depends(write_auth), db: DBSession = Depends(get_db)):
    reauthenticate(db, ident, body.current_password)
    if body.current_password == body.new_password: fail(422, "PASSWORD_REUSED", "New password must differ from the current password")
    ident["user"].password_hash = ph.hash(body.new_password)
    invalidate_password_reset_tokens(db, ident["user"].id)
    db.query(Session).filter(Session.user_id == ident["user"].id, Session.id != ident["session"].id,
                             Session.revoked_at.is_(None)).update({Session.revoked_at: utcnow()})
    audit(db, ident, "auth.password_change", "user", ident["user"].id)
    db.commit()
    return {"ok": True}

@app.post("/api/v1/auth/deactivate")
def deactivate_account(body: AccountDeactivate, response: Response, ident=Depends(write_auth), db: DBSession = Depends(get_db)):
    reauthenticate(db, ident, body.current_password)
    ident["user"].is_active = False
    db.query(Session).filter(Session.user_id == ident["user"].id, Session.revoked_at.is_(None)).update({Session.revoked_at: utcnow()})
    audit(db, ident, "auth.account_deactivate", "user", ident["user"].id)
    db.commit()
    response.delete_cookie(settings.session_cookie)
    return {"ok": True}

@app.post("/api/v1/auth/password/reset/request")
def request_password_reset(body: PasswordResetRequest, db: DBSession = Depends(get_db)):
    key = body.email.strip().lower()[:320]
    rate = check_rate_limit(db, f"password-reset:{key}", limit=1, code="PASSWORD_RESET_RATE_LIMITED")
    record_rate_limit(db, rate, limit=1)
    user = db.scalar(select(User).where(User.email == key, User.is_active.is_(True)))
    if user:
        raw = issue_auth_token(db, user, "password_reset")
        send_email(user.email, "Transformer FSP password reset", f"Use this password reset token: {raw}")
        db.commit()
    return {"ok": True, "message": "If the account exists, reset instructions have been sent."}

@app.post("/api/v1/auth/password/reset")
def reset_password(body: PasswordReset, response: Response, db: DBSession = Depends(get_db)):
    row = consume_auth_token(db, body.token, "password_reset")
    user = db.get(User, row.user_id)
    if not user or not user.is_active: fail(400, "INVALID_TOKEN", "Token is invalid or expired")
    user.password_hash = ph.hash(body.new_password)
    invalidate_password_reset_tokens(db, user.id)
    db.query(Session).filter(Session.user_id == user.id, Session.revoked_at.is_(None)).update({Session.revoked_at: utcnow()})
    db.commit()
    response.delete_cookie(settings.session_cookie)
    return {"ok": True}

@app.post("/api/v1/auth/email/verification/request")
def request_email_verification(ident=Depends(write_auth), db: DBSession = Depends(get_db)):
    raw = issue_auth_token(db, ident["user"], "email_verification")
    send_email(ident["user"].email, "Verify your Transformer FSP email", f"Use this email verification token: {raw}")
    db.commit()
    return {"ok": True}

@app.post("/api/v1/auth/email/verify")
def verify_email(body: EmailVerification, db: DBSession = Depends(get_db)):
    row = consume_auth_token(db, body.token, "email_verification")
    user = db.get(User, row.user_id)
    if not user or not user.is_active: fail(400, "INVALID_TOKEN", "Token is invalid or expired")
    user.email_verified_at = utcnow()
    db.commit()
    return {"ok": True}

@app.get("/api/v1/projects")
def projects(offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=100), ident=Depends(auth), db: DBSession = Depends(get_db)):
    rows = db.scalars(select(Project).where(Project.tenant_id == ident["tenant"].id, Project.deleted_at.is_(None), access.visible_clause(db, ident, "project")).order_by(Project.created_at, Project.id).offset(offset).limit(limit + 1)).all()
    return {"items": [access.present(ident, "project", dump(x)) for x in rows[:limit]], "next_cursor": str(offset + limit) if len(rows) > limit else None}
@app.post("/api/v1/projects")
def create_project(body: ProjectInput, ident=Depends(role(*PROJECT_WRITE_ROLES)), db: DBSession = Depends(get_db)):
    guard = guard_intelligence(validate_project(body.payload), ident, body.override_confirmations, body.override_reason)
    row = Project(tenant_id=ident["tenant"].id, name=body.name, status=body.status, payload=body.payload, created_by=ident["user"].id); persist_validation(row, guard); db.add(row); db.flush()
    db.add(ChangeLog(tenant_id=row.tenant_id, entity_type="project", entity_id=row.id, kind="create", version=1, payload=dump(row), actor_id=ident["user"].id)); audit(db, ident, "project.create", "project", row.id, {"guardrail": guard}); db.commit(); return dump(row)
@app.patch("/api/v1/projects/{project_id}")
def patch_project(project_id: str, body: ProjectPatch, ident=Depends(role(*PROJECT_WRITE_ROLES)), db: DBSession = Depends(get_db)):
    row = db.scalar(select(Project).where(Project.id == project_id, Project.tenant_id == ident["tenant"].id, Project.deleted_at.is_(None)).with_for_update())
    if not row: fail(404, "PROJECT_NOT_FOUND", "Project is outside scope")
    return commit_asset_update(db, ident, row, body)
@app.get("/api/v1/transformers")
def transformers(offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=100), ident=Depends(auth), db: DBSession = Depends(get_db)):
    rows = db.scalars(select(Transformer).where(Transformer.tenant_id == ident["tenant"].id, Transformer.deleted_at.is_(None), access.visible_clause(db, ident, "transformer")).order_by(Transformer.created_at, Transformer.id).offset(offset).limit(limit + 1)).all()
    return {"items": [dump(x) for x in rows[:limit]], "next_cursor": str(offset + limit) if len(rows) > limit else None}
@app.post("/api/v1/transformers")
def create_transformer(body: TransformerInput, ident=Depends(role(*TRANSFORMER_WRITE_ROLES)), db: DBSession = Depends(get_db)):
    guard = guard_intelligence(validate_transformer(body.payload), ident, body.override_confirmations, body.override_reason)
    if body.project_id:
        project = db.scalar(select(Project).where(
            Project.id == body.project_id,
            Project.tenant_id == ident["tenant"].id,
            Project.deleted_at.is_(None),
        ))
        if not project:
            fail(404, "PROJECT_NOT_FOUND", "Project is outside scope")
    row = Transformer(tenant_id=ident["tenant"].id, project_id=body.project_id, tag=body.tag, status=body.status, payload=body.payload, created_by=ident["user"].id); persist_validation(row, guard); db.add(row)
    try: db.flush()
    except IntegrityError:
        db.rollback(); fail(409, "DUPLICATE_TAG", "Transformer tag already exists")
    db.add(ChangeLog(tenant_id=row.tenant_id, entity_type="transformer", entity_id=row.id, kind="create", version=1, payload=dump(row), actor_id=ident["user"].id)); audit(db, ident, "transformer.create", "transformer", row.id, {"guardrail": guard}); db.commit(); return dump(row)
@app.patch("/api/v1/transformers/{transformer_id}")
def patch_transformer(transformer_id: str, body: TransformerPatch, ident=Depends(role(*TRANSFORMER_WRITE_ROLES)), db: DBSession = Depends(get_db)):
    row = db.scalar(select(Transformer).where(Transformer.id == transformer_id, Transformer.tenant_id == ident["tenant"].id, Transformer.deleted_at.is_(None)).with_for_update())
    if not row: fail(404, "TRANSFORMER_NOT_FOUND", "Transformer is outside scope")
    return commit_asset_update(db, ident, row, body)

@app.get("/api/v1/projects/{project_id}")
def get_project(project_id: str, ident=Depends(auth), db: DBSession = Depends(get_db)):
    row = db.scalar(select(Project).where(Project.id == project_id, Project.tenant_id == ident["tenant"].id, Project.deleted_at.is_(None)))
    if not row or not access.can_read_row(db, ident, "project", row): fail(404, "PROJECT_NOT_FOUND", "Project is outside scope")
    return access.present(ident, "project", dump(row))

@app.delete("/api/v1/projects/{project_id}")
def delete_project(project_id: str, body: DeleteInput | None = None, ident=Depends(role(*PROJECT_WRITE_ROLES)), db: DBSession = Depends(get_db)):
    row = db.scalar(select(Project).where(Project.id == project_id, Project.tenant_id == ident["tenant"].id).with_for_update())
    if not row: fail(404, "PROJECT_NOT_FOUND", "Project is outside scope")
    result = delete_entity(db, ident, row, "project", body.base_version if body else None, "project")
    db.commit()
    return result

@app.get("/api/v1/transformers/{transformer_id}")
def get_transformer(transformer_id: str, ident=Depends(auth), db: DBSession = Depends(get_db)):
    row = db.scalar(select(Transformer).where(Transformer.id == transformer_id, Transformer.tenant_id == ident["tenant"].id, Transformer.deleted_at.is_(None)))
    if not row or not access.can_read_row(db, ident, "transformer", row): fail(404, "TRANSFORMER_NOT_FOUND", "Transformer is outside scope")
    return dump(row)

@app.delete("/api/v1/transformers/{transformer_id}")
def delete_transformer(transformer_id: str, body: DeleteInput | None = None, ident=Depends(role(*TRANSFORMER_WRITE_ROLES)), db: DBSession = Depends(get_db)):
    row = db.scalar(select(Transformer).where(Transformer.id == transformer_id, Transformer.tenant_id == ident["tenant"].id).with_for_update())
    if not row: fail(404, "TRANSFORMER_NOT_FOUND", "Transformer is outside scope")
    result = delete_entity(db, ident, row, "transformer", body.base_version if body else None, "transformer")
    db.commit()
    return result

@app.post("/api/v1/intelligence/validate/transformer")
def validate_transformer_data(body: TransformerInput, ident=Depends(auth)):
    findings = validate_transformer(body.payload)
    return decision(findings, body.override_confirmations, body.override_reason, ident["membership"].role == "ADMIN")

@app.post("/api/v1/intelligence/validate/project")
def validate_project_data(body: ProjectInput, ident=Depends(auth)):
    findings = validate_project(body.payload)
    return decision(findings, body.override_confirmations, body.override_reason, ident["membership"].role == "ADMIN")

ALLOWED_TYPES = RECORD_TYPES
@app.get("/api/v1/records/{record_type}")
def records(record_type: str, offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=100), ident=Depends(auth), db: DBSession = Depends(get_db)):
    if record_type not in ALLOWED_TYPES: fail(422, "UNKNOWN_RECORD_TYPE", "Record type is not registered")
    rows = db.scalars(select(Record).where(Record.tenant_id == ident["tenant"].id, Record.record_type == record_type, Record.deleted_at.is_(None), access.visible_clause(db, ident, record_type)).order_by(Record.created_at, Record.id).offset(offset).limit(limit + 1)).all()
    return {"items": [dump(x) for x in rows[:limit]], "next_cursor": str(offset + limit) if len(rows) > limit else None}
@app.post("/api/v1/records/{record_type}")
def create_record(record_type: str, body: RecordInput, ident=Depends(write_auth), db: DBSession = Depends(get_db)):
    require_type_write(ident, record_type)
    if body.record_type != record_type: fail(422, "RECORD_TYPE_MISMATCH", "Path and body record types differ")
    normalize_body(record_type, body, creating=True)
    try:
        validate_payload(record_type, body.payload)
    except ValueError as exc:
        fail(422, "INVALID_RECORD", "Record payload does not match its schema", {"schema": str(exc)})
    body.project_id, body.transformer_id = access.inherit_links(
        db, ident, record_type, body.payload, body.project_id, body.transformer_id)
    denied = access.denied_target(db, ident, body.project_id, body.transformer_id, body.payload)
    if denied: fail(404, f"{denied}_NOT_FOUND", f"{denied.capitalize()} is outside scope")
    if body.project_id and not db.scalar(select(Project).where(Project.id == body.project_id, Project.tenant_id == ident["tenant"].id, Project.deleted_at.is_(None))):
        fail(404, "PROJECT_NOT_FOUND", "Project is outside scope")
    transformer = None
    if body.transformer_id:
        transformer = db.scalar(select(Transformer).where(Transformer.id == body.transformer_id, Transformer.tenant_id == ident["tenant"].id, Transformer.deleted_at.is_(None)))
        if not transformer:
            fail(404, "TRANSFORMER_NOT_FOUND", "Transformer is outside scope")
    if body.project_id and transformer and transformer.project_id and transformer.project_id != body.project_id:
        fail(422, "PROJECT_TRANSFORMER_MISMATCH", "Transformer belongs to a different project")
    body.status = canonical_status(record_type, body.status)
    ensure_release_gate(db, ident, record_type, body.transformer_id, body.status)
    errors = validate_record(record_type, body.payload, body.status, creating=True,
                             creator_id=None, actor_id=ident["user"].id, actor_roles=actor_roles(ident))
    if errors:
        fail(422, "INVALID_RECORD", "Record validation failed", errors)
    row_id = body.id or uid()
    if db.get(Record, row_id): fail(409, "ID_CONFLICT", "Record ID already exists")
    row = Record(id=row_id, tenant_id=ident["tenant"].id, record_type=record_type, transformer_id=body.transformer_id, project_id=body.project_id, status=body.status, payload=body.payload, created_by=ident["user"].id); db.add(row)
    try: db.flush()
    except IntegrityError:
        # Row security hides another organisation's record from the check above.
        db.rollback(); fail(409, "ID_CONFLICT", "Record ID already exists")
    db.add(ChangeLog(tenant_id=row.tenant_id, entity_type=record_type, entity_id=row.id, kind="create", version=1, payload=dump(row), actor_id=ident["user"].id)); audit(db, ident, "record.create", record_type, row.id); db.commit(); return dump(row)

@app.get("/api/v1/records/{record_type}/{record_id}")
def get_record(record_type: str, record_id: str, ident=Depends(auth), db: DBSession = Depends(get_db)):
    if record_type not in ALLOWED_TYPES: fail(422, "UNKNOWN_RECORD_TYPE", "Record type is not registered")
    row = db.scalar(select(Record).where(Record.id == record_id, Record.record_type == record_type,
                                         Record.tenant_id == ident["tenant"].id, Record.deleted_at.is_(None)))
    if not row or not access.can_read_row(db, ident, record_type, row): fail(404, "RECORD_NOT_FOUND", "Record is outside scope")
    return dump(row)

@app.patch("/api/v1/records/{record_type}/{record_id}")
def patch_record(record_type: str, record_id: str, body: RecordPatch, ident=Depends(write_auth), db: DBSession = Depends(get_db)):
    require_type_write(ident, record_type)
    normalize_body(record_type, body, creating=False)
    row = db.scalar(select(Record).where(Record.id == record_id, Record.record_type == record_type,
                                         Record.tenant_id == ident["tenant"].id, Record.deleted_at.is_(None)).with_for_update())
    if not row or not access.can_read_row(db, ident, record_type, row): fail(404, "RECORD_NOT_FOUND", "Record is outside scope")
    if body.base_version != row.version: fail(409, "VERSION_CONFLICT", "Record has changed", {"current": dump(row)})
    status = canonical_status(record_type, body.status) if body.status is not None else row.status
    payload = {**(row.payload or {}), **body.payload} if body.payload is not None else dict(row.payload or {})
    if attachments.references_deleted_file(db, row.tenant_id, record_type, row.id, payload):
        fail(409, "ATTACHMENT_DELETED", "Upload the deleted file again before referencing it")
    try:
        validate_payload(record_type, payload)
    except ValueError as exc:
        fail(422, "INVALID_RECORD", "Record payload does not match its schema", {"schema": str(exc)})
    project_id = body.project_id if "project_id" in body.model_fields_set else row.project_id
    transformer_id = body.transformer_id if "transformer_id" in body.model_fields_set else row.transformer_id
    scope_changed = project_id != row.project_id or transformer_id != row.transformer_id
    if not can_update_record(row, ident, status, payload, scope_changed):
        fail(403, "NOT_OWNER", "Only the creator or an authorized reviewer can change this record")
    denied = access.denied_target(db, ident, project_id, transformer_id, payload, row)
    if denied: fail(404, f"{denied}_NOT_FOUND", f"{denied.capitalize()} is outside scope")
    if project_id and not db.scalar(select(Project).where(Project.id == project_id, Project.tenant_id == row.tenant_id, Project.deleted_at.is_(None))):
        fail(404, "PROJECT_NOT_FOUND", "Project is outside scope")
    transformer = None
    if transformer_id:
        transformer = db.scalar(select(Transformer).where(Transformer.id == transformer_id, Transformer.tenant_id == row.tenant_id, Transformer.deleted_at.is_(None)))
        if not transformer: fail(404, "TRANSFORMER_NOT_FOUND", "Transformer is outside scope")
    if project_id and transformer and transformer.project_id and transformer.project_id != project_id:
        fail(422, "PROJECT_TRANSFORMER_MISMATCH", "Transformer belongs to a different project")
    ensure_release_gate(db, ident, record_type, transformer_id, status)
    errors = validate_record(record_type, payload, status, creating=False, creator_id=row.created_by,
                             actor_id=ident["user"].id, previous_status=row.status, previous_payload=row.payload,
                             scope_changed=scope_changed, **approval_context(db, ident, row, status))
    if errors: fail(422, "INVALID_RECORD", "Record validation failed", errors)
    old_override = (row.payload or {}).get("resultOverride")
    old_status = row.status
    row.status, row.payload, row.project_id, row.transformer_id = status, payload, project_id, transformer_id
    row.version += 1
    db.flush()
    db.add(ChangeLog(tenant_id=row.tenant_id, entity_type=record_type, entity_id=row.id,
                     kind="update", version=row.version, payload=dump(row), actor_id=ident["user"].id))
    audit(db, ident, "record.update", record_type, row.id)
    audit_transition(db, ident, row, old_status)
    if record_type == "vacuumLogs" and payload.get("resultOverride") != old_override:
        audit(db, ident, "vacuum.result_override", record_type, row.id,
              {"override": payload["resultOverride"], "derived_result": payload.get("leakRatePass"),
               "measurement": payload.get("vacuumLeakRate"), "version": row.version})
    db.commit()
    return dump(row)

@app.delete("/api/v1/records/{record_type}/{record_id}")
def delete_record(record_type: str, record_id: str, body: DeleteInput | None = None, ident=Depends(write_auth), db: DBSession = Depends(get_db)):
    require_type_write(ident, record_type)
    row = db.scalar(select(Record).where(Record.id == record_id, Record.record_type == record_type,
                                         Record.tenant_id == ident["tenant"].id).with_for_update())
    if not row or not access.can_read_row(db, ident, record_type, row): fail(404, "RECORD_NOT_FOUND", "Record is outside scope")
    result = delete_entity(db, ident, row, record_type, body.base_version if body else None, "record")
    db.commit()
    return result

class VacuumOverrideInput(BaseModel):
    result: bool
    reason: str = Field(min_length=10, max_length=500)
    version: int = Field(ge=1)


@app.post("/api/v1/records/vacuumLogs/{record_id}/result-override")
def override_vacuum_result(record_id: str, body: VacuumOverrideInput, ident=Depends(write_auth), db: DBSession=Depends(get_db)):
    row = db.scalar(select(Record).where(Record.id == record_id, Record.tenant_id == ident["tenant"].id,
                                        Record.record_type == "vacuumLogs", Record.deleted_at.is_(None)).with_for_update())
    if not row or not access.can_read_row(db, ident, "vacuumLogs", row):
        fail(404, "RECORD_NOT_FOUND", "Vacuum record not found")
    if row.version != body.version:
        fail(409, "VERSION_CONFLICT", "Record has changed")
    payload = {**(row.payload or {}), "resultOverride": {"result": body.result, "reason": body.reason}}
    errors = validate_record("vacuumLogs", payload, row.status, creating=False, creator_id=row.created_by,
                             actor_id=ident["user"].id, previous_status=row.status, previous_payload=row.payload,
                             **approval_context(db, ident, row, row.status))
    if errors:
        fail(422, "INVALID_RECORD", "Override validation failed", errors)
    row.payload = payload
    row.version += 1
    db.flush()
    audit(db, ident, "vacuum.result_override", "vacuumLogs", row.id,
          {"override": payload["resultOverride"], "derived_result": payload.get("leakRatePass"),
           "measurement": payload.get("vacuumLeakRate"), "version": row.version})
    db.add(ChangeLog(tenant_id=row.tenant_id, entity_type="vacuumLogs", entity_id=row.id, kind="update",
                     version=row.version, payload=dump(row), actor_id=ident["user"].id))
    db.commit()
    return dump(row)


@app.post("/api/v1/sync/push")
def sync_push(batch: SyncBatch, request: Request, ident=Depends(write_auth), db: DBSession = Depends(get_db)):
    tenant_id = ident["tenant"].id
    for attempt in range(3):
        try:
            if attempt:
                # Rollback clears tenant scope. Reauthenticate for the new transaction.
                ident = write_auth(request, auth(request, db))
                if ident["tenant"].id != tenant_id:
                    fail(401, "INVALID_SESSION", "Session tenant changed")
            return _sync_push_once(batch.model_copy(deep=True), ident, db)
        except DBAPIError as exc:
            code = getattr(exc.orig, "sqlstate", None) or getattr(exc.orig, "pgcode", None)
            if code not in {"40P01", "40001"}:
                raise
            db.rollback()
            if attempt == 2:
                raise HTTPException(503, {"code": "SYNC_RETRY_REQUIRED", "message": "Sync is busy. Retry this batch."},
                                    headers={"Retry-After": "1"}) from exc
            logger.warning("Retrying sync transaction after PostgreSQL %s (attempt %d)", code, attempt + 1)
            sleep(uniform(0.025, 0.075) * (2 ** attempt))


def _sync_push_once(batch: SyncBatch, ident: dict, db: DBSession):
    out = []
    tenant_id = ident["tenant"].id
    membership = ident["membership"]
    write_roles = {"project": PROJECT_WRITE_ROLES, "transformer": TRANSFORMER_WRITE_ROLES}
    for op in batch.operations:
        request_hash = sha256(json.dumps(op.model_dump(), sort_keys=True,
                                         separators=(",", ":"), ensure_ascii=False).encode("utf-8")).hexdigest()
        claim, previous = claim_sync_operation(db, tenant_id, op.device_id, op.operation_id, request_hash)
        if previous:
            stored = dict(previous.result)
            prior_hash = stored.pop("_request_hash", None)
            out.append({"operation_id": op.operation_id, "status": "rejected",
                        "error": {"code": "IDEMPOTENCY_KEY_REUSE"}} if prior_hash and prior_hash != request_hash
                       else access.replayed_result(db, ident, op.entity_type, stored))
            continue

        def reject(code):
            return {"operation_id": op.operation_id, "status": "rejected", "error": {"code": code}}

        if op.entity_type in ALLOWED_TYPES and op.data.get("status", "") is None:
            # A snapshot may carry a null status, which means "not set", not "None".
            op.data = {k: v for k, v in op.data.items() if k != "status"}

        model = Project if op.entity_type == "project" else Transformer if op.entity_type == "transformer" else Record if op.entity_type in ALLOWED_TYPES else None
        row = db.scalar(select(model).where(model.id == op.entity_id, model.tenant_id == tenant_id).with_for_update()
                        .execution_options(populate_existing=True)) if model else None
        result = None
        try:
            op.data = normalize_sync_data(op.entity_type, op.entity_id, op.kind, op.data)
        except InvalidRecordField:
            result = reject("INVALID_FIELD")
        text_fields = {"status": 40, "name": 200, "title": 200, "tag": 120, "tagNumber": 120, "project_id": 36, "projectId": 36, "transformer_id": 36, "transformerId": 36, "override_reason": 500}
        invalid_field = any(
            key in op.data and op.data[key] is not None
            and (not isinstance(op.data[key], str) or len(op.data[key]) > max_length or (key != "override_reason" and not op.data[key].strip()))
            for key, max_length in text_fields.items()
        )
        if result is not None:
            pass
        elif invalid_field:
            result = reject("INVALID_FIELD")
        elif model is None:
            result = reject("UNKNOWN_ENTITY")
        elif op.entity_type in ALLOWED_TYPES and not can_write_type(membership.role, membership.extra_roles, op.entity_type):
            result = reject("FORBIDDEN")
        elif op.entity_type in write_roles and not has_role(membership.role, membership.extra_roles, set(write_roles[op.entity_type])):
            result = reject("FORBIDDEN")
        elif row and not access.can_read_row(db, ident, op.entity_type, row):
            result = reject("ID_CONFLICT" if op.kind == "create" else "UNKNOWN_ENTITY")
        elif row and (isinstance(row, Record) and row.record_type != op.entity_type):
            result = reject("OUT_OF_SCOPE")
        elif row and row.deleted_at is not None and op.kind != "delete":
            result = reject("OUT_OF_SCOPE")
        elif op.kind == "delete":
            # Deletes are tenant-scoped tombstones, never physical deletes.  The
            # tombstone is versioned and emitted so every device can converge.
            if not row:
                result = reject("UNKNOWN_ENTITY")
            elif row.created_by != ident["user"].id and membership.role != "ADMIN":
                result = reject("NOT_OWNER")
            elif row.deleted_at is not None:
                result = {"operation_id": op.operation_id, "status": "accepted",
                          "server_version": row.version, "data": dump(row)}
            elif isinstance(row, Record) and deletion_blocked(row.record_type, row.status, row.payload, roles=actor_roles(ident)):
                result = reject("RECORD_LOCKED")
            elif op.base_version is not None and row.version != op.base_version:
                result = {"operation_id": op.operation_id, "status": "conflict", "current": dump(row)}
            else:
                before = dump(row)
                row.deleted_at = utcnow()
                row.version = (row.version or 0) + 1
                db.flush()
                tombstone = dump(row)
                result = {"operation_id": op.operation_id, "status": "accepted",
                          "server_version": row.version, "data": tombstone}
                db.add(ChangeLog(tenant_id=tenant_id, entity_type=op.entity_type,
                                 entity_id=row.id, kind="delete", version=row.version,
                                 payload=tombstone, actor_id=ident["user"].id))
                audit(db, ident, "sync.delete", op.entity_type, row.id,
                      {"version": row.version, "source": "client_sync",
                       "before": before, "after": tombstone})
        elif op.kind == "create" and row:
            result = reject("ALREADY_EXISTS")
        elif op.kind == "update" and not row:
            result = reject("UNKNOWN_ENTITY")
        elif row and op.kind == "update" and isinstance(row, (Project, Transformer)) and op.base_version is None:
            result = {"operation_id": op.operation_id, "status": "conflict", "current": dump(row),
                      "message": "base_version is required for asset updates"}
        elif row and op.base_version is not None and row.version != op.base_version:
            result = {"operation_id": op.operation_id, "status": "conflict", "current": dump(row)}

        asset_update = op.kind == "update" and isinstance(row, (Project, Transformer))
        record_data = op.data.get("record", op.data.get("payload"))
        if asset_update and ("record" in op.data or "payload" in op.data):
            # An explicit null is a no-op, just like an omitted payload.
            record_data = {} if record_data is None else record_data
        elif record_data is None:
            envelope_keys = {"operation_id", "device_id", "entity_type", "entity_id", "kind",
                             "base_version", "status", "project_id", "projectId",
                             "transformer_id", "transformerId", "id", "entityId", "version",
                             "serverVersion", "createdAt", "updatedAt", "deletedAt", "created_at",
                             "updated_at", "deleted_at", "tenant_id", "created_by", "record_type"}
            if asset_update:
                envelope_keys.update({"name", "tag", "override_confirmations", "override_reason"})
                envelope_keys.add("title" if isinstance(row, Project) else "tagNumber")
            record_data = {k: v for k, v in op.data.items() if k not in envelope_keys}
        payload = {**((row.payload or {}) if row else {}), **record_data} if isinstance(record_data, dict) else record_data
        if result is None and not isinstance(payload, dict):
            result = reject("INVALID_PAYLOAD")

        project_id = op.data.get("project_id", op.data.get("projectId", getattr(row, "project_id", None)))
        transformer_id = op.data.get("transformer_id", op.data.get("transformerId", getattr(row, "transformer_id", None)))
        if result is None and op.entity_type in ALLOWED_TYPES:
            if row is None:
                project_id, transformer_id = access.inherit_links(db, ident, op.entity_type, payload, project_id, transformer_id)
            denied = access.denied_target(db, ident, project_id, transformer_id, payload, row)
            if denied:
                result = reject(f"{denied}_NOT_FOUND")
        if result is None and not asset_update and op.entity_type in {"transformer", *ALLOWED_TYPES} and project_id:
            project = db.scalar(select(Project).where(Project.id == project_id, Project.tenant_id == tenant_id, Project.deleted_at.is_(None)))
            if not project:
                result = reject("PROJECT_NOT_FOUND")
        if result is None and op.entity_type in ALLOWED_TYPES and transformer_id:
            transformer = db.scalar(select(Transformer).where(Transformer.id == transformer_id, Transformer.tenant_id == tenant_id, Transformer.deleted_at.is_(None)))
            if not transformer:
                result = reject("TRANSFORMER_NOT_FOUND")
            elif project_id and transformer.project_id and transformer.project_id != project_id:
                result = reject("PROJECT_TRANSFORMER_MISMATCH")
            elif transformer.validation_status != "ACCEPTED" and needs_release_gate(op.entity_type, op.data.get("status", getattr(row, "status", "DRAFT"))):
                result = reject("RELEASE_GATE_BLOCKED")
        if result is None and op.entity_type in RELEASE_REQUIRES_TRANSFORMER and not transformer_id and needs_release_gate(op.entity_type, op.data.get("status", getattr(row, "status", "DRAFT"))):
            result = reject("TRANSFORMER_REQUIRED")

        scope_changed = isinstance(row, Record) and (project_id != row.project_id or transformer_id != row.transformer_id)
        if result is None and row and not asset_update and isinstance(payload, dict) and attachments.references_deleted_file(
                db, tenant_id, op.entity_type, row.id, payload):
            result = reject("ATTACHMENT_DELETED")
        if result is None and op.entity_type in ALLOWED_TYPES:
            if "status" in op.data:
                op.data = {**op.data, "status": canonical_status(op.entity_type, op.data["status"])}
            status = str(op.data.get("status", getattr(row, "status", "DRAFT")))
            if row is not None and not can_update_record(row, ident, status, payload, scope_changed):
                result = reject("NOT_OWNER")
        if result is None and op.entity_type in ALLOWED_TYPES:
            status = str(op.data.get("status", getattr(row, "status", "DRAFT")))
            try:
                validate_payload(op.entity_type, payload)
            except ValueError as exc:
                result = {"operation_id": op.operation_id, "status": "rejected",
                          "error": {"code": "INVALID_RECORD", "details": {"schema": str(exc)}}}
        if result is None and op.entity_type in ALLOWED_TYPES:
            status = str(op.data.get("status", getattr(row, "status", "DRAFT")))
            errors = validate_record(op.entity_type, payload, status, creating=row is None,
                                     creator_id=getattr(row, "created_by", None), actor_id=ident["user"].id,
                                     previous_status=getattr(row, "status", None),
                                     previous_payload=dict(row.payload or {}) if row else None,
                                     scope_changed=scope_changed,
                                     **(approval_context(db, ident, row, status) if row else {"actor_roles": actor_roles(ident)}))
            if errors:
                result = {"operation_id": op.operation_id, "status": "rejected", "error": {"code": "INVALID_RECORD", "details": errors}}

        guard = None
        if result is None and op.entity_type in {"project", "transformer"} and not asset_update:
            candidate = {**((row.payload or {}) if row else {}), **payload}
            findings = validate_project(candidate) if op.entity_type == "project" else validate_transformer(candidate)
            try:
                confirmations = int(op.data.get("override_confirmations", 0) or 0)
            except (TypeError, ValueError):
                confirmations = -1
            if confirmations < 0 or confirmations > 2:
                result = reject("INVALID_OVERRIDE")
            else:
                guard = decision(findings, confirmations, op.data.get("override_reason"), ident["membership"].role == "ADMIN")
            if guard and not guard["allowed"]:
                result = {"operation_id": op.operation_id, "status": "rejected", "error": {"code": "ENGINEERING_DATA_REJECTED" if guard["errors"] else "ENGINEERING_REVIEW_REQUIRED", "details": guard}}

        if result is None:
            savepoint = db.begin_nested()
            try:
                if asset_update:
                    changes = {"payload": record_data, "base_version": op.base_version}
                    changes.update({key: op.data[key] for key in ("status", "name", "tag",
                                    "override_confirmations", "override_reason") if key in op.data})
                    # Older browser snapshots can retain a stale name/tag beside the edited title/tagNumber.
                    if isinstance(row, Project) and op.data.get("title") is not None:
                        changes["name"] = op.data["title"]
                    if isinstance(row, Transformer):
                        if op.data.get("tagNumber") is not None:
                            changes["tag"] = op.data["tagNumber"]
                        if "project_id" in op.data or "projectId" in op.data:
                            changes["project_id"] = project_id
                    data = update_asset(db, ident, row, changes, source="sync")
                    result = {"operation_id": op.operation_id, "status": "accepted",
                              "server_version": row.version, "data": data}
                else:
                    old_override = (row.payload or {}).get("resultOverride") if isinstance(row, Record) else None
                    old_status = row.status if isinstance(row, Record) else None
                    if row is None:
                        if model is Project:
                            row = Project(id=op.entity_id, tenant_id=tenant_id, name=op.data.get("title") or op.data.get("name") or "Unnamed project", created_by=ident["user"].id)
                        elif model is Transformer:
                            row = Transformer(id=op.entity_id, tenant_id=tenant_id, tag=op.data.get("tag") or op.data.get("tagNumber") or op.entity_id, created_by=ident["user"].id)
                        else:
                            row = Record(id=op.entity_id, tenant_id=tenant_id, record_type=op.entity_type, created_by=ident["user"].id)
                        db.add(row)
                    for key in ("status", "name", "tag"):
                        if op.data.get(key) is not None and hasattr(row, key):
                            setattr(row, key, op.data[key])
                    if isinstance(row, Project) and op.data.get("title") is not None:
                        row.name = op.data["title"]
                    if isinstance(row, Transformer) and op.data.get("tagNumber") is not None:
                        row.tag = op.data["tagNumber"]
                    if hasattr(row, "project_id"):
                        row.project_id = project_id
                    if isinstance(row, Record):
                        row.transformer_id = transformer_id
                    row.payload = payload
                    if guard:
                        persist_validation(row, guard)
                    row.version = 1 if op.kind == "create" else row.version + 1
                    db.flush()
                    result = {"operation_id": op.operation_id, "status": "accepted", "server_version": row.version, "data": dump(row)}
                    db.add(ChangeLog(tenant_id=tenant_id, entity_type=op.entity_type, entity_id=row.id, kind=op.kind, version=row.version, payload=dump(row), actor_id=ident["user"].id))
                    audit(db, ident, "sync.accept", op.entity_type, row.id)
                    if old_status is not None:
                        audit_transition(db, ident, row, old_status)
                    if isinstance(row, Record) and row.record_type == "vacuumLogs" and payload.get("resultOverride") != old_override:
                        audit(db, ident, "vacuum.result_override", op.entity_type, row.id,
                              {"override": payload["resultOverride"], "derived_result": payload.get("leakRatePass"),
                               "measurement": payload.get("vacuumLeakRate"), "version": row.version})
                savepoint.commit()
            except HTTPException as exc:
                savepoint.rollback()
                detail = exc.detail
                result = reject(detail["code"])
                if detail.get("details"):
                    result["error"]["details"] = detail["details"]
            except IntegrityError:
                savepoint.rollback()
                if asset_update and op.entity_type == "transformer" and changes.get("tag") and db.scalar(
                        select(Transformer.id).where(Transformer.tenant_id == tenant_id,
                        Transformer.tag == changes["tag"], Transformer.id != op.entity_id)):
                    result = reject("DUPLICATE_TAG")
                else:
                    result = reject("ID_CONFLICT")
        claim.result = {**result, "_request_hash": request_hash}
        db.flush()  # a repeat later in the same batch must find this answer
        out.append(result)
    db.commit()
    return {"results": out}
@app.get("/api/v1/sync/pull")
def sync_pull(cursor: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=100),
              ident=Depends(auth), db: DBSession = Depends(get_db)):
    return access.pull_page(db, ident, cursor, limit, dump)

@app.get("/api/v1/audit")
def audit_events(offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=100), ident=Depends(role("ADMIN", "SERVICE_MANAGER", "PLANT_HEAD")), db: DBSession = Depends(get_db)):
    rows = db.scalars(select(AuditEvent).where(AuditEvent.tenant_id == ident["tenant"].id).order_by(AuditEvent.created_at.desc(), AuditEvent.id).offset(offset).limit(limit + 1)).all()
    return {"items": [access.audit_view(ident, dump(x)) for x in rows[:limit]], "next_cursor": str(offset + limit) if len(rows) > limit else None}

from .attachment_routes import router as attachment_router

app.include_router(attachment_router)
