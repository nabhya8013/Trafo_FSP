"""Disposable API test site with lazy, process-local database initialization.

Use `with Phase6Site() as site:` or call site.close() when finished.
site.admin, site.foreign_admin and site.client(role, foreign=False) are
httpx-compatible TestClients with login cookies and X-CSRF-Token already set.
IDs are strings. client() caches one account per role and tenant. ADMIN returns
the corresponding administrator. The temporary database is removed at process
exit, and each site uses distinct tenants. No production database is used.
"""
import atexit
import os
import sys
import subprocess
from functools import wraps

import pytest
from fastapi.testclient import TestClient
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

_initialized = False


def _initialize():
    global _initialized, engine, app, select, Base, SessionLocal, Project, Tenant
    global TenantMembership, Transformer, User, GRANTABLE_ROLES
    if _initialized:
        return
    if "app.db" in sys.modules or "app.config" in sys.modules:
        raise RuntimeError("Phase 6 requires a fresh application process")

    _tmp = TemporaryDirectory(prefix="tfsp-phase6-")
    db_url = f"sqlite:///{(Path(_tmp.name) / 'test.sqlite').as_posix()}"
    env = {"DATABASE_URL": db_url, "APP_ENV": "development",
           "UPLOAD_DIR": str(Path(_tmp.name) / "attachments"), "SMTP_HOST": "",
           "SESSION_COOKIE_SAMESITE": "lax"}
    previous = {key: os.environ.get(key) for key in env}
    os.environ.update(env)
    try:
        from sqlalchemy import select
        from sqlalchemy.engine import make_url
        from app.db import Base, SessionLocal, engine
        from app.main import app
        from app.models import Project, Tenant, TenantMembership, Transformer, User
        from app.policy import GRANTABLE_ROLES

        if engine.url != make_url(db_url):
            raise RuntimeError("Refusing to use a non-fixture database")
        Base.metadata.create_all(engine)
    except BaseException:
        _tmp.cleanup()
        raise
    finally:
        for key, value in previous.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value

    def cleanup():
        engine.dispose()
        _tmp.cleanup()

    atexit.register(cleanup)
    _initialized = True


def isolated_case(test):
    @wraps(test)
    def run(*args, **kwargs):
        if kwargs["site"] is not None:
            return test(*args, **kwargs)
        request = kwargs["request"]
        node = str(request.node.path) + "::" + request.node.nodeid.split("::", 1)[1]
        env = {**os.environ, "PHASE6_ISOLATED": "1"}
        result = subprocess.run([sys.executable, "-m", "pytest", node, "-q"],
                                capture_output=True, text=True, cwd=Path(__file__).parent, env=env)
        assert result.returncode == 0 and "1 passed" in result.stdout, result.stdout + result.stderr
    return run


@pytest.fixture(scope="module")
def site():
    if not _initialized and ("app.db" in sys.modules or "app.config" in sys.modules):
        if os.environ.get("PHASE6_ISOLATED"):
            pytest.fail("Phase 6 subprocess unexpectedly loaded the application before its fixture")
        yield None
        return
    with Phase6Site() as fixture:
        yield fixture


class Phase6Site:
    """Two tenants with independent projects, transformers and signed-in admins."""

    def __init__(self):
        _initialize()
        self._clients = {}
        self._closed = False
        try:
            email = f"admin-{uuid4().hex}@example.com"
            password = f"Test-{uuid4().hex}!"
            # The API requires an existing administrator. Bootstrap only in our
            # private database, then use the API for every other account.
            from argon2 import PasswordHasher

            with SessionLocal() as db:
                tenant = Tenant(name=f"Phase6 {uuid4().hex}")
                user = User(email=email, display_name="Test admin",
                            password_hash=PasswordHasher().hash(password))
                db.add_all([tenant, user])
                db.flush()
                db.add(TenantMembership(tenant_id=tenant.id, user_id=user.id, role="ADMIN"))
                db.commit()
                self.tenant_id = tenant.id
                admin_id = user.id
            self.admin = self._login(email, password)
            foreign_email, foreign_password, foreign_user = self._create(self.admin, "VIEWER")
            with SessionLocal() as db:
                tenant = Tenant(name=f"Phase6 foreign {uuid4().hex}")
                db.add(tenant)
                db.flush()
                membership = db.scalar(select(TenantMembership).where(
                    TenantMembership.user_id == foreign_user,
                    TenantMembership.tenant_id == self.tenant_id))
                membership.tenant_id = tenant.id
                membership.role = "ADMIN"
                db.commit()
                self.foreign_tenant_id = tenant.id
            self.foreign_admin = self._login(foreign_email, foreign_password)
            self.project_id, self.transformer_id = self._resources(self.tenant_id, admin_id)
            self.foreign_project_id, self.foreign_transformer_id = self._resources(self.foreign_tenant_id, foreign_user)
        except BaseException:
            self.close()
            raise

    def _login(self, email, password):
        client = TestClient(app)
        self._clients[email] = client
        response = client.post("/api/v1/auth/login", json={"email": email, "password": password})
        if response.status_code != 200:
            raise RuntimeError(f"Test login failed ({response.status_code})")
        client.headers["X-CSRF-Token"] = response.json()["csrf_token"]
        return client

    @staticmethod
    def _create(admin, role):
        email = f"{role.lower()}-{uuid4().hex}@example.com"
        response = admin.post("/api/v1/admin/users", json={
            "email": email, "display_name": role, "role": role})
        if response.status_code != 201:
            raise RuntimeError(f"Test user creation failed ({response.status_code})")
        data = response.json()
        return email, data["temporary_password"], data["user"]["id"]

    @staticmethod
    def _resources(tenant_id, user_id):
        with SessionLocal() as db:
            project = Project(tenant_id=tenant_id, name="Project", created_by=user_id, payload={})
            db.add(project)
            db.flush()
            transformer = Transformer(tenant_id=tenant_id, project_id=project.id,
                                      tag="T1", created_by=user_id, payload={})
            db.add(transformer)
            db.commit()
            return project.id, transformer.id

    def client(self, role, foreign=False):
        """Return a signed-in client for a primary role in the selected tenant."""
        if self._closed:
            raise RuntimeError("Phase6Site is closed")
        if role == "ADMIN":
            return self.foreign_admin if foreign else self.admin
        if role not in GRANTABLE_ROLES:
            raise ValueError(f"Unknown role: {role}")
        key = (role, bool(foreign))
        if key not in self._clients:
            admin = self.foreign_admin if foreign else self.admin
            email, password, user_id = self._create(admin, role)
            if role == "CUSTOMER_REP":
                transformer_id = self.foreign_transformer_id if foreign else self.transformer_id
                response = admin.put(f"/api/v1/admin/users/{user_id}/assigned-transformer",
                                     json={"transformer_id": transformer_id})
                if response.status_code != 200:
                    raise RuntimeError(f"Test assignment failed ({response.status_code})")
            self._clients[key] = self._login(email, password)
        return self._clients[key]

    def close(self):
        """Close HTTP clients. Database files are removed at process exit."""
        for client in self._clients.values():
            client.close()
        self._clients.clear()
        self._closed = True

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()
