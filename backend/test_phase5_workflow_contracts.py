"""Round-trip every registered record family through the actual sync API."""
import pytest

from fastapi.testclient import TestClient
from api_test_support import Member, PASSWORD, make_tenant
from app.main import app
from app.approval_rules import WORKFLOWS
from app.record_registry import RECORD_TYPES, default_status
from app.models import uid
from app.policy import can_write_type


@pytest.fixture(scope="module")
def owner():
    return Member(make_tenant(), "ADMIN")


@pytest.fixture(scope="module")
def fresh_browser(owner):
    with TestClient(app) as client:
        response = client.post("/api/v1/auth/login", json={"email": owner.email, "password": PASSWORD})
        assert response.status_code == 200
        yield client


@pytest.fixture(scope="module")
def viewer():
    return Member(make_tenant(), "VIEWER")


@pytest.mark.parametrize("record_type", sorted(RECORD_TYPES))
def test_empty_submission_and_viewer_permissions(owner, viewer, record_type):
    flow = WORKFLOWS.get(record_type)
    status = flow.initial[0] if flow else default_status(record_type)
    empty = owner.push(record_type, uid(), "create", {"status": status, "record": {"notes": "  "}})
    if empty["status"] == "accepted":
        assert empty["data"]["status"] == status  # Drafts must not release themselves.
    else:
        assert empty["status"] == "rejected", empty
    denied = viewer.push(record_type, uid(), "create", {"status": status, "record": {"notes": "test"}})
    expected = "accepted" if can_write_type("VIEWER", [], record_type) else "rejected"
    assert denied["status"] == expected, denied


@pytest.mark.parametrize("record_type", sorted(RECORD_TYPES))
def test_family_save_edit_and_fresh_pull(owner, fresh_browser, record_type):
    ident = uid()
    flow = WORKFLOWS.get(record_type)
    status = flow.initial[0] if flow else default_status(record_type)
    payload = {"notes": "Phase 5  original"}
    if record_type == "vacuumLogs":
        payload["vacuumLeakRate"] = 0
    created = owner.push(record_type, ident, "create", {"status": status, "record": payload})
    assert created["status"] == "accepted", created
    updated = owner.push(record_type, ident, "update", {"record": {"notes": "Phase 5  edited"}}, version=1)
    if record_type == "signatures":
        assert updated["status"] == "rejected", updated
    else:
        assert updated["status"] == "accepted", updated
    items = owner.pull()[0]
    latest = [item for item in items if item["entity_id"] == ident][-1]
    assert latest["data"]["payload"]["notes"] == ("Phase 5  original" if record_type == "signatures" else "Phase 5  edited")
    response = fresh_browser.get(f"/api/v1/records/{record_type}/{ident}")
    assert response.status_code == 200
    assert response.json()["payload"] == latest["data"]["payload"]
