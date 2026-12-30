"""Guard and accounting checks for the disposable load runner."""

import importlib.util
from pathlib import Path
from types import SimpleNamespace

import pytest

import phase8_load_fixture
from phase8_load_fixture import local_postgres


SPEC = importlib.util.spec_from_file_location("phase8_load", Path(__file__).resolve().parents[1] / "scripts" / "phase8_load.py")
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


@pytest.mark.parametrize("url", ["https://example.com", "http://192.168.1.1:8000", "https://127.0.0.1:8000"])
def test_nonlocal_api_rejected(url):
    with pytest.raises(ValueError):
        MODULE.local_target(url)


@pytest.mark.parametrize("url", ["postgresql://host/postgres", "postgresql://localhost/production", "sqlite:///postgres",
                                "postgresql://localhost/postgres?host=remote.example", "postgresql://localhost/postgres?hostaddr=8.8.8.8"])
def test_nonlocal_or_nonmaintenance_db_rejected(url):
    with pytest.raises(ValueError):
        local_postgres(url)


def test_summary_counts_errors_and_percentiles():
    rows = [{"name": "read", "ms": n, "status": 200 if n < 3 else 500, "ok": n < 3, "bytes": 4} for n in (1, 2, 3)]
    result = MODULE.summarize(rows)["read"]
    assert result["count"] == 3 and result["errors"] == 1
    assert result["p95_ms"] == 2 and result["bytes"] == 12


def test_expected_conflict_is_reported_separately():
    conflict = MODULE.expected_conflict({"name": "race", "ms": 12, "status": 409, "code": "VERSION_CONFLICT", "ok": False, "bytes": 8})
    summary = MODULE.summarize([conflict])["race"]
    assert summary["errors"] == 0 and summary["expected_conflicts"] == 1


def test_sync_result_checks_inner_status():
    row = {"ok": True, "code": None}
    checked, _ = MODULE.sync_result(row, {"results": [{"status": "rejected"}]})
    assert not checked["ok"] and checked["code"] == "SYNC_UNEXPECTED_RESULT"


def test_fixture_does_not_drop_when_create_fails(monkeypatch):
    calls = []
    class Admin:
        def execute(self, statement, *_):
            calls.append(statement)
            raise RuntimeError("create failed")
        def close(self):
            calls.append("close")
    monkeypatch.setattr(phase8_load_fixture.psycopg, "connect", lambda *_, **__: Admin())
    monkeypatch.setenv("DATABASE_URL", "original")
    monkeypatch.setenv("UPLOAD_DIR", "original-upload")
    with pytest.raises(RuntimeError, match="create failed"):
        with phase8_load_fixture.fixture("postgresql://user@127.0.0.1/postgres"):
            pass
    assert len([call for call in calls if call.startswith("CREATE DATABASE")]) == 1
    assert not any(call.startswith("DROP DATABASE") for call in calls)
    assert calls[-1] == "close"
    assert phase8_load_fixture.os.environ["DATABASE_URL"] == "original"
    assert phase8_load_fixture.os.environ["UPLOAD_DIR"] == "original-upload"


def test_thresholds_use_provisional_endpoint_budgets():
    rows = [{"name": name, "ms": ms, "status": 200, "ok": True, "bytes": 1}
            for name, ms in (("projects", 501), ("sync_update", 1001), ("attachment_download", 2001), ("record_patch", 999))]
    failures = MODULE.threshold_failures(MODULE.summarize(rows))
    assert {name: item["limit_ms"] for name, item in failures.items()} == {
        "projects": 500, "sync_update": 1000, "attachment_download": 2000}


def test_stop_guard_on_error_memory_and_consecutive_5xx():
    ok = {"ok": True, "status": 200}
    failed = {"ok": False, "status": 500}
    guard = MODULE.StopGuard(1, lambda _: 100)
    guard.observe(ok)
    guard.observe(failed)
    assert guard.event.is_set() and guard.reason == "UNEXPECTED_ERROR_RATE_OVER_1_PERCENT"
    guard = MODULE.StopGuard(1, lambda _: 1024 ** 3 + 1)
    guard.observe(ok)
    assert guard.reason == "RSS_OVER_1_GIB"
    guard = MODULE.StopGuard(1, lambda _: 100)
    guard.count = 2000
    for _ in range(20):
        guard.observe(failed)
    assert guard.reason == "TWENTY_CONSECUTIVE_5XX"


def test_measured_upload_budget_rejected_before_fixture():
    with pytest.raises(ValueError, match="100 MiB"):
        MODULE.run(SimpleNamespace(workers=2, iterations=100, batch_size=1, upload_kib=1024, seconds=60))


def test_zero_duration_rejected_before_fixture():
    with pytest.raises(ValueError, match="Duration must be positive"):
        MODULE.run(SimpleNamespace(seconds=0))


def test_measured_write_thresholds():
    rows = [{"name": name, "ms": ms, "status": 200, "ok": True, "bytes": 1}
            for name, ms in (("record_patch_measured", 1001), ("attachment_upload_measured", 2001))]
    assert set(MODULE.threshold_failures(MODULE.summarize(rows))) == {row["name"] for row in rows}
