"""Authenticated direct and sync permissions on an isolated temporary database."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory


def run():
    with TemporaryDirectory() as tmp:
        os.environ["DATABASE_URL"] = f"sqlite:///{(Path(tmp) / 'permissions.sqlite').as_posix()}"
        os.environ["APP_ENV"] = "development"
        from argon2 import PasswordHasher
        from fastapi.testclient import TestClient
        from app.main import app
        from app.db import SessionLocal, engine
        from app.models import Tenant, TenantMembership, User
        from app.policy import PROJECT_WRITE_ROLES, TRANSFORMER_WRITE_ROLES

        password = "TestPassword-123!"
        password_hash = PasswordHasher().hash(password)
        roles = ["ADMIN", "PROJECT_MANAGER", "SERVICE_MANAGER", "PLANT_HEAD",
                 "MANUFACTURER_ENGINEER", "QA_INSPECTOR", "VIEWER"]
        with TestClient(app):
            with SessionLocal() as db:
                tenant = Tenant(name="Permission test")
                db.add(tenant)
                db.flush()
                for role in roles:
                    user = User(email=f"{role.lower()}@example.com", display_name=role, password_hash=password_hash)
                    db.add(user)
                    db.flush()
                    db.add(TenantMembership(tenant_id=tenant.id, user_id=user.id, role=role))
                db.commit()
            for role in roles:
                with TestClient(app) as client:
                    login = client.post("/api/v1/auth/login", json={"email": f"{role.lower()}@example.com", "password": password})
                    assert login.status_code == 200, (role, login.status_code)
                    headers = {"X-CSRF-Token": login.json()["csrf_token"]}
                    for entity, endpoint, allowed, data in [
                        ("project", "projects", PROJECT_WRITE_ROLES, {"name": f"Project {role}"}),
                        ("transformer", "transformers", TRANSFORMER_WRITE_ROLES, {"tag": f"TAG-{role}"}),
                    ]:
                        permitted = role in allowed
                        direct = client.post(f"/api/v1/{endpoint}", headers=headers, json=data)
                        assert direct.status_code == (200 if permitted else 403), (role, entity, direct.text)
                        entity_id = f"{entity}-{role}"
                        def push(kind, suffix, target, payload, version=None):
                            operation = {"operation_id": f"{entity}-{role}-{suffix}", "device_id": "test",
                                         "entity_type": entity, "entity_id": target, "kind": kind, "data": payload,
                                         "base_version": version}
                            response = client.post("/api/v1/sync/push", headers=headers, json={"operations": [operation]})
                            assert response.status_code == 200, response.text
                            return response.json()["results"][0]
                        sync_data = {"tag": f"SYNC-{role}"} if entity == "transformer" else data
                        created = push("create", "create", entity_id, sync_data)
                        assert created["status"] == ("accepted" if permitted else "rejected"), (role, entity, created)
                        if permitted:
                            updated = push("update", "update", entity_id, sync_data, 1)
                            assert updated["status"] == "accepted", (role, entity, updated)
                            assert push("delete", "stale-delete", entity_id, {}, 1)["status"] == "conflict"
                            assert push("delete", "delete", entity_id, {})["status"] == "accepted"
                    if role == "VIEWER":
                        direct_record = client.post("/api/v1/records/documents", headers=headers,
                                                    json={"record_type": "documents", "payload": {"title": "Viewer draft"}})
                        assert direct_record.status_code == 403, direct_record.text
                        record_sync = client.post("/api/v1/sync/push", headers=headers, json={"operations": [{
                            "operation_id": "viewer-record", "device_id": "test", "entity_type": "documents",
                            "entity_id": "viewer-document", "kind": "create",
                            "data": {"payload": {"title": "Viewer draft"}},
                        }]})
                        assert record_sync.status_code == 200, record_sync.text
                        assert record_sync.json()["results"][0]["error"]["code"] == "FORBIDDEN"
            engine.dispose()
    print("Direct and sync role permissions: PASS")


if __name__ == "__main__":
    run()
