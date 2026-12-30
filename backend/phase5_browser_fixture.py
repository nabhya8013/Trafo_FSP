"""Disposable PostgreSQL fixture for Phase 5 browser acceptance.

Refuses non-test databases and databases containing application tables.
"""
import os
from pathlib import Path
from tempfile import gettempdir

from sqlalchemy import create_engine, inspect
from sqlalchemy.engine import make_url

url = make_url(os.environ["TFSP_PHASE5_DATABASE_URL"])
if not url.drivername.startswith("postgresql") or not (url.database or "").startswith("phase5_test_"):
    raise SystemExit("A disposable phase5_test_ PostgreSQL database is required")
engine_check = create_engine(url)
try:
    if inspect(engine_check).get_table_names():
        raise SystemExit("Refusing to initialize a nonempty database")
finally:
    engine_check.dispose()

storage = Path(os.environ["TFSP_PHASE5_STORAGE"]).resolve()
if not storage.is_relative_to(Path(gettempdir()).resolve()):
    raise SystemExit("Attachment storage must be inside the system temporary directory")
os.environ["DATABASE_URL"] = str(url.render_as_string(hide_password=False))
os.environ["APP_ENV"] = "development"
os.environ["UPLOAD_DIR"] = str(storage)

from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402

command.upgrade(Config("alembic.ini"), "head")

from argon2 import PasswordHasher  # noqa: E402
from app.db import SessionLocal  # noqa: E402
from app.models import ChangeLog, Project, Tenant, TenantMembership, Transformer, User  # noqa: E402
from app.main import dump  # noqa: E402
import uvicorn  # noqa: E402

with SessionLocal() as db:
    tenant = Tenant(name="Phase 5 browser acceptance")
    db.add(tenant)
    db.flush()
    password_hash = PasswordHasher().hash("Phase5Browser-123!")
    users = {}
    for role in ("ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER", "QA_INSPECTOR",
                 "PROJECT_MANAGER", "PLANT_HEAD", "SAFETY_OFFICER", "CUSTOMER_REP",
                 "THIRD_PARTY_INSPECTOR", "VIEWER"):
        user = User(email=f"{role.lower()}@phase5.example", display_name=role, password_hash=password_hash)
        db.add(user)
        db.flush()
        db.add(TenantMembership(tenant_id=tenant.id, user_id=user.id, role=role))
        users[role] = user
    project = Project(tenant_id=tenant.id, name="Phase 5 Project", created_by=users["ADMIN"].id,
                      payload={"projectCode": "P5-TEST", "title": "Phase 5 Project",
                               "clientName": "Test Client", "substationName": "Test Site"})
    db.add(project)
    db.flush()
    transformer = Transformer(tenant_id=tenant.id, project_id=project.id, tag="P5-T1",
                              created_by=users["ADMIN"].id, validation_status="ACCEPTED",
                              payload={"tagNumber": "P5-T1", "projectId": project.id})
    db.add(transformer)
    db.flush()
    for kind, row in (("project", project), ("transformer", transformer)):
        db.add(ChangeLog(tenant_id=tenant.id, entity_type=kind, entity_id=row.id, kind="create",
                         version=1, payload=dump(row), actor_id=users["ADMIN"].id))
    db.commit()

uvicorn.run("app.main:app", host="127.0.0.1", port=int(os.environ["TFSP_PHASE5_PORT"]), log_level="warning")
