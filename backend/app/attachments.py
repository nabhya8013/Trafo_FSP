"""Private attachment storage: who may attach or read a file, and how it is kept on disk.

A browser replaces each embedded file in a record with the marker
``tfsp-attachment:sha256:<hash>``, pushes the record, then uploads the file here.
"""
import os
import logging
import tempfile
from hashlib import sha256
from pathlib import Path
from time import sleep
from uuid import uuid4

from fastapi import HTTPException, Request
from fastapi.responses import FileResponse
from sqlalchemy import select

from . import access
from .config import get_settings
from .models import Attachment, AuditEvent, Project, Record, Transformer, uid
from .approval_rules import is_locked
from .policy import PROJECT_WRITE_ROLES, TRANSFORMER_WRITE_ROLES, can_write_type, has_role
from .record_registry import RECORD_TYPES
from .office_files import valid_office
from .file_scanner import scan_file

settings = get_settings()
logger = logging.getLogger(__name__)

MARKER_PREFIX = "tfsp-attachment:sha256:"
# Room for multipart boundaries and part headers around one file.
MULTIPART_OVERHEAD = 64 * 1024
OWNER_MODELS = {"project": Project, "transformer": Transformer, **{name: Record for name in RECORD_TYPES}}
OWNER_TYPES_BY_LOWERCASE = {name.lower(): name for name in OWNER_MODELS}
FILE_EXTENSIONS = {
    "application/pdf": {".pdf"}, "image/png": {".png"}, "image/jpeg": {".jpg", ".jpeg"},
    "image/webp": {".webp"}, "text/plain": {".txt"},
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {".docx"},
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {".xlsx"},
}


def _fail(status: int, code: str, message: str):
    raise HTTPException(status, {"code": code, "message": message, "details": {}, "request_id": str(uuid4())})


# Ownership and permission

def resolve_owner_type(owner_type: str) -> str:
    """Return the registered spelling; any letter case is accepted, as before."""
    name = owner_type if owner_type in OWNER_MODELS else OWNER_TYPES_BY_LOWERCASE.get(owner_type.lower())
    if not name:
        _fail(422, "UNKNOWN_OWNER_TYPE", "Attachment owner type is not registered")
    return name


def find_owner(db, ident, owner_type: str, owner_id: str, lock: bool = False):
    """Load a live owner in the caller's tenant, or None."""
    model = OWNER_MODELS[owner_type]
    query = select(model).where(model.id == owner_id, model.tenant_id == ident["tenant"].id, model.deleted_at.is_(None))
    if model is Record:
        query = query.where(Record.record_type == owner_type)
    return db.scalar(query.with_for_update() if lock else query)


def can_read_attachments(db, ident, owner_type: str, owner) -> bool:
    """Whether the caller may see files of this (live, same-tenant) owner."""
    return access.can_read_owner(db, ident, owner_type, owner)


def references_file(value, digest: str) -> bool:
    if isinstance(value, dict):
        return any(references_file(item, digest) for item in value.values())
    if isinstance(value, list):
        return any(references_file(item, digest) for item in value)
    return value == MARKER_PREFIX + digest


def require_write(ident, owner_type: str, owner, digest: str):
    """Allow a file the owner already references, else only its creator or an admin while unlocked.

    The reference exists only because an accepted change put it there, so it also
    covers reviewers and the upload that follows an approval.
    """
    membership = ident["membership"]
    if owner_type == "project":
        allowed = has_role(membership.role, membership.extra_roles, set(PROJECT_WRITE_ROLES))
    elif owner_type == "transformer":
        allowed = has_role(membership.role, membership.extra_roles, set(TRANSFORMER_WRITE_ROLES))
    else:
        allowed = can_write_type(membership.role, membership.extra_roles, owner_type)
    if not allowed:
        _fail(403, "FORBIDDEN", "Insufficient permission")
    if references_file(owner.payload or {}, digest):
        return
    if owner.created_by != ident["user"].id and membership.role != "ADMIN":
        _fail(403, "NOT_OWNER", "Only the owner or an administrator can attach a file the record does not reference")
    if isinstance(owner, Record) and is_locked(owner.record_type, owner.status):
        _fail(423, "RECORD_LOCKED", "An approved record accepts only files it already references")


# File checks and storage

def valid_attachment_signature(data: bytes, mime_type: str) -> bool:
    mime = mime_type.lower()
    if mime == "application/pdf":
        return data.startswith(b"%PDF-")
    if mime == "image/png":
        return data.startswith(b"\x89PNG\r\n\x1a\n")
    if mime == "image/jpeg":
        return data.startswith(b"\xff\xd8\xff")
    if mime == "image/webp":
        return data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    if mime == "text/plain":
        try:
            data.decode("utf-8")
        except UnicodeDecodeError:
            return False
        return b"\x00" not in data
    office_part = {
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "word/document.xml",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xl/workbook.xml",
    }.get(mime)
    if office_part:
        return valid_office(data, office_part)
    return False


def clean_filename(filename: str) -> str:
    if (not filename or filename in {".", ".."} or len(filename) > 255
            or any(c in "/\\:" or not c.isprintable() for c in filename)):
        _fail(422, "INVALID_FILENAME", "Filename must be a plain printable name")
    return filename


def audit_file(db, ident, action, row):
    db.add(AuditEvent(tenant_id=ident["tenant"].id, actor_id=ident["user"].id,
                      action=f"attachment.{action}", entity_type="attachment", entity_id=row.id,
                      details={"owner_type": row.owner_type, "owner_id": row.owner_id, "sha256": row.sha256},
                      request_id=str(uuid4())))


def stored_path(row: Attachment) -> Path:
    root = Path(settings.upload_dir).resolve()
    # Object keys are generated by the server and contain no user filenames.
    if row.object_key != f"{row.tenant_id}/{row.id}/content":
        _fail(404, "ATTACHMENT_NOT_FOUND", "Attachment not found")
    path = Path(os.path.normpath(root / row.object_key))
    if not path.is_relative_to(root):
        _fail(404, "ATTACHMENT_NOT_FOUND", "Attachment not found")
    return path


def is_available(row: Attachment) -> bool:
    """The database can outlive the disk, so COMPLETE alone is not enough."""
    return row.state == "COMPLETE" and stored_path(row).is_file()


def write_atomically(path: Path, data: bytes):
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=path.parent, prefix=".upload-")
    try:
        with os.fdopen(handle, "wb") as target:
            target.write(data)
            target.flush()
            os.fsync(target.fileno())
        for attempt in range(6):
            try:
                if path.is_file() and path.read_bytes() == data:
                    return
                os.replace(temporary, path)
                return
            except PermissionError:
                # Windows can briefly deny both reads and replacements during duplicate uploads.
                if attempt == 5:
                    raise
                sleep(0.01 * (attempt + 1))
    finally:
        Path(temporary).unlink(missing_ok=True)


# Route bodies

def init_attachment(db, ident, owner_type: str, owner_id: str, filename: str, mime_type: str, size: int, digest: str):
    mime_type, digest = mime_type.lower(), digest.lower()
    if size < 0 or size > settings.max_attachment_bytes:
        _fail(422, "FILE_TOO_LARGE", "Attachment exceeds configured limit")
    if mime_type not in settings.allowed_mime_types:
        _fail(422, "UNSUPPORTED_FILE_TYPE", "Attachment type is not allowed")
    filename = clean_filename(filename)
    if Path(filename).suffix.lower() not in FILE_EXTENSIONS.get(mime_type, set()):
        _fail(422, "INVALID_EXTENSION", "Filename extension does not match the declared type")
    if len(digest) != 64 or any(c not in "0123456789abcdef" for c in digest):
        _fail(422, "INVALID_HASH", "SHA-256 must be a 64-character hexadecimal value")
    owner_type = resolve_owner_type(owner_type)
    # The lock makes simultaneous retries for one owner reuse a single row.
    owner = find_owner(db, ident, owner_type, owner_id, lock=True)
    if not owner or not can_read_attachments(db, ident, owner_type, owner):
        _fail(404, "OWNER_NOT_FOUND", "Attachment owner is outside scope")
    require_write(ident, owner_type, owner, digest)
    existing = db.scalars(select(Attachment).where(
        Attachment.tenant_id == ident["tenant"].id, Attachment.owner_type == owner_type,
        Attachment.owner_id == owner_id, Attachment.sha256 == digest,
        Attachment.state != "DELETED",
    ).order_by(Attachment.created_at, Attachment.id)).all()
    if any(item.mime_type != mime_type or item.bytes != size for item in existing):
        _fail(409, "ATTACHMENT_METADATA_CONFLICT", "The same file hash has different type or size metadata")
    row = next((item for item in existing if is_available(item)), None)
    if row is None:
        if existing:
            row = existing[0]
        else:
            aid = uid()
            # The client's filename is metadata only and never part of the path.
            row = Attachment(id=aid, tenant_id=ident["tenant"].id, owner_type=owner_type, owner_id=owner_id,
                             object_key=f"{ident['tenant'].id}/{aid}/content", sha256=digest)
            db.add(row)
        row.state, row.filename, row.mime_type, row.bytes = "PENDING", filename, mime_type, size
    db.commit()
    return {"id": row.id, "upload_url": f"/api/v1/attachments/{row.id}/upload", "state": row.state}


async def read_upload(request: Request) -> tuple[bytes, str]:
    """Return the ``file`` part, counting bytes as they arrive.

    Content-Length is optional and untrusted, so the stream itself is limited.
    """
    limit = settings.max_attachment_bytes + MULTIPART_OVERHEAD
    received = 0

    async def limited_receive():
        nonlocal received
        message = await request.receive()
        received += len(message.get("body", b""))
        if received > limit:
            _fail(422, "FILE_TOO_LARGE", "Attachment exceeds configured limit")
        return message

    async with Request(request.scope, limited_receive).form(max_files=1, max_fields=10) as form:
        file = form.get("file")
        if not hasattr(file, "read"):
            _fail(422, "FILE_REQUIRED", "A multipart file field is required")
        return await file.read(), (file.content_type or "").split(";")[0].strip().lower()


def store_upload(db, ident, attachment_id: str, data: bytes, content_type: str):
    row, owner = lock_attachment_owner(db, ident, attachment_id)
    if not owner or row.state == "DELETED" or not can_read_attachments(db, ident, row.owner_type, owner):
        _fail(404, "ATTACHMENT_NOT_FOUND", "Attachment not found")
    require_write(ident, row.owner_type, owner, row.sha256.lower())
    if content_type != row.mime_type:
        _fail(422, "MIME_MISMATCH", "Upload type does not match initialization")
    if len(data) > settings.max_attachment_bytes:
        _fail(422, "FILE_TOO_LARGE", "Attachment exceeds configured limit")
    if not valid_attachment_signature(data, row.mime_type):
        _fail(422, "FILE_SIGNATURE_MISMATCH", "File contents do not match the declared type")
    if sha256(data).hexdigest() != row.sha256.lower():
        _fail(422, "HASH_MISMATCH", "SHA-256 does not match initialization")
    if len(data) != row.bytes:
        _fail(422, "SIZE_MISMATCH", "Upload size does not match initialization")
    if not is_available(row):
        scan = scan_file(data, settings)
        if scan == "infected":
            _fail(422, "MALWARE_DETECTED", "Attachment failed the malware scan")
        if scan == "unavailable":
            _fail(503, "SCAN_UNAVAILABLE", "Attachment scanning is temporarily unavailable")
        write_atomically(stored_path(row), data)
        row.state, row.bytes = "COMPLETE", len(data)
        audit_file(db, ident, "upload", row)
    db.commit()
    return {"id": row.id, "state": row.state}


def list_attachments(db, ident, owner_type: str, owner_id: str):
    owner_type = resolve_owner_type(owner_type)
    owner = find_owner(db, ident, owner_type, owner_id)
    if not owner or not can_read_attachments(db, ident, owner_type, owner):
        _fail(404, "OWNER_NOT_FOUND", "Attachment owner is outside scope")
    rows = db.scalars(select(Attachment).where(
        Attachment.tenant_id == ident["tenant"].id, Attachment.owner_type == owner_type,
        Attachment.owner_id == owner_id,
        Attachment.state != "DELETED",
    ).order_by(Attachment.created_at, Attachment.id)).all()
    return {"items": [{"id": row.id, "sha256": row.sha256.lower(), "mime_type": row.mime_type, "bytes": row.bytes,
                       "filename": row.filename, "available": is_available(row)} for row in rows]}


def download_attachment(db, ident, attachment_id: str) -> FileResponse:
    row = db.scalar(select(Attachment).where(Attachment.id == attachment_id, Attachment.tenant_id == ident["tenant"].id))
    owner = find_owner(db, ident, row.owner_type, row.owner_id) if row and row.owner_type in OWNER_MODELS else None
    if not owner or not can_read_attachments(db, ident, row.owner_type, owner) or not is_available(row):
        _fail(404, "ATTACHMENT_NOT_FOUND", "Attachment not found")
    audit_file(db, ident, "download", row)
    db.commit()
    return FileResponse(stored_path(row), media_type=row.mime_type, filename=row.filename,
                        content_disposition_type="attachment",
                        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"})


def delete_attachment(db, ident, attachment_id: str):
    row, owner = lock_attachment_owner(db, ident, attachment_id)
    if not owner or not can_read_attachments(db, ident, row.owner_type, owner):
        _fail(404, "ATTACHMENT_NOT_FOUND", "Attachment not found")
    require_write(ident, row.owner_type, owner, row.sha256)
    if references_file(owner.payload or {}, row.sha256):
        _fail(409, "ATTACHMENT_REFERENCED", "Remove the file reference from the record first")
    if row.state != "DELETED":
        row.state = "DELETED"
        audit_file(db, ident, "delete", row)
        db.commit()
    # Deleted keys are never reused. Retry cleanup on repeated deletion if storage was unavailable.
    try:
        stored_path(row).unlink(missing_ok=True)
    except OSError:
        logger.warning("Could not remove deleted attachment %s", row.id)
    return {"id": row.id, "state": "DELETED"}


def lock_attachment_owner(db, ident, attachment_id):
    # Mutations lock the owner before the attachment, as initialization and record updates do.
    query = select(Attachment).where(Attachment.id == attachment_id, Attachment.tenant_id == ident["tenant"].id)
    row = db.scalar(query)
    if not row or row.owner_type not in OWNER_MODELS:
        return None, None
    owner = find_owner(db, ident, row.owner_type, row.owner_id, lock=True)
    row = db.scalar(query.with_for_update().execution_options(populate_existing=True))
    return row, owner


def references_deleted_file(db, tenant_id, owner_type, owner_id, payload):
    """Called while holding the owner lock, before accepting its new payload."""
    rows = db.scalars(select(Attachment).where(Attachment.tenant_id == tenant_id,
                      Attachment.owner_type == owner_type, Attachment.owner_id == owner_id)).all()
    active = {row.sha256 for row in rows if row.state != "DELETED"}
    return any(row.sha256 not in active and references_file(payload, row.sha256)
               for row in rows if row.state == "DELETED")
