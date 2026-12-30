"""Serve an isolated API for tests/frontend/browser_sync_integration.mjs. Never use production data."""
import os
from pathlib import Path
from tempfile import gettempdir

database = Path(os.environ["TFSP_BROWSER_TEST_DB"]).resolve()
if not database.is_relative_to(Path(gettempdir()).resolve()) or database.name != "browser-test.sqlite":
    raise RuntimeError("Browser fixture requires a temporary browser-test.sqlite database")
os.environ["DATABASE_URL"] = f"sqlite:///{database.as_posix()}"
os.environ["APP_ENV"] = "development"

from argon2 import PasswordHasher
from app.db import Base, SessionLocal, engine
from app.models import Tenant, TenantMembership, User
import uvicorn

Base.metadata.create_all(engine)
with SessionLocal() as db:
    tenant = Tenant(name="Browser test")
    user = User(email="browser@example.com", display_name="Browser Tester",
                password_hash=PasswordHasher().hash("BrowserTest-123!"))
    db.add_all([tenant, user])
    db.flush()
    db.add(TenantMembership(tenant_id=tenant.id, user_id=user.id, role="SERVICE_MANAGER"))
    # Further accounts for tests that change user on one device.
    other_tenant = Tenant(name="Other organization")
    db.add(other_tenant)
    db.flush()
    for email, name, role, tenant_id in (
        ("second@example.com", "Second Tester", "SERVICE_MANAGER", tenant.id),
        ("admin@example.com", "Admin Tester", "ADMIN", tenant.id),
        ("safety@example.com", "Safety Tester", "SAFETY_OFFICER", tenant.id),
        ("rep@example.com", "Customer Tester", "CUSTOMER_REP", tenant.id),
        ("other@example.com", "Other Tester", "ADMIN", other_tenant.id),
    ):
        extra = User(email=email, display_name=name, password_hash=user.password_hash)
        db.add(extra)
        db.flush()
        db.add(TenantMembership(tenant_id=tenant_id, user_id=extra.id, role=role))
    db.commit()
uvicorn.run("app.main:app", host="127.0.0.1", port=int(os.environ["TFSP_BROWSER_TEST_PORT"]), log_level="warning")
