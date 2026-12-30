"""Approval integrity through the real API, on both the direct routes and sync push."""
import os
import sys
from pathlib import Path
from tempfile import mkdtemp
from uuid import uuid4

if "app.db" not in sys.modules:
    os.environ["DATABASE_URL"] = f"sqlite:///{(Path(mkdtemp()) / 'approvals.sqlite').as_posix()}"
    os.environ["APP_ENV"] = "development"

import pytest
from argon2 import PasswordHasher
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.approval_rules import CHARGING_PREREQUISITES, CONTROLLED_TYPES, FIELD_RECORD_TYPES, WORKFLOWS, status_key
from app.db import Base, SessionLocal, engine
from app.main import app
from app.models import AuditEvent, ChangeLog, Project, Record, Tenant, TenantMembership, Transformer, User

PASSWORD = "TestPassword-123!"
ROLES = ["ADMIN", "ADMIN", "PROJECT_MANAGER", "SERVICE_MANAGER", "SERVICE_MANAGER", "PLANT_HEAD", "PLANT_HEAD",
         "MANUFACTURER_ENGINEER", "MANUFACTURER_ENGINEER", "QA_INSPECTOR", "SAFETY_OFFICER", "SAFETY_OFFICER",
         "CUSTOMER_REP", "THIRD_PARTY_INSPECTOR", "FIELD_ENGINEER"]
SHORT = {"ADMIN": "admin", "PROJECT_MANAGER": "pm", "SERVICE_MANAGER": "sm", "PLANT_HEAD": "ph",
         "MANUFACTURER_ENGINEER": "me", "QA_INSPECTOR": "qa", "SAFETY_OFFICER": "so", "CUSTOMER_REP": "cust",
         "THIRD_PARTY_INSPECTOR": "tpi", "FIELD_ENGINEER": "fe"}


class World:
    def __init__(self):
        Base.metadata.create_all(engine)
        token = uuid4().hex[:8]
        self.ids, self.clients = {}, {}
        hashed = PasswordHasher().hash(PASSWORD)
        with SessionLocal() as db:
            tenant = Tenant(name=f"Approvals {token}")
            db.add(tenant)
            db.flush()
            self.tenant = tenant.id
            for role in ROLES:
                name = SHORT[role] if SHORT[role] not in self.ids else SHORT[role] + "2"
                user = User(email=f"{name}-{token}@example.com", display_name=name, password_hash=hashed)
                db.add(user)
                db.flush()
                db.add(TenantMembership(tenant_id=tenant.id, user_id=user.id, role=role))
                self.ids[name] = user.id
            self.projects = [str(uuid4()), str(uuid4())]
            for project_id in self.projects:
                db.add(Project(id=project_id, tenant_id=tenant.id, name="Site", created_by=self.ids["admin"]))
            self.accepted, self.unaccepted = str(uuid4()), str(uuid4())
            for transformer_id, state in [(self.accepted, "ACCEPTED"), (self.unaccepted, "REVIEW_REQUIRED")]:
                db.add(Transformer(id=transformer_id, tenant_id=tenant.id, tag=f"T-{transformer_id[:8]}",
                                   validation_status=state, created_by=self.ids["admin"]))
            # A customer representative works only on the transformer assigned to them.
            db.scalar(select(TenantMembership).where(
                TenantMembership.user_id == self.ids["cust"])).assigned_transformer_id = self.accepted
            db.commit()
        for name in self.ids:
            client = TestClient(app)
            login = client.post("/api/v1/auth/login", json={"email": f"{name}-{token}@example.com", "password": PASSWORD})
            assert login.status_code == 200, login.text
            client.headers["X-CSRF-Token"] = login.json()["csrf_token"]
            self.clients[name] = client


@pytest.fixture(scope="module")
def world():
    return World()


class Api:
    """The same four calls through either write path. Returns (row or None, error)."""

    def __init__(self, world, mode):
        self.world, self.mode = world, mode

    def fill(self, name, fields):
        return {k: self.world.ids.get(v[1:], v) if isinstance(v, str) and v.startswith("@") and v != "@me"
                else self.world.ids[name] if v == "@me" else v for k, v in fields.items()}

    def _push(self, name, op):
        response = self.world.clients[name].post("/api/v1/sync/push", json={"operations": [
            {"operation_id": uuid4().hex, "device_id": "approval-test", **op}]})
        assert response.status_code == 200, response.text
        result = response.json()["results"][0]
        return (result["data"], None) if result["status"] == "accepted" else (None, result.get("error") or result)

    def _direct(self, response):
        return (response.json(), None) if response.status_code == 200 else (None, response.json()["detail"])

    def create(self, name, record_type, status=None, payload=None, transformer=None, project=None):
        payload = self.fill(name, payload or {})
        if self.mode == "sync":
            return self._push(name, {"entity_type": record_type, "entity_id": str(uuid4()), "kind": "create", "data": {
                **payload, **({"status": status} if status else {}), "projectId": project, "transformerId": transformer}})
        return self._direct(self.world.clients[name].post(f"/api/v1/records/{record_type}", json={
            "record_type": record_type, "payload": payload, "transformer_id": transformer, "project_id": project,
            **({"status": status} if status else {})}))

    def update(self, name, row, status=None, **changes):
        """Send the whole record like the browser does, with some extra null fields."""
        scope = {key: changes.pop(key) for key in ("project_id", "transformer_id") if key in changes}
        scope = {"project_id": row["project_id"], "transformer_id": row["transformer_id"], **scope}
        payload = {**row["payload"], "neverFilledIn": None, **self.fill(name, changes)}
        status = status or row["status"]
        if self.mode == "sync":
            return self._push(name, {"entity_type": row["record_type"], "entity_id": row["id"], "kind": "update",
                                     "base_version": row["version"], "data": {
                                         **payload, "id": row["id"], "status": status, "updatedAt": "2026-01-01T00:00:00Z",
                                         "projectId": scope["project_id"], "transformerId": scope["transformer_id"]}})
        return self._direct(self.world.clients[name].patch(f"/api/v1/records/{row['record_type']}/{row['id']}", json={
            "base_version": row["version"], "status": status, "payload": payload, **scope}))

    def delete(self, name, row):
        if self.mode == "sync":
            return self._push(name, {"entity_type": row["record_type"], "entity_id": row["id"], "kind": "delete",
                                     "base_version": row["version"], "data": {"id": row["id"]}})
        return self._direct(self.world.clients[name].request(
            "DELETE", f"/api/v1/records/{row['record_type']}/{row['id']}", json={"base_version": row["version"]}))


@pytest.fixture(params=["direct", "sync"])
def api(request, world):
    return Api(world, request.param)


def ok(result):
    row, error = result
    assert error is None, error
    return row


def refused(result, code=None):
    row, error = result
    assert row is None, row
    if code:  # a role that may not write the type at all is stopped earlier
        assert error["code"] in ({code, "FORBIDDEN"} if code == "NOT_OWNER" else {code}), error
    return error


NOW = "2026-01-02T03:04:05Z"
# type -> creator, first content, and the steps the screens take: (who, status, fields written)
LIFECYCLES = {
    "permit_to_work": ("so", {"title": "Bushing work", "hazardType": ["HV"], "authorizedById": "@me"}, [
        ("so2", "ISSUED", {}), ("so2", "ACTIVE", {}), ("so", "SUSPENDED", {}), ("so2", "CLOSED", {})]),
    "hotWorkPermits": ("me", {"location": "Bay 1", "description": "Welding", "notes": None, "issuedById": None,
                              "closedAt": None, "postWorkInspectionDone": False}, [
        ("so", "ISSUED", {"issuedById": "@me"}), ("me", "ACTIVE", {}), ("me", "SUSPENDED", {}), ("me2", "ACTIVE", {}),
        ("me", "CLOSED", {"closedAt": NOW, "closedById": "@me", "postWorkInspectionDone": True,
                          "postWorkInspectionById": "@me", "postWorkInspectionAt": NOW, "notes": "Cold"})]),
    "chargingClearances": ("me", {"clearanceNumber": "CC-1", "tankChecksDone": False,
                                  **dict.fromkeys(CHARGING_PREREQUISITES, True)}, [
        ("qa", "PENDING", {"tankChecksDone": True}), ("so", "ISSUED", {"issuedAt": NOW, "issuedBy": "@me"}),
        ("so2", "REVOKED", {"revokedAt": NOW, "revokedBy": "@me", "revokeReason": "Relay changed"})]),
    "workOrders": ("me", {"workOrderCode": "WO-1", "assignedToId": "@fe"}, [
        ("sm", "ASSIGNED", {"priority": "HIGH"}), ("fe", "IN_PROGRESS", {}), ("fe", "PENDING_APPROVAL", {}),
        ("ph", "APPROVED", {}), ("sm", "CLOSED", {"completedDate": NOW})]),
    "riskAssessments": ("qa", {"title": "Lift", "hazards": [{"id": "h1"}], "approvedById": None}, [
        ("sm", "APPROVED", {"approvedById": "@me", "approvedAt": NOW}), ("me", "ACTIVE", {}), ("me", "SUPERSEDED", {})]),
    "documents": ("me", {"title": "Procedure", "preparedById": "@me", "tags": None}, [
        ("me", "UNDER_REVIEW", {}), ("qa", "REVIEWED", {"reviewedById": "@me"}), ("ph", "APPROVED", {"approvedById": "@me", "issueDate": "2026-01-02"}),
        ("me", "SUPERSEDED", {})]),
    "protectionSettings": ("me", {"regCode": "PS-1", "preparedById": "@me", "ctRatioHV": "600/1"}, [
        ("pm", "PENDING REVIEW", {}), ("qa", "REVIEWED", {"reviewedById": "@me", "reviewedDate": "2026-01-01"}),
        ("ph", "APPROVED", {"approvedById": "@me", "approvedDate": "2026-01-02", "notes": "Checked"}),
        ("sm", "SUPERSEDED", {"notes": "Rev 2 issued"})]),
    "deviations": ("me", {"description": "Torque", "reportedById": "@me"}, [
        ("me", "PENDING_APPROVAL", {"submittedAt": NOW, "submittedBy": "@me"}),
        ("sm", "APPROVED", {"approvedAt": NOW, "approvedBy": "@me", "approvalRemarks": "ok"}),
        ("sm2", "CLOSED", {"closedAt": NOW, "closedBy": "@me"})]),
    "dailyReports": ("me", {"activitiesCompleted": "Oil fill", "approvedById": None}, [
        ("me", "SUBMITTED", {}), ("sm", "APPROVED", {"approvedById": "@me", "approvedAt": NOW})]),
    "costActuals": ("sm", {"amount": 100, "approvedById": None}, [("sm2", "APPROVED", {"approvedById": "@me"})]),
    "procurementOrders": ("sm", {"title": "Oil", "totalAmount": 100, "raisedById": "@me", "approvedById": None, "receivedDate": None}, [
        ("sm", "RAISED", {"raisedById": "@me"}), ("sm2", "APPROVED", {"approvedById": "@me"}), ("sm", "ORDERED", {}),
        ("sm2", "RECEIVED", {"receivedDate": "2026-01-02"})]),
    "workCertificates": ("sm", {"certCode": "WC-1", "scopeSummary": "Erection", "acceptedAt": None}, [
        ("sm", "ISSUED", {}), ("cust", "ACCEPTED", {"acceptedAt": NOW})]),
    "handoverReports": ("me", {"reportTitle": "Handover", "customerSignDate": None}, [
        ("sm", "FINAL", {}), ("me", "SIGNED", {})]),
    "shiftHandovers": ("me", {"workCompleted": "Tan delta", "handingOverById": "@me", "takingOverById": None}, [
        ("me", "HANDED_OVER", {}), ("me2", "ACKNOWLEDGED", {"takingOverById": "@me", "acknowledgedAt": NOW})]),
}
# (status index reached) -> someone who may normally approve but created the record
SELF_APPROVAL = {
    "permit_to_work": ("so", "ISSUED"), "hotWorkPermits": ("so", "ISSUED"), "chargingClearances": ("so", "ISSUED"),
    "workOrders": ("sm", "APPROVED"), "riskAssessments": ("sm", "APPROVED"), "documents": ("ph", "APPROVED"),
    "protectionSettings": ("ph", "APPROVED"), "deviations": ("sm", "APPROVED"), "dailyReports": ("sm", "APPROVED"),
    "costActuals": ("sm", "APPROVED"), "procurementOrders": ("sm", "APPROVED"), "workCertificates": ("admin", "ACCEPTED"),
}
APPROVAL_STATUS = {**{kind: status for kind, (_, status) in SELF_APPROVAL.items()},
                   "handoverReports": "SIGNED", "shiftHandovers": "ACKNOWLEDGED"}


def walk(api, kind, until=None, creator=None, stop_before=False):
    """Create a record and take the real steps up to (or just before) a status."""
    who, payload, steps = LIFECYCLES[kind]
    row = ok(api.create(creator or who, kind, WORKFLOWS[kind].initial[0], payload, api.world.accepted, api.world.projects[0]))
    for actor, status, fields in steps:
        if until == status and stop_before:
            return row
        if creator and status != until and row["status"] != status:
            actor = creator if actor == who else actor
        row = ok(api.update(actor, row, status, **fields))
        if until == status:
            return row
    assert until is None, until
    return row


def step_to(kind, wanted):
    return next(step for step in LIFECYCLES[kind][2] if step[1] == wanted)


def test_every_controlled_type_is_covered():
    assert set(LIFECYCLES) | {"signatures"} == CONTROLLED_TYPES


@pytest.mark.parametrize("kind", sorted(WORKFLOWS))
def test_full_lifecycle_by_the_right_people(api, kind):
    row = walk(api, kind)
    assert row["status"] == LIFECYCLES[kind][2][-1][1]
    with SessionLocal() as db:
        events = db.scalars(select(AuditEvent).where(AuditEvent.entity_id == row["id"])).all()
    trail = [(e.action, e.details["to"]) for e in events if e.action in {"record.approve", "record.transition", "record.review"}]
    assert {to for _, to in trail} == {status for _, status, _ in LIFECYCLES[kind][2]}
    if kind in {"documents", "protectionSettings"}:
        review = next(e for e in events if e.action == "record.review")
        assert review.actor_id == api.world.ids["qa"]
        assert review.details["to"] == "REVIEWED" and isinstance(review.details["version"], int)
    if kind in SELF_APPROVAL:
        assert ("record.approve", APPROVAL_STATUS[kind]) in trail


@pytest.mark.parametrize("kind", sorted(WORKFLOWS))
def test_creation_is_refused_in_every_later_status(api, kind):
    flow = WORKFLOWS[kind]
    first = {status_key(name) for name in flow.initial}
    for name in flow.initial:
        assert ok(api.create("admin", kind, name, transformer=api.world.accepted))["status"] == name
    later = [name for key, name in flow.statuses.items() if key not in first]
    for status in [*later, *(name.lower() + " " for name in later), "RELEASED", "COMPLETED", "NOT_A_STATUS"]:
        refused(api.create("admin", kind, status, {"hazardType": ["HV"]}, api.world.accepted), "INVALID_RECORD")


@pytest.mark.parametrize("kind", sorted(WORKFLOWS))
def test_approval_evidence_cannot_be_typed_into_a_draft(api, kind):
    row = walk(api, kind, LIFECYCLES[kind][2][0][1], stop_before=True)
    for name in WORKFLOWS[kind].evidence:
        value = "2026-01-01" if name.endswith(("At", "Date")) else True if name.endswith("Done") else "@ph"
        refused(api.create("admin", kind, row["status"], {name: value}))
        refused(api.update("admin", row, **{name: value}))


@pytest.mark.parametrize("kind", sorted(WORKFLOWS))
def test_locked_after_approval_for_everyone(api, kind):
    row = walk(api, kind, APPROVAL_STATUS[kind])
    creator = LIFECYCLES[kind][0]
    content = next(iter(LIFECYCLES[kind][1]))
    value = 999 if isinstance(row["payload"][content], (int, float)) else "tampered"
    for name in (creator, "admin", "sm", "ph", "so"):
        refused(api.update(name, row, **{content: value}))
        refused(api.update(name, row, smuggledField="x"))
        refused(api.update(name, row, project_id=api.world.projects[1]))
        refused(api.update(name, row, transformer_id=None))
        refused(api.update(name, row, WORKFLOWS[kind].initial[0]))
    # The next real step must not carry an edit with it.
    steps = LIFECYCLES[kind][2]
    index = [status for _, status, _ in steps].index(APPROVAL_STATUS[kind])
    if index + 1 < len(steps):
        actor, status, fields = steps[index + 1]
        for name in (actor, "admin"):
            refused(api.update(name, row, status, **{**fields, content: value}))
        ok(api.update(actor, row, status, **fields))


@pytest.mark.parametrize("kind", sorted(WORKFLOWS))
def test_content_cannot_change_with_the_approval_itself(api, kind):
    status = APPROVAL_STATUS[kind]
    row = walk(api, kind, status, stop_before=True)
    actor, _, fields = step_to(kind, status)
    content = next(iter(LIFECYCLES[kind][1]))
    value = 999 if isinstance(row["payload"][content], (int, float)) else "tampered"
    for name in (actor, "admin"):
        refused(api.update(name, row, status, **{**fields, content: value}))
    ok(api.update(actor, row, status, **fields))


@pytest.mark.parametrize("kind", sorted(WORKFLOWS))
def test_wrong_role_and_skipped_steps_are_refused(api, kind):
    row = walk(api, kind, LIFECYCLES[kind][2][0][1], stop_before=True)
    reachable = {status_key(end) for start, end in WORKFLOWS[kind].steps if status_key(start) == status_key(row["status"])}
    for key, status in WORKFLOWS[kind].statuses.items():
        if key not in reachable | {status_key(row["status"])}:
            refused(api.update("admin", row, status, reviewedById="@qa", approvedById="@me", approvedDate="2026-01-02"))
    status = APPROVAL_STATUS[kind]
    row = walk(api, kind, status, stop_before=True)
    _, _, fields = step_to(kind, status)
    if kind != "shiftHandovers":  # any writer may take over a shift
        for name in ("tpi",) if kind == "handoverReports" else ("tpi", "fe"):
            refused(api.update(name, row, status, **fields))
    refused(api.update("admin", row, "APPROVED-ISH"))


@pytest.mark.parametrize("kind", sorted(SELF_APPROVAL))
def test_self_approval_is_refused_in_any_spelling(api, kind):
    creator, status = SELF_APPROVAL[kind]
    row = walk(api, kind, status, creator=creator, stop_before=True)
    _, _, fields = step_to(kind, status)
    for spelling in (status, status.lower(), f" {status.title()} ", f"{status}\u200b"):
        refused(api.update(creator, row, spelling, **fields))


def test_status_is_stored_in_the_browser_spelling(api):
    row = walk(api, "permit_to_work", "ISSUED", stop_before=True)
    assert ok(api.update("so2", row, " issued "))["status"] == "ISSUED"
    row = ok(api.create("me", "protectionSettings", "pending_review", transformer=api.world.accepted))
    assert row["status"] == "PENDING REVIEW"


def test_whoever_edited_the_content_cannot_approve_it(api):
    for kind, editor in [("dailyReports", "sm"), ("procurementOrders", "sm2"), ("deviations", "sm"),
                         ("riskAssessments", "sm"), ("permit_to_work", "so2"), ("workOrders", "admin")]:
        status = APPROVAL_STATUS[kind]
        who, payload, steps = LIFECYCLES[kind]
        row = ok(api.create(who, kind, WORKFLOWS[kind].initial[0], payload))
        row = ok(api.update(editor, row, extraDetail="rewritten by the approver"))
        for actor, step, fields in steps:
            if step == status:
                break
            row = ok(api.update(actor, row, step, **fields))
        refused(api.update(editor, row, status, **fields), "INVALID_RECORD")
        ok(api.update("admin2", row, status, **fields))


def test_stamps_must_name_the_signed_in_user(api):
    for kind in ("hotWorkPermits", "chargingClearances", "riskAssessments", "deviations", "dailyReports", "costActuals"):
        actor, status, fields = step_to(kind, APPROVAL_STATUS[kind])
        row = walk(api, kind, status, stop_before=True)
        forged = {k: "@ph2" if v == "@me" else v for k, v in fields.items()}
        refused(api.update(actor, row, status, **forged), "INVALID_RECORD")


def test_nested_status_cannot_show_a_false_approval(api):
    result = api.world.clients["me"].post("/api/v1/sync/push", json={"operations": [{
        "operation_id": uuid4().hex, "device_id": "nested", "entity_type": "dailyReports", "entity_id": str(uuid4()),
        "kind": "create", "data": {"status": "DRAFT", "payload": {"status": "APPROVED", "notes": "n"}}}]}).json()["results"][0]
    assert "status" not in result["data"]["payload"] and result["data"]["payload"]["notes"] == "n"


def test_documents_need_a_separate_reviewer_and_the_real_approver(api):
    row = walk(api, "documents", "REVIEWED", stop_before=True)
    refused(api.update("ph", row, "APPROVED", approvedById="@me", reviewedById="@qa"))
    refused(api.update("qa", row, "REVIEWED", reviewedById="@me2"), "INVALID_RECORD")
    refused(api.update("me", row, "REVIEWED", reviewedById="@me"), "INVALID_RECORD")
    row = ok(api.update("qa", row, "REVIEWED", reviewedById="@me"))
    refused(api.update("ph", row, "APPROVED", approvedById="@ph2"))
    refused(api.update("ph", row, "APPROVED", approvedById="@me", reviewedById="@me2"))
    refused(api.update("ph", row, "APPROVED", approvedById="@me", title="Changed"))
    ok(api.update("ph", row, "APPROVED", approvedById="@me"))


@pytest.mark.parametrize("kind", sorted(WORKFLOWS))
def test_deletion(api, kind):
    creator = LIFECYCLES[kind][0]
    draft = walk(api, kind, LIFECYCLES[kind][2][0][1], stop_before=True)
    refused(api.delete("tpi", draft), "NOT_OWNER")
    ok(api.delete(creator, draft))
    approved = walk(api, kind, APPROVAL_STATUS[kind])
    refused(api.delete(creator, approved), "RECORD_LOCKED")
    refused(api.delete("admin", approved), "RECORD_LOCKED")
    finished = walk(api, kind)
    refused(api.delete(creator, finished), "RECORD_LOCKED")
    refused(api.delete("admin", finished), "RECORD_LOCKED")


def test_admin_may_delete_what_was_never_approved(api):
    row = walk(api, "deviations", "PENDING_APPROVAL")
    refused(api.delete("me", row), "RECORD_LOCKED")
    ok(api.delete("admin", row))
    document = ok(api.create("me", "documents", "DRAFT", {"title": "Old"}))
    ok(api.delete("admin", ok(api.update("me", document, "OBSOLETE"))))


def test_orders_keep_invoice_and_delivery_details_open(api):
    row = walk(api, "procurementOrders", "APPROVED")
    row = ok(api.update("sm", row, invoiceRef="INV-9", notes="Late", requiredDate="2026-02-01"))
    refused(api.update("sm", row, invoiceRef="INV-10", totalAmount=5000))
    refused(api.update("qa", row, invoiceRef="INV-11"))


def test_shift_handover_is_taken_over_by_the_named_person(api):
    payload = {"handingOverById": "@me", "takingOverById": "@sm", "workCompleted": "x"}
    row = ok(api.update("me", ok(api.create("me", "shiftHandovers", "DRAFT", payload)), "HANDED_OVER"))
    refused(api.update("me", row, "ACKNOWLEDGED", acknowledgedAt=NOW))
    refused(api.update("me2", row, "ACKNOWLEDGED", acknowledgedAt=NOW))
    refused(api.update("me2", row, "ACKNOWLEDGED", takingOverById="@me", acknowledgedAt=NOW))
    ok(api.update("sm", row, "ACKNOWLEDGED", acknowledgedAt=NOW))


def test_shift_handover_acknowledgment_stamp_is_bound_and_locked(api):
    payload = {"handingOverById": "@me", "takingOverById": "@sm", "workCompleted": "x"}
    refused(api.create("me", "shiftHandovers", "DRAFT", {**payload, "acknowledgedById": "@me"}))
    row = ok(api.update("me", ok(api.create("me", "shiftHandovers", "DRAFT", payload)), "HANDED_OVER"))
    refused(api.update("sm", row, acknowledgedById="@me"))
    refused(api.update("me", row, "ACKNOWLEDGED", acknowledgedById="@me", acknowledgedAt=NOW))
    refused(api.update("me2", row, "ACKNOWLEDGED", acknowledgedById="@me2", acknowledgedAt=NOW))
    refused(api.update("sm", row, "ACKNOWLEDGED", acknowledgedById="@me2", acknowledgedAt=NOW))
    row = ok(api.update("sm", row, "ACKNOWLEDGED", acknowledgedById="@sm", acknowledgedAt=NOW))
    assert row["payload"]["acknowledgedById"] == api.world.ids["sm"]
    refused(api.update("sm", row, acknowledgedById="@me2"))
    refused(api.update("admin", row, acknowledgedById=None))


def test_expired_permit_cannot_be_issued(api):
    row = ok(api.create("so", "permit_to_work", "DRAFT", {"hazardType": ["HV"], "validTo": "2020-01-01T00:00:00Z"}))
    refused(api.update("so2", row, "ISSUED"))
    ok(api.update("so2", row, "CLOSED"))


CHAIN = ["MANUFACTURER_ENGINEER", "QA_INSPECTOR", "CUSTOMER_REP", "SERVICE_MANAGER", "PROJECT_MANAGER", "PLANT_HEAD"]


def _signed(row, index, user_id):
    chain = [dict(step) for step in row["payload"]["signingChain"]]
    chain[index] = {**chain[index], "status": "SIGNED", "signedById": user_id, "signedAt": NOW, "method": "DRAW"}
    return {"signingChain": chain, "currentStep": index + 1,
            "events": [*row["payload"]["events"], {"sequence": index, "signedById": user_id}]}


def test_signature_chain(api):
    ids = api.world.ids
    blank = {"workOrderId": "wo", "currentStep": 0, "events": [],
             "signingChain": [{"role": role, "status": "PENDING", "signedAt": None, "signedById": None} for role in CHAIN]}
    refused(api.create("me", "signatures", "COMPLETED", blank))
    refused(api.create("me", "signatures", "PENDING", {
        **blank, "signingChain": [{"role": role, "status": "SIGNED", "signedById": "x"} for role in CHAIN]}))
    row = ok(api.create("tpi", "signatures", "PENDING", blank, api.world.accepted))
    refused(api.update("admin", row, "COMPLETED"))
    refused(api.update("qa", row, **_signed(row, 1, ids["qa"])))            # out of turn
    refused(api.update("qa", row, **_signed(row, 0, ids["qa"])))            # wrong role
    refused(api.update("me", row, **_signed(row, 0, ids["me2"])))           # as someone else
    for index, name in enumerate(["me", "qa", "cust", "sm", "pm", "ph"]):
        row = ok(api.update(name, row, "COMPLETED" if index == len(CHAIN) - 1 else "PENDING", **_signed(row, index, ids[name])))
        if index == 0:
            refused(api.update("admin", row, signingChain=blank["signingChain"], currentStep=0))
            refused(api.delete("tpi", row), "RECORD_LOCKED")
    refused(api.update("admin", row, "PENDING"))
    refused(api.delete("admin", row), "RECORD_LOCKED")


def test_signature_chain_needs_every_role(api):
    for roles in (["QA_INSPECTOR"], ["QA_INSPECTOR"] * 4, CHAIN[::-1], [*CHAIN, "QA_INSPECTOR"]):
        chain = [{"role": role, "status": "PENDING"} for role in roles]
        refused(api.create("qa", "signatures", "PENDING", {"signingChain": chain}, api.world.accepted), "INVALID_RECORD")
        empty = ok(api.create("qa", "signatures", "PENDING", {"signingChain": []}, api.world.accepted))
        refused(api.update("qa", empty, signingChain=chain), "INVALID_RECORD")


def test_recorded_signature_cannot_be_respelled(api):
    chain = [{"role": role, "status": "PENDING"} for role in CHAIN]
    row = ok(api.create("qa", "signatures", "PENDING", {"signingChain": chain, "currentStep": 0, "events": []}, api.world.accepted))
    row = ok(api.update("me", row, **_signed(row, 0, api.world.ids["me"])))
    for index, change in ((0, {"status": "signed "}), (0, {"updatedAt": NOW}), (1, {"status": "REJECTED"})):
        altered = [dict(step) for step in row["payload"]["signingChain"]]
        altered[index].update(change)
        refused(api.update("cust", row, signingChain=altered), "INVALID_RECORD")


def test_transport_keys_cannot_be_written_into_approved_content(world):
    row = walk(Api(world, "direct"), "permit_to_work", "ISSUED")
    smuggled = {"deletedAt": NOW, "id": "other", "createdAt": NOW, "serverVersion": 9}
    direct = world.clients["so2"].patch(f"/api/v1/records/permit_to_work/{row['id']}", json={"base_version": 2, "payload": smuggled})
    assert direct.json()["payload"] == row["payload"]
    pushed = ok(Api(world, "sync")._push("so2", {"entity_type": "permit_to_work", "entity_id": row["id"], "kind": "update",
                                               "data": {"payload": smuggled}}))
    assert pushed["payload"] == row["payload"]
    refused(Api(world, "sync").update("so2", pushed, entityId="asset-9"))


def test_earlier_approval_in_an_unlisted_status_is_locked(api):
    with SessionLocal() as db:
        legacy = Record(tenant_id=api.world.tenant, record_type="chargingClearances", status="APPROVED",
                        payload={"clearanceNumber": "CC-1"}, created_by=api.world.ids["me"],
                        transformer_id=api.world.accepted)
        db.add(legacy)
        db.commit()
        row = {"id": legacy.id, "record_type": "chargingClearances", "version": 1, "status": "APPROVED",
               "payload": {"clearanceNumber": "CC-1"}, "project_id": None, "transformer_id": api.world.accepted}
    for name in ("me", "admin"):
        refused(api.update(name, row, clearanceNumber="CC-2"), "INVALID_RECORD")
        refused(api.delete(name, row), "RECORD_LOCKED")


LOG_TYPES = ["vacuumLogs", "preCommTests", "postChargingChecks", "test", "dielectricTests", "dga", "oil_quality",
             "postCommLogs", "commissioningChecklists"]


@pytest.mark.parametrize("kind", LOG_TYPES)
def test_results_are_logged_at_creation_even_before_the_transformer_is_accepted(api, kind):
    for status in ("COMPLETED", "PASS", "PASSED", "FAIL", "FAILED", "IN_PROGRESS"):
        for transformer in (None, api.world.accepted, api.world.unaccepted):
            assert ok(api.create("me", kind, status, {"notes": "n"}, transformer))["status"] == status
    for status in ("APPROVED", "released", "Issued ", "ENERGISED"):
        refused(api.create("me", kind, status, {}, api.world.accepted), "INVALID_RECORD")
        refused(api.create("me", kind, status, {}, api.world.unaccepted), "RELEASE_GATE_BLOCKED")


@pytest.mark.parametrize("kind", sorted(FIELD_RECORD_TYPES - CONTROLLED_TYPES))
def test_shared_field_records(api, kind):
    for status in ("PASS", "FAIL", "COMPLETED", "PASSED", "CLOSED", "UNSET", "ENERGIZED"):
        assert ok(api.create("admin", kind, status, {"notes": "n"}, api.world.unaccepted))["status"] == status
    row = ok(api.create("admin", kind, "OPEN", {"notes": "n", "quantity": 5}))
    row = ok(api.update("sm", row, "CLOSED", quantity=4))
    assert row["payload"]["quantity"] == 4
    refused(api.delete("sm", row), "NOT_OWNER")
    ok(api.delete("admin", row))


def test_transformer_release_still_needs_a_draft_and_an_accepted_transformer(api):
    for kind in ("commissioning", "post_commissioning"):
        refused(api.create("me", kind, "COMPLETED", {}, api.world.accepted), "INVALID_RECORD")
        refused(api.create("me", kind, "COMPLETED", {}, api.world.unaccepted), "RELEASE_GATE_BLOCKED")
        refused(api.create("me", kind, "COMPLETED", {}), "TRANSFORMER_REQUIRED")
    row = walk(api, "chargingClearances", "ISSUED", stop_before=True)
    row = ok(api.update("me", row, transformer_id=api.world.unaccepted))
    refused(api.update("so", row, "ISSUED", issuedBy="@me", issuedAt=NOW), "RELEASE_GATE_BLOCKED")


def test_approved_test_record_is_frozen(api):
    row = ok(api.create("me", "test", "DRAFT", {"notes": "n"}, api.world.accepted))
    refused(api.update("me", row, "APPROVED"))
    refused(api.update("ph", row, "APPROVED"))
    row = ok(api.update("admin", row, "APPROVED"))
    for name in ("me", "admin"):
        refused(api.update(name, row, notes="changed"))
        refused(api.update(name, row, "DRAFT"))
        refused(api.delete(name, row), "RECORD_LOCKED")


def test_original_types_open_only_to_the_people_who_finish_the_job(api):
    incident = ok(api.create("me", "incident", "OPEN", {"title": "Spill", "description": "Oil"}, api.world.accepted))
    refused(api.update("cust", incident, "CLOSED"), "NOT_OWNER")
    refused(api.update("so", incident, title="Rewritten"), "NOT_OWNER")
    ok(api.update("so", incident, "CLOSED", rootCause="Valve", correctionAction="Replaced", closedAt=NOW))
    defect = ok(api.create("me", "defect", "OPEN", {"title": "Leak", "description": "Flange"}))
    refused(api.update("qa", defect, description="Rewritten"), "NOT_OWNER")
    ok(api.update("qa", defect, "RESOLVED", resolutionNote="Retightened", resolvedAt=NOW))
    lock = ok(api.create("me", "loto", None, {"equipmentTag": "CB-1", "removedAt": None}))
    refused(api.update("so", lock, removedById="@me2", removedAt=NOW), "INVALID_RECORD")
    ok(api.update("so", lock, removedById="@me", removedAt=NOW))
    reading = ok(api.create("me", "dga", None, {"h2": 5}))
    refused(api.update("qa", reading, h2=6), "NOT_OWNER")


def test_finalised_checklist(api):
    row = ok(api.create("me", "commissioningChecklists", None, {"checks": {"a": "OK"}, "finalised": False}))
    row = ok(api.update("qa", row, checks={"a": "OK", "b": "OK"}, finalised=True))
    refused(api.update("me", row, checks={"a": "NOT_OK"}), "INVALID_RECORD")
    refused(api.delete("me", row), "RECORD_LOCKED")
    ok(api.update("sm", row, checks={"a": "NA"}))


def test_environmental_gate_override_needs_authority(api):
    refused(api.create("me", "envGates", None, {"stepId": "s", "isCleared": True}), "INVALID_RECORD")
    row = ok(api.create("me", "envGates", None, {"stepId": "s", "isCleared": False}))
    refused(api.update("me", row, isCleared=True, clearedBy="@me"), "INVALID_RECORD")
    ok(api.update("ph", row, isCleared=True, clearedBy="@me", clearedAt=NOW, overrideReason="Dry air"))


def test_completed_vacuum_log_can_still_be_reviewed(api):
    row = ok(api.create("me", "vacuumLogs", "COMPLETED", {"vacuumLeakRate": 160}, api.world.unaccepted))
    row = ok(api.update("qa", row, resultOverride={"result": True, "reason": "Independent calibrated retest"}))
    refused(api.update("me", row, "PASSED"), "INVALID_RECORD")


def test_complaints_are_processed_by_handlers_only(api):
    row = ok(api.create("cust", "complaints", "SUBMITTED", {"title": "Noise", "timeline": []}))
    refused(api.update("tpi", row, "RESOLVED", resolution="x"), "NOT_OWNER")
    row = ok(api.update("qa", row, "ACKNOWLEDGED", timeline=[{"action": "ACKNOWLEDGED"}]))
    ok(api.update("so", row, "RESOLVED", resolution="Fan replaced", resolvedAt=NOW))


def test_customer_answers_certificates_but_does_not_create_them(api):
    refused(api.create("cust", "workCertificates", "DRAFT", {"certCode": "WC-9"}), "INVALID_RECORD")
    draft = walk(api, "workCertificates", "ISSUED", stop_before=True)
    refused(api.update("cust", draft, scopeSummary="Less work"), "NOT_OWNER")
    refused(api.update("cust", draft, "ISSUED"), "NOT_OWNER")
    issued = ok(api.update("sm", draft, "ISSUED"))
    refused(api.update("cust", issued, "REJECTED", rejectedAt=NOW, rejectionReason="No", scopeSummary="x"))
    ok(api.update("cust", issued, "REJECTED", rejectedAt=NOW, rejectionReason="Paint damage"))


@pytest.mark.parametrize("ratio,valid", [("400/1A", True), ("400 / 1 a", True), ("600/1", True),
                                         ("400/0A", False), ("400/1B", False), ("400/A", False)])
def test_ct_ratio_may_end_in_amperes(api, ratio, valid):
    result = api.create("me", "protectionSettings", "DRAFT", {"ctRatioHV": ratio}, api.world.accepted)
    ok(result) if valid else refused(result, "INVALID_RECORD")


def test_release_gate_covers_approvals_but_not_logs(api):
    for kind in ("dailyReports", "documents", "deviations"):
        who, payload, steps = LIFECYCLES[kind]
        row = ok(api.create(who, kind, WORKFLOWS[kind].initial[0], payload, api.world.unaccepted))
        for actor, status, fields in steps:
            if status == "APPROVED":
                refused(api.update(actor, row, status, **fields), "RELEASE_GATE_BLOCKED")
                break
            row = ok(api.update(actor, row, status, **fields))
    for kind in ("oilTreatmentLogs", "transportationLogs", "vacuumLogs"):
        ok(api.create("me", kind, "COMPLETED", {"notes": "n"}, api.world.unaccepted))


def test_delete_checks_owner_and_version_and_emits_one_tombstone(api):
    original = ok(api.create("me", "deviations", "OPEN", {"description": "Torque"}))
    current = ok(api.update("me", original, description="Torque checked"))
    refused(api.delete("sm", original), "NOT_OWNER")
    conflict = refused(api.delete("me", original))
    assert conflict.get("code") == "VERSION_CONFLICT" or conflict.get("status") == "conflict"
    deleted = ok(api.delete("me", current))
    assert deleted["deleted_at"] and deleted["version"] == current["version"] + 1
    repeated = ok(api.delete("me", original))
    assert repeated["id"] == deleted["id"] and repeated["version"] == deleted["version"]
    assert repeated["deleted_at"] and repeated["payload"] == deleted["payload"]
    with SessionLocal() as db:
        changes = db.scalars(select(ChangeLog).where(
            ChangeLog.tenant_id == current["tenant_id"], ChangeLog.entity_id == current["id"],
            ChangeLog.kind == "delete")).all()
        events = db.scalars(select(AuditEvent).where(
            AuditEvent.tenant_id == current["tenant_id"], AuditEvent.entity_id == current["id"],
            AuditEvent.action == ("sync.delete" if api.mode == "sync" else "record.delete"))).all()
        assert len(changes) == len(events) == 1
        if api.mode == "sync":
            assert events[0].details["source"] == "client_sync"


def test_null_status_in_a_snapshot_means_unchanged(world):
    api = Api(world, "sync")
    row = ok(api.create("me", "deviations", "OPEN", {"description": "d"}))
    row = ok(api._push("me", {"entity_type": "deviations", "entity_id": row["id"], "kind": "update",
                              "base_version": 1, "data": {"status": None, "description": "e"}}))
    assert row["status"] == "OPEN" and row["payload"]["description"] == "e"


@pytest.mark.parametrize("kind", ["documents", "protectionSettings"])
def test_review_cannot_be_spoofed_across_write_paths(world, kind):
    direct, sync = Api(world, "direct"), Api(world, "sync")
    pending = LIFECYCLES[kind][2][0][1]
    row = walk(direct, kind, "REVIEWED", stop_before=True)
    assert row["status"] == pending
    refused(sync.update("qa", row, "REVIEWED", reviewedById="@me2"), "INVALID_RECORD")
    row = ok(sync.update("qa", row, "REVIEWED", reviewedById="@me"))
    refused(direct.update("ph", row, "APPROVED", reviewedById="@me2", approvedById="@me",
                          approvedDate="2026-01-02"), "NOT_OWNER")
    row = ok(direct.update("ph", row, "APPROVED", approvedById="@me", approvedDate="2026-01-02"))
    assert row["payload"]["reviewedById"] == world.ids["qa"]

@pytest.mark.parametrize("kind", ["documents", "protectionSettings"])
def test_content_author_cannot_review_even_after_another_user_created_it(world, kind):
    api = Api(world, "direct")
    initial = LIFECYCLES[kind][2][0][1]
    row = walk(api, kind, initial, stop_before=True)
    row = ok(api.update("admin", row, extraDetail="Edited by reviewer"))
    row = ok(api.update("me", row, initial))
    refused(api.update("admin", row, "REVIEWED", reviewedById="@me"), "INVALID_RECORD")
    row = ok(api.update("qa", row, "REVIEWED", reviewedById="@me"))
    ok(api.update("ph", row, "APPROVED", approvedById="@me", approvedDate="2026-01-02"))


@pytest.mark.parametrize("kind", ["documents", "protectionSettings"])
def test_review_is_invalidated_before_content_can_change(world, kind):
    api = Api(world, "sync")
    pending = LIFECYCLES[kind][2][0][1]
    row = walk(api, kind, "REVIEWED")
    refused(api.update("me", row, extraDetail="Changed after review"), "INVALID_RECORD")
    refused(api.update("ph", row, "APPROVED", reviewedById="@ph", approvedById="@me"), "NOT_OWNER")
    row = ok(api.update("me", row, pending, reviewedById=None, reviewedDate=None))
    row = ok(api.update("me", row, extraDetail="Changed after review"))
    refused(api.update("ph", row, "APPROVED", approvedById="@me"))
    row = ok(api.update("qa", row, "REVIEWED", reviewedById="@me"))
    ok(api.update("ph", row, "APPROVED", approvedById="@me", approvedDate="2026-01-02"))

@pytest.mark.parametrize("kind", ["documents", "protectionSettings"])
@pytest.mark.parametrize("mode", ["direct", "sync"])
def test_legacy_reviewed_without_authenticated_history_cannot_be_approved(world, kind, mode):
    api = Api(world, mode)
    pending = LIFECYCLES[kind][2][0][1]
    row = walk(api, kind, pending)
    # Simulate an imported legacy row with an unverified reviewer claim.
    with SessionLocal() as db:
        legacy = db.get(Record, row["id"])
        legacy.status = "REVIEWED"
        legacy.payload = {**legacy.payload, "reviewedById": world.ids["qa"]}
        db.commit()
    row = {**row, "status": "REVIEWED", "payload": {**row["payload"], "reviewedById": world.ids["qa"]}}
    refused(api.update("ph", row, "APPROVED", approvedById="@me", approvedDate="2026-01-02"), "INVALID_RECORD")


@pytest.mark.parametrize("mode", ["direct", "sync"])
def test_unknown_legacy_approved_status_cannot_reset_to_draft(world, mode):
    api = Api(world, mode)
    row = ok(api.create("so", "permit_to_work", "DRAFT", {"hazardType": ["HV"]}))
    with SessionLocal() as db:
        legacy = db.get(Record, row["id"])
        legacy.status = "APPROVED"
        db.commit()
    row = {**row, "status": "APPROVED"}
    refused(api.update("admin", row, "DRAFT"), "INVALID_RECORD")


@pytest.mark.parametrize("kind", ["documents", "protectionSettings"])
@pytest.mark.parametrize("mode", ["direct", "sync"])
@pytest.mark.parametrize("wrong_proof", ["missing", "actor", "version"])
def test_legacy_review_snapshot_requires_matching_authenticated_audit(world, kind, mode, wrong_proof):
    api = Api(world, mode)
    row = walk(api, kind, LIFECYCLES[kind][2][0][1])
    reviewer = world.ids["qa"]
    with SessionLocal() as db:
        legacy = db.get(Record, row["id"])
        legacy.status = "REVIEWED"
        legacy.version += 1
        legacy.payload = {**legacy.payload, "reviewedById": reviewer}
        snapshot = {**row, "status": legacy.status, "version": legacy.version, "payload": legacy.payload}
        db.add(ChangeLog(tenant_id=legacy.tenant_id, entity_type=kind, entity_id=legacy.id, kind="update",
                         version=legacy.version, actor_id=reviewer, payload=snapshot))
        if wrong_proof != "missing":
            db.add(AuditEvent(tenant_id=legacy.tenant_id, entity_type=kind, entity_id=legacy.id,
                              action="record.review", actor_id=world.ids["me2"] if wrong_proof == "actor" else reviewer,
                              details={"to": "REVIEWED", "version": legacy.version + (wrong_proof == "version")},
                              request_id=uuid4().hex))
        db.commit()
    refused(api.update("ph", snapshot, "APPROVED", approvedById="@me", approvedDate="2026-01-02"), "INVALID_RECORD")
