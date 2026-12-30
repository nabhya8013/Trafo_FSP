#!/usr/bin/env python3
"""Build the Phase 1 normalized requirements and validation catalogue.

The Excel field inventory is the row-level source of truth. This script keeps
the original rule text and adds normalized columns so consumers can use the
same requirements without re-parsing prose or inventing local rules.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from xml.etree import ElementTree as ET


NS = {
    "a": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
}

MATRIX_COLUMNS = [
    "requirement_id", "group", "workflow", "section", "record_type",
    "field_name", "field_type", "required_optional", "allowed_values",
    "min_max", "precision_scale", "date_rules", "cross_field_rules",
    "uniqueness_rules", "security_rules", "role_restrictions",
    "approval_restrictions", "export_requirements", "source_document_locator",
    "implementation_owner", "test_owner", "status", "rule_id", "action",
    "basis", "example_valid", "example_invalid_or_alert", "current_result",
]


def slug(value: str) -> str:
    value = re.sub(r"[^a-z0-9]+", "_", value.lower()).strip("_")
    return value or "unspecified"


def cell_text(cell: ET.Element, shared: list[str]) -> str:
    value = cell.find("a:v", NS)
    text = "" if value is None else value.text or ""
    if cell.attrib.get("t") == "s" and text:
        return shared[int(text)]
    if cell.attrib.get("t") == "inlineStr":
        return "".join(node.text or "" for node in cell.findall(".//a:t", NS))
    return text


def read_workbook(path: Path) -> dict[str, list[dict[str, str]]]:
    with zipfile.ZipFile(path) as archive:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in archive.namelist():
            root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
            shared = [
                "".join(node.text or "" for node in item.findall(".//a:t", NS))
                for item in root.findall("a:si", NS)
            ]

        workbook = ET.fromstring(archive.read("xl/workbook.xml"))
        relationships = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
        rel_map = {node.attrib["Id"]: node.attrib["Target"] for node in relationships}
        sheets: dict[str, list[dict[str, str]]] = {}
        for sheet in workbook.find("a:sheets", NS):
            name = sheet.attrib["name"]
            target = rel_map[sheet.attrib[f"{{{NS['r']}}}id"]].lstrip("/")
            if not target.startswith("xl/"):
                target = f"xl/{target}"
            root = ET.fromstring(archive.read(target))
            rows: list[dict[str, str]] = []
            for row in root.findall(".//a:sheetData/a:row", NS):
                cells = {
                    re.sub(r"\d+$", "", cell.attrib["r"]): cell_text(cell, shared)
                    for cell in row.findall("a:c", NS)
                }
                if cells:
                    rows.append(cells)
            if not rows:
                sheets[name] = []
                continue
            sheets[name] = rows[1:]
        return sheets


def find_value(row: dict[str, str], label: str) -> str:
    return row.get(label, "")


def structured(rule_id: str, definition: str, unit: str, cross: str) -> dict[str, str]:
    combined = f"{definition} {cross}".strip()
    ranges = re.findall(
        r"(?<![A-Za-z])[-+]?\d+(?:\.\d+)?\s*(?:to|–|-)\s*[-+]?\d+(?:\.\d+)?(?:\s*%|\s*[A-Za-z°₹/²³]+)?",
        combined,
        flags=re.IGNORECASE,
    )
    allowed = ""
    for marker in ("Must be one of", "Dropdown of", "one of the defined options"):
        match = re.search(rf"{re.escape(marker)}[^.;]*", combined, flags=re.IGNORECASE)
        if match:
            allowed = match.group(0).strip()
            break
    if not allowed and "regex" in combined.lower():
        match = re.search(r"Regex\s+([^.;]+)", combined, flags=re.IGNORECASE)
        allowed = match.group(1).strip() if match else ""

    date_rules = combined if rule_id.startswith("DATE") or "date" in combined.lower() else ""
    uniqueness = combined if "unique" in combined.lower() or "duplicate" in combined.lower() else ""
    security_terms = [
        term for term in ("escape output", "never render entered HTML", "path traversal",
                          "virus-scanned", "checksum", "executable types", "no silent truncation")
        if term.lower() in combined.lower()
    ]
    role_terms = [
        term for term in ("active user", "authorised", "authorized", "role", "directory")
        if term.lower() in combined.lower()
    ]
    approval_terms = [
        term for term in ("approval", "approver", "reviewer", "preparer", "creator")
        if term.lower() in combined.lower()
    ]
    export_terms = [term for term in ("export", "list/detail/edit/search/export")
                    if term.lower() in combined.lower()]
    return {
        "allowed_values": allowed,
        "min_max": "; ".join(dict.fromkeys(ranges)),
        "precision_scale": unit,
        "date_rules": date_rules,
        "cross_field_rules": cross,
        "uniqueness_rules": uniqueness,
        "security_rules": "; ".join(security_terms),
        "role_restrictions": "; ".join(role_terms),
        "approval_restrictions": "; ".join(approval_terms),
        "export_requirements": "; ".join(export_terms),
    }


def build(args: argparse.Namespace) -> None:
    source_dir = Path(args.source_dir)
    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    workbook = read_workbook(source_dir / "field-validation-spec.xlsx")
    field_rows = workbook["Validation spec"]
    rule_rows = workbook["Rule catalogue"]

    rules: list[dict[str, object]] = []
    for row in rule_rows:
        rule_id = find_value(row, "A")
        if not rule_id or rule_id == "Rule ID":
            continue
        rules.append({
            "rule_id": rule_id,
            "used_in_rows": int(find_value(row, "B") or 0),
            "definition": find_value(row, "C"),
            "unit_and_precision": find_value(row, "D"),
            "cross_field_rules": find_value(row, "E"),
            "action": find_value(row, "F"),
            "basis": find_value(row, "G"),
            "example_valid": find_value(row, "H"),
            "example_invalid_or_alert": find_value(row, "I"),
        })

    matrix: list[dict[str, object]] = []
    for row in field_rows:
        number = find_value(row, "A")
        if not number.isdigit():
            continue
        section = find_value(row, "C")
        field_name = find_value(row, "D")
        rule_id = find_value(row, "H")
        definition = find_value(row, "I")
        unit = find_value(row, "J")
        cross = find_value(row, "K")
        extracted = structured(rule_id, definition, unit, cross)
        current = find_value(row, "G")
        matrix.append({
            "requirement_id": f"FVS-{int(number):04d}",
            "group": "field-validation",
            "workflow": f"record-entry/{slug(section)}",
            "section": section,
            "record_type": slug(section),
            "field_name": field_name,
            "field_type": find_value(row, "E"),
            "required_optional": find_value(row, "F"),
            **extracted,
            "source_document_locator": f"Field validation spec (Excel).xlsx — Validation spec row {number} (A{number}:O{number})",
            "implementation_owner": "validation-platform",
            "test_owner": "qa-integration",
            "status": "normalized",
            "rule_id": rule_id,
            "action": find_value(row, "L"),
            "basis": find_value(row, "M"),
            "example_valid": find_value(row, "N"),
            "example_invalid_or_alert": find_value(row, "O"),
            "current_result": current,
        })

    catalogue = {
        "catalogue_version": "phase1-2026-12-28",
        "authority": "requirements/requirements_matrix.csv and requirements/validation_catalogue.json",
        "principle": "Block impossible values; warn and allow abnormal-but-real readings; derived fields are read-only.",
        "global_rules": [
            "Trim ends only and preserve internal spaces.",
            "Escape stored text on list, detail, edit, search and export.",
            "No silent truncation; show counters and inline errors.",
            "Server-side validation is authoritative and client-side messages match it.",
            "Parent selectors are blank until explicitly selected.",
            "Approvals require a different reviewer/approver than the creator.",
            "Future actuals cannot affect Latest, Current or KPI values.",
        ],
        "rules": rules,
        "fields": matrix,
    }

    (output_dir / "validation_catalogue.json").write_text(
        json.dumps(catalogue, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    with (output_dir / "requirements_matrix.csv").open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=MATRIX_COLUMNS, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(matrix)
    rule_columns = ["rule_id", "used_in_rows", "definition", "unit_and_precision",
                    "cross_field_rules", "action", "basis", "example_valid",
                    "example_invalid_or_alert"]
    with (output_dir / "validation_catalogue.csv").open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=rule_columns)
        writer.writeheader()
        writer.writerows(rules)
    with (output_dir / "coverage_report.csv").open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=["requirement_id", "rule_id", "field_name", "implementation_evidence", "test_evidence", "coverage_status", "reason"])
        writer.writeheader()
        for field in matrix:
            writer.writerow({
                "requirement_id": field["requirement_id"],
                "rule_id": field["rule_id"],
                "field_name": field["field_name"],
                "implementation_evidence": "js/validation.js; backend/app/validation_catalogue.py",
                "test_evidence": "tests/frontend/validation_catalogue_test.mjs; backend/test_validation_catalogue.py",
                "coverage_status": "catalogue-covered",
                "reason": "Canonical rule is loaded and contract-tested; record-specific UI/API wiring remains Phase 2 work.",
            })

    js_payload = json.dumps(catalogue, ensure_ascii=False, separators=(",", ":"))
    (output_dir / "../js/validation-catalogue.js").resolve().write_text(
        "/* Generated by scripts/normalize_requirements.py. Do not edit manually. */\n"
        f"export const VALIDATION_CATALOGUE = Object.freeze({js_payload});\n"
        "export const CATALOGUE_VERSION = VALIDATION_CATALOGUE.catalogue_version;\n"
        "export const FIELD_REQUIREMENTS = Object.freeze(VALIDATION_CATALOGUE.fields);\n"
        "export const RULE_CATALOGUE = Object.freeze(VALIDATION_CATALOGUE.rules);\n",
        encoding="utf-8",
    )

    manifest = []
    for source in sorted(source_dir.iterdir()):
        if source.is_file():
            digest = hashlib.sha256(source.read_bytes()).hexdigest()
            manifest.append({"file": source.name, "sha256": digest, "bytes": source.stat().st_size})
    (output_dir / "source_manifest.json").write_text(
        json.dumps({
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "sources": manifest,
            "authority_note": "The attached documents are evidence inputs. Repository instructions come from docs/handoffs/PHASE_0_HANDOFF.md and project CI.",
        }, indent=2) + "\n", encoding="utf-8"
    )
    print(json.dumps({"requirements": len(matrix), "rules": len(rules), "output": str(output_dir)}, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--source-dir", default="requirements/sources")
    parser.add_argument("--output-dir", default="requirements")
    build(parser.parse_args())
