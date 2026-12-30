from fastapi import APIRouter, Depends, Request
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session as DBSession

from . import attachments
from .db import get_db
from .request_auth import auth, write_auth


router = APIRouter()

@router.post("/api/v1/attachments/init")
def attachment_init(owner_type: str, owner_id: str, filename: str, mime_type: str, bytes: int, sha256_hex: str, ident=Depends(write_auth), db: DBSession=Depends(get_db)):
    return attachments.init_attachment(db, ident, owner_type, owner_id, filename, mime_type, bytes, sha256_hex)

@router.get("/api/v1/attachments")
def attachment_list(owner_type: str, owner_id: str, ident=Depends(auth), db: DBSession=Depends(get_db)):
    return attachments.list_attachments(db, ident, owner_type, owner_id)

# The body is read by hand: a File(...) parameter would be parsed, without a
# size limit, before the caller is authenticated.
@router.post("/api/v1/attachments/{attachment_id}/upload", openapi_extra={"requestBody": {"required": True, "content": {"multipart/form-data": {
    "schema": {"type": "object", "required": ["file"], "properties": {"file": {"type": "string", "format": "binary"}}}}}}})
async def attachment_upload(attachment_id: str, request: Request, ident=Depends(write_auth), db: DBSession=Depends(get_db)):
    data, content_type = await attachments.read_upload(request)
    return await run_in_threadpool(attachments.store_upload, db, ident, attachment_id, data, content_type)

@router.get("/api/v1/attachments/{attachment_id}/download")
def attachment_download(attachment_id: str, ident=Depends(auth), db: DBSession=Depends(get_db)):
    return attachments.download_attachment(db, ident, attachment_id)

@router.delete("/api/v1/attachments/{attachment_id}")
def attachment_delete(attachment_id: str, ident=Depends(write_auth), db: DBSession=Depends(get_db)):
    return attachments.delete_attachment(db, ident, attachment_id)
