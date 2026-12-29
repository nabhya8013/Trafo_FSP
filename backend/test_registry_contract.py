"""The browser tables, js/record-registry.js and the server registry must agree."""
import re
from pathlib import Path
from uuid import uuid4

import pytest

from site_test_support import RECORDS, Site
from app.policy import UI_PERMS
from app.record_registry import (FIELD_RECORD_TYPES, LOCAL_ONLY_TABLES, RECORD_TYPES, UNSET_STATUS, default_status)

JS = Path(__file__).resolve().parent.parent / "js"
REGISTRY_JS = (JS / "record-registry.js").read_text(encoding="utf-8")
DB_JS = (JS / "db.js").read_text(encoding="utf-8")
DB_SEED_JS = (JS / "db-seed.js").read_text(encoding="utf-8")
LINKS = {"projectId": "project_id", "transformerId": "transformer_id"}


def browser_registry() -> dict[str, str]:
    block = re.search(r"const RecordRegistry = Object\.freeze\(\{(.*?)\}\);", REGISTRY_JS, re.S).group(1)
    return dict(re.findall(r"(\w+): '(\w+)'", block))


def browser_local_only() -> set[str]:
    return set(re.findall(r"'(\w+)'", re.search(r"RecordLocalOnly = Object\.freeze\(\[(.*?)\]\)", REGISTRY_JS, re.S).group(1)))


def browser_tables() -> set[str]:
    """Tables in the initial store, the migration list, and every literal write."""
    store = DB_SEED_JS[DB_SEED_JS.index("function buildInitialStore()"):]
    store = store[store.index("\n  const s = {"):store.index("\n  return s;")]
    tables = set(re.findall(r"^    (\w+)(?::|,)", store, re.M))
    tables |= set(re.findall(r"'(\w+)'", re.search(r"const _NEW_TABLES = \[(.*?)\];", DB_JS, re.S).group(1)))
    for path in JS.rglob("*.js"):
        tables |= set(re.findall(r"\bDB\.(?:insert|update|delete)\(\s*'(\w+)'", path.read_text(encoding="utf-8")))
    return tables


@pytest.fixture(scope="module")
def site():
    return Site()


def test_every_browser_table_is_registered_or_local_only():
    tables, registry = browser_tables(), browser_registry()
    assert len(tables) > 80 and {"testRecords", "tankChecks", "users"} <= tables
    assert tables - set(registry) - browser_local_only() == set()
    assert set(registry) & browser_local_only() == set()


def test_browser_and_server_registries_agree():
    registry = browser_registry()
    assert set(registry.values()) == set(RECORD_TYPES) | {"project", "transformer"}
    assert len(set(registry.values())) == len(registry)
    assert browser_local_only() == set(LOCAL_ONLY_TABLES)
    assert re.search(r"RecordUnsetStatus = '(\w+)'", REGISTRY_JS).group(1) == UNSET_STATUS


def test_role_groups_match_the_browser_permissions():
    auth = (JS / "auth.js").read_text(encoding="utf-8")
    block = re.search(r"const PERMS = (?:Object\.freeze\()?\{(.*?)\n\s*\}", auth, re.S).group(1)
    perms = {name: set(re.findall(r"'(\w+)'", roles)) for name, roles in re.findall(r"(\w+):\s*\[(.*?)\]", block, re.S)}
    for name, roles in UI_PERMS.items():
        assert perms[name] == roles, name


def test_fixture_covers_every_type():
    assert set(RECORDS) == set(RECORD_TYPES) and len(FIELD_RECORD_TYPES) == 62


@pytest.mark.parametrize("record_type", sorted(RECORD_TYPES))
def test_browser_record_round_trips_without_loss(site, record_type):
    entity_id, record = site.browser_record(record_type, actor_id=site.admin.id)
    pushed = site.admin.push(record_type, entity_id, "create", record)
    assert pushed["status"] == "accepted", pushed

    items, cursor, more = [], 0, True
    while more:
        page = site.admin.client.get("/api/v1/sync/pull", params={"cursor": cursor}).json()
        items, cursor, more = items + page["items"], page["next_cursor"], page["has_more"]
    pulled = next(item for item in items if item["entity_id"] == entity_id)
    assert pulled["entity_type"] == record_type
    for alias, column in LINKS.items():
        assert pulled["data"][column] == record.get(alias)
    assert pulled["data"]["status"] == (record.get("status") or default_status(record_type))
    sent = {k: v for k, v in record.items() if k not in {"id", "createdAt", "updatedAt", "status", *LINKS}}
    received = pulled["data"]["payload"]
    assert {k: received.get(k) for k in sent} == sent
    assert set(received) - set(sent) <= {"leakRatePass"}

    # An edit that says nothing about status keeps the stored one.
    updated = site.admin.push(record_type, entity_id, "update", {**record, "status": None})
    assert updated["status"] == "accepted", updated
    assert updated["data"]["status"] == pulled["data"]["status"]


@pytest.mark.parametrize("status", [{}, {"status": None}, {"status": ""}])
@pytest.mark.parametrize("record_type,expected", [("tankChecks", "UNSET"), ("test", "DRAFT")])
def test_missing_status_uses_the_type_default(site, record_type, expected, status):
    pushed = site.admin.push(record_type, str(uuid4()), "create", {"notes": "n", **status})
    assert pushed["data"]["status"] == expected
    created = site.admin.create(record_type, {**status, "payload": {"notes": "n"}})
    assert created.status_code == 200, created.text
    assert created.json()["status"] == expected
    path = f"/api/v1/records/{record_type}/{created.json()['id']}"
    assert site.admin.client.patch(path, json={"base_version": 1, "status": None, "payload": {"notes": "m"}}).json()["status"] == expected


def test_business_fields_are_not_judged_by_envelope_rules(site):
    record = {"title": "", "name": " ", "tag": "x" * 300, "tagNumber": 12, "project_id": "", "transformerId": "",
              "kind": "routine", "entityId": "asset-9", "record": "book 4", "payload": 12.5, "version": "rev B"}
    pushed = site.admin.push("photoLog", str(uuid4()), "create", record)
    assert pushed["status"] == "accepted", pushed
    assert pushed["data"]["payload"] == {k: v for k, v in record.items() if k not in {"project_id", "transformerId"}}
    assert pushed["data"]["project_id"] is None and pushed["data"]["transformer_id"] is None


def test_document_revision_is_kept_and_row_counter_is_not(site):
    document = site.admin.push("documents", str(uuid4()), "create", {"title": "Manual", "version": 3})
    assert document["data"]["payload"]["version"] == 3
    reading = site.admin.push("photoLog", str(uuid4()), "create", {"title": "Bay", "version": 3})
    assert "version" not in reading["data"]["payload"]


@pytest.mark.parametrize("data", [{"status": "S" * 41}, {"status": 5}, {"projectId": "p" * 37}, {"transformerId": 7}])
def test_column_limits_still_apply(site, data):
    assert site.admin.push("photoLog", str(uuid4()), "create", data)["error"]["code"] == "INVALID_FIELD"
    if "status" in data:
        assert site.admin.create("photoLog", data).status_code == 422
    else:
        assert site.admin.create("photoLog", {"payload": data}).status_code == 422


@pytest.mark.parametrize("nested", [False, True])
@pytest.mark.parametrize("alias", ["projectId", "project_id", "transformerId", "transformer_id"])
def test_links_in_record_data_are_scope_checked(site, alias, nested):
    other = Site()
    foreign = {alias: other.project_id if "project" in alias else other.transformer_id}
    code = "PROJECT_NOT_FOUND" if "project" in alias else "TRANSFORMER_NOT_FOUND"
    pushed = site.admin.push("photoLog", str(uuid4()), "create", {"payload": foreign} if nested else foreign)
    assert pushed["error"]["code"] == code
    assert site.admin.create("photoLog", {"payload": foreign}).status_code == 404
    own = site.admin.create("photoLog", {"payload": {}}).json()["id"]
    assert site.admin.client.patch(f"/api/v1/records/photoLog/{own}", json={"base_version": 1, "payload": foreign}).status_code == 404


def test_conflicting_links_and_hidden_status(site):
    clash = {"project_id": site.project_id, "payload": {"projectId": "another"}}
    assert site.admin.push("photoLog", str(uuid4()), "create", clash)["error"]["code"] == "INVALID_FIELD"
    hidden = site.admin.create("documents", {"status": "DRAFT", "payload": {"title": "Manual", "status": "APPROVED"}})
    assert hidden.json()["status"] == "DRAFT" and "status" not in hidden.json()["payload"]


def test_blank_link_clears_it_and_missing_link_keeps_it(site):
    entity_id, record = site.browser_record("tankChecks")
    site.admin.push("tankChecks", entity_id, "create", record)
    kept = site.admin.push("tankChecks", entity_id, "update", {"observations": "ok"})
    assert kept["data"]["transformer_id"] == site.transformer_id
    cleared = site.admin.push("tankChecks", entity_id, "update", {"transformerId": ""})
    assert cleared["data"]["transformer_id"] is None
    assert cleared["data"]["payload"]["observations"] == "ok"
