"""Work the screens offer must be accepted by the server, in the order they save it.

A refused change stays on the device as a failed item, so each case here is
either accepted, or listed as something the screen no longer offers.
"""
import pytest

from app.policy import RECORD_TYPE_WRITERS
from site_test_support import RECORDS, Site

# On screen only the creator (or an administrator) may change these once saved.
CREATOR_ONLY = {
    "commissioning", "post_commissioning", "test", "dga", "oil_quality", "dielectricTests",  # signed results
    "documents", "protectionSettings", "costActuals", "hotWorkPermits", "workCertificates",
    "workOrders", "chargingClearances", "incident", "defect", "loto",      # colleagues have limited fields
    "signatures",                                                          # signed step by step
}
SHIFT_LOGS = {
    "vacuumLogs": {"processType": "VACUUM_FINAL", "vacuumLeakRate": 160, "status": "IN_PROGRESS"},
    "preCommTests": {"testType": "IR_PI_WINDING", "testDate": "2026-01-05", "overallResult": "PENDING", "rawData": {}},
    "postCommLogs": {"logType": "TEMPERATURE_CHECK", "logDateTime": "2026-01-05T10:00", "status": "PENDING"},
    "postChargingChecks": {"checkType": "VOLTAGE", "checkDateTime": "2026-01-05T10:00", "overallStatus": "PENDING"},
}


@pytest.fixture(scope="module")
def site():
    return Site()


@pytest.fixture(scope="module")
def people(site):
    return {name: site.member(role) for name, role in {
        "engineer": "MANUFACTURER_ENGINEER", "colleague": "MANUFACTURER_ENGINEER", "qa": "QA_INSPECTOR",
        "qa2": "QA_INSPECTOR", "manager": "SERVICE_MANAGER", "head": "PLANT_HEAD", "safety": "SAFETY_OFFICER"}.items()}


def accepted(result):
    assert result["status"] == "accepted", result
    return result


def refused(result, code):
    assert result["status"] == "rejected" and result["error"]["code"] == code, result
    return result


@pytest.mark.parametrize("record_type", sorted(RECORDS))
def test_a_colleague_can_continue_what_the_screen_lets_them_edit(site, record_type):
    writers = RECORD_TYPE_WRITERS[record_type]
    role = next(r for r in ("SERVICE_MANAGER", "MANUFACTURER_ENGINEER", "SAFETY_OFFICER", "QA_INSPECTOR") if r in writers)
    author, colleague = site.member(role), site.member(role)
    entity_id, data = site.browser_record(record_type, actor_id=author.id)
    accepted(author.push(record_type, entity_id, "create", {**data, "createdById": author.id}))
    accepted(author.push(record_type, entity_id, "update", {**data, "createdById": author.id}, base_version=1))
    if record_type == "signatures":
        return
    changed = {**data, "createdById": author.id, "description": "Changed by the next shift"}
    result = colleague.push(record_type, entity_id, "update", changed, base_version=2)
    if record_type in CREATOR_ONLY:
        refused(result, "NOT_OWNER")
    else:
        accepted(result)


@pytest.mark.parametrize("record_type", SHIFT_LOGS)
def test_a_shift_log_is_completed_by_a_colleague(site, people, record_type):
    data = {"id": f"log-{record_type}", "transformerId": site.transformer_id, **SHIFT_LOGS[record_type]}
    accepted(people["engineer"].push(record_type, data["id"], "create", data))
    accepted(people["colleague"].push(record_type, data["id"], "update", {**data, "notes": "Night shift"}, base_version=1))
    accepted(people["qa"].push(record_type, data["id"], "update",
                               {**data, "notes": "Night shift", "overallResult": "PASS"}, base_version=2))
    # Still not theirs to move, approve or delete, nor anybody's without the type's role.
    refused(people["colleague"].push(record_type, data["id"], "update", {**data, "transformerId": None}, base_version=3), "NOT_OWNER")
    assert people["colleague"].push(record_type, data["id"], "update", {"status": "APPROVED"}, base_version=3)["status"] == "rejected"
    refused(people["colleague"].push(record_type, data["id"], "delete", {}, base_version=3), "NOT_OWNER")
    assert people["safety"].push(record_type, data["id"], "update", {"notes": "x"}, base_version=3)["status"] == "rejected"


def test_whoever_changed_a_vacuum_log_cannot_review_its_result(site, people):
    review = {"resultOverride": {"result": True, "reason": "Independent calibrated retest verified"}}
    data = {"transformerId": site.transformer_id, **SHIFT_LOGS["vacuumLogs"]}
    accepted(people["engineer"].push("vacuumLogs", "review", "create", data))
    # Measurement and review in one change, then as two changes.
    refused(people["qa"].push("vacuumLogs", "review", "update", {"vacuumLeakRate": 170, **review}, base_version=1), "INVALID_RECORD")
    accepted(people["qa"].push("vacuumLogs", "review", "update", {"vacuumLeakRate": 170}, base_version=1))
    result = refused(people["qa"].push("vacuumLogs", "review", "update", review, base_version=2), "INVALID_RECORD")
    assert "resultOverride" in result["error"]["details"]
    direct = people["qa"].client.post("/api/v1/records/vacuumLogs/review/result-override",
                                      json={**review["resultOverride"], "version": 2})
    assert direct.status_code == 422, direct.text
    # The engineers who measured hold no reviewing role; an uninvolved inspector does.
    assert people["colleague"].push("vacuumLogs", "review", "update", review, base_version=2)["status"] == "rejected"
    accepted(people["qa2"].push("vacuumLogs", "review", "update", review, base_version=2))
    # An earlier review does not turn the reviewer into an author.
    again = {"resultOverride": {"result": False, "reason": "Reviewed the original measurement again"}}
    accepted(people["qa2"].push("vacuumLogs", "review", "update", again, base_version=3))
    # The shift may still add a note, but not touch the reviewed measurement.
    accepted(people["colleague"].push("vacuumLogs", "review", "update", {"notes": "Pump serviced"}, base_version=4))
    refused(people["colleague"].push("vacuumLogs", "review", "update", {"vacuumLeakRate": 1}, base_version=5), "INVALID_RECORD")
