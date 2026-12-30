"""Shared helpers for pytest modules that call the API on a temporary SQLite database."""
import json
import os
import sys
from pathlib import Path
from tempfile import mkdtemp
from uuid import uuid4

if "app.db" not in sys.modules:
    os.environ["DATABASE_URL"] = f"sqlite:///{(Path(mkdtemp(prefix='tfsp-api-')) / 'test.sqlite').as_posix()}"
    os.environ["APP_ENV"] = "development"

from argon2 import PasswordHasher
from fastapi.testclient import TestClient

from app.approval_rules import WORKFLOWS
from app.db import Base, SessionLocal, engine
from app.main import app
from app.models import Project, Tenant, TenantMembership, Transformer, User

Base.metadata.create_all(engine)
RECORDS = json.loads(Path(__file__).with_name("browser_records_fixture.json").read_text(encoding="utf-8"))
_PASSWORD = "TestPassword-123!"
_HASH = PasswordHasher(time_cost=1, memory_cost=8, parallelism=1).hash(_PASSWORD)


class Member:
    """A signed-in user of a test tenant."""

    def __init__(self, tenant_id: str, role: str, extra_roles: list[str], assigned: str | None = None):
        email = f"{uuid4().hex}@example.com"
        with SessionLocal() as db:
            user = User(email=email, display_name=role, password_hash=_HASH)
            db.add(user)
            db.flush()
            db.add(TenantMembership(tenant_id=tenant_id, user_id=user.id, role=role, extra_roles=extra_roles,
                                    assigned_transformer_id=assigned))
            db.commit()
            self.id = user.id
        self.client = TestClient(app)
        login = self.client.post("/api/v1/auth/login", json={"email": email, "password": _PASSWORD})
        assert login.status_code == 200, login.text
        self.client.headers["X-CSRF-Token"] = login.json()["csrf_token"]

    def push(self, record_type: str, entity_id: str, kind: str, data: dict, **envelope) -> dict:
        operation = {"operation_id": uuid4().hex, "device_id": "test", "entity_type": record_type,
                     "entity_id": entity_id, "kind": kind, "data": data, **envelope}
        response = self.client.post("/api/v1/sync/push", json={"operations": [operation]})
        assert response.status_code == 200, response.text
        return response.json()["results"][0]

    def create(self, record_type: str, body: dict):
        return self.client.post(f"/api/v1/records/{record_type}", json={"record_type": record_type, **body})


class Site:
    """A tenant with one project and one transformer that has not been accepted yet."""

    def __init__(self):
        with SessionLocal() as db:
            tenant = Tenant(name=f"Site {uuid4().hex}")
            db.add(tenant)
            db.commit()
            self.tenant_id = tenant.id
        self.admin = self.member("ADMIN")
        with SessionLocal() as db:
            project = Project(tenant_id=self.tenant_id, name="Project", created_by=self.admin.id, payload={})
            db.add(project)
            db.flush()
            transformer = Transformer(tenant_id=self.tenant_id, project_id=project.id, tag="T1",
                                      created_by=self.admin.id, payload={})
            db.add(transformer)
            db.commit()
            self.project_id, self.transformer_id = project.id, transformer.id

    def member(self, role: str, extra_roles: list[str] | None = None) -> Member:
        # A customer representative can only link records to the assigned transformer.
        assigned = self.transformer_id if role == "CUSTOMER_REP" else None
        return Member(self.tenant_id, role, extra_roles or [], assigned)

    def browser_record(self, record_type: str, *, actor_id: str | None = None) -> tuple[str, dict]:
        """The flat record the browser queues, linked to this site's rows."""
        links = {"@project": self.project_id, "@transformer": self.transformer_id}
        entity_id = str(uuid4())
        record = {key: links.get(value, value) if isinstance(value, str) else value
                  for key, value in RECORDS[record_type].items()}
        # The fixture holds finished records; a new one starts before any approval.
        if record_type in WORKFLOWS:
            workflow = WORKFLOWS[record_type]
            record = {key: value for key, value in record.items()
                      if key not in workflow.evidence and not key.startswith(("approved", "reviewed"))}
            record["status"] = workflow.initial[0]
        if record_type in {"documents", "protectionSettings"}:
            if not actor_id:
                raise ValueError("A signed-in actor is required for a prepared record")
            record["preparedById"] = actor_id
        if record_type == "envGates":  # the screen always adds an uncleared gate
            record.update(isCleared=False, clearedAt=None)
        if record_type == "signatures":
            blank = {"status": "PENDING", "signedAt": None, "signedById": None, "method": None}
            record.update(status="PENDING", currentStep=0, signingChain=[{**step, **blank} for step in record["signingChain"]])
        return entity_id, {"id": entity_id, **record}
