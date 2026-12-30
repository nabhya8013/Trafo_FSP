"""Exercise attachment lifecycle locks against a disposable PostgreSQL database."""
import os
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

from sqlalchemy.engine import make_url


def run():
    url = os.environ.get("PHASE4_TEST_DATABASE_URL", "")
    parsed = make_url(url) if url else None
    if not parsed or not parsed.drivername.startswith("postgresql") or not (parsed.database or "").startswith("phase4_test_"):
        raise SystemExit("Set PHASE4_TEST_DATABASE_URL to a disposable phase4_test_ PostgreSQL database")
    os.environ["DATABASE_URL"] = url
    os.environ["APP_ENV"] = "development"
    with TemporaryDirectory() as storage:
        os.environ["UPLOAD_DIR"] = storage
        from argon2 import PasswordHasher
        from fastapi.testclient import TestClient
        from app.db import SessionLocal, engine
        from app.main import app
        from app.models import Tenant, TenantMembership, User

        token = uuid4().hex[:10]
        password = "Phase4Test-123!"
        with SessionLocal() as db:
            for label in ("owner", "outsider"):
                tenant = Tenant(name=f"Phase 4 {label} {token}")
                user = User(email=f"phase4-{label}-{token}@example.com", display_name=label,
                            password_hash=PasswordHasher().hash(password))
                db.add_all([tenant, user])
                db.flush()
                db.add(TenantMembership(tenant_id=tenant.id, user_id=user.id, role="ADMIN"))
            db.commit()

        with TestClient(app) as owner, TestClient(app) as outsider:
            for client, label in ((owner, "owner"), (outsider, "outsider")):
                login = client.post("/api/v1/auth/login", json={"email": f"phase4-{label}-{token}@example.com", "password": password})
                assert login.status_code == 200, login.text
                client.headers["X-CSRF-Token"] = login.json()["csrf_token"]
            data = b"%PDF-1.4\nPhase 4 test"
            for i in range(5):
                project = owner.post("/api/v1/projects", json={"name": f"Phase 4 {token} {i}"})
                assert project.status_code == 200, project.text
                params = {"owner_type": "project", "owner_id": project.json()["id"], "filename": "test.pdf",
                          "mime_type": "application/pdf", "bytes": len(data), "sha256_hex": sha256(data).hexdigest()}
                start = owner.post("/api/v1/attachments/init", params=params)
                assert start.status_code == 200, start.text
                aid = start.json()["id"]
                path = f"/api/v1/attachments/{aid}"
                assert outsider.get(path + "/download").status_code == 404
                def upload():
                    return owner.post(path + "/upload", files={"file": ("test.pdf", data, "application/pdf")})
                with ThreadPoolExecutor(2) as pool:
                    uploaded = pool.submit(upload)
                    deleted = pool.submit(owner.delete, path)
                    assert deleted.result().status_code == 200
                    assert uploaded.result().status_code in (200, 404)
                assert owner.get(path + "/download").status_code == 404
        engine.dispose()
    print("Phase 4 PostgreSQL attachment lifecycle: PASS")


if __name__ == "__main__":
    run()
