"""Phase 6 role separation and approval evidence through the records API."""
import pytest


from phase6_support import isolated_case, site


def prepare_transformer(site):
    path = f"/api/v1/transformers/{site.transformer_id}"
    current = site.admin.get(path)
    assert current.status_code == 200, current.text
    response = site.admin.patch(path, json={"payload": {}, "base_version": current.json()["version"]})
    assert response.status_code == 200, response.text
    assert response.json()["validation_status"] == "ACCEPTED"


def user_id(client):
    response = client.get("/api/v1/auth/me")
    assert response.status_code == 200, response.text
    return response.json()["id"]


def create(client, kind, status, payload, **scope):
    return client.post(f"/api/v1/records/{kind}", json={
        "record_type": kind, "status": status, "payload": payload, **scope})


def update(client, row, status=None, **payload):
    body = {"base_version": row["version"], "payload": payload}
    if status is not None:
        body["status"] = status
    return client.patch(f"/api/v1/records/{row['record_type']}/{row['id']}", json=body)


def success(response):
    assert response.status_code == 200, response.text
    return response.json()


def denied(response, *codes):
    assert response.status_code in (403, 404, 422), response.text
    assert response.json()["detail"]["code"] in codes, response.text


def deviation(site, preparer):
    row = success(create(preparer, "deviations", "OPEN", {"description": "Torque finding"}))
    return success(update(preparer, row, "PENDING_APPROVAL",
                          submittedBy=user_id(preparer), submittedAt="2026-01-02T03:04:05Z"))


def document(site):
    preparer = site.client("MANUFACTURER_ENGINEER")
    row = success(create(preparer, "documents", "DRAFT", {
        "title": "Procedure", "preparedById": user_id(preparer)}))
    return success(update(preparer, row, "UNDER_REVIEW"))


def review(site, row):
    reviewer = site.client("QA_INSPECTOR")
    return success(update(reviewer, row, "REVIEWED", reviewedById=user_id(reviewer)))


@isolated_case
def test_preparer_cannot_approve_own_deviation(site, record_property, request):
    record_property("requirement_ids", "FVS-0998")
    preparer = site.client("SERVICE_MANAGER")
    # The service manager has approval authority on another person's deviation.
    row = deviation(site, preparer)
    denied(update(preparer, row, "APPROVED", approvedBy=user_id(preparer)), "INVALID_RECORD")
    reviewer = site.admin
    approved = success(update(reviewer, row, "APPROVED", approvedBy=user_id(reviewer)))
    assert approved["status"] == "APPROVED"


@isolated_case
def test_document_requires_separate_reviewer(site, record_property, request):
    record_property("requirement_ids", "FVS-1156")
    row = document(site)
    approver = site.client("PLANT_HEAD")
    reviewer = site.client("QA_INSPECTOR")
    denied(update(approver, row, "APPROVED", approvedById=user_id(approver),
                  reviewedById=user_id(reviewer)), "INVALID_RECORD", "NOT_OWNER")
    denied(update(reviewer, row, "REVIEWED", reviewedById=row["payload"]["preparedById"]), "INVALID_RECORD")
    denied(update(approver, row, "REVIEWED", reviewedById=user_id(reviewer)), "INVALID_RECORD")
    row = review(site, row)
    assert row["payload"]["reviewedById"] == user_id(reviewer)


@isolated_case
def test_document_approver_is_signed_in_user(site, record_property, request):
    record_property("requirement_ids", "FVS-1157")
    row = review(site, document(site))
    approver = site.client("PLANT_HEAD")
    denied(update(approver, row, "APPROVED", approvedById=user_id(site.admin)), "INVALID_RECORD")
    approved = success(update(approver, row, "APPROVED", approvedById=user_id(approver)))
    assert approved["payload"]["approvedById"] == user_id(approver)


@isolated_case
def test_document_cannot_skip_review_or_change_after_approval(site, record_property, request):
    record_property("requirement_ids", "FVS-1152")
    preparer = site.client("MANUFACTURER_ENGINEER")
    row = success(create(preparer, "documents", "DRAFT", {"title": "Drawing"}))
    approver = site.client("PLANT_HEAD")
    denied(update(approver, row, "APPROVED", approvedById=user_id(approver)), "INVALID_RECORD", "NOT_OWNER")
    row = success(update(preparer, row, "UNDER_REVIEW"))
    row = review(site, row)
    row = success(update(approver, row, "APPROVED", approvedById=user_id(approver)))
    denied(update(site.admin, row, title="Altered"), "INVALID_RECORD")


@isolated_case
def test_deviation_rejection_correction_and_resubmission(site, record_property, request):
    record_property("requirement_ids", "FVS-0998")
    preparer = site.client("MANUFACTURER_ENGINEER")
    reviewer = site.client("SERVICE_MANAGER")
    row = deviation(site, preparer)
    row = success(update(reviewer, row, "REJECTED", rejectedBy=user_id(reviewer),
                         rejectionRemarks="Evidence missing"))
    denied(update(reviewer, row, "OPEN"), "INVALID_RECORD", "NOT_OWNER")
    denied(update(preparer, row, "OPEN", description="Changed"), "INVALID_RECORD")
    row = success(update(preparer, row, "OPEN"))
    assert row["payload"]["rejectionRemarks"] == "Evidence missing"
    row = success(update(preparer, row, description="Torque corrected"))
    row = success(update(preparer, row, "PENDING_APPROVAL", submittedBy=user_id(preparer)))
    row = success(update(reviewer, row, "APPROVED", approvedBy=user_id(reviewer)))
    assert row["status"] == "APPROVED"
    denied(update(site.admin, row, "OPEN"), "INVALID_RECORD")


@isolated_case
def test_unauthorized_role_cannot_approve(site, request):
    row = deviation(site, site.client("MANUFACTURER_ENGINEER"))
    outsider = site.client("QA_INSPECTOR")
    denied(update(outsider, row, "APPROVED", approvedBy=user_id(outsider)),
           "INVALID_RECORD", "NOT_OWNER", "FORBIDDEN")


@isolated_case
def test_foreign_admin_cannot_read_or_change_record(site, request):
    row = deviation(site, site.client("MANUFACTURER_ENGINEER"))
    path = f"/api/v1/records/deviations/{row['id']}"
    denied(site.foreign_admin.get(path), "RECORD_NOT_FOUND")
    denied(update(site.foreign_admin, row, "APPROVED", approvedBy=user_id(site.foreign_admin)),
           "RECORD_NOT_FOUND")
    foreign_rows = success(site.foreign_admin.get("/api/v1/records/deviations"))["items"]
    assert row["id"] not in {item["id"] for item in foreign_rows}


@isolated_case
def test_foreign_transformer_cannot_be_linked(site, request):
    denied(create(site.admin, "deviations", "OPEN", {"description": "Foreign link"},
                  transformer_id=site.foreign_transformer_id), "TRANSFORMER_NOT_FOUND")


@isolated_case
def test_audit_records_actor_and_transition_without_foreign_events(site, request):
    preparer = site.client("MANUFACTURER_ENGINEER")
    reviewer = site.client("SERVICE_MANAGER")
    row = deviation(site, preparer)
    row = success(update(reviewer, row, "APPROVED", approvedBy=user_id(reviewer)))

    def events(client):
        items, offset = [], 0
        while True:
            page = success(client.get("/api/v1/audit", params={"offset": offset, "limit": 100}))
            items.extend(event for event in page["items"] if event["entity_id"] == row["id"])
            if page["next_cursor"] is None:
                return items
            offset = int(page["next_cursor"])

    trail = events(site.admin)
    assert any(e["action"] == "record.transition" and e["actor_id"] == user_id(preparer)
               and e["details"]["to"] == "PENDING_APPROVAL" for e in trail)
    assert any(e["action"] == "record.approve" and e["actor_id"] == user_id(reviewer)
               and e["details"]["from"] == "PENDING_APPROVAL"
               and e["details"]["to"] == "APPROVED" for e in trail)
    assert events(site.foreign_admin) == []

@isolated_case
def test_protection_requires_pending_review_and_approval_date(site, record_property, request):
    prepare_transformer(site)
    record_property("requirement_ids", "FVS-0488")
    preparer = site.client("MANUFACTURER_ENGINEER")
    approver = site.client("PLANT_HEAD")
    row = success(create(preparer, "protectionSettings", "DRAFT", {
        "regCode": "PS-1", "preparedById": user_id(preparer)}, transformer_id=site.transformer_id))
    stamps = {"approvedById": user_id(approver)}
    denied(update(approver, row, "APPROVED", **stamps, approvedDate="2026-01-02"), "INVALID_RECORD", "NOT_OWNER")
    row = success(update(site.client("PROJECT_MANAGER"), row, "PENDING REVIEW"))
    row = review(site, row)
    denied(update(approver, row, "APPROVED", **stamps), "INVALID_RECORD")
    row = success(update(approver, row, "APPROVED", **stamps, approvedDate="2026-01-02"))
    assert row["status"] == "APPROVED"


@isolated_case
def test_charging_cannot_issue_with_incomplete_checklist(site, record_property, request):
    prepare_transformer(site)
    from app.approval_rules import CHARGING_PREREQUISITES

    record_property("requirement_ids", "FVS-0587")
    preparer = site.client("MANUFACTURER_ENGINEER")
    issuer = site.client("SAFETY_OFFICER")
    checklist = dict.fromkeys(CHARGING_PREREQUISITES, True)
    missing = sorted(checklist)[0]
    row = success(create(preparer, "chargingClearances", "DRAFT", {
        "clearanceNumber": "CC-1", **checklist, missing: False}, transformer_id=site.transformer_id))
    row = success(update(preparer, row, "PENDING"))
    denied(update(issuer, row, "ISSUED", issuedBy=user_id(issuer)), "INVALID_RECORD")
    row = success(update(preparer, row, **{missing: True}))
    row = success(update(issuer, row, "ISSUED", issuedBy=user_id(issuer)))
    assert row["status"] == "ISSUED"


@isolated_case
def test_document_author_cannot_approve_even_with_separate_reviewer(site, record_property, request):
    record_property("requirement_ids", "FVS-1157")
    author = site.client("PLANT_HEAD")
    row = success(create(author, "documents", "DRAFT", {"title": "Author procedure",
                                                          "preparedById": user_id(author)}))
    row = success(update(author, row, "UNDER_REVIEW"))
    denied(update(author, row, "APPROVED", approvedById=user_id(author),
                  reviewedById=user_id(site.client("QA_INSPECTOR"))), "INVALID_RECORD")
