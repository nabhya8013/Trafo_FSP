"""Per-type record permissions, on the direct routes and through sync."""
from uuid import uuid4

import pytest

from site_test_support import Site
from app.policy import ALL_ROLES, RECORD_TYPE_READERS, RECORD_TYPE_WRITERS, can_read_type, can_write_type
from app.record_registry import RECORD_TYPES
from app.record_validation import APPROVAL_ROLES


@pytest.fixture(scope="module")
def site():
    return Site()


def test_every_record_type_is_mapped_and_nothing_else():
    assert set(RECORD_TYPE_WRITERS) == set(RECORD_TYPES)
    assert set(RECORD_TYPE_READERS) <= set(RECORD_TYPES)
    for record_type, writers in RECORD_TYPE_WRITERS.items():
        assert "ADMIN" in writers and writers <= ALL_ROLES, record_type


def test_unknown_types_fail_closed():
    assert not can_write_type("ADMIN", [], "newTable")
    assert not can_read_type("ADMIN", [], "newTable")


def test_field_engineer_matches_manufacturer_engineer():
    for record_type in RECORD_TYPES:
        for check in (can_write_type, can_read_type):
            assert check("FIELD_ENGINEER", [], record_type) == check("MANUFACTURER_ENGINEER", [], record_type), record_type


def test_approvers_and_writers_can_reach_their_records():
    for record_type, approvers in APPROVAL_ROLES.items():
        assert set(approvers) <= RECORD_TYPE_WRITERS[record_type], record_type
    for record_type, readers in RECORD_TYPE_READERS.items():
        assert RECORD_TYPE_WRITERS[record_type] <= readers, record_type


def test_extra_role_grants_a_type_but_extra_admin_does_not():
    assert not can_write_type("VIEWER", [], "test")
    assert can_write_type("VIEWER", ["QA_INSPECTOR"], "test")
    assert not can_write_type("VIEWER", ["ADMIN"], "test")


@pytest.mark.parametrize("record_type,refused", [
    ("protectionSettings", {"CUSTOMER_REP", "VIEWER", "SAFETY_OFFICER"}),
    ("chargingClearances", {"CUSTOMER_REP", "VIEWER", "THIRD_PARTY_INSPECTOR"}),
    ("permit_to_work", {"CUSTOMER_REP", "VIEWER", "MANUFACTURER_ENGINEER", "QA_INSPECTOR"}),
    ("costBudgets", {"CUSTOMER_REP", "VIEWER", "MANUFACTURER_ENGINEER", "PLANT_HEAD"}),
    ("test", {"CUSTOMER_REP", "VIEWER", "PROJECT_MANAGER"}),
])
def test_roles_without_the_screen_are_refused(record_type, refused):
    assert not refused & RECORD_TYPE_WRITERS[record_type]


def test_screens_open_to_outside_roles_keep_working():
    assert RECORD_TYPE_WRITERS["complaints"] == ALL_ROLES
    assert {"CUSTOMER_REP", "THIRD_PARTY_INSPECTOR"} <= RECORD_TYPE_WRITERS["signatures"]
    assert "CUSTOMER_REP" in RECORD_TYPE_WRITERS["workCertificates"]
    assert "THIRD_PARTY_INSPECTOR" in RECORD_TYPE_WRITERS["test"]
    assert "SAFETY_OFFICER" in RECORD_TYPE_WRITERS["permit_to_work"]


def test_only_commercial_and_dispatch_data_is_read_restricted():
    commercial = {"ADMIN", "SERVICE_MANAGER", "PLANT_HEAD"}
    for record_type in ("costBudgets", "costActuals", "procurementOrders"):
        assert {role for role in ALL_ROLES if can_read_type(role, [], record_type)} == commercial
    assert {role for role in ALL_ROLES if not can_read_type(role, [], "factoryDispatchData")} == {
        "CUSTOMER_REP", "THIRD_PARTY_INSPECTOR", "VIEWER"}
    assert can_read_type("VIEWER", [], "defect")
    assert can_read_type("VIEWER", [], "project") and can_read_type("VIEWER", [], "transformer")


@pytest.mark.parametrize("role", sorted(ALL_ROLES))
def test_matrix_is_enforced_on_direct_routes_and_sync(site, role):
    member = site.member(role)
    order = site.admin.create("workOrders", {"transformer_id": site.transformer_id}).json()["id"]
    for record_type in sorted(RECORD_TYPES):
        allowed = role in RECORD_TYPE_WRITERS[record_type]
        entity_id, record = site.browser_record(record_type, actor_id=member.id)
        if role == "CUSTOMER_REP" and record.get("workOrderId"):
            record["workOrderId"] = order  # customers can only name an order they can see
        pushed = member.push(record_type, entity_id, "create", record)
        business = {k: v for k, v in record.items() if k not in {"id", "status", "createdAt", "updatedAt"}}
        created = member.create(record_type, {"status": record.get("status"), "payload": business})
        if record_type == "workCertificates" and role == "CUSTOMER_REP":
            # Customers may accept or reject a certificate, never issue one.
            for response in (pushed["error"], created.json()["detail"]):
                assert response["code"] == "INVALID_RECORD" and "record" in response["details"], response
        elif allowed:
            assert pushed["status"] == "accepted", (record_type, pushed)
            assert created.status_code == 200, (record_type, created.text)
        else:
            assert pushed["error"]["code"] == "FORBIDDEN", (record_type, pushed)
            assert created.status_code == 403, (record_type, created.text)
            assert created.json()["detail"]["code"] == "FORBIDDEN"


@pytest.mark.parametrize("record_type", ["protectionSettings", "chargingClearances"])
def test_customer_rep_cannot_change_or_delete_protected_records(site, record_type):
    entity_id, record = site.browser_record(record_type, actor_id=site.admin.id)
    assert site.admin.push(record_type, entity_id, "create", record)["status"] == "accepted"
    customer = site.member("CUSTOMER_REP")
    path = f"/api/v1/records/{record_type}/{entity_id}"
    assert customer.push(record_type, entity_id, "update", {"notes": "x"})["error"]["code"] == "FORBIDDEN"
    assert customer.push(record_type, entity_id, "delete", {})["error"]["code"] == "FORBIDDEN"
    assert customer.client.patch(path, json={"base_version": 1, "payload": {"notes": "x"}}).status_code == 403
    assert customer.client.request("DELETE", path, json={}).status_code == 403
    assert site.admin.client.get(path).json()["version"] == 1


def test_unknown_type_is_still_reported_as_unknown(site):
    assert site.admin.create("newTable", {}).status_code == 422
    assert site.admin.push("newTable", str(uuid4()), "create", {})["error"]["code"] == "UNKNOWN_ENTITY"


def test_operation_repeated_within_one_batch(site):
    entity_id, record = site.browser_record("photoLog")
    first = {"operation_id": "repeat-" + entity_id, "device_id": "test", "entity_type": "photoLog",
             "entity_id": entity_id, "kind": "create", "data": record}
    changed = {**first, "data": {**record, "caption": "Changed"}}
    response = site.admin.client.post("/api/v1/sync/push", json={"operations": [first, first, changed]})
    assert response.status_code == 200, response.text
    results = response.json()["results"]
    assert [r["status"] for r in results] == ["accepted", "accepted", "rejected"]
    assert results[2]["error"]["code"] == "IDEMPOTENCY_KEY_REUSE"
