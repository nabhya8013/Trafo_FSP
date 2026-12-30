"""Approval workflows as data, and the pure rules that enforce them.

Each workflow mirrors the screens in js/views: exact status spelling, who may
take each step (js/auth.js PERMS) and which payload fields that step writes.
Nothing here touches the database, so direct routes and sync share one answer.

How to read a Workflow:
* `initial`  statuses a record may be created with.
* `open`     statuses whose content may still be edited. Every other status is
             locked for everyone, administrators included: a change needs a new
             record or revision. Only the fields of the step being taken, or
             `post` fields, may differ.
* `editors`  roles, besides the creator and an administrator, who may edit an
             open record (`editor_fields` limits what they may touch). Whoever
             wrote content cannot approve it; `shared` fields do not count.
* `evidence` fields recording an approval or closure. They may be written only
             by the step that owns them, never typed into a draft.
* `deletable` / `admin_deletable`: anything else is kept. Administrators must
             supersede, close, revoke or cancel an approved record.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import re
import unicodedata

from .record_registry import FIELD_RECORD_TYPES, UNSET_STATUS

APPROVED_STATES = frozenset({"APPROVED", "ISSUED", "RELEASED", "ENERGISED", "ENERGIZED"})
RESULT_STATES = frozenset({"PASSED", "COMPLETE", "COMPLETED"})
# These two types are the transformer's release record itself, so for them a
# completed result is a release. For every other type it is only a logged fact.
RELEASE_RECORD_TYPES = frozenset({"commissioning", "post_commissioning"})

# FIELD_ENGINEER exists only on the server, with the reach of MANUFACTURER_ENGINEER.
ANYONE = frozenset({"*"})  # anyone who may write the record type
_ISSUE_PTW = frozenset({"ADMIN", "SAFETY_OFFICER"})
_MANAGE_SAFETY = frozenset({"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER", "FIELD_ENGINEER", "SAFETY_OFFICER"})
_ACCESS_SAFETY = _MANAGE_SAFETY | {"QA_INSPECTOR"}
_SENIOR = frozenset({"ADMIN", "SERVICE_MANAGER", "PLANT_HEAD"})
_HQ = frozenset({"ADMIN", "SERVICE_MANAGER"})
_ENGINEERING = frozenset({"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER", "FIELD_ENGINEER"})
_MANAGE_PROJECTS = _SENIOR | {"PROJECT_MANAGER"}
_DOC_WRITERS = _SENIOR | {"MANUFACTURER_ENGINEER", "FIELD_ENGINEER", "QA_INSPECTOR", "SAFETY_OFFICER", "THIRD_PARTY_INSPECTOR"}


def _set(*names: str) -> frozenset:
    return frozenset(names)


@dataclass(frozen=True)
class Step:
    roles: frozenset
    fields: frozenset = frozenset()
    stamps: frozenset = frozenset()   # fields that must name the signed-in user
    approval: bool = False            # needs someone who did not write the record
    creator: bool = False             # the creator may take it whatever their role
    assignee: bool = False            # so may the user the record is assigned to


@dataclass(frozen=True)
class Workflow:
    initial: tuple[str, ...]
    steps: dict[tuple[str, str], Step]
    open: frozenset
    creators: frozenset | None = None  # None: anyone who may write the type
    editors: frozenset = frozenset()
    editor_fields: frozenset | None = None
    shared: frozenset = frozenset()
    evidence: frozenset = frozenset()
    author_fields: tuple[str, ...] = ()
    author_statuses: frozenset = frozenset()  # taking the record here also makes you an author
    post: dict[str, tuple[frozenset, frozenset]] = field(default_factory=dict)
    deletable: frozenset | None = None
    admin_deletable: frozenset = frozenset()

    @property
    def statuses(self) -> dict[str, str]:
        """Comparison key -> the exact spelling the browser uses."""
        names = [*self.initial, *(name for pair in self.steps for name in pair)]
        return {status_key(name): name for name in names}


def status_key(status) -> str:
    """Comparison form: case, spacing, punctuation and invisible characters removed."""
    text = unicodedata.normalize("NFKC", str(status or ""))
    text = "".join(ch for ch in text if unicodedata.category(ch) != "Cf")
    return re.sub(r"[\W_]+", "_", text).strip("_").upper()


CHARGING_CHECKLIST = _set(
    "tankChecksDone", "foundationChecksDone", "oilFilledVerified", "nitrogenRelieved",
    "bushingsInstalled", "coolerConnected", "buchholzPrimed", "oltcOilFilled",
    "earthingConnected", "relaySettingsDone", "ptwIssued", "calibrationValid",
    "clearanceFromSafety", "siteIsolated", "notes", "preCommDone", "protectionDone",
    "checklistDone", "fireProtectionReady", "scadaReady", "signaturesVerified")
# FVS-0588–0601 names the prerequisites for issuing a charging clearance.
CHARGING_PREREQUISITES = _set(
    "preCommDone", "relaySettingsDone", "protectionDone", "checklistDone", "earthingConnected",
    "fireProtectionReady", "oilFilledVerified", "buchholzPrimed", "coolerConnected", "oltcOilFilled",
    "scadaReady", "ptwIssued", "siteIsolated", "signaturesVerified")
WORK_ORDER_PLANNING = _set(
    "assignedToId", "priority", "plannedStartDate", "scheduledDate", "dueDate",
    "estimatedHours", "standardDurationDays", "varianceReason", "riskLevel", "notes")
_REVIEW = _set("reviewedById", "reviewedDate", "notes")
_HOT_CLOSE = _set("closedAt", "closedById", "postWorkInspectionDone", "postWorkInspectionById",
                  "postWorkInspectionAt")

_ptw_close = Step(_ISSUE_PTW, creator=True)
_hot_cancel = Step(_MANAGE_SAFETY, creator=True)
_hot_close = Step(_MANAGE_SAFETY, _HOT_CLOSE | {"notes"}, _set("closedById", "postWorkInspectionById"))
_plan_step = Step(_ENGINEERING, creator=True, assignee=True)
_doc_move = Step(_DOC_WRITERS, creator=True)
_REVIEWERS = _SENIOR | {"QA_INSPECTOR", "PROJECT_MANAGER"}
_review_step = Step(_REVIEWERS, _set("reviewedById", "reviewedDate"), _set("reviewedById"))
_doc_retire = Step(_DOC_WRITERS, creator=True)
_register_move = Step(_MANAGE_PROJECTS, creator=True)
_buy = Step(_HQ, creator=True)
_ra_live = Step(_ENGINEERING)

WORKFLOWS: dict[str, Workflow] = {
    "permit_to_work": Workflow(
        initial=("DRAFT",), open=_set("DRAFT"), editors=_ISSUE_PTW,
        steps={
            ("DRAFT", "ISSUED"): Step(_ISSUE_PTW, approval=True),
            ("DRAFT", "CLOSED"): _ptw_close,
            ("ISSUED", "ACTIVE"): Step(_ISSUE_PTW),
            ("ISSUED", "CLOSED"): _ptw_close,
            ("ACTIVE", "SUSPENDED"): _ptw_close,
            ("ACTIVE", "CLOSED"): _ptw_close,
            ("SUSPENDED", "CLOSED"): _ptw_close,
        }),
    "hotWorkPermits": Workflow(
        initial=("DRAFT",), open=_set("DRAFT"), evidence=_HOT_CLOSE | {"issuedById"},
        steps={
            ("DRAFT", "ISSUED"): Step(_ISSUE_PTW, _set("issuedById"), _set("issuedById"), approval=True),
            ("ISSUED", "ACTIVE"): Step(_MANAGE_SAFETY),
            ("ACTIVE", "SUSPENDED"): _hot_cancel,
            ("SUSPENDED", "ACTIVE"): Step(_MANAGE_SAFETY),
            **{(status, "CLOSED"): _hot_close for status in ("ISSUED", "ACTIVE", "SUSPENDED")},
            **{(status, "CANCELLED"): _hot_cancel for status in ("DRAFT", "ISSUED", "ACTIVE", "SUSPENDED")},
        }),
    # The screen lets a Safety Officer issue; PLANT_HEAD is the earlier server rule.
    "chargingClearances": Workflow(
        initial=("DRAFT", "PENDING"), open=_set("DRAFT", "PENDING"),
        editors=_ACCESS_SAFETY | {"PLANT_HEAD"}, editor_fields=CHARGING_CHECKLIST, shared=CHARGING_CHECKLIST,
        evidence=_set("issuedAt", "issuedBy", "revokedAt", "revokedBy", "revokeReason"),
        steps={
            ("DRAFT", "PENDING"): Step(_ACCESS_SAFETY | {"PLANT_HEAD"}, creator=True),
            ("PENDING", "DRAFT"): Step(_ACCESS_SAFETY | {"PLANT_HEAD"}, creator=True),
            **{(status, "ISSUED"): Step(_ISSUE_PTW | {"PLANT_HEAD"}, _set("issuedAt", "issuedBy"),
                                        _set("issuedBy"), approval=True) for status in ("DRAFT", "PENDING")},
            ("ISSUED", "REVOKED"): Step(_ISSUE_PTW | {"PLANT_HEAD"},
                                        _set("revokedAt", "revokedBy", "revokeReason"), _set("revokedBy")),
        }),
    "workOrders": Workflow(
        initial=("DRAFT",), open=_set("DRAFT", "ASSIGNED", "IN_PROGRESS", "PENDING_APPROVAL"),
        editors=_ENGINEERING, editor_fields=WORK_ORDER_PLANNING, shared=WORK_ORDER_PLANNING,
        evidence=_set("completedDate"),
        steps={
            ("DRAFT", "ASSIGNED"): _plan_step,
            ("ASSIGNED", "IN_PROGRESS"): _plan_step,
            ("IN_PROGRESS", "PENDING_APPROVAL"): _plan_step,
            ("PENDING_APPROVAL", "APPROVED"): Step(_SENIOR, approval=True),
            ("APPROVED", "CLOSED"): Step(_SENIOR, _set("completedDate")),
        }),
    "riskAssessments": Workflow(
        initial=("DRAFT",), open=_set("DRAFT"), editors=_ACCESS_SAFETY,
        evidence=_set("approvedById", "approvedAt"),
        steps={
            ("DRAFT", "APPROVED"): Step(_HQ, _set("approvedById", "approvedAt"), _set("approvedById"), approval=True),
            ("APPROVED", "ACTIVE"): _ra_live,
            ("APPROVED", "SUPERSEDED"): _ra_live,
            ("ACTIVE", "SUPERSEDED"): _ra_live,
        }),
    "documents": Workflow(
        initial=("DRAFT", "UNDER_REVIEW"), open=_set("DRAFT", "UNDER_REVIEW"),
        author_fields=("preparedById",), shared=_set("reviewedById", "reviewedDate", "approvedById", "approvedDate", "issueDate"),
        evidence=_set("reviewedById", "reviewedDate", "approvedById", "approvedDate"),
        admin_deletable=_set("OBSOLETE"),
        steps={
            ("DRAFT", "UNDER_REVIEW"): _doc_move,
            ("UNDER_REVIEW", "DRAFT"): _doc_move,
            ("UNDER_REVIEW", "REVIEWED"): _review_step,
            ("REVIEWED", "UNDER_REVIEW"): Step(_DOC_WRITERS, _set("reviewedById", "reviewedDate"), creator=True),
            ("REVIEWED", "APPROVED"): Step(
                _SENIOR, _set("approvedById", "approvedDate", "issueDate"), _set("approvedById"), approval=True),
            **{(status, "SUPERSEDED"): _doc_retire for status in ("DRAFT", "UNDER_REVIEW", "REVIEWED", "APPROVED")},
            **{(status, "OBSOLETE"): _doc_retire for status in ("DRAFT", "UNDER_REVIEW", "REVIEWED", "APPROVED", "SUPERSEDED")},
        }),
    "protectionSettings": Workflow(
        initial=("DRAFT", "PENDING REVIEW"), open=_set("DRAFT", "PENDING_REVIEW"),
        editors=_MANAGE_PROJECTS, editor_fields=_set("notes"),
        shared=_set("reviewedById", "reviewedDate", "approvedById", "approvedDate", "notes"),
        author_fields=("preparedById",), evidence=_set("reviewedById", "reviewedDate", "approvedById", "approvedDate"),
        steps={
            ("DRAFT", "PENDING REVIEW"): _register_move,
            ("PENDING REVIEW", "DRAFT"): _register_move,
            ("PENDING REVIEW", "REVIEWED"): _review_step,
            ("REVIEWED", "PENDING REVIEW"): Step(_MANAGE_PROJECTS, _set("reviewedById", "reviewedDate"), creator=True),
            ("REVIEWED", "APPROVED"): Step(
                _set("ADMIN", "PLANT_HEAD"), _set("approvedById", "approvedDate", "notes"),
                _set("approvedById"), approval=True),
            **{(status, "SUPERSEDED"): Step(_MANAGE_PROJECTS, _set("notes"), creator=True) for status in ("DRAFT", "PENDING REVIEW", "REVIEWED", "APPROVED")},
        }),
    "deviations": Workflow(
        initial=("OPEN",), open=_set("OPEN"), editors=ANYONE,
        author_fields=("reportedById", "submittedBy"),
        author_statuses=_set("PENDING_APPROVAL"),
        evidence=_set("submittedAt", "submittedBy", "approvedAt", "approvedBy", "approvalRemarks",
                      "rejectedAt", "rejectedBy", "rejectionRemarks", "closedAt", "closedBy"),
        admin_deletable=_set("PENDING_APPROVAL", "REJECTED"),
        steps={
            ("OPEN", "PENDING_APPROVAL"): Step(ANYONE, _set("submittedAt", "submittedBy"), _set("submittedBy")),
            # Reopen without changing content or erasing the rejection evidence.
            ("REJECTED", "OPEN"): Step(_set("ADMIN"), creator=True),
            ("PENDING_APPROVAL", "APPROVED"): Step(
                _HQ, _set("approvedAt", "approvedBy", "approvalRemarks"), _set("approvedBy"), approval=True),
            ("PENDING_APPROVAL", "REJECTED"): Step(
                _HQ, _set("rejectedAt", "rejectedBy", "rejectionRemarks"), _set("rejectedBy"), approval=True),
            ("APPROVED", "CLOSED"): Step(_HQ, _set("closedAt", "closedBy"), _set("closedBy")),
        }),
    "dailyReports": Workflow(
        initial=("DRAFT",), open=_set("DRAFT"), editors=ANYONE,
        evidence=_set("approvedById", "approvedAt"), admin_deletable=_set("SUBMITTED"),
        steps={
            ("DRAFT", "SUBMITTED"): Step(ANYONE),
            ("SUBMITTED", "APPROVED"): Step(_HQ, _set("approvedById", "approvedAt"), _set("approvedById"), approval=True),
        }),
    "costActuals": Workflow(
        initial=("PENDING",), open=_set("PENDING"), evidence=_set("approvedById"),
        steps={
            ("PENDING", "APPROVED"): Step(_HQ, _set("approvedById"), _set("approvedById"), approval=True),
            ("PENDING", "REJECTED"): Step(_HQ, _set("approvedById"), _set("approvedById")),
        }),
    "procurementOrders": Workflow(
        initial=("DRAFT",), open=_set("DRAFT", "RAISED"), editors=_HQ,
        evidence=_set("approvedById", "receivedDate"),
        post={status: (_HQ, _set("invoiceRef", "notes", "requiredDate"))
              for status in ("APPROVED", "ORDERED", "RECEIVED")},
        steps={
            ("DRAFT", "RAISED"): Step(_HQ, _set("raisedById"), _set("raisedById"), creator=True),
            ("RAISED", "APPROVED"): Step(_HQ, _set("approvedById"), _set("approvedById"), approval=True),
            ("APPROVED", "ORDERED"): _buy,
            ("ORDERED", "RECEIVED"): Step(_buy.roles, _set("receivedDate"), creator=True),
            **{(status, "CANCELLED"): _buy for status in ("DRAFT", "RAISED", "APPROVED", "ORDERED")},
        }),
    # The issuer signs their own certificate; the customer's answer is the approval.
    "workCertificates": Workflow(
        initial=("DRAFT",), open=_set("DRAFT"), creators=_SENIOR, author_statuses=_set("ISSUED"),
        evidence=_set("acceptedAt", "rejectedAt", "rejectionReason"),
        steps={
            ("DRAFT", "ISSUED"): Step(_SENIOR),
            ("ISSUED", "ACCEPTED"): Step(_set("ADMIN", "CUSTOMER_REP"), _set("acceptedAt"), approval=True),
            ("ISSUED", "REJECTED"): Step(_set("ADMIN", "CUSTOMER_REP"), _set("rejectedAt", "rejectionReason")),
        }),
    # SIGNED records that the paper copy was signed, so there is no second approver.
    "handoverReports": Workflow(
        initial=("DRAFT",), open=_set("DRAFT", "FINAL"), editors=_ENGINEERING, deletable=_set("DRAFT"),
        steps={("DRAFT", "FINAL"): Step(_ENGINEERING), ("FINAL", "SIGNED"): Step(_ENGINEERING)}),
    "shiftHandovers": Workflow(
        initial=("DRAFT",), open=_set("DRAFT"), editors=ANYONE,
        evidence=_set("acknowledgedById", "acknowledgedAt"), admin_deletable=_set("HANDED_OVER"),
        steps={
            ("DRAFT", "HANDED_OVER"): Step(ANYONE),
            ("HANDED_OVER", "ACKNOWLEDGED"): Step(ANYONE, _set("takingOverById", "acknowledgedById", "acknowledgedAt"),
                                                   stamps=_set("acknowledgedById")),
        }),
}
# The sign-off order of a work order (CHAIN_ROLES in js/views/signatures.js).
SIGNING_ROLES = ["MANUFACTURER_ENGINEER", "QA_INSPECTOR", "CUSTOMER_REP", "SERVICE_MANAGER", "PROJECT_MANAGER", "PLANT_HEAD"]
# A signature chain is controlled too, but by who signed which step, not by status.
CONTROLLED_TYPES = frozenset(WORKFLOWS) | {"signatures"}

# Types without an approval step where only some roles may work on another
# person's record: type -> (roles, payload fields; None means the whole payload).
COLLABORATION: dict[str, tuple[frozenset, frozenset | None]] = {
    "incident": (_ACCESS_SAFETY, _set("severity", "rootCause", "correctionAction", "closedAt")),
    "defect": (_ENGINEERING | {"QA_INSPECTOR"},
               _set("assignedToId", "rootCause", "resolutionNote", "resolvedAt")),
    "loto": (_MANAGE_SAFETY, _set("removedById", "removedAt", "notes", "lockoutType")),
    # Everyone may submit a complaint, but only handlers (manageComplaints) process one.
    "complaints": (_SENIOR | _ACCESS_SAFETY, None),
    "commissioningChecklists": (_ENGINEERING | {"QA_INSPECTOR", "THIRD_PARTY_INSPECTOR"}, None),
    # Logs that run over several shifts, so a colleague completes them. They hold
    # results, not approvals; whoever wrote a vacuum log cannot review its result.
    "vacuumLogs": (_ENGINEERING | {"QA_INSPECTOR"}, None),
    "preCommTests": (_ENGINEERING | {"QA_INSPECTOR", "THIRD_PARTY_INSPECTOR"}, None),
    "postCommLogs": (_ENGINEERING | {"QA_INSPECTOR", "THIRD_PARTY_INSPECTOR"}, None),
    "postChargingChecks": (_ENGINEERING | {"QA_INSPECTOR", "THIRD_PARTY_INSPECTOR"}, None),
}
# Written by the reviewer of a vacuum result (or derived), so not measurement content.
VACUUM_REVIEW_FIELDS = _set("resultOverride", "leakRatePass")
# Clearing an environmental gate without a reading is an override (gateOverride).
GATE_OVERRIDE_FIELDS = _set("isCleared", "clearedBy", "clearedAt", "overrideReason")
GATE_OVERRIDE_ROLES = _set("ADMIN", "PLANT_HEAD")

# Transport keys: held on the row, so never business content.
_ENVELOPE = _set("status", "id", "serverVersion", "createdAt", "updatedAt", "deletedAt",
                 "created_at", "updated_at", "deleted_at", "projectId", "project_id",
                 "transformerId", "transformer_id")


def _blank(value) -> bool:
    return value is None or value == "" or value == [] or value == {}


def _unset(value) -> bool:
    return _blank(value) or value is False


def changed_fields(before: dict, after: dict) -> set[str]:
    """Business fields whose value really differs; null, blank and absent are equal."""
    return {key for key in {*before, *after} - _ENVELOPE
            if before.get(key) != after.get(key) and not (_blank(before.get(key)) and _blank(after.get(key)))}


def workflow_key(record_type: str, status) -> str:
    """Status key; a field record stored without a status is at its first step."""
    key = status_key(status)
    if key == UNSET_STATUS and record_type in FIELD_RECORD_TYPES and record_type in WORKFLOWS:
        return status_key(WORKFLOWS[record_type].initial[0])
    return key


def canonical_status(record_type: str, status):
    """Store the browser's spelling, so `approved ` cannot hide from a screen."""
    if status is None or status_key(status) == UNSET_STATUS:
        return status
    if record_type == "signatures":
        return status_key(status) if status_key(status) in {"PENDING", "COMPLETED"} else status
    if record_type not in WORKFLOWS:
        return status
    return WORKFLOWS[record_type].statuses.get(status_key(status), status)


def find_step(record_type: str, previous, status) -> Step | None:
    wanted = (workflow_key(record_type, previous), workflow_key(record_type, status))
    for (start, end), step in WORKFLOWS[record_type].steps.items():
        if (status_key(start), status_key(end)) == wanted:
            return step
    return None


def _permits(step: Step, *, owner: bool, actor_id: str, roles: set[str], before: dict) -> bool:
    return bool(step.roles is ANYONE or roles & step.roles or (step.creator and owner)
                or (step.assignee and before.get("assignedToId") == actor_id))


def needs_release_gate(record_type: str, status) -> bool:
    """Whether this status releases a transformer, rather than logging a result."""
    key = status_key(status)
    if record_type in FIELD_RECORD_TYPES:
        return record_type in WORKFLOWS and key in APPROVED_STATES
    return key in APPROVED_STATES or (record_type in RELEASE_RECORD_TYPES and key in RESULT_STATES)


def is_approval(record_type: str, previous, status) -> bool:
    if workflow_key(record_type, previous) == workflow_key(record_type, status):
        return False
    if record_type in WORKFLOWS:
        step = find_step(record_type, previous, status)
        return bool(step and (step.approval or status_key(status) in APPROVED_STATES))
    return record_type not in FIELD_RECORD_TYPES and status_key(status) in APPROVED_STATES


def may_update(record_type: str, *, owner: bool, actor_id: str, roles: set[str], can_write: bool,
               before: dict, after: dict, previous_status, status, scope_changed: bool) -> bool:
    """Who may attempt this change. Whether the change itself is legal is `update_errors`."""
    if owner or "ADMIN" in roles:
        return True
    if not can_write:
        return False
    changed = changed_fields(before, after)
    moved = workflow_key(record_type, previous_status) != workflow_key(record_type, status)
    if record_type in WORKFLOWS:
        flow = WORKFLOWS[record_type]
        if moved:
            step = find_step(record_type, previous_status, status)
            if step is None:
                # Not a real step: update_errors names the problem. A record in an
                # unknown legacy status stays with its creator and administrators.
                return workflow_key(record_type, previous_status) in flow.statuses
            if not _permits(step, owner=False, actor_id=actor_id, roles=roles, before=before):
                return False
            changed -= step.fields
        elif workflow_key(record_type, previous_status) in flow.post:
            allowed, fields = flow.post[workflow_key(record_type, previous_status)]
            return bool(roles & allowed) and changed <= fields and not scope_changed
        if not changed and not scope_changed:
            return True
        return bool((flow.editors is ANYONE or roles & flow.editors)
                    and (flow.editor_fields is None or (changed <= flow.editor_fields and not scope_changed)))
    if record_type in COLLABORATION:
        allowed, fields = COLLABORATION[record_type]
        return bool(roles & allowed) and (fields is None or changed <= fields) and not scope_changed
    return record_type in FIELD_RECORD_TYPES


def _signature_errors(before: dict | None, after: dict, status, previous_status, actor_id, roles) -> dict[str, str]:
    """Each step is signed once, in order, by a signed-in user holding that step's role."""
    chain = after.get("signingChain") or []
    if not isinstance(chain, list) or not all(isinstance(item, dict) for item in chain):
        return {"signingChain": "Submit the signing chain as a list of steps."}
    signed = [status_key(item.get("status")) == "SIGNED" for item in chain]
    if chain and not (before or {}).get("signingChain") and [item.get("role") for item in chain] != SIGNING_ROLES:
        return {"signingChain": "The chain must hold every signing role once, in order."}
    if before is None:
        if status_key(status) not in {"PENDING", UNSET_STATUS}:
            return {"status": "A signature chain starts as PENDING."}
        if any(signed) or any(item.get("signedById") or item.get("signedAt") for item in chain):
            return {"signingChain": "A new signature chain cannot already be signed."}
        return {}
    old = before.get("signingChain") or []
    changed = changed_fields(before, after)
    if status_key(previous_status) == "COMPLETED":
        return {"record": "A completed signature chain cannot be changed."} if (
            changed or status_key(status) != "COMPLETED") else {}
    if changed - {"signingChain", "currentStep", "events"}:
        return {"record": "Only the signing chain can be updated."}
    if old and len(old) != len(chain):
        return {"signingChain": "Signing steps cannot be added or removed."}
    for index, item in enumerate(chain):
        prior = old[index] if old else {**item, "status": "PENDING", "signedById": None, "signedAt": None, "method": None}
        delta = changed_fields(prior, item) | {key for key in _ENVELOPE if prior.get(key) != item.get(key)}
        if not delta:
            continue
        if status_key(prior.get("status")) == "SIGNED":
            return {"signingChain": "A recorded signature cannot be changed."}
        if not signed[index] or delta - {"status", "signedById", "signedAt", "method"}:
            return {"signingChain": "Signing steps can only be signed, not edited."}
        if not all(signed[:index]):
            return {"signingChain": "Earlier steps must be signed first."}
        if item.get("signedById") != actor_id:
            return {"signingChain": "You can only sign as yourself."}
        if roles is not None and str(item.get("role")) not in roles:
            return {"signingChain": "Your role cannot sign this step."}
    if "currentStep" in changed and after.get("currentStep") != sum(signed):
        return {"currentStep": "The current step must follow the last signature."}
    complete = bool(chain) and all(signed)
    if (status_key(status) == "COMPLETED") != complete or (
            not complete and status_key(status) not in {"PENDING", UNSET_STATUS}):
        return {"status": "The chain is COMPLETED only when every step is signed."}
    return {}


def create_errors(record_type: str, payload: dict, status, *, actor_id: str,
                  roles: set[str] | None) -> dict[str, str]:
    key = status_key(status)
    if record_type == "signatures":
        return _signature_errors(None, payload, status, None, actor_id, roles)
    if record_type == "envGates":
        if roles is not None and not roles & GATE_OVERRIDE_ROLES and any(
                not _unset(payload.get(name)) for name in GATE_OVERRIDE_FIELDS):
            return {"isCleared": "Only an administrator or plant head can override a gate."}
        return {}
    flow = WORKFLOWS.get(record_type)
    if flow is None:
        if record_type in FIELD_RECORD_TYPES:
            return {}
        if key in APPROVED_STATES or (record_type in RELEASE_RECORD_TYPES and key in RESULT_STATES):
            return {"status": "Create a draft before release or approval."}
        return {}
    errors = {}
    if record_type in {"documents", "protectionSettings"} and payload.get("preparedById") not in (None, "", actor_id):
        errors["preparedById"] = "The preparer must be the signed-in user."
    if flow.creators is not None and roles is not None and not roles & flow.creators:
        errors["record"] = "Your role cannot create this record."
    if workflow_key(record_type, status) not in {status_key(name) for name in flow.initial}:
        errors["status"] = f"A new record of this type must start as {' or '.join(flow.initial)}."
    for name in flow.evidence:
        if not _unset(payload.get(name)):
            errors[name] = "This is recorded when the step is taken, not on a new record."
    return errors


def update_errors(record_type: str, before: dict | None, payload: dict, previous_status, status, *,
                  owner: bool, actor_id: str, roles: set[str] | None, authors: set[str],
                  scope_changed: bool) -> dict[str, str]:
    key, previous = workflow_key(record_type, status), workflow_key(record_type, previous_status)
    changed = changed_fields(before, payload) if before is not None else set()
    if record_type == "signatures":
        return _signature_errors(before or {}, payload, status, previous_status, actor_id, roles)
    if record_type == "envGates":
        if roles is not None and not roles & GATE_OVERRIDE_ROLES and any(
                not (_unset((before or {}).get(name)) and _unset(payload.get(name)))
                for name in changed & GATE_OVERRIDE_FIELDS):
            return {"isCleared": "Only an administrator or plant head can override a gate."}
        return {}
    flow = WORKFLOWS.get(record_type)
    if flow is None:
        return _uncontrolled_errors(record_type, before, payload, previous, key, changed, actor_id, roles, scope_changed)

    errors: dict[str, str] = {}
    step = None
    if previous not in flow.statuses:
        # Written before these rules existed: it may only be put back to a first step.
        if previous in APPROVED_STATES:
            if changed or scope_changed or key != previous:
                errors["record"] = "This record is locked. Create a new record or revision to change it."
            return errors
        if key != previous and key not in {status_key(name) for name in flow.initial}:
            errors["status"] = "This status transition is not permitted."
        return errors
    if record_type in {"documents", "protectionSettings"}:
        if "preparedById" in changed:
            errors["preparedById"] = "The preparer cannot be changed."
        if key == "REVIEWED" and previous != key:
            if payload.get("reviewedById") != actor_id:
                errors["reviewedById"] = "The reviewer must be the signed-in user."
            if actor_id in authors or actor_id == (before or {}).get("preparedById"):
                errors["reviewedById"] = "The author cannot review their own record."
        if previous == "REVIEWED" and key == "APPROVED":
            reviewer = (before or {}).get("reviewedById")
            if not reviewer or reviewer == actor_id or reviewer in authors:
                errors["reviewedById"] = "Approval requires an independent recorded reviewer."
        if previous == "REVIEWED" and key in {"UNDER_REVIEW", "PENDING_REVIEW"}:
            if not _blank(payload.get("reviewedById")) or not _blank(payload.get("reviewedDate")):
                errors["reviewedById"] = "Clear the review when returning for review."
    if key != previous:
        step = find_step(record_type, previous_status, status)
        if step is None:
            errors["status"] = "This status transition is not permitted."
        else:
            if roles is not None and not _permits(step, owner=owner, actor_id=actor_id, roles=roles, before=before or {}):
                errors["status"] = "Your role cannot approve or issue this record." if step.approval else \
                    "Your role cannot take this step."
            if step.approval and actor_id in authors:
                errors["status"] = "The creator cannot approve or release their own record."
            for name in step.stamps:
                if not _blank(payload.get(name)) and payload.get(name) != actor_id and (before is None or name in changed):
                    errors[name] = "This must be the signed-in user."
            if record_type == "shiftHandovers" and key == "ACKNOWLEDGED":
                errors.update(_acknowledge_errors(before or {}, payload, actor_id, authors, roles))
    allowed = set(step.fields) if step else set()
    if key == previous and previous in flow.post and (roles is None or roles & flow.post[previous][0]):
        allowed |= flow.post[previous][1]
    for name in (changed & flow.evidence) - allowed:
        errors[name] = "This is recorded only when the step is taken."
    if previous not in flow.open or key not in flow.open:
        for name in changed - allowed - flow.evidence:
            errors[name] = "This record is locked. Create a new record or revision to change it."
        if scope_changed:
            errors["record"] = "The project and transformer of a locked record cannot be changed."
    return errors


def _acknowledge_errors(before, payload, actor_id, authors, roles) -> dict[str, str]:
    if not _blank(payload.get("acknowledgedById")) and payload.get("acknowledgedById") != actor_id:
        return {"acknowledgedById": "This must be the signed-in user."}
    giver = before.get("handingOverById")
    if actor_id == giver or (not giver and actor_id in authors):
        return {"status": "You cannot acknowledge your own handover."}
    named = before.get("takingOverById")
    if named and payload.get("takingOverById") != named:
        return {"takingOverById": "The designated person cannot be changed."}
    if named and named != actor_id and "ADMIN" not in (roles or set()):
        return {"status": "Only the designated person can acknowledge this handover."}
    if not named and payload.get("takingOverById") not in (None, "", actor_id):
        return {"takingOverById": "This must be the signed-in user."}
    return {}


def _uncontrolled_errors(record_type, before, payload, previous, key, changed, actor_id, roles, scope_changed):
    if record_type in FIELD_RECORD_TYPES:
        return {}
    if previous in APPROVED_STATES and (changed or scope_changed or key != previous):
        return {"record": "This record is locked. Create a new record or revision to change it."}
    if key in APPROVED_STATES and key != previous and roles is not None and "ADMIN" not in roles:
        return {"status": "Your role cannot approve or issue this record."}
    if record_type == "loto" and "removedById" in changed and payload.get("removedById") not in (None, "", actor_id):
        return {"removedById": "This must be the signed-in user."}
    if record_type == "commissioningChecklists" and (before or {}).get("finalised") and (changed or scope_changed) \
            and roles is not None and not roles & _HQ:
        return {"finalised": "Only an administrator or service manager can change a finalised checklist."}
    return {}


def is_locked(record_type: str, status) -> bool:
    """Whether the content of a record in this status can no longer be edited."""
    if record_type in WORKFLOWS:
        return workflow_key(record_type, status) not in WORKFLOWS[record_type].open
    return status_key(status) in APPROVED_STATES | RESULT_STATES


def deletion_blocked(record_type: str, status, payload: dict | None, *, roles: set[str]) -> bool:
    """Whether the record must be kept. Ownership is checked separately."""
    payload = payload or {}
    if record_type == "signatures":
        return any(isinstance(item, dict) and status_key(item.get("status")) == "SIGNED"
                   for item in payload.get("signingChain") or [])
    if record_type in WORKFLOWS:
        flow = WORKFLOWS[record_type]
        key = workflow_key(record_type, status)
        free = flow.open if flow.deletable is None else flow.deletable
        return key in {*flow.statuses, *APPROVED_STATES} and key not in free and not ("ADMIN" in roles and key in flow.admin_deletable)
    if record_type in FIELD_RECORD_TYPES:
        return False
    if record_type == "commissioningChecklists" and payload.get("finalised"):
        return not roles & _HQ
    return status_key(status) in APPROVED_STATES


def record_authors(record_type: str, creator_id: str | None, payload: dict, history) -> set[str]:
    """Everyone who wrote this record's content, so none of them can approve it.

    `history` is an ordered iterable of (actor_id, dumped row) from the change log.
    """
    flow = WORKFLOWS.get(record_type)
    authors = {creator_id} if creator_id else set()
    if flow is None and record_type != "vacuumLogs":
        return authors
    if flow is None:
        flow = Workflow(initial=(), steps={}, open=frozenset(), shared=VACUUM_REVIEW_FIELDS)
    authors |= {payload[name] for name in flow.author_fields if isinstance(payload.get(name), str)}
    neutral = flow.shared | flow.evidence | {"raisedById"} | set(flow.author_fields)
    before = None
    for actor_id, row in history:
        if before is not None:
            if changed_fields(before.get("payload") or {}, row.get("payload") or {}) - neutral or any(
                    before.get(name) != row.get(name) for name in ("project_id", "transformer_id")):
                authors.add(actor_id)
            key = status_key(row.get("status"))
            if key in flow.author_statuses and key != status_key(before.get("status")):
                authors.add(actor_id)
        before = row
    return authors


def authenticated_review(record_type, row, history, reviews) -> bool:
    """Require a recorded reviewer transition for the current, unchanged revision."""
    pending = {"documents": "UNDER_REVIEW", "protectionSettings": "PENDING_REVIEW"}.get(record_type)
    if not pending or status_key(row.status) != "REVIEWED":
        return False
    previous = None
    verified = False
    for actor, snapshot in history:
        if not isinstance(snapshot, dict):
            return False
        status = status_key(snapshot.get("status"))
        if status != "REVIEWED":
            verified = False
        elif previous is not None and status_key(previous.get("status")) == status_key(pending):
            old = previous.get("payload") or {}
            new = snapshot.get("payload") or {}
            verified = bool(actor and new.get("reviewedById") == actor
                            and (actor, snapshot.get("version")) in reviews
                            and not changed_fields(old, new) - {"reviewedById", "reviewedDate"}
                            and all(previous.get(k) == snapshot.get(k) for k in ("project_id", "transformer_id")))
        elif previous is None:
            verified = False
        elif verified:
            verified = not changed_fields(previous.get("payload") or {}, snapshot.get("payload") or {}) and all(
                previous.get(k) == snapshot.get(k) for k in ("project_id", "transformer_id"))
        previous = snapshot
    return bool(verified and previous and not changed_fields(previous.get("payload") or {}, row.payload or {})
                and previous.get("project_id") == row.project_id and previous.get("transformer_id") == row.transformer_id)
