"""Project/transformer PATCH and sync updates make the same write decisions."""
from types import SimpleNamespace
from uuid import uuid4

import pytest

from api_test_support import Member, make_tenant


@pytest.fixture(params=["project", "transformer"])
def pair(request):
    kind = request.param
    tenant = make_tenant()
    admin = Member(tenant, "ADMIN")
    payload = {"operatingCountry": "India", "frequencyHz": 50, "governingProfile": "IS",
               "notes": "original", "nullable": "present", "nested": {"keep": 1}}
    if kind == "transformer":
        project = admin.ok("POST", "projects", {"name": "Parent", "payload": {}})["id"]
        bodies = [{"tag": tag, "project_id": project, "payload": payload} for tag in ("Direct", "Sync")]
    else:
        project = None
        bodies = [{"name": name, "payload": payload} for name in ("Direct", "Sync")]
    rows = [admin.ok("POST", kind + "s", body) for body in bodies]
    return SimpleNamespace(kind=kind, tenant=tenant, admin=admin, direct=rows[0]["id"],
                           sync=rows[1]["id"], payload=payload, project=project)


def patch(pair, data, version, member=None):
    return (member or pair.admin).call("PATCH", f"{pair.kind}s/{pair.direct}",
                                       {**data, "base_version": version})


def push(pair, data, version, member=None):
    return (member or pair.admin).push(pair.kind, pair.sync, "update", data, version)


def rows(pair):
    return [pair.admin.ok("GET", f"{pair.kind}s/{ident}") for ident in (pair.direct, pair.sync)]


def accepted(direct, synced):
    assert direct.status_code == 200, direct.text
    assert synced["status"] == "accepted", synced
    return direct.json(), synced["data"]


def test_partial_payload_and_explicit_field_null_are_preserved(pair):
    direct, synced = accepted(patch(pair, {"payload": {"notes": "changed", "nullable": None}}, 1),
                              push(pair, {"payload": {"notes": "changed", "nullable": None}}, 1))
    expected = {**pair.payload, "notes": "changed", "nullable": None}
    for row in (direct, synced, *rows(pair)):
        assert row["payload"] == expected
        assert row["version"] == 2
    assert direct["validation_state"] == synced["validation_state"]


def test_null_and_empty_payload_do_not_erase_existing_fields(pair):
    for version, data in ((1, {"payload": None}), (2, {"payload": {}})):
        direct, synced = accepted(patch(pair, data, version), push(pair, data, version))
        assert direct["payload"] == synced["payload"] == pair.payload
        assert direct["version"] == synced["version"] == version + 1
    assert all(row["payload"] == pair.payload for row in rows(pair))


def test_omitted_payload_and_scalar_update_preserve_fields(pair):
    key = "name" if pair.kind == "project" else "tag"
    direct, synced = accepted(patch(pair, {key: "Changed direct"}, 1),
                              push(pair, {key: "Changed sync"}, 1))
    assert direct[key] == "Changed direct" and synced[key] == "Changed sync"
    assert direct["payload"] == synced["payload"] == pair.payload
    if pair.kind == "transformer":
        assert direct["project_id"] == synced["project_id"] == pair.project


def test_flat_sync_payload_matches_direct_patch(pair):
    direct, synced = accepted(patch(pair, {"payload": {"notes": "flat", "nullable": None}}, 1),
                              push(pair, {"notes": "flat", "nullable": None}, 1))
    assert direct["payload"] == synced["payload"] == {**pair.payload, "notes": "flat", "nullable": None}


def test_flat_sync_aliases_do_not_leak_into_payload(pair):
    key, alias = ("name", "title") if pair.kind == "project" else ("tag", "tagNumber")
    direct_data = {key: "Direct alias", "payload": {"notes": "aliased"}}
    sync_data = {alias: "Sync alias", "notes": "aliased"}
    if pair.kind == "transformer":
        sync_data["projectId"] = pair.project
    direct, synced = accepted(patch(pair, direct_data, 1), push(pair, sync_data, 1))
    assert (direct[key], synced[key]) == ("Direct alias", "Sync alias")
    assert direct["payload"] == synced["payload"] == {**pair.payload, "notes": "aliased"}
    assert all(row["payload"] == direct["payload"] for row in rows(pair))


def test_legacy_flat_sync_alias_wins_over_stale_canonical_field(pair):
    key, alias = ("name", "title") if pair.kind == "project" else ("tag", "tagNumber")
    # Use distinct values for the two rows because transformer tags are unique.
    direct, synced = accepted(
        patch(pair, {key: "Direct new", "payload": {"notes": "legacy"}}, 1),
        push(pair, {key: "Sync", alias: "Sync new", "notes": "legacy"}, 1))
    assert (direct[key], synced[key]) == ("Direct new", "Sync new")
    assert direct["payload"] == synced["payload"] == {**pair.payload, "notes": "legacy"}
    stored_direct, stored_sync = rows(pair)
    assert (stored_direct[key], stored_sync[key]) == ("Direct new", "Sync new")
    assert stored_direct["payload"] == stored_sync["payload"] == direct["payload"]


def test_explicit_nested_business_keys_are_not_treated_as_aliases(pair):
    business = {"title": "Business title", "tagNumber": "Business tag"}
    direct, synced = accepted(patch(pair, {"payload": business}, 1), push(pair, {"payload": business}, 1))
    assert direct["payload"] == synced["payload"] == {**pair.payload, **business}
    key = "name" if pair.kind == "project" else "tag"
    assert (direct[key], synced[key]) == ("Direct", "Sync")


def test_existing_display_alias_tracks_scalar_updates_without_overwriting_explicit_payload(pair):
    field, alias = ("name", "title") if pair.kind == "project" else ("tag", "tagNumber")
    accepted(patch(pair, {"payload": {alias: "Legacy"}}, 1), push(pair, {"payload": {alias: "Legacy"}}, 1))
    direct, synced = accepted(patch(pair, {field: "Updated direct"}, 2), push(pair, {field: "Updated sync"}, 2))
    assert (direct["payload"][alias], synced["payload"][alias]) == ("Updated direct", "Updated sync")
    direct, synced = accepted(patch(pair, {field: "Another direct", "payload": {alias: "Explicit"}}, 3),
                              push(pair, {field: "Another sync", "payload": {alias: "Explicit"}}, 3))
    assert direct["payload"][alias] == synced["payload"][alias] == "Explicit"


@pytest.mark.parametrize("field", ["identity", "status"])
def test_required_scalar_null_is_rejected(pair, field):
    key = ("name" if pair.kind == "project" else "tag") if field == "identity" else field
    direct, synced = patch(pair, {key: None}, 1), push(pair, {key: None}, 1)
    assert (direct.status_code, direct.json()["detail"]["code"]) == (422, "INVALID_FIELD")
    assert (synced["status"], synced["error"]["code"]) == ("rejected", "INVALID_FIELD")
    assert all(row["version"] == 1 and row["payload"] == pair.payload for row in rows(pair))


@pytest.mark.parametrize("field,value", [("identity", " "), ("identity", "x" * 201),
                                         ("status", " "), ("status", "x" * 41)])
def test_invalid_scalar_fields_are_rejected_by_both_paths(pair, field, value):
    key = ("name" if pair.kind == "project" else "tag") if field == "identity" else field
    direct, synced = patch(pair, {key: value}, 1), push(pair, {key: value}, 1)
    assert (direct.status_code, direct.json()["detail"]["code"]) == (422, "INVALID_FIELD")
    assert (synced["status"], synced["error"]["code"]) == ("rejected", "INVALID_FIELD")
    assert all(row["version"] == 1 and row["payload"] == pair.payload for row in rows(pair))


def test_validation_uses_merged_payload_and_rejections_do_not_write(pair):
    # India is already stored, so changing only the frequency must still fail.
    data = {"payload": {"frequencyHz": 60}}
    direct, synced = patch(pair, data, 1), push(pair, data, 1)
    assert (direct.status_code, direct.json()["detail"]["code"]) == (422, "ENGINEERING_DATA_REJECTED")
    assert (synced["status"], synced["error"]["code"]) == ("rejected", "ENGINEERING_DATA_REJECTED")
    assert all(row["payload"] == pair.payload and row["version"] == 1 for row in rows(pair))
    # Changing both dependent fields together is valid.
    data = {"payload": {"operatingCountry": "United States", "frequencyHz": 60}}
    direct, synced = accepted(patch(pair, data, 1), push(pair, data, 1))
    assert direct["payload"] == synced["payload"] == {**pair.payload, **data["payload"]}
    assert direct["validation_state"] == synced["validation_state"]


def test_review_override_requires_admin_and_two_confirmations(pair):
    data = {"payload": {"operatingCountry": "Japan"}, "override_confirmations": 2,
            "override_reason": "Verified regional profile"}
    manager = Member(pair.tenant, "PROJECT_MANAGER")
    direct, synced = patch(pair, data, 1, manager), push(pair, data, 1, manager)
    assert (direct.status_code, direct.json()["detail"]["code"]) == (422, "ENGINEERING_REVIEW_REQUIRED")
    assert (synced["status"], synced["error"]["code"]) == ("rejected", "ENGINEERING_REVIEW_REQUIRED")
    assert all(row["version"] == 1 for row in rows(pair))
    direct, synced = accepted(patch(pair, data, 1), push(pair, data, 1))
    assert direct["validation_state"] == synced["validation_state"]
    assert direct["validation_state"]["overridden"] is True


def test_override_reason_is_trimmed_and_audited_without_payload_leakage(pair):
    reason = "  Verified regional profile  "
    controls = {"override_confirmations": 2, "override_reason": reason}
    direct, synced = accepted(
        patch(pair, {"payload": {"operatingCountry": "Japan"}, **controls}, 1),
        push(pair, {"operatingCountry": "Japan", **controls}, 1))
    expected = {**pair.payload, "operatingCountry": "Japan"}
    assert direct["payload"] == synced["payload"] == expected
    events = pair.admin.ok("GET", "audit?limit=100")["items"]
    for ident, action in ((pair.direct, pair.kind + ".update"), (pair.sync, "sync.accept")):
        matches = [event for event in events if event["entity_id"] == ident and event["action"] == action]
        assert len(matches) == 1
        details = matches[0]["details"]
        assert details["guardrail"]["overridden"] is True
        assert details["override_reason"] == reason.strip()


@pytest.mark.parametrize("controls,code", [
    ({"override_confirmations": 1.5}, "INVALID_OVERRIDE"),
    ({"override_confirmations": 3}, "INVALID_OVERRIDE"),
    ({"override_reason": 123}, "INVALID_FIELD"),
    ({"override_reason": "x" * 501}, "INVALID_FIELD"),
])
def test_invalid_override_controls_do_not_write(pair, controls, code):
    data = {"payload": {"notes": "must not save"}, **controls}
    direct, synced = patch(pair, data, 1), push(pair, data, 1)
    assert direct.status_code == 422, direct.text
    assert (synced["status"], synced["error"]["code"]) == ("rejected", code)
    assert all(row["version"] == 1 and row["payload"] == pair.payload for row in rows(pair))


def test_stale_versions_conflict_without_overwriting(pair):
    accepted(patch(pair, {"payload": {"notes": "new"}}, 1), push(pair, {"payload": {"notes": "new"}}, 1))
    direct, synced = patch(pair, {"payload": {"notes": "stale"}}, 1), push(pair, {"payload": {"notes": "stale"}}, 1)
    assert (direct.status_code, direct.json()["detail"]["code"]) == (409, "VERSION_CONFLICT")
    assert synced["status"] == "conflict"
    assert direct.json()["detail"]["details"]["current"]["version"] == synced["current"]["version"] == 2
    assert all(row["payload"]["notes"] == "new" and row["version"] == 2 for row in rows(pair))


@pytest.mark.parametrize("version_fields", [{}, {"base_version": None}], ids=["omitted", "null"])
def test_missing_version_conflicts_without_mutating_assets(pair, version_fields):
    before = rows(pair)
    data = {"payload": {"notes": "unversioned"}}
    direct = pair.admin.call("PATCH", f"{pair.kind}s/{pair.direct}", {**data, **version_fields})
    synced = pair.admin.ok("POST", "sync/push", {"operations": [{
        "operation_id": uuid4().hex, "device_id": "test", "entity_type": pair.kind,
        "entity_id": pair.sync, "kind": "update", "data": data, **version_fields,
    }]})["results"][0]
    assert (direct.status_code, direct.json()["detail"]["code"]) == (409, "VERSION_CONFLICT")
    assert synced["status"] == "conflict"
    assert direct.json()["detail"]["details"]["current"] == before[0]
    assert synced["current"] == before[1]
    assert rows(pair) == before


def test_role_and_tenant_boundaries(pair):
    viewer = Member(pair.tenant, "VIEWER")
    foreign = Member(make_tenant(), "ADMIN")
    data = {"payload": {"notes": "unauthorized"}}
    for member, status, code in ((viewer, 403, "FORBIDDEN"),
                                 (foreign, 404, pair.kind.upper() + "_NOT_FOUND")):
        direct, synced = patch(pair, data, 1, member), push(pair, data, 1, member)
        assert (direct.status_code, direct.json()["detail"]["code"]) == (status, code)
        assert synced["status"] == "rejected" and synced["error"]["code"] == (
            "FORBIDDEN" if member is viewer else "UNKNOWN_ENTITY")
        assert "data" not in synced and "current" not in synced
    assert all(row["payload"] == pair.payload and row["version"] == 1 for row in rows(pair))


@pytest.mark.parametrize("pair", ["transformer"], indirect=True)
def test_transformer_can_unlink_but_cannot_link_foreign_project(pair):
    foreign = Member(make_tenant(), "ADMIN")
    foreign_id = foreign.ok("POST", "projects", {"name": "Foreign"})["id"]
    data = {"project_id": foreign_id}
    direct, synced = patch(pair, data, 1), push(pair, data, 1)
    assert (direct.status_code, direct.json()["detail"]["code"]) == (404, "PROJECT_NOT_FOUND")
    assert (synced["status"], synced["error"]["code"]) == ("rejected", "PROJECT_NOT_FOUND")
    assert all(row["project_id"] == pair.project and row["version"] == 1 for row in rows(pair))
    direct, synced = accepted(patch(pair, {"project_id": None}, 1), push(pair, {"project_id": None}, 1))
    assert direct["project_id"] is synced["project_id"] is None
    assert all(row["project_id"] is None and row["payload"] == pair.payload for row in rows(pair))


@pytest.mark.parametrize("pair", ["transformer"], indirect=True)
def test_canonical_project_id_wins_over_alias_even_when_null(pair):
    direct, synced = accepted(patch(pair, {"project_id": None}, 1),
                              push(pair, {"project_id": None, "projectId": pair.project}, 1))
    assert direct["project_id"] is synced["project_id"] is None
    assert direct["payload"] == synced["payload"] == pair.payload


@pytest.mark.parametrize("pair", ["transformer"], indirect=True)
def test_duplicate_transformer_tag_is_reported_without_writing(pair):
    direct, synced = patch(pair, {"tag": "Sync"}, 1), push(pair, {"tag": "Direct"}, 1)
    assert (direct.status_code, direct.json()["detail"]["code"]) == (409, "DUPLICATE_TAG")
    assert (synced["status"], synced["error"]["code"]) == ("rejected", "DUPLICATE_TAG")
    assert [(row["tag"], row["version"]) for row in rows(pair)] == [("Direct", 1), ("Sync", 1)]
