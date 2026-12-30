from app.record_validation import validate_record


def check(payload, status="DRAFT", record_type="test", creating=False, creator_id="other"):
    return validate_record(record_type, payload, status, creating=creating,
                           creator_id=creator_id, actor_id="actor")


def test_numeric_boundaries():
    assert check({"humidity": 100, "powerFactor": 1}) == {}
    assert set(check({"humidity": 101, "powerFactor": "NaN"})) == {"humidity", "powerFactor"}
    assert "slope1Pct" in check({"slope1Pct": 101})


def test_release_requires_draft_and_distinct_actor():
    assert "status" in check({}, "APPROVED", creating=True)
    assert "status" in check({}, "APPROVED", creator_id="actor")
    assert check({}, "APPROVED") == {}


def test_permit_hazards():
    assert "hazardType" in check({}, "ISSUED", "permit_to_work")


def test_approval_requires_role_reviewer_and_current_actor():
    base = {"preparedById": "preparer", "reviewedById": "reviewer", "approvedById": "approver"}
    args = {"creating": False, "creator_id": "preparer", "actor_id": "approver",
            "previous_status": "REVIEWED", "previous_payload": dict(base), "review_verified": True}
    assert validate_record("documents", base, "APPROVED", actor_roles={"PLANT_HEAD"}, **args) == {}
    assert "status" in validate_record("documents", base, "APPROVED", actor_roles={"VIEWER"}, **args)
    assert "approvedById" in validate_record("documents", {**base, "approvedById": "other"},
                                             "APPROVED", actor_roles={"PLANT_HEAD"}, **args)


def test_protection_ratio_and_transition():
    args = {"creating": False, "creator_id": "preparer", "actor_id": "approver",
            "previous_status": "DRAFT", "actor_roles": {"PLANT_HEAD"}}
    errors = validate_record("protectionSettings", {"hvCtRatio": "600/0", "otiTripC": 999},
                             "APPROVED", **args)
    assert {"status", "hvCtRatio", "reviewedById", "approvedById"} <= errors.keys()


def test_vacuum_leak_result_is_derived_at_boundary():
    for rate, expected in [(0, True), (149.99, True), (150, False), (151, False)]:
        payload = {"vacuumLeakRate": rate}
        assert check(payload, record_type="vacuumLogs") == {}
        assert payload["leakRatePass"] is expected
        assert check({**payload, "leakRatePass": not expected}, record_type="vacuumLogs")["leakRatePass"]


def test_vacuum_missing_and_invalid_readings_cannot_pass():
    payload = {}
    assert check(payload, record_type="vacuumLogs") == {}
    assert payload["leakRatePass"] is None
    assert "leakRatePass" in check({"leakRatePass": True}, record_type="vacuumLogs")
    for rate in [-1, "NaN", "Infinity", " ", True, "invalid"]:
        assert "vacuumLeakRate" in check({"vacuumLeakRate": rate}, record_type="vacuumLogs")
    assert "leakRatePass" in check({"vacuumLeakRate": 1, "leakRatePass": "true"}, record_type="vacuumLogs")
