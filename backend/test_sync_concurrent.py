"""Exercise sync idempotency through independent, concurrent API requests.

Set TFSP_SYNC_TEST_DATABASE_URL to a disposable PostgreSQL database named
sync_test_* whose user can create schemas. Each run uses its own schema.
"""

import os
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import timedelta
from secrets import token_urlsafe
from threading import Barrier
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker


def sync_postgres_url(value):
    url = make_url(value)
    if (url.get_backend_name() != "postgresql" or not (url.database or "").startswith("sync_test_")
            or {"dbname", "database", "service"} & set(url.query)):
        raise ValueError("PostgreSQL test URL must name a sync_test_* database without a database override")
    return url.set(drivername="postgresql+psycopg") if url.drivername == "postgresql" else url


@pytest.mark.parametrize("url", [
    "postgresql://localhost/production", "postgresql://localhost/",
    "postgresql://localhost/sync_test_ok?dbname=production",
    "postgresql://localhost/sync_test_ok?service=production", "sqlite:///sync_test_ok",
])
def test_postgres_url_requires_disposable_database_name(url):
    with pytest.raises(ValueError):
        sync_postgres_url(url)


@pytest.fixture(params=[
    "sqlite",
    pytest.param("postgres", marks=pytest.mark.skipif(
        not os.getenv("TFSP_SYNC_TEST_DATABASE_URL"), reason="No disposable PostgreSQL URL supplied")),
])
def sync_site(request, tmp_path, monkeypatch):
    # Import after collection so other SQLite API tests can initialize their DB.
    from app.db import Base, get_db
    from app.main import app, settings
    from app.models import Session, Tenant, TenantMembership, User, utcnow

    admin_engine = schema = None
    if request.param == "sqlite":
        engine = create_engine(f"sqlite:///{(tmp_path / 'sync.sqlite').as_posix()}",
                               connect_args={"timeout": 20, "check_same_thread": False})
        with engine.connect() as connection:
            connection.execute(text("PRAGMA journal_mode=WAL"))
    else:
        url = sync_postgres_url(os.environ["TFSP_SYNC_TEST_DATABASE_URL"])
        admin_engine = create_engine(url)
        schema = "sync_test_" + uuid4().hex
        try:
            with admin_engine.begin() as connection:
                if connection.scalar(text("SELECT current_database()")) != url.database:
                    raise ValueError("Connected database does not match the disposable test URL")
                connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        except Exception:
            admin_engine.dispose()
            raise
        engine = create_engine(url, connect_args={"options": f"-csearch_path={schema}"})

    try:
        Base.metadata.create_all(engine)
        sessions = sessionmaker(bind=engine, expire_on_commit=False)

        def test_db():
            with sessions() as db:
                yield db

        monkeypatch.setitem(app.dependency_overrides, get_db, test_db)
        sid, csrf = token_urlsafe(32), token_urlsafe(24)
        with sessions.begin() as db:
            tenant = Tenant(name="Concurrent sync test")
            user = User(email=f"sync-{uuid4().hex}@example.com", password_hash="unused")
            db.add_all([tenant, user])
            db.flush()
            db.add(TenantMembership(tenant_id=tenant.id, user_id=user.id, role="ADMIN"))
            db.add(Session(id=sid, user_id=user.id, tenant_id=tenant.id, csrf_token=csrf,
                           expires_at=utcnow() + timedelta(hours=1)))
            tenant_id = tenant.id

        def client():
            # Avoid the app's global startup hook, which uses its default engine.
            api = TestClient(app, raise_server_exceptions=False)
            api.cookies.set(settings.session_cookie, sid)
            api.headers["X-CSRF-Token"] = csrf
            return closing(api)

        yield SimpleNamespace(client=client, sessions=sessions, tenant_id=tenant_id)
    finally:
        engine.dispose()
        if admin_engine is not None:
            try:
                with admin_engine.begin() as connection:
                    connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
            finally:
                admin_engine.dispose()


@pytest.fixture(params=["project", "transformer"])
def asset(sync_site, request):
    kind = request.param
    body = {"name": "Project"} if kind == "project" else {"tag": "Transformer"}
    with sync_site.client() as api:
        response = api.post(f"/api/v1/{kind}s", json=body)
    assert response.status_code == 200, response.text
    return SimpleNamespace(kind=kind, id=response.json()["id"])


def race(site, asset, values):
    barrier = Barrier(len(values), timeout=30)
    operation_id = uuid4().hex

    def send(value):
        with site.client() as api:
            barrier.wait()
            response = api.post("/api/v1/sync/push", json={"operations": [{
                "operation_id": operation_id, "device_id": "race-device", "entity_type": asset.kind,
                "entity_id": asset.id, "kind": "update", "base_version": 1,
                "data": {"payload": {"notes": value}},
            }]})
            assert response.status_code == 200, response.text
            return response.json()["results"][0]

    with ThreadPoolExecutor(max_workers=len(values)) as pool:
        return operation_id, list(pool.map(send, values))


def assert_single_write(site, asset, operation_id, expected):
    from app.models import AuditEvent, ChangeLog, SyncOperation

    with site.client() as api:
        response = api.get(f"/api/v1/{asset.kind}s/{asset.id}")
    assert response.status_code == 200, response.text
    assert response.json()["version"] == 2
    assert response.json()["payload"]["notes"] == expected
    with site.sessions() as db:
        assert db.scalar(select(func.count()).select_from(SyncOperation).where(
            SyncOperation.tenant_id == site.tenant_id, SyncOperation.device_id == "race-device",
            SyncOperation.operation_id == operation_id)) == 1
        assert db.scalar(select(func.count()).select_from(ChangeLog).where(
            ChangeLog.tenant_id == site.tenant_id, ChangeLog.entity_id == asset.id,
            ChangeLog.kind == "update")) == 1
        assert db.scalar(select(func.count()).select_from(AuditEvent).where(
            AuditEvent.tenant_id == site.tenant_id, AuditEvent.entity_id == asset.id,
            AuditEvent.action == "sync.accept")) == 1


def test_identical_concurrent_requests_replay_once(sync_site, asset):
    operation_id, results = race(sync_site, asset, ["same"] * 6)
    assert all(result["status"] == "accepted" for result in results), results
    assert all(result == results[0] for result in results)
    assert results[0]["server_version"] == 2
    assert_single_write(sync_site, asset, operation_id, "same")


def test_concurrent_key_reuse_with_different_payload_is_rejected(sync_site, asset):
    values = ["first", "second"] * 3
    operation_id, results = race(sync_site, asset, values)
    accepted = [result for result in results if result["status"] == "accepted"]
    assert len(accepted) == 3, results
    assert all(result == accepted[0] for result in accepted)
    winner = accepted[0]["data"]["payload"]["notes"]
    for value, result in zip(values, results):
        if value == winner:
            assert result == accepted[0]
        else:
            assert (result["status"], result["error"]["code"]) == ("rejected", "IDEMPOTENCY_KEY_REUSE")
    assert_single_write(sync_site, asset, operation_id, winner)


def test_batch_replays_success_and_conflict_without_writing_twice(sync_site, asset):
    operation_id = uuid4().hex
    first = {"operation_id": operation_id, "device_id": "race-device", "entity_type": asset.kind,
             "entity_id": asset.id, "kind": "update", "base_version": 1,
             "data": {"payload": {"notes": "first"}}}
    reused = {**first, "data": {"payload": {"notes": "different"}}}
    stale = {**first, "operation_id": uuid4().hex}
    with sync_site.client() as api:
        response = api.post("/api/v1/sync/push", json={"operations": [first, first, reused, stale, stale]})
    assert response.status_code == 200, response.text
    accepted, replay, rejected, conflict, conflict_replay = response.json()["results"]
    assert accepted["status"] == "accepted" and accepted == replay
    assert (rejected["status"], rejected["error"]["code"]) == ("rejected", "IDEMPOTENCY_KEY_REUSE")
    assert conflict["status"] == "conflict" and conflict == conflict_replay
    assert_single_write(sync_site, asset, operation_id, "first")
