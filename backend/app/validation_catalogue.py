"""Canonical Phase 1 field/rule catalogue adapter for server-side consumers."""

from __future__ import annotations

import json
import re
from datetime import date, timedelta
from math import isfinite
from pathlib import Path

CATALOGUE_PATH = Path(__file__).resolve().parents[2] / "requirements" / "validation_catalogue.json"


def load_catalogue() -> dict:
    with CATALOGUE_PATH.open(encoding="utf-8") as stream:
        return json.load(stream)


CATALOGUE = load_catalogue()
RULES = {rule["rule_id"]: rule for rule in CATALOGUE["rules"]}
FIELDS = {field["requirement_id"]: field for field in CATALOGUE["fields"]}


def rule_for(rule_id: str) -> dict:
    try:
        return RULES[rule_id]
    except KeyError as exc:
        raise KeyError(f"Unknown validation catalogue rule: {rule_id}") from exc


def validate_by_rule(rule_id: str, value, *, required: bool = False) -> dict[str, list[str]]:
    """Apply the portable rules that are safe to execute without record context.

    Cross-field, role and approval predicates remain in the record/workflow
    validator, but their canonical text and ownership stay in this catalogue.
    """
    rule_for(rule_id)
    errors: list[str] = []
    warnings: list[str] = []
    empty = value is None or (isinstance(value, str) and not value.strip())
    if empty and not required and (value is None or value == "" or rule_id == "TEXT_LONG"):
        return {"errors": errors, "warnings": warnings, "rule_id": rule_id}
    if required and empty:
        return {"errors": ["A value is required."], "warnings": [], "rule_id": rule_id}
    if rule_id in {"NUM_NONNEG", "NUMBER_NONNEGATIVE", "NUM_POSITIVE", "HUMIDITY", "PF"} and (
        isinstance(value, bool) or not isinstance(value, (int, float, str))
    ):
        return {"errors": ["Enter a finite number."], "warnings": [], "rule_id": rule_id}
    text = str(value).strip()
    if rule_id == "TEXT_NAME" and (len(text) < 2 or len(text) > 150):
        errors.append("Enter 2-150 characters and preserve internal spaces.")
    elif rule_id == "TEXT_LONG" and len(str(value)) > 2000:
        errors.append("Enter no more than 2,000 characters.")
    elif rule_id == "CODE" and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9/_-]{1,49}", text):
        errors.append("Use 2-50 letters, numbers, /, _, or - and trim only the ends.")
    elif rule_id == "EMAIL" and (len(text) > 254 or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", text)):
        errors.append("Enter a valid email address.")
    elif rule_id == "PHONE_IN" and not re.fullmatch(r"(?:\+91)?[6-9]\d{9}", re.sub(r"[\s-]", "", text)):
        errors.append("Enter a valid Indian mobile number.")
    elif rule_id == "DATE_ACTUAL":
        try:
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
                raise ValueError
            actual = date.fromisoformat(text)
            if actual > date.today() + timedelta(days=1):
                errors.append("Actual dates cannot be in the future.")
            elif actual.year < 1950:
                errors.append("Asset dates cannot be before 1950.")
        except ValueError:
            errors.append("Enter a real calendar date as YYYY-MM-DD.")
    elif rule_id in {"NUM_NONNEG", "NUMBER_NONNEGATIVE", "NUM_POSITIVE"}:
        try:
            if isinstance(value, bool):
                raise ValueError
            number = float(value)
            if number != number or number in {float("inf"), float("-inf")} or (rule_id == "NUM_POSITIVE" and number <= 0) or (rule_id != "NUM_POSITIVE" and number < 0):
                errors.append("Enter a finite non-negative number.")
        except (TypeError, ValueError):
            errors.append("Enter a finite number.")
    elif rule_id == "HUMIDITY":
        try:
            number = float(value)
            if not isfinite(number) or number < 0 or number > 100:
                errors.append("Enter humidity from 0 to 100 %.")
            elif number > 80:
                warnings.append("Humidity is above the typical internal-inspection alert threshold.")
        except (TypeError, ValueError):
            errors.append("Enter a finite number.")
    elif rule_id == "PF":
        try:
            number = float(value)
            if not isfinite(number) or number < 0 or number > 1:
                errors.append("Enter power factor from 0 to 1.")
        except (TypeError, ValueError):
            errors.append("Enter a finite number.")
    elif rule_id == "DERIVED_CALC":
        errors.append("Derived fields are read-only and cannot be entered.")
    return {"errors": errors, "warnings": warnings, "rule_id": rule_id}
