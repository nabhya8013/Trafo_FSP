"""Role, ownership and tenant boundaries on the authenticated API."""
from hashlib import sha256
from uuid import uuid4

import pytest

from phase6_support import isolated_case, site

# The nine roles in the browser role catalogue. ADMIN is a separate control.
ROLES = (
    "PROJECT_MANAGER", "SERVICE_MANAGER", "PLANT_HEAD", "MANUFACTURER_ENGINEER",
    "QA_INSPECTOR", "CUSTOMER_REP", "THIRD_PARTY_INSPECTOR", "SAFETY_OFFICER", "VIEWER",
)
ACTORS = ("ADMIN", *ROLES)

# Independent expectations for representative screens, including restricted reads.
VACUUM_WRITERS = {"ADMIN", "SERVICE_MANAGER", "PLANT_HEAD", "MANUFACTURER_ENGINEER", "QA_INSPECTOR"}
COST_READERS = {"ADMIN", "SERVICE_MANAGER", "PLANT_HEAD"}
COST_WRITERS = {"ADMIN", "SERVICE_MANAGER"}
COMPLAINT_HANDLERS = {
    "ADMIN", "SERVICE_MANAGER", "PLANT_HEAD", "MANUFACTURER_ENGINEER", "QA_INSPECTOR", "SAFETY_OFFICER",
}


def expect(response, status, code=None):
    assert response.status_code == status, response.text
    if code:
        assert response.json()["detail"]["code"] == code, response.text
    return response


def create(client, site, kind="complaints"):
    return client.post(f"/api/v1/records/{kind}", json={
        "record_type": kind, "transformer_id": site.transformer_id,
        "payload": {"notes": "Role test"},
    })


def record_path(kind, row):
    return f"/api/v1/records/{kind}/{row['id']}"


def push(client, record_type, ident, kind, data, version=None):
    operation = {"operation_id": uuid4().hex, "device_id": "role-test",
                 "entity_type": record_type, "entity_id": ident,
                 "kind": kind, "data": data, "base_version": version}
    return expect(client.post("/api/v1/sync/push", json={"operations": [operation]}), 200).json()["results"][0]


@pytest.mark.parametrize("role", ACTORS)
@pytest.mark.parametrize("decision", ["ACCEPTED", "REJECTED"])
@isolated_case
def test_certificate_decision_requires_authority(site, role, decision, request):

    # A different author issues the certificate so separation of duties cannot mask role checks.
    issuer = site.client("ADMIN" if role == "SERVICE_MANAGER" else "SERVICE_MANAGER")
    ident = str(uuid4())
    created = push(issuer, "workCertificates", ident, "create", {"transformerId": site.transformer_id, "status": "DRAFT"})
    assert created["status"] == "accepted", created
    issued = push(issuer, "workCertificates", ident, "update", {"status": "ISSUED"}, 1)
    assert issued["status"] == "accepted", issued
    data = {"status": decision}
    if decision == "REJECTED":
        data.update(rejectionReason="Inspection failed", rejectedAt="2026-01-05")
    else:
        data["acceptedAt"] = "2026-01-05"
    result = push(site.client(role), "workCertificates", ident, "update", data, 2)
    allowed = role in {"ADMIN", "CUSTOMER_REP"}
    assert result["status"] == ("accepted" if allowed else "rejected"), result
    row = expect(site.admin.get(f"/api/v1/records/workCertificates/{ident}"), 200).json()
    assert row["status"] == (decision if allowed else "ISSUED")


@pytest.mark.parametrize("role", ACTORS)
@isolated_case
def test_work_order_approval_requires_authority(site, role, request):
    author = site.client("MANUFACTURER_ENGINEER")
    ident = str(uuid4())
    created = push(author, "workOrders", ident, "create", {"transformerId": site.transformer_id, "status": "DRAFT"})
    assert created["status"] == "accepted", created
    for version, status in enumerate(("ASSIGNED", "IN_PROGRESS", "PENDING_APPROVAL"), 1):
        result = push(author, "workOrders", ident, "update", {"status": status}, version)
        assert result["status"] == "accepted", result
    result = push(site.client(role), "workOrders", ident, "update", {"status": "APPROVED"}, 4)
    allowed = role in {"ADMIN", "SERVICE_MANAGER", "PLANT_HEAD"}
    assert result["status"] == ("accepted" if allowed else "rejected"), result
    row = expect(site.admin.get(f"/api/v1/records/workOrders/{ident}"), 200).json()
    assert row["status"] == ("APPROVED" if allowed else "PENDING_APPROVAL")


@pytest.mark.parametrize("role", ACTORS)
@isolated_case
def test_create_edit_delete_own_and_read(site, role, request):
    client = site.client(role)
    row = expect(create(client, site), 200).json()
    path = record_path("complaints", row)
    assert expect(client.get(path), 200).json()["id"] == row["id"]
    edited = expect(client.patch(path, json={"base_version": 1, "payload": {"notes": "Edited"}}), 200).json()
    assert edited["version"] == 2 and edited["payload"]["notes"] == "Edited"
    deleted = expect(client.request("DELETE", path, json={"base_version": 2}), 200).json()
    assert deleted["version"] == 3 and deleted["deleted_at"]
    expect(client.get(path), 404, "RECORD_NOT_FOUND")


@pytest.mark.parametrize("role", ACTORS)
@pytest.mark.parametrize("kind,writers,readers", [
    ("vacuumLogs", VACUUM_WRITERS, set(ACTORS)),
    ("costBudgets", COST_WRITERS, COST_READERS),
])
@isolated_case
def test_restricted_create_read_edit_delete(site, role, kind, writers, readers, request):
    client = site.client(role)
    # Admin creates the target so a creator exception cannot mask a read restriction.
    row = expect(create(site.admin, site, kind), 200).json()
    path = record_path(kind, row)
    response = client.get(path)
    if role in readers:
        assert expect(response, 200).json()["id"] == row["id"]
    else:
        expect(response, 404, "RECORD_NOT_FOUND")
    listed = expect(client.get(f"/api/v1/records/{kind}"), 200).json()["items"]
    assert (row["id"] in {item["id"] for item in listed}) == (role in readers)
    created = create(client, site, kind)
    if role in writers:
        own = expect(created, 200).json()
        own_path = record_path(kind, own)
        edited = expect(client.patch(own_path, json={
            "base_version": 1, "payload": {"notes": "Edited"}
        }), 200).json()
        assert edited["version"] == 2
        expect(client.request("DELETE", own_path, json={"base_version": 2}), 200)
    else:
        expect(created, 403, "FORBIDDEN")
        expect(client.patch(path, json={"base_version": 1, "payload": {"notes": "Edit"}}), 403, "FORBIDDEN")
        expect(client.request("DELETE", path, json={"base_version": 1}), 403, "FORBIDDEN")
    assert expect(site.admin.get(path), 200).json()["version"] == 1


@pytest.mark.parametrize("role", ACTORS)
@isolated_case
def test_colleague_edit_and_delete_require_ownership_or_authority(site, role, request):
    client = site.client(role)
    row = expect(create(site.admin, site), 200).json()
    path = record_path("complaints", row)
    response = client.patch(path, json={"base_version": 1, "payload": {"notes": "Colleague edit"}})
    if role in COMPLAINT_HANDLERS:
        assert expect(response, 200).json()["version"] == 2
    else:
        expect(response, 403, "NOT_OWNER")
    response = client.request("DELETE", path, json={})
    if role == "ADMIN":
        expect(response, 200)
    else:
        expect(response, 403, "NOT_OWNER")
        assert expect(site.admin.get(path), 200).json()["version"] == (2 if role in COMPLAINT_HANDLERS else 1)


PNG = b"\x89PNG\r\n\x1a\nrole test"


def init_file(client, owner_id, kind="complaints"):
    return client.post("/api/v1/attachments/init", params={
        "owner_type": kind, "owner_id": owner_id, "filename": "test.png",
        "mime_type": "image/png", "bytes": len(PNG), "sha256_hex": sha256(PNG).hexdigest(),
    })


@pytest.mark.parametrize("role", ACTORS)
@isolated_case
def test_attachment_owner_and_read_permissions(site, role, request):
    client = site.client(role)
    row = expect(create(site.admin, site), 200).json()
    params = {"owner_type": "complaints", "owner_id": row["id"]}
    assert expect(client.get("/api/v1/attachments", params=params), 200).json()["items"] == []
    started = init_file(client, row["id"])
    if role == "ADMIN":
        expect(started, 200)
    else:
        expect(started, 403, "NOT_OWNER")
    own = expect(create(client, site), 200).json()
    expect(init_file(client, own["id"]), 200)
    cost = expect(create(site.admin, site, "costBudgets"), 200).json()
    cost_params = {"owner_type": "costBudgets", "owner_id": cost["id"]}
    listing = client.get("/api/v1/attachments", params=cost_params)
    if role in COST_READERS:
        expect(listing, 200)
    else:
        expect(listing, 404, "OWNER_NOT_FOUND")
        expect(init_file(client, cost["id"], "costBudgets"), 404, "OWNER_NOT_FOUND")


@pytest.mark.parametrize("role", ACTORS)
@isolated_case
def test_foreign_tenant_cannot_read_or_mutate(site, role, request):
    client = site.client(role)
    foreign = expect(site.foreign_admin.post("/api/v1/records/complaints", json={
        "record_type": "complaints", "transformer_id": site.foreign_transformer_id,
        "payload": {"notes": "Foreign secret"},
    }), 200).json()
    path = record_path("complaints", foreign)
    expect(client.get(path), 404, "RECORD_NOT_FOUND")
    expect(client.patch(path, json={"base_version": 1, "payload": {"notes": "Intrusion"}}), 404, "RECORD_NOT_FOUND")
    expect(client.request("DELETE", path, json={}), 404, "RECORD_NOT_FOUND")
    expect(init_file(client, foreign["id"]), 404, "OWNER_NOT_FOUND")
    expect(client.post("/api/v1/records/complaints", json={
        "record_type": "complaints", "transformer_id": site.foreign_transformer_id,
        "payload": {"notes": "Intrusion"},
    }), 404, "TRANSFORMER_NOT_FOUND")
    listed = expect(client.get("/api/v1/records/complaints"), 200).json()["items"]
    assert foreign["id"] not in {item["id"] for item in listed}
    assert expect(site.foreign_admin.get(path), 200).json()["payload"]["notes"] == "Foreign secret"


@pytest.mark.parametrize("role", ACTORS)
@isolated_case
def test_audit_export_source_and_sync_visibility(site, role, request):
    # Audit CSV consumes /audit in the browser. Sync is the API's bulk data feed.
    client = site.client(role)
    audit = client.get("/api/v1/audit")
    if role in {"ADMIN", "SERVICE_MANAGER", "PLANT_HEAD"}:
        expect(audit, 200)
    else:
        expect(audit, 403, "FORBIDDEN")
    cost = expect(create(site.admin, site, "costBudgets"), 200).json()
    cursor = 0
    seen = []
    while True:
        page = expect(client.get("/api/v1/sync/pull", params={"cursor": cursor}), 200).json()
        seen.extend(page["items"])
        if not page["has_more"]:
            break
        assert page["next_cursor"] > cursor
        cursor = page["next_cursor"]
    assert any(item["entity_id"] == cost["id"] for item in seen) == (role in COST_READERS)

@pytest.mark.parametrize("role", ACTORS)
@isolated_case
def test_uploaded_attachment_download_and_tenant_boundary(site, role, request, tmp_path, monkeypatch):
    from app import attachments

    monkeypatch.setattr(attachments.settings, "upload_dir", str(tmp_path))
    monkeypatch.setattr(attachments, "scan_file", lambda *_: "clean")
    client = site.client(role)
    row = expect(create(client, site), 200).json()
    started = expect(init_file(client, row["id"]), 200).json()
    aid = started["id"]
    expect(client.post(f"/api/v1/attachments/{aid}/upload",
                       files={"file": ("test.png", PNG, "image/png")}), 200)
    listing = expect(client.get("/api/v1/attachments", params={
        "owner_type": "complaints", "owner_id": row["id"]}), 200).json()["items"]
    assert [(item["id"], item["available"]) for item in listing] == [(aid, True)]
    path = f"/api/v1/attachments/{aid}"
    assert expect(client.get(path + "/download"), 200).content == PNG
    expect(site.foreign_admin.get(path + "/download"), 404, "ATTACHMENT_NOT_FOUND")
    expect(site.foreign_admin.delete(path), 404, "ATTACHMENT_NOT_FOUND")
    expect(client.delete(path), 200)
    expect(client.get(path + "/download"), 404, "ATTACHMENT_NOT_FOUND")
