"""Local-only disposable Phase 6 browser API. Never point at a shared database."""
import os
import re
from pathlib import Path
from tempfile import gettempdir

from sqlalchemy import create_engine, inspect
from sqlalchemy.engine import make_url

url = make_url(os.environ["TFSP_PHASE6_DATABASE_URL"])
if (url.drivername not in {"postgresql", "postgresql+psycopg"} or url.query
        or url.host not in {"localhost", "127.0.0.1", "::1"}
        or not re.fullmatch(r"phase6_test_[a-zA-Z0-9_]+", url.database or "")):
    raise SystemExit("A local disposable phase6_test_ PostgreSQL database is required")
# Prevent libpq environment settings from redirecting the validated connection.
for key in list(os.environ):
    if key.startswith("PG"):
        del os.environ[key]
engine = create_engine(url)
try:
    if inspect(engine).get_table_names():
        raise SystemExit("Refusing to initialize a nonempty database")
finally:
    engine.dispose()

storage = Path(os.environ["TFSP_PHASE6_STORAGE"]).resolve()
if not storage.is_relative_to(Path(gettempdir()).resolve()) or storage == Path(gettempdir()).resolve() or storage.exists():
    raise SystemExit("Attachment storage must be a new child of the system temporary directory")
os.environ["DATABASE_URL"] = url.render_as_string(hide_password=False)
os.environ["APP_ENV"] = "development"
os.environ["UPLOAD_DIR"] = str(storage)
os.environ["ADMIN_EMAIL"] = "bootstrap@phase6.example"
os.environ["ADMIN_PASSWORD"] = os.environ["TFSP_PHASE6_ADMIN_PASSWORD"]
os.environ["TENANT_NAME"] = "Phase 6 disposable browser acceptance"

from alembic import command
from alembic.config import Config

command.upgrade(Config("alembic.ini"), "head")

from app.seed import bootstrap_admin
from app.db import SessionLocal
from app.models import ChangeLog, Project, Tenant, Transformer, User
from app.main import dump
import uvicorn

bootstrap_admin()
with SessionLocal() as db:
    tenant = db.query(Tenant).one()
    admin = db.query(User).filter_by(email=os.environ["ADMIN_EMAIL"]).one()
    project = Project(tenant_id=tenant.id, name="Phase 6 Project", created_by=admin.id,
                      payload={"projectCode": "P6-TEST", "title": "Phase 6 Project",
                               "clientName": "Test Client", "substationName": "Test Site"})
    db.add(project)
    db.flush()
    transformer = Transformer(tenant_id=tenant.id, project_id=project.id, tag="P6-T1",
                              created_by=admin.id, validation_status="ACCEPTED",
                              payload={"tagNumber": "P6-T1", "projectId": project.id})
    db.add(transformer)
    db.flush()
    for kind, row in (("project", project), ("transformer", transformer)):
        db.add(ChangeLog(tenant_id=tenant.id, entity_type=kind, entity_id=row.id, kind="create",
                         version=1, payload=dump(row), actor_id=admin.id))
    db.commit()

uvicorn.run("app.main:app", host="127.0.0.1", port=int(os.environ["TFSP_PHASE6_PORT"]), log_level="warning")
