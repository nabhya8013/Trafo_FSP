"""Exercise sync idempotency through independent, concurrent API requests.

Set TFSP_SYNC_TEST_DATABASE_URL to a disposable PostgreSQL database named
sync_test_* whose user can create schemas. Each run uses its own schema.
"""

import os
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import timedelta
from secrets import token_urlsafe
from threading import Barrier, Lock
from types import SimpleNamespace
from unittest.mock import Mock
from uuid import uuid4

import pytest
from fastapi import HTTPException, Request
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import DBAPIError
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


def test_opposite_order_batches_retry_postgres_deadlock(sync_site, monkeypatch):
    from app import main
    from app.models import AuditEvent, ChangeLog, Project, SyncOperation

    if sync_site.sessions.kw["bind"].dialect.name != "postgresql":
        pytest.skip("PostgreSQL row locks are required for a real deadlock")

    projects = []
    with sync_site.client() as api:
        for name in ("First", "Second"):
            response = api.post("/api/v1/projects", json={"name": name})
            assert response.status_code == 200, response.text
            projects.append(response.json()["id"])

    barrier, lock = Barrier(2, timeout=30), Lock()
    first_updates, attempts, failures = set(), {}, []
    update_asset, sync_once = main.update_asset, main._sync_push_once

    def update(db, ident, row, changes, *, source):
        result = update_asset(db, ident, row, changes, source=source)
        label = changes["payload"]["notes"]
        with lock:
            first = label not in first_updates
            first_updates.add(label)
        if first:
            # update_asset has flushed and holds the first row lock until commit.
            barrier.wait()
        return result

    def once(batch, ident, db):
        label = batch.operations[0].device_id
        assert db.scalar(text("SELECT current_setting('app.tenant_id', true)")) == sync_site.tenant_id
        with lock:
            attempts[label] = attempts.get(label, 0) + 1
        db.execute(text("SET LOCAL lock_timeout = '20s'"))
        try:
            return sync_once(batch, ident, db)
        except DBAPIError as exc:
            with lock:
                failures.append(getattr(exc.orig, "sqlstate", None) or getattr(exc.orig, "pgcode", None))
            raise

    monkeypatch.setattr(main, "update_asset", update)
    monkeypatch.setattr(main, "_sync_push_once", once)

    def send(label, ids):
        operations = [{"operation_id": f"{label}-{i}", "device_id": label,
                       "entity_type": "project", "entity_id": project, "kind": "update",
                       "base_version": 1, "data": {"payload": {"notes": label}}}
                      for i, project in enumerate(ids)]
        with sync_site.client() as api:
            response = api.post("/api/v1/sync/push", json={"operations": operations})
        assert response.status_code == 200, response.text
        return [result["status"] for result in response.json()["results"]]

    with ThreadPoolExecutor(max_workers=2) as pool:
        left = pool.submit(send, "left", projects)
        right = pool.submit(send, "right", projects[::-1])
        results = {"left": left.result(), "right": right.result()}

    assert sorted(attempts.values()) == [1, 2]
    assert failures == ["40P01"]
    assert sorted(results.values()) == [["accepted", "accepted"], ["conflict", "conflict"]]
    winner = next(label for label, statuses in results.items() if statuses == ["accepted"] * 2)
    with sync_site.sessions() as db:
        rows = db.scalars(select(Project).where(Project.id.in_(projects))).all()
        assert len(rows) == 2
        assert all(row.version == 2 and row.payload["notes"] == winner for row in rows)
        assert db.scalar(select(func.count()).select_from(SyncOperation).where(
            SyncOperation.tenant_id == sync_site.tenant_id)) == 4
        assert db.scalar(select(func.count()).select_from(ChangeLog).where(
            ChangeLog.tenant_id == sync_site.tenant_id, ChangeLog.entity_id.in_(projects),
            ChangeLog.kind == "update")) == 2
        assert db.scalar(select(func.count()).select_from(AuditEvent).where(
            AuditEvent.tenant_id == sync_site.tenant_id, AuditEvent.entity_id.in_(projects),
            AuditEvent.action == "sync.accept")) == 2


@pytest.fixture
def retry_identity():
    request = Mock(spec=Request)
    request.method = "POST"
    request.headers = {"X-CSRF-Token": "csrf"}
    return request, {"tenant": SimpleNamespace(id="tenant"), "session": SimpleNamespace(csrf_token="csrf"),
                     "membership": SimpleNamespace(role="ADMIN")}


@pytest.mark.parametrize("code_attr,code", [("sqlstate", "40P01"), ("pgcode", "40001")])
def test_sync_retries_with_fresh_batch_and_identity(monkeypatch, retry_identity, code_attr, code):
    from app import main

    request, ident = retry_identity
    fresh_ident = {**ident, "session": SimpleNamespace(csrf_token="csrf"),
                   "membership": SimpleNamespace(role="FIELD_ENGINEER")}
    batch = main.SyncBatch.model_validate({"operations": [{"operation_id": "op", "device_id": "device",
        "entity_type": "project", "entity_id": "project", "data": {"payload": {"notes": "original"}}}]})
    events = []
    db = SimpleNamespace(rollback=lambda: events.append("rollback"))
    orig = Exception("retryable")
    setattr(orig, code_attr, code)
    calls = []

    def once(copy, current_ident, session):
        assert current_ident is (ident if not calls else fresh_ident)
        assert session is db
        calls.append(copy.operations[0].data["payload"]["notes"])
        copy.operations[0].data["payload"]["notes"] = "mutated"
        if len(calls) == 1:
            raise DBAPIError(None, None, orig)
        return {"results": []}

    def auth(req, session):
        assert req is request and session is db
        events.append("auth")
        return fresh_ident

    write_auth = main.write_auth

    def check_write(req, current_ident):
        assert req is request and current_ident is fresh_ident
        events.append("write_auth")
        return write_auth(req, current_ident)

    monkeypatch.setattr(main, "_sync_push_once", once)
    monkeypatch.setattr(main, "auth", auth)
    monkeypatch.setattr(main, "write_auth", check_write)
    monkeypatch.setattr(main, "sleep", lambda _: None)
    assert main.sync_push(batch=batch, request=request, ident=ident, db=db) == {"results": []}
    assert calls == ["original", "original"]
    assert batch.operations[0].data["payload"]["notes"] == "original"
    assert events == ["rollback", "auth", "write_auth"]


@pytest.mark.parametrize("code", ["40P01", "40001", "23505"])
def test_sync_retry_limit_and_nonretryable_errors(monkeypatch, retry_identity, code):
    from app import main

    request, ident = retry_identity
    events = []
    db = SimpleNamespace(rollback=lambda: events.append("rollback"))
    orig = Exception("database error")
    orig.sqlstate = code
    error = DBAPIError(None, None, orig)

    def once(*args):
        events.append("attempt")
        raise error

    def auth(req, session):
        assert req is request and session is db
        events.append("auth")
        return ident

    monkeypatch.setattr(main, "_sync_push_once", once)
    monkeypatch.setattr(main, "auth", auth)
    monkeypatch.setattr(main, "sleep", lambda _: None)
    if code == "23505":
        with pytest.raises(DBAPIError) as caught:
            main.sync_push(batch=main.SyncBatch(operations=[]), request=request, ident=ident, db=db)
        assert caught.value is error
        assert events == ["attempt"]
    else:
        with pytest.raises(HTTPException) as caught:
            main.sync_push(batch=main.SyncBatch(operations=[]), request=request, ident=ident, db=db)
        assert caught.value.status_code == 503
        assert caught.value.headers["Retry-After"] == "1"
        assert caught.value.detail["code"] == "SYNC_RETRY_REQUIRED"
        assert events == ["attempt", "rollback", "auth"] * 2 + ["attempt", "rollback"]


@pytest.mark.parametrize("revoked", ["session", "csrf"])
def test_sync_retry_stops_when_auth_is_revoked(monkeypatch, retry_identity, revoked):
    from app import main

    request, ident = retry_identity
    events = []
    db = SimpleNamespace(rollback=lambda: events.append("rollback"))
    orig = Exception("deadlock")
    orig.sqlstate = "40P01"

    def once(*args):
        events.append("attempt")
        raise DBAPIError(None, None, orig)

    def auth(req, session):
        assert req is request and session is db
        events.append("auth")
        if revoked == "session":
            raise HTTPException(401, {"code": "AUTH_REQUIRED"})
        return {**ident, "session": SimpleNamespace(csrf_token="new-csrf")}

    monkeypatch.setattr(main, "_sync_push_once", once)
    monkeypatch.setattr(main, "auth", auth)
    monkeypatch.setattr(main, "sleep", lambda _: None)
    with pytest.raises(HTTPException) as caught:
        main.sync_push(batch=main.SyncBatch(operations=[]), request=request, ident=ident, db=db)
    assert caught.value.status_code == (401 if revoked == "session" else 403)
    assert caught.value.detail["code"] == ("AUTH_REQUIRED" if revoked == "session" else "CSRF_REQUIRED")
    assert events == ["attempt", "rollback", "auth"]


def test_sync_retry_rejects_changed_tenant(monkeypatch, retry_identity):
    from app import main

    request, ident = retry_identity
    events = []
    db = SimpleNamespace(rollback=lambda: events.append("rollback"))
    orig = Exception("deadlock")
    orig.sqlstate = "40P01"

    def once(*args):
        events.append("attempt")
        raise DBAPIError(None, None, orig)

    def auth(req, session):
        assert req is request and session is db
        events.append("auth")
        return {**ident, "tenant": SimpleNamespace(id="other")}

    monkeypatch.setattr(main, "_sync_push_once", once)
    monkeypatch.setattr(main, "auth", auth)
    monkeypatch.setattr(main, "sleep", lambda _: None)
    with pytest.raises(HTTPException) as caught:
        main.sync_push(batch=main.SyncBatch(operations=[]), request=request, ident=ident, db=db)
    assert caught.value.status_code == 401
    assert caught.value.detail["code"] == "INVALID_SESSION"
    assert events == ["attempt", "rollback", "auth"]


def test_sync_retries_database_error_during_reauthentication(monkeypatch, retry_identity):
    from app import main

    request, ident = retry_identity
    events = []
    db = SimpleNamespace(rollback=lambda: events.append("rollback"))
    orig = Exception("serialization failure")
    orig.sqlstate = "40001"

    def once(*args):
        events.append("attempt")
        if events.count("attempt") == 1:
            raise DBAPIError(None, None, orig)
        return {"results": []}

    def auth(req, session):
        assert req is request and session is db
        events.append("auth")
        if events.count("auth") == 1:
            raise DBAPIError(None, None, orig)
        return ident

    monkeypatch.setattr(main, "_sync_push_once", once)
    monkeypatch.setattr(main, "auth", auth)
    monkeypatch.setattr(main, "sleep", lambda _: None)
    assert main.sync_push(batch=main.SyncBatch(operations=[]), request=request, ident=ident, db=db) == {"results": []}
    assert events == ["attempt", "rollback", "auth", "rollback", "auth", "attempt"]
