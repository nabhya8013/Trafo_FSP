"""Disposable PostgreSQL/API fixture for scripts/phase8_load.py."""

import os
import socket
import subprocess
import sys
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4
from urllib.parse import urlsplit, urlunsplit

import psycopg
from argon2 import PasswordHasher


def local_postgres(url):
    parsed = urlsplit(url.replace("postgresql+psycopg://", "postgresql://", 1))
    if parsed.scheme != "postgresql" or parsed.hostname not in {"localhost", "127.0.0.1", "::1"}:
        raise ValueError("PHASE8_ADMIN_URL must be local PostgreSQL")
    if parsed.path != "/postgres" or parsed.query or parsed.fragment:
        raise ValueError("PHASE8_ADMIN_URL must target the postgres maintenance database")
    return parsed


def available_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@contextmanager
def fixture(admin_url, backend_dir=None):
    parsed = local_postgres(admin_url)
    backend_dir = Path(backend_dir or Path(__file__).parent).resolve()
    name = "phase8_test_" + uuid4().hex[:12]
    db_url = urlunsplit(parsed._replace(path="/" + name))
    db_admin = psycopg.connect(admin_url.replace("postgresql+psycopg://", "postgresql://", 1), autocommit=True)
    process = None
    created = False
    old_env = {key: os.environ.get(key) for key in ("DATABASE_URL", "APP_ENV", "UPLOAD_DIR")}
    with TemporaryDirectory(prefix="phase8_upload_") as uploads:
        env = dict(os.environ, DATABASE_URL=db_url, APP_ENV="development", UPLOAD_DIR=uploads)
        try:
            db_admin.execute(f'CREATE DATABASE "{name}"')
            created = True
            subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=backend_dir, env=env, check=True)
            # Import only after DATABASE_URL is set; app.db creates its engine at import time.
            os.environ.update({key: env[key] for key in ("DATABASE_URL", "APP_ENV", "UPLOAD_DIR")})
            from app.db import SessionLocal
            from app.models import Tenant, TenantMembership, User

            password = uuid4().hex + "!aA1"
            email = "phase8-" + uuid4().hex[:12] + "@example.test"
            with SessionLocal() as db:
                tenant = Tenant(name="Phase 8 disposable")
                user = User(email=email, display_name="Phase 8", password_hash=PasswordHasher().hash(password))
                db.add_all([tenant, user])
                db.flush()
                db.add(TenantMembership(tenant_id=tenant.id, user_id=user.id, role="ADMIN"))
                db.commit()
            port = available_port()
            process = subprocess.Popen([sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port), "--log-level", "error"], cwd=backend_dir, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            yield {"url": f"http://127.0.0.1:{port}", "db_url": db_url, "email": email, "password": password, "pid": process.pid}
        finally:
            try:
                if process:
                    process.terminate()
                    try:
                        process.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()
                if created:
                    if "app.db" in sys.modules:
                        sys.modules["app.db"].engine.dispose()
                    db_admin.execute("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = %s", (name,))
                    db_admin.execute(f'DROP DATABASE "{name}"')
            finally:
                db_admin.close()
                for key, value in old_env.items():
                    if value is None:
                        os.environ.pop(key, None)
                    else:
                        os.environ[key] = value
