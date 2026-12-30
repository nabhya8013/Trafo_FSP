"""Attachment ownership, idempotency, recovery and file safety on a temporary database."""
import asyncio
import shutil
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
from tempfile import mkdtemp
from types import SimpleNamespace

import pytest

TMP = Path(mkdtemp(prefix="tfsp-attachments-"))
import api_test_support  # noqa: E402,F401 (selects the temporary database)
from argon2 import PasswordHasher  # noqa: E402
from fastapi import HTTPException, Request  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import attachments  # noqa: E402
from app.db import SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Attachment, Record, Tenant, TenantMembership, User, uid  # noqa: E402

PNG = b"\x89PNG\r\n\x1a\n" + b"pixels"
PASSWORD = "TestPassword-123!"


def digest(data):
    return sha256(data).hexdigest()


def marker(data):
    return "tfsp-attachment:sha256:" + digest(data)


@pytest.fixture(scope="module")
def world():
    """Two tenants; one signed-in client per user."""
    attachments.settings.upload_dir = str(TMP / "files")
    password_hash = PasswordHasher().hash(PASSWORD)
    run = uid()[:8]
    people = {"creator": ("a", "FIELD_ENGINEER"), "reviewer": ("a", "QA_INSPECTOR"), "admin": ("a", "ADMIN"),
              "viewer": ("a", "VIEWER"), "customer": ("a", "CUSTOMER_REP"), "outsider": ("b", "ADMIN")}
    clients = {}
    with TestClient(app):
        with SessionLocal() as db:
            tenants = {key: Tenant(name=f"Tenant {key}") for key in "ab"}
            db.add_all(tenants.values())
            db.flush()
            ids = {}
            for name, (tenant, role) in people.items():
                user = User(email=f"{name}-{run}@example.com", display_name=name, password_hash=password_hash)
                db.add(user)
                db.flush()
                ids[name] = user.id
                db.add(TenantMembership(tenant_id=tenants[tenant].id, user_id=user.id, role=role))
            db.commit()
            tenant_id = tenants["a"].id
        for name in people:
            client = TestClient(app)
            login = client.post("/api/v1/auth/login", json={"email": f"{name}-{run}@example.com", "password": PASSWORD})
            assert login.status_code == 200, login.text
            client.headers["X-CSRF-Token"] = login.json()["csrf_token"]
            clients[name] = client

        def record(payload=None, record_type="vacuumLogs", status="DRAFT", by="creator"):
            with SessionLocal() as db:
                row = Record(tenant_id=tenant_id, record_type=record_type, status=status, payload=payload or {},
                             created_by=ids[by])
                db.add(row)
                db.commit()
                return row.id

        yield SimpleNamespace(record=record, **clients)
    engine.dispose()
    shutil.rmtree(TMP, ignore_errors=True)


def init(client, owner_id, data=PNG, owner_type="vacuumLogs", mime="image/png", filename="photo.png", **extra):
    return client.post("/api/v1/attachments/init", params={
        "owner_type": owner_type, "owner_id": owner_id, "filename": filename, "mime_type": mime,
        "bytes": len(data), "sha256_hex": digest(data), **extra})


def send(client, attachment_id, data=PNG, mime="image/png"):
    return client.post(f"/api/v1/attachments/{attachment_id}/upload", files={"file": ("photo.png", data, mime)})


def attach(client, owner_id, data=PNG, **kwargs):
    started = init(client, owner_id, data, **kwargs)
    assert started.status_code == 200, started.text
    done = send(client, started.json()["id"], data, kwargs.get("mime", "image/png"))
    assert done.status_code == 200 and done.json()["state"] == "COMPLETE", done.text
    return started.json()["id"]


def listing(client, owner_id, owner_type="vacuumLogs"):
    return client.get("/api/v1/attachments", params={"owner_type": owner_type, "owner_id": owner_id})


def code(response):
    return response.json()["detail"]["code"]


def stored_file(attachment_id):
    with SessionLocal() as db:
        return attachments.stored_path(db.get(Attachment, attachment_id))


def test_camel_case_owner_round_trip(world):
    owner = world.record()
    attachment_id = attach(world.creator, owner)
    assert listing(world.reviewer, owner).json()["items"] == [
        {"id": attachment_id, "sha256": digest(PNG), "mime_type": "image/png", "bytes": len(PNG),
         "filename": "photo.png", "available": True}]
    download = world.reviewer.get(f"/api/v1/attachments/{attachment_id}/download")
    assert download.content == PNG and download.headers["content-type"] == "image/png"
    assert download.headers["x-content-type-options"] == "nosniff"
    assert download.headers["content-disposition"].startswith("attachment")


def test_any_letter_case_of_the_owner_type_is_one_owner(world):
    owner = world.record()
    first = init(world.creator, owner).json()["id"]
    assert init(world.creator, owner, owner_type="vacuumlogs").json()["id"] == first
    project = world.admin.post("/api/v1/projects", json={"name": "Case"}).json()["id"]
    assert init(world.admin, project, owner_type="PROJECT").status_code == 200
    assert code(init(world.creator, owner, owner_type="unknown")) == "UNKNOWN_OWNER_TYPE"
    assert code(init(world.creator, owner, owner_type="pdTests")) == "OWNER_NOT_FOUND"


def test_no_new_files_once_the_record_is_locked(world):
    for record_type, status in (("riskAssessments", "ACTIVE"), ("workOrders", "CLOSED"), ("vacuumLogs", "COMPLETED"),
                                ("vacuumLogs", "approved ")):
        owner = world.record(record_type=record_type, status=status)
        for client in (world.creator, world.admin):
            assert code(init(client, owner, owner_type=record_type)) == "RECORD_LOCKED"
        proved = world.record({"photo": marker(PNG)}, record_type=record_type, status=status)
        attach(world.creator, proved, owner_type=record_type)
    attach(world.creator, world.record(record_type="workOrders", status="IN_PROGRESS"), owner_type="workOrders")


def test_customer_cannot_probe_records_of_another_transformer(world):
    hidden = world.record({"photo": marker(PNG)}, record_type="complaints")
    for owner in (hidden, uid()):
        assert init(world.customer, owner, owner_type="complaints").status_code == 404
        assert code(init(world.customer, owner, owner_type="complaints")) == "OWNER_NOT_FOUND"
    pending = init(world.creator, hidden, owner_type="complaints").json()["id"]
    assert code(send(world.customer, pending)) == code(send(world.customer, uid())) == "ATTACHMENT_NOT_FOUND"


def test_init_is_idempotent(world):
    owner = world.record()
    first = init(world.creator, owner).json()
    assert first["state"] == "PENDING"
    assert init(world.creator, owner).json() == first
    attach(world.creator, owner)
    again = init(world.creator, owner, sha256_hex=digest(PNG).upper()).json()
    assert again["id"] == first["id"] and again["state"] == "COMPLETE"
    assert send(world.creator, first["id"]).json()["state"] == "COMPLETE"
    assert len(listing(world.creator, owner).json()["items"]) == 1
    # The same bytes on another record are a separate attachment.
    assert init(world.creator, world.record()).json()["id"] != first["id"]


def test_file_lost_from_disk_is_uploaded_again(world):
    owner = world.record()
    attachment_id = attach(world.creator, owner)
    shutil.rmtree(attachments.settings.upload_dir)
    assert listing(world.creator, owner).json()["items"][0]["available"] is False
    assert world.creator.get(f"/api/v1/attachments/{attachment_id}/download").status_code == 404
    assert init(world.creator, owner).json() == {
        "id": attachment_id, "upload_url": f"/api/v1/attachments/{attachment_id}/upload", "state": "PENDING"}
    attach(world.creator, owner)
    assert world.creator.get(f"/api/v1/attachments/{attachment_id}/download").content == PNG


def test_reviewer_may_attach_only_what_the_record_references(world):
    owner = world.record({"signatures": [{"image": marker(PNG)}]})
    attach(world.reviewer, owner)
    other = b"\x89PNG\r\n\x1a\nother"
    assert code(init(world.reviewer, owner, other)) == "NOT_OWNER"
    attach(world.creator, owner, other)
    attach(world.admin, owner, other + b"2")
    assert init(world.viewer, owner).status_code == 403


def test_approved_record_accepts_only_referenced_files(world):
    owner = world.record({"photo": marker(PNG)}, record_type="documents", status="APPROVED")
    attach(world.creator, owner, owner_type="documents")
    for client in (world.creator, world.admin):
        refused = init(client, owner, PNG + b"x", owner_type="documents")
        assert refused.status_code == 423 and code(refused) == "RECORD_LOCKED"


def test_upload_rechecks_permission(world):
    owner = world.record({"photo": marker(PNG)})
    attachment_id = init(world.reviewer, owner).json()["id"]
    with SessionLocal() as db:
        db.get(Record, owner).payload = {}
        db.commit()
    assert code(send(world.reviewer, attachment_id)) == "NOT_OWNER"
    assert send(world.viewer, attachment_id).status_code == 403


def test_other_tenants_see_nothing(world):
    owner = world.record({"photo": marker(PNG)})
    attachment_id = attach(world.creator, owner)
    assert init(world.outsider, owner).status_code == 404
    assert send(world.outsider, attachment_id).status_code == 404
    assert listing(world.outsider, owner).status_code == 404
    assert world.outsider.get(f"/api/v1/attachments/{attachment_id}/download").status_code == 404


def test_read_follows_the_owner(world, monkeypatch):
    owner = world.record()
    attachment_id = attach(world.creator, owner)
    with monkeypatch.context() as patch:
        patch.setattr(attachments, "can_read_attachments", lambda *args: False)
        assert listing(world.creator, owner).status_code == 404
        assert world.creator.get(f"/api/v1/attachments/{attachment_id}/download").status_code == 404
    assert world.creator.request("DELETE", f"/api/v1/records/vacuumLogs/{owner}", json={}).status_code == 200
    assert listing(world.creator, owner).status_code == 404
    assert world.creator.get(f"/api/v1/attachments/{attachment_id}/download").status_code == 404


def test_bad_content_is_refused(world):
    owner = world.record()
    limit = attachments.settings.max_attachment_bytes
    for mime in ("image/svg+xml", "text/html", "application/octet-stream"):
        assert code(init(world.creator, owner, mime=mime)) == "UNSUPPORTED_FILE_TYPE"
    assert code(init(world.creator, owner, bytes=limit + 1)) == "FILE_TOO_LARGE"
    assert code(init(world.creator, owner, sha256_hex="z" * 64)) == "INVALID_HASH"
    attachment_id = init(world.creator, owner).json()["id"]
    assert code(send(world.creator, attachment_id, b"<html>")) == "FILE_SIGNATURE_MISMATCH"
    assert code(send(world.creator, attachment_id, PNG + b"tampered")) == "HASH_MISMATCH"
    assert code(world.creator.post(f"/api/v1/attachments/{attachment_id}/upload")) == "FILE_REQUIRED"
    assert not stored_file(attachment_id).exists()
    assert listing(world.creator, owner).json()["items"][0]["available"] is False


def test_webp_is_checked_by_content(world):
    webp = b"RIFF\x10\x00\x00\x00WEBPVP8 data"
    attach(world.creator, world.record(), webp, mime="image/webp", filename="photo.webp")
    fake = b"RIFF\x10\x00\x00\x00WAVEfmt data"
    attachment_id = init(world.creator, world.record(), fake, mime="image/webp", filename="photo.webp").json()["id"]
    assert code(send(world.creator, attachment_id, fake, "image/webp")) == "FILE_SIGNATURE_MISMATCH"


def test_streamed_body_without_a_length_is_cut_off():
    head = (b'--cut\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\n'
            b"Content-Type: image/png\r\n\r\n")
    received = 0

    async def endless():
        nonlocal received
        body = b"\0" * 65536 if received else head
        received += len(body)
        assert received < 2 * attachments.settings.max_attachment_bytes, "the stream was not limited"
        return {"type": "http.request", "body": body, "more_body": True}

    scope = {"type": "http", "method": "POST", "path": "/", "query_string": b"",
             "headers": [(b"content-type", b"multipart/form-data; boundary=cut")]}
    with pytest.raises(HTTPException) as refused:
        asyncio.run(attachments.read_upload(Request(scope, endless)))
    assert refused.value.detail["code"] == "FILE_TOO_LARGE"


def test_simultaneous_duplicate_uploads_are_harmless(world):
    owner = world.record()
    attachment_id = init(world.creator, owner).json()["id"]
    with ThreadPoolExecutor(6) as pool:
        results = list(pool.map(lambda _: send(world.creator, attachment_id), range(12)))
    assert [item.text for item in results if item.status_code != 200] == []
    assert world.creator.get(f"/api/v1/attachments/{attachment_id}/download").content == PNG
    assert len(list(stored_file(attachment_id).parent.iterdir())) == 1


@pytest.mark.parametrize("failure", ["read", "replace"])
def test_atomic_write_retries_transient_file_sharing_errors(tmp_path, monkeypatch, failure):
    path = tmp_path / "content"
    data = b"verified content"
    if failure == "read":
        path.write_bytes(data)
    original_read, original_replace = Path.read_bytes, attachments.os.replace
    calls = 0

    def read(target):
        nonlocal calls
        if failure == "read" and target == path:
            calls += 1
            if calls == 1:
                raise PermissionError("file temporarily in use")
        return original_read(target)

    def replace(source, target):
        nonlocal calls
        if failure == "replace":
            calls += 1
            if calls == 1:
                raise PermissionError("file temporarily in use")
        return original_replace(source, target)

    monkeypatch.setattr(Path, "read_bytes", read)
    monkeypatch.setattr(attachments.os, "replace", replace)
    monkeypatch.setattr(attachments, "sleep", lambda _: None)
    attachments.write_atomically(path, data)
    assert calls == 2 and path.read_bytes() == data
    assert list(tmp_path.iterdir()) == [path]


def test_filename_cannot_leave_the_upload_folder(world):
    root = Path(attachments.settings.upload_dir).resolve()
    for filename in ("..", "../../evil.png", "..\\..\\evil.png", "a\r\nb.png"):
        owner = world.record()
        assert code(init(world.creator, owner, filename=filename)) == "INVALID_FILENAME"
    assert code(init(world.creator, world.record(), filename="photo.pdf")) == "INVALID_EXTENSION"
    path = stored_file(attach(world.creator, world.record()))
    assert path.is_relative_to(root) and path.read_bytes() == PNG


def test_mime_audit_and_safe_delete(world):
    from app.models import AuditEvent
    from sqlalchemy import select

    owner = world.record()
    aid = init(world.creator, owner).json()["id"]
    assert code(send(world.creator, aid, mime="image/jpeg")) == "MIME_MISMATCH"
    assert send(world.creator, aid).status_code == 200
    url = f"/api/v1/attachments/{aid}"
    assert world.outsider.delete(url).status_code == 404
    assert world.viewer.delete(url).status_code == 403
    assert world.creator.get(url + "/download").status_code == 200
    assert world.creator.delete(url).json()["state"] == "DELETED"
    assert world.creator.delete(url).status_code == 200
    assert world.creator.get(url + "/download").status_code == 404
    assert send(world.creator, aid).status_code == 404
    assert listing(world.creator, owner).json()["items"] == []
    with SessionLocal() as db:
        actions = db.scalars(select(AuditEvent.action).where(AuditEvent.entity_id == aid)).all()
        assert sorted(actions) == ["attachment.delete", "attachment.download", "attachment.upload"]
    referenced = attach(world.creator, world.record({"photo": marker(PNG)}))
    assert code(world.creator.delete(f"/api/v1/attachments/{referenced}")) == "ATTACHMENT_REFERENCED"


def test_real_office_files_upload_and_download(world):
    sources = Path(__file__).resolve().parents[1] / "requirements" / "sources"
    cases = [
        ("system-analysis.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        ("gap-register.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    ]
    for name, mime in cases:
        data = (sources / name).read_bytes()
        aid = attach(world.creator, world.record(), data, mime=mime, filename=name)
        response = world.creator.get(f"/api/v1/attachments/{aid}/download")
        assert response.status_code == 200 and response.content == data
        assert not attachments.valid_attachment_signature(b"PKinvalid", mime)


def test_supplied_source_documents_round_trip(world):
    sources = Path(__file__).resolve().parents[1] / "requirements" / "sources"
    for name, mime in [
        ("gap-register.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
        ("system-analysis.pdf", "application/pdf"),
        ("system-analysis.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        ("field-by-field-report.pdf", "application/pdf"),
        ("field-by-field-report.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
        ("field-validation-specification.pdf", "application/pdf"),
    ]:
        data = (sources / name).read_bytes()
        aid = attach(world.creator, world.record(), data, mime=mime, filename=name)
        response = world.creator.get(f"/api/v1/attachments/{aid}/download")
        assert response.status_code == 200 and sha256(response.content).digest() == sha256(data).digest()


def test_office_rejects_unsafe_packages():
    from io import BytesIO
    from zipfile import ZipFile
    from app.office_files import valid_office, PART_TYPES

    part = "word/document.xml"
    manifest = f'<Types><Override PartName="/{part}" ContentType="{PART_TYPES[part]}"/></Types>'
    for extra_name, extra_data in [
        ("word/_rels/document.xml.rels", '<Relationships><Relationship TargetMode="External"/></Relationships>'),
        ("word/vbaProject.bin", "macro"), ("../escape", "bad"),
    ]:
        buffer = BytesIO()
        with ZipFile(buffer, "w") as archive:
            archive.writestr("[Content_Types].xml", manifest)
            archive.writestr(part, "<document/>")
            archive.writestr(extra_name, extra_data)
        assert not valid_office(buffer.getvalue(), part)


def test_scanning_blocks_infected_and_unavailable_uploads(world, monkeypatch):
    aid = init(world.creator, world.record()).json()["id"]
    for result, expected in (("infected", "MALWARE_DETECTED"), ("unavailable", "SCAN_UNAVAILABLE")):
        monkeypatch.setattr(attachments, "scan_file", lambda *_args, result=result: result)
        assert code(send(world.creator, aid)) == expected
        assert not stored_file(aid).exists()
    monkeypatch.setattr(attachments, "scan_file", lambda *_: "clean")
    assert send(world.creator, aid).status_code == 200


def test_deleted_reference_cannot_be_reintroduced(world):
    owner = world.record()
    aid = attach(world.creator, owner)
    assert world.creator.delete(f"/api/v1/attachments/{aid}").status_code == 200
    response = world.creator.patch(f"/api/v1/records/vacuumLogs/{owner}",
                                   json={"base_version": 1, "payload": {"photo": marker(PNG)}})
    assert code(response) == "ATTACHMENT_DELETED"


def test_failed_write_leaves_no_partial_file(tmp_path, monkeypatch):
    target = tmp_path / "content"
    attachments.write_atomically(target, b"first")

    def broken(*_):
        raise OSError("disk full")

    monkeypatch.setattr(attachments.os, "replace", broken)
    with pytest.raises(OSError):
        attachments.write_atomically(target, b"second")
    assert [item.name for item in tmp_path.iterdir()] == ["content"] and target.read_bytes() == b"first"
