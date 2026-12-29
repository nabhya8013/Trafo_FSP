"""Server rules shared by direct record creation and offline sync."""

from datetime import datetime, timezone
from math import isfinite
import re

from .approval_rules import (APPROVED_STATES, CHARGING_PREREQUISITES, RESULT_STATES, VACUUM_REVIEW_FIELDS, WORKFLOWS, changed_fields, create_errors,
                             status_key, update_errors)
from .record_registry import FIELD_RECORD_TYPES
from .validation_catalogue import validate_by_rule
from .phase5_fields import validate_phase5_fields


def validate_catalogue_field(rule_id: str, value, *, required: bool = False) -> dict[str, list[str]]:
    """Server-side entry point for the canonical field/rule catalogue."""
    return validate_by_rule(rule_id, value, required=required)

# Who may approve each controlled type, read from its workflow.
APPROVAL_ROLES = {kind: frozenset().union(*(step.roles for step in flow.steps.values() if step.approval))
                  for kind, flow in WORKFLOWS.items()}
BOUNDS = {
    "humidity": 100, "relativeHumidity": 100, "powerFactor": 1, "pf": 1,
    "slope1Pct": 100, "slope2Pct": 100, "oilLevelAlarmPct": 100,
    "iDiffMinPct": 100, "refPickupPct": 100, "inrush2ndHarmPct": 100,
    "inrush5thHarmPct": 100,
    "hvTms": 100, "lvTms": 100,
    "otiAlarmC": 200, "otiTripC": 200, "wtiAlarmC": 200, "wtiTripC": 200,
}
PROTECTION_NONNEGATIVE = {
    "iNomA", "ibp1Pu", "ibp2Pu", "iDiffHsPu", "tripTimeMs", "refDelayMs",
    "refRstabOhm", "hvOcPickupA", "hvTms", "hvInstPickupA", "hvInstDelayMs",
    "lvOcPickupA", "lvTms", "lvInstPickupA", "lvInstDelayMs", "otiAlarmC",
    "otiTripC", "wtiAlarmC", "wtiTripC", "prdTripKpa", "ov59DelayS",
    "uv27DelayS", "of81oDelayS", "uf81uDelayS",
}


def _number(value, key, errors, upper=None):
    if value is None or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        errors[key] = "Enter a number."
        return None
    if not isfinite(number) or number < 0 or (upper is not None and number > upper):
        errors[key] = f"Enter a value from 0 to {upper}." if upper is not None else "Enter a non-negative finite number."
    return number


def _validate_vacuum_result(payload, errors):
    """Match the vacuumLogs form's leak-rate calculation (mmHg·L/min).

    Normalize the accepted payload so direct writes and sync persist the same
    derived value. An absent reading cannot establish a passing result.
    """
    raw = payload.get("vacuumLeakRate")
    if isinstance(raw, bool) or (isinstance(raw, str) and not raw.strip()):
        errors["vacuumLeakRate"] = "Enter a non-negative finite leak rate."
        return
    rate = _number(raw, "vacuumLeakRate", errors)
    if "vacuumLeakRate" in errors:
        return
    derived = None if rate is None else rate < 150
    supplied = payload.get("leakRatePass")
    if supplied is not None and (not isinstance(supplied, bool) or supplied is not derived):
        errors["leakRatePass"] = "Leak rate result must match the recorded measurement."
        return
    payload["leakRatePass"] = derived


def validate_record(record_type: str, payload: dict, status: str, *, creating: bool,
                    creator_id: str | None, actor_id: str, previous_status: str | None = None,
                    actor_roles: set[str] | None = None, previous_payload: dict | None = None,
                    authors: set[str] | None = None, scope_changed: bool = False, review_verified: bool = False) -> dict[str, str]:
    """Check one write. `authors` are people who wrote the content and so cannot approve it.

    The approval workflow itself lives in approval_rules; the rest here is field rules.
    """
    if record_type in WORKFLOWS:
        # The row holds the status. A second copy here could show a false approval.
        payload.pop("status", None)
    if creating:
        errors = create_errors(record_type, payload, status, actor_id=actor_id, roles=actor_roles)
    else:
        errors = update_errors(record_type, previous_payload, payload, previous_status, status,
                               owner=creator_id == actor_id, actor_id=actor_id, roles=actor_roles,
                               authors=(authors or set()) | {creator_id}, scope_changed=scope_changed)
    moved = status_key(status) != status_key(previous_status)
    status = status_key(status)
    errors.update(validate_phase5_fields(record_type, payload))
    if record_type == "chargingClearances" and moved and status == "ISSUED":
        missing = sorted(key for key in CHARGING_PREREQUISITES if payload.get(key) is not True)
        if missing:
            errors["checklist"] = "Complete all charging prerequisites before issue: " + ", ".join(missing)

    if moved and status in APPROVED_STATES:
        if creator_id == actor_id and record_type not in WORKFLOWS and record_type not in FIELD_RECORD_TYPES:
            errors["status"] = "The creator cannot approve or release their own record."
        if record_type in {"documents", "protectionSettings"}:
            reviewer = (previous_payload or {}).get("reviewedById")
            if not review_verified or status_key(previous_status) != "REVIEWED" or not reviewer or reviewer == actor_id:
                errors["reviewedById"] = "A separate authenticated review is required."
            if payload.get("approvedById") != actor_id:
                errors["approvedById"] = "The approver must be the signed-in user."
            if record_type == "protectionSettings" and not payload.get("approvedDate"):
                errors["approvedDate"] = "Approval date is required."

    for key, upper in BOUNDS.items():
        if key in payload:
            _number(payload[key], key, errors, upper)

    if record_type == "vacuumLogs":
        _validate_vacuum_result(payload, errors)
        override = payload.get("resultOverride")
        old = (previous_payload or {}).get("resultOverride")
        if override is not None and override != old:
            if not isinstance(override, dict) or set(override) - {"result", "reason"}:
                errors["resultOverride"] = "Submit only a result and reason."
            elif not actor_roles or not actor_roles.intersection({"PLANT_HEAD", "QA_INSPECTOR"}) or creating \
                    or actor_id in {creator_id, *(authors or ())} \
                    or changed_fields(previous_payload or {}, payload) - VACUUM_REVIEW_FIELDS:
                errors["resultOverride"] = "A separate authorized reviewer must record the override."
            elif not isinstance(override.get("result"), bool) or not isinstance(override.get("reason"), str) or not 10 <= len(override["reason"].strip()) <= 500:
                errors["resultOverride"] = "Provide a boolean result and a reason of 10–500 characters."
            elif errors.get("vacuumLeakRate") or payload.get("leakRatePass") is None:
                errors["resultOverride"] = "A valid measurement is required."
            else:
                payload["resultOverride"] = {"result": override["result"], "reason": override["reason"].strip(),
                                             "actorId": actor_id, "timestamp": datetime.now(timezone.utc).isoformat()}
        elif old and override is None:
            errors["resultOverride"] = "An audited override cannot be removed."
        if old and previous_payload and payload.get("vacuumLeakRate") != previous_payload.get("vacuumLeakRate"):
            errors["vacuumLeakRate"] = "An overridden measurement cannot be changed. Create a new record."
        # A finished log may be reviewed, but an override cannot then turn it into a pass.
        if (override or old) and (status in APPROVED_STATES or (moved and status in RESULT_STATES)):
            errors["status"] = "An overridden result cannot release or approve a record."

    if record_type == "protectionSettings":
        for key in PROTECTION_NONNEGATIVE:
            if key in payload:
                _number(payload[key], key, errors)
        for key in ("ctRatioHV", "ctRatioLV", "refCtRatio", "hvCtRatio", "lvCtRatio"):
            value = payload.get(key)
            if value and not re.fullmatch(r"\s*\d+(?:\.\d+)?\s*/\s*[1-9]\d*(?:\.\d+)?\s*[Aa]?\s*", str(value)):
                errors[key] = "Enter a positive CT ratio such as 600/1."
        for alarm, trip in (("otiAlarmC", "otiTripC"), ("wtiAlarmC", "wtiTripC")):
            a, b = payload.get(alarm), payload.get(trip)
            if a is not None and b is not None and alarm not in errors and trip not in errors and float(a) >= float(b):
                errors[trip] = "Trip temperature must exceed alarm temperature."
        prepared = payload.get("datePrepared")
        if prepared:
            try:
                if datetime.fromisoformat(str(prepared).replace("Z", "+00:00")).date() > datetime.now(timezone.utc).date():
                    errors["datePrepared"] = "Preparation date cannot be in the future."
            except ValueError:
                errors["datePrepared"] = "Enter a valid preparation date."

    if record_type == "permit_to_work" and moved and status in {"ISSUED", "ACTIVE"}:
        if not (payload.get("hazards") or payload.get("hazardType")):
            errors["hazardType"] = "Identify hazards before issuing the permit."
        valid_to = payload.get("validTo")
        if valid_to:
            try:
                expiry = datetime.fromisoformat(str(valid_to).replace("Z", "+00:00"))
                if expiry.replace(tzinfo=expiry.tzinfo or timezone.utc) <= datetime.now(timezone.utc):
                    errors["validTo"] = "Permit validity has expired."
            except ValueError:
                errors["validTo"] = "Enter a valid expiry date."
    return errors
