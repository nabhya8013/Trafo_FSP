"""PostgreSQL API integration checks. Requires PHASE3_TEST_DATABASE_URL for a disposable database."""

import os
from hashlib import sha256
from uuid import uuid4

from sqlalchemy.engine import make_url


def run():
    url = os.environ.get("PHASE3_TEST_DATABASE_URL")
    if not url:
        raise SystemExit("Set PHASE3_TEST_DATABASE_URL to a disposable PostgreSQL database")
    parsed = make_url(url)
    if not parsed.drivername.startswith("postgresql") or not parsed.database.startswith("phase3_test_"):
        raise SystemExit("Refusing a database whose name does not begin phase3_test_")
    os.environ["DATABASE_URL"] = url
    os.environ["APP_ENV"] = "development"

    from argon2 import PasswordHasher
    from fastapi.testclient import TestClient
    from sqlalchemy import func, select, text

    from app.db import SessionLocal, engine
    from app.main import app
    from app.models import (
        Attachment,
        AuditEvent,
        ChangeLog,
        Project,
        Record,
        SyncOperation,
        Tenant,
        TenantMembership,
        User,
    )

    assert engine.dialect.name == "postgresql"
    token = uuid4().hex[:10]
    password = "Phase3Test-123!"
    with (TestClient(app) as creator, TestClient(app) as reviewer,
          TestClient(app) as qa, TestClient(app) as outsider):
        with SessionLocal() as db:
            tenants = [Tenant(name=f"Phase 3 {token} A"), Tenant(name=f"Phase 3 {token} B")]
            db.add_all(tenants)
            db.flush()
            users = []
            for label, role, tenant in [("creator", "FIELD_ENGINEER", tenants[0]),
                                        ("qa", "QA_INSPECTOR", tenants[0]),
                                        ("reviewer", "PLANT_HEAD", tenants[0]),
                                        ("outsider", "ADMIN", tenants[1])]:
                user = User(email=f"phase3-{label}-{token}@example.com", display_name=label,
                            password_hash=PasswordHasher().hash(password))
                db.add(user)
                db.flush()
                db.add(TenantMembership(tenant_id=tenant.id, user_id=user.id, role=role,
                                        extra_roles=["MANUFACTURER_ENGINEER"] if label == "reviewer" else []))
                users.append(user)
            db.commit()
            tenant_a, tenant_b = [t.id for t in tenants]
            creator_id, qa_id, reviewer_id = [user.id for user in users[:3]]

        def login(client, label):
            response = client.post("/api/v1/auth/login", json={"email": f"phase3-{label}-{token}@example.com", "password": password})
            assert response.status_code == 200, response.text
            return {"X-CSRF-Token": response.json()["csrf_token"]}

        ch = login(creator, "creator")
        qh = login(qa, "qa")
        rh = login(reviewer, "reviewer")
        oh = login(outsider, "outsider")

        direct_project = reviewer.post("/api/v1/projects", headers=rh,
                                       json={"name": "Direct  Project", "payload": {"client": "Two  Words"}})
        assert direct_project.status_code == 200, direct_project.text
        direct_project_id = direct_project.json()["id"]
        project_path = f"/api/v1/projects/{direct_project_id}"
        assert reviewer.get(project_path).json()["payload"]["client"] == "Two  Words"
        assert outsider.get(project_path).status_code == 404
        project_patch = reviewer.patch(project_path, headers=rh,
                                       json={"name": "Direct  Project Updated", "base_version": 1})
        assert project_patch.status_code == 200 and project_patch.json()["version"] == 2, project_patch.text
        assert reviewer.patch(project_path, headers=rh, json={"name": "Stale", "base_version": 1}).status_code == 409

        direct_transformer = reviewer.post("/api/v1/transformers", headers=rh,
                                           json={"tag": f"DIRECT-{token}", "project_id": direct_project_id})
        assert direct_transformer.status_code == 200, direct_transformer.text
        transformer_id = direct_transformer.json()["id"]
        transformer_path = f"/api/v1/transformers/{transformer_id}"
        assert reviewer.get(transformer_path).json()["project_id"] == direct_project_id
        assert outsider.get(transformer_path).status_code == 404
        transformer_patch = reviewer.patch(transformer_path, headers=rh,
                                           json={"tag": f"DIRECT-UPDATED-{token}", "base_version": 1})
        assert transformer_patch.status_code == 200 and transformer_patch.json()["version"] == 2, transformer_patch.text
        assert reviewer.patch(transformer_path, headers=rh, json={"tag": "STALE", "base_version": 1}).status_code == 409

        direct_record = creator.post("/api/v1/records/documents", headers=ch,
                                     json={"record_type": "documents", "project_id": direct_project_id,
                                           "payload": {"documentTitle": "Direct  Document"}})
        assert direct_record.status_code == 200, direct_record.text
        direct_record_id = direct_record.json()["id"]
        record_path = f"/api/v1/records/documents/{direct_record_id}"
        assert creator.get(record_path).json()["payload"]["documentTitle"] == "Direct  Document"
        assert outsider.get(record_path).status_code == 404
        assert reviewer.patch(record_path, headers=rh, json={"base_version": 1,
                              "payload": {"documentTitle": "Nonowner edit"}}).status_code == 403
        assert reviewer.request("DELETE", record_path, headers=rh, json={"base_version": 1}).status_code == 403
        record_patch = creator.patch(record_path, headers=ch, json={"base_version": 1,
                                     "payload": {"documentTitle": "Direct  Document Updated"}})
        assert record_patch.status_code == 200 and record_patch.json()["version"] == 2, record_patch.text
        assert creator.patch(record_path, headers=ch, json={"base_version": 1}).status_code == 409
        assert outsider.patch(record_path, headers=oh, json={"base_version": 2}).status_code == 404
        assert outsider.request("DELETE", record_path, headers=oh, json={"base_version": 2}).status_code == 404

        bad_nested = {"operation_id": uuid4().hex, "device_id": "phase3-device",
                      "entity_type": "documents", "entity_id": str(uuid4()), "kind": "create",
                      "data": {"payload": {"documentTitle": {"unexpected": "object"}}}}
        malformed = creator.post("/api/v1/sync/push", headers=ch, json={"operations": [bad_nested]})
        assert malformed.status_code == 200, malformed.text
        assert malformed.json()["results"][0]["status"] == "rejected", malformed.text

        for client, headers, path, version, entity in [
            (creator, ch, record_path, 2, "documents"),
            (reviewer, rh, transformer_path, 2, "transformer"),
            (reviewer, rh, project_path, 2, "project"),
        ]:
            first = client.request("DELETE", path, headers=headers, json={"base_version": version})
            assert first.status_code == 200 and first.json()["version"] == 3, first.text
            repeated = client.request("DELETE", path, headers=headers, json={"base_version": version})
            assert repeated.status_code == 200, repeated.text
            assert repeated.json()["id"] == first.json()["id"]
            assert repeated.json()["version"] == first.json()["version"]
            assert repeated.json()["deleted_at"] is not None
            assert client.get(path).status_code == 404
            with SessionLocal() as db:
                db.execute(text("SELECT set_config('app.tenant_id', :tenant, true)"), {"tenant": tenant_a})
                assert db.scalar(select(func.count()).select_from(ChangeLog).where(
                    ChangeLog.entity_id == first.json()["id"], ChangeLog.entity_type == entity,
                    ChangeLog.kind == "delete")) == 1

        def push(client, headers, entity_type, entity_id, kind, data=None, version=None, operation_id=None):
            op = {"operation_id": operation_id or uuid4().hex, "device_id": "phase3-device",
                  "entity_type": entity_type, "entity_id": entity_id, "kind": kind,
                  "base_version": version, "data": data or {}}
            response = client.post("/api/v1/sync/push", headers=headers, json={"operations": [op]})
            assert response.status_code == 200, response.text
            return response.json()["results"][0], op

        project_id = str(uuid4())
        name = "Phase 3  Site  North"
        created, op = push(reviewer, rh, "project", project_id, "create", {"name": name, "payload": {"client": "A  B"}})
        assert created["status"] == "accepted", created
        assert created["server_version"] == 1
        replay, _ = push(reviewer, rh, "project", project_id, "create", op["data"], operation_id=op["operation_id"])
        assert replay == created
        reused, _ = push(reviewer, rh, "project", project_id, "create", {"name": "Different payload"}, operation_id=op["operation_id"])
        assert reused["status"] == "rejected" and reused["error"]["code"] == "IDEMPOTENCY_KEY_REUSE"
        updated, _ = push(reviewer, rh, "project", project_id, "update", {"name": "Phase 3  Site  South"}, version=1)
        assert updated["status"] == "accepted" and updated["server_version"] == 2
        conflict, _ = push(reviewer, rh, "project", project_id, "update", {"name": "Stale"}, version=1)
        assert conflict["status"] == "conflict" and conflict["current"]["version"] == 2
        denied, _ = push(outsider, oh, "project", project_id, "update", {"name": "Intrusion"}, version=2)
        assert denied["status"] == "rejected"
        assert outsider.get("/api/v1/projects").json()["items"] == []

        record_id = str(uuid4())
        document, _ = push(creator, ch, "documents", record_id, "create",
                           {"status": "DRAFT", "title": "Approval  note", "version": "1.0"})
        assert document["status"] == "accepted", document
        assert document["data"]["payload"]["version"] == "1.0", document
        assert document["data"]["version"] == 1 and isinstance(document["data"]["version"], int)
        self_approval, _ = push(creator, ch, "documents", record_id, "update",
                                {"status": "APPROVED", "payload": {"reviewedById": reviewer_id, "approvedById": creator_id}}, 1)
        assert self_approval["status"] == "rejected"
        review, _ = push(creator, ch, "documents", record_id, "update", {"status": "UNDER_REVIEW"}, 1)
        assert review["status"] == "accepted", review
        skipped_review, _ = push(reviewer, rh, "documents", record_id, "update",
                                 {"status": "APPROVED", "payload": {"reviewedById": qa_id, "approvedById": reviewer_id}}, 2)
        assert skipped_review["status"] == "rejected", skipped_review
        reviewed, _ = push(qa, qh, "documents", record_id, "update",
                           {"status": "REVIEWED", "payload": {"reviewedById": qa_id}}, 2)
        assert reviewed["status"] == "accepted", reviewed
        approved, _ = push(reviewer, rh, "documents", record_id, "update",
                           {"status": "APPROVED", "payload": {"approvedById": reviewer_id}}, 3)
        assert approved["status"] == "accepted", approved
        assert approved["data"]["status"] == "APPROVED"

        foreign_record, _ = push(outsider, oh, "documents", record_id, "update", {"status": "DRAFT"}, 4)
        assert foreign_record["status"] == "rejected"
        attachment_params = {"owner_type": "project", "owner_id": project_id, "filename": "evidence.txt",
                             "mime_type": "text/plain", "bytes": 4, "sha256_hex": sha256(b"test").hexdigest()}
        assert outsider.post("/api/v1/attachments/init", params=attachment_params, headers=oh).status_code == 404
        initialized = reviewer.post("/api/v1/attachments/init", params=attachment_params, headers=rh)
        assert initialized.status_code == 200, initialized.text
        attachment_id = initialized.json()["id"]
        assert outsider.post(f"/api/v1/attachments/{attachment_id}/upload", files={"file": ("evidence.txt", b"test", "text/plain")}, headers=oh).status_code == 404
        uploaded = reviewer.post(f"/api/v1/attachments/{attachment_id}/upload", files={"file": ("evidence.txt", b"test", "text/plain")}, headers=rh)
        assert uploaded.status_code == 200, uploaded.text
        assert reviewer.get(f"/api/v1/attachments/{attachment_id}/download").content == b"test"
        assert outsider.get(f"/api/v1/attachments/{attachment_id}/download").status_code == 404

        pulled = reviewer.get("/api/v1/sync/pull").json()
        assert any(i["entity_id"] == project_id and i["version"] == 2 for i in pulled["items"])
        assert any(i["entity_id"] == record_id and i["version"] == 4 for i in pulled["items"])
        document_create = next(i for i in pulled["items"] if i["entity_id"] == record_id and i["kind"] == "create")
        assert document_create["data"]["payload"]["version"] == "1.0"
        assert document_create["version"] == 1 and isinstance(document_create["version"], int)
        assert not any(i["entity_id"] in {project_id, record_id} for i in outsider.get("/api/v1/sync/pull").json()["items"])
        stale_delete, _ = push(reviewer, rh, "project", project_id, "delete", version=1)
        assert stale_delete["status"] == "conflict"
        deleted, delete_op = push(reviewer, rh, "project", project_id, "delete", version=2)
        assert deleted["status"] == "accepted" and deleted["server_version"] == 3
        assert push(reviewer, rh, "project", project_id, "delete", version=2, operation_id=delete_op["operation_id"])[0] == deleted
        assert project_id not in {i["id"] for i in reviewer.get("/api/v1/projects").json()["items"]}
        assert outsider.get("/api/v1/projects").json()["items"] == []
        tombstones = [i for i in reviewer.get("/api/v1/sync/pull").json()["items"] if i["entity_id"] == project_id and i["kind"] == "delete"]
        assert len(tombstones) == 1 and tombstones[0]["data"]["deleted_at"]
        assert push(outsider, oh, "project", project_id, "delete", version=3)[0]["status"] == "rejected"

        with SessionLocal() as db:
            db.execute(text("SELECT set_config('app.tenant_id', :tenant, true)"), {"tenant": tenant_a})
            project = db.get(Project, project_id)
            record = db.get(Record, record_id)
            attachment = db.get(Attachment, attachment_id)
            assert project.tenant_id == tenant_a and project.version == 3 and project.deleted_at is not None
            assert project.name == "Phase 3  Site  South" and project.payload["client"] == "A  B"
            assert record.tenant_id == tenant_a and record.status == "APPROVED"
            assert attachment.tenant_id == tenant_a and attachment.owner_id == project_id
            assert db.scalar(select(func.count()).select_from(ChangeLog).where(ChangeLog.entity_id == project_id, ChangeLog.kind == "delete")) == 1
            assert db.scalar(select(func.count()).select_from(AuditEvent).where(AuditEvent.entity_id == project_id, AuditEvent.action == "sync.delete")) == 1
            db.execute(text("SELECT set_config('app.tenant_id', :tenant, true)"), {"tenant": tenant_b})
            assert db.scalar(select(func.count()).select_from(SyncOperation).where(SyncOperation.tenant_id == tenant_b)) >= 2

    with TestClient(app) as fresh:
        login(fresh, "reviewer")
        assert any(i["id"] == record_id and i["status"] == "APPROVED" for i in fresh.get("/api/v1/records/documents").json()["items"])
        assert any(i["entity_id"] == project_id and i["kind"] == "delete" for i in fresh.get("/api/v1/sync/pull").json()["items"])
    engine.dispose()
    print("Phase 3 PostgreSQL integration: PASS")


if __name__ == "__main__":
    run()
