"""Build a separate Phase 5 coverage workbook from explicit runner evidence."""
from __future__ import annotations

import argparse
import csv
import json
import os
import tempfile
from collections import Counter, defaultdict
from pathlib import Path

from openpyxl import load_workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

ROOT = Path(__file__).resolve().parents[1]
OUTCOMES = {"pass", "fail", "blocked", "partial", "skip"}


def read_requirements(path: Path) -> dict[str, dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as stream:
        rows = csv.DictReader(stream)
        if not rows.fieldnames or "requirement_id" not in rows.fieldnames:
            raise ValueError("Matrix must contain requirement_id")
        result = {}
        for row in rows:
            rid = row["requirement_id"]
            if not rid or rid != rid.strip() or rid in result:
                raise ValueError(f"Invalid or duplicate requirement ID: {rid!r}")
            result[rid] = row
    if not result:
        raise ValueError("Empty requirement matrix")
    return result


def read_evidence(path: Path, requirements: dict) -> list[dict]:
    records = []
    with path.open(encoding="utf-8-sig") as stream:
        for number, line in enumerate(stream, 1):
            if not line.strip():
                continue
            try:
                item = json.loads(line)
                if not isinstance(item, dict):
                    raise ValueError("expected object")
                ids = item.get("requirementIds")
                if (not isinstance(ids, list) or not ids
                        or any(not isinstance(rid, str) or rid not in requirements for rid in ids)
                        or len(set(ids)) != len(ids)):
                    raise ValueError("requirementIds must contain unique, exact matrix IDs")
                if not isinstance(item.get("check"), str) or not item["check"].strip():
                    raise ValueError("check must be nonempty text")
                if not isinstance(item.get("evidence"), str) or not item["evidence"].strip():
                    raise ValueError("evidence must be nonempty text")
                for field in ("check", "evidence"):
                    if len(item[field]) > 32767 or ILLEGAL_CHARACTERS_RE.search(item[field]):
                        raise ValueError(f"{field} cannot be represented in an Excel cell")
                if item.get("outcome") not in OUTCOMES:
                    raise ValueError("outcome must be pass, fail, blocked, partial or skip")
            except (ValueError, TypeError) as exc:
                raise ValueError(f"{path}:{number}: {exc}") from exc
            records.append({**item, "line": number})
    return records


def coverage_status(records: list[dict]) -> str:
    outcomes = {record["outcome"] for record in records}
    # An unresolved result prevents a requirement from being marked Pass.
    for outcome in ("fail", "blocked", "partial", "skip", "pass"):
        if outcome in outcomes:
            return {"fail": "Fail", "blocked": "Blocked", "partial": "Partial",
                    "skip": "Partial" if "pass" in outcomes else "Skipped",
                    "pass": "Pass"}[outcome]
    return "Unverified"


def put_row(sheet, values):
    sheet.append(values)
    # Evidence and source text are data, even if they start with an Excel formula prefix.
    for cell in sheet[sheet.max_row]:
        if isinstance(cell.value, str):
            cell.data_type = "s"


def format_sheet(sheet, widths):
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = sheet.dimensions
    for cell in sheet[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="24476A")
    for index, width in enumerate(widths, 1):
        sheet.column_dimensions[get_column_letter(index)].width = width


def build_workbook(source: Path, matrix: Path, evidence: Path, output: Path) -> None:
    if output.resolve() in {source.resolve(), matrix.resolve(), evidence.resolve()}:
        raise ValueError("Output must differ from every input")
    if output.exists() and any(output.samefile(p) for p in (source, matrix, evidence)):
        raise ValueError("Output aliases an input")
    requirements = read_requirements(matrix)
    records = read_evidence(evidence, requirements)
    by_id = defaultdict(list)
    for record in records:
        for rid in record["requirementIds"]:
            by_id[rid].append(record)
    workbook = load_workbook(source)
    names = ("Requirement coverage", "Evidence ledger", "Section summary")
    if any(name in workbook.sheetnames for name in names):
        raise ValueError("Source already contains Phase 5 output sheets")
    coverage = workbook.create_sheet(names[0])
    put_row(coverage, ["Requirement ID", "Section", "Field", "Rule ID", "Status", "Evidence lines"])
    summary = defaultdict(Counter)
    for rid, row in requirements.items():
        linked = by_id[rid]
        status = coverage_status(linked)
        summary[row.get("section", "")][status] += 1
        put_row(coverage, [rid, row.get("section", ""), row.get("field_name", ""),
                           row.get("rule_id", ""), status,
                           ", ".join(str(r["line"]) for r in linked)])
    format_sheet(coverage, [20, 30, 36, 20, 16, 24])
    ledger = workbook.create_sheet(names[1])
    put_row(ledger, ["JSONL line", "Requirement ID", "Check", "Outcome", "Evidence"])
    for record in records:
        for rid in record["requirementIds"]:
            put_row(ledger, [record["line"], rid, record["check"],
                             record["outcome"], record["evidence"]])
    format_sheet(ledger, [15, 20, 36, 16, 80])
    sections = workbook.create_sheet(names[2])
    statuses = ("Pass", "Partial", "Fail", "Blocked", "Skipped", "Unverified")
    put_row(sections, ["Section", "Requirements", *statuses])
    for section, counts in sorted(summary.items()):
        put_row(sections, [section, sum(counts.values()), *(counts[s] for s in statuses)])
    format_sheet(sections, [36, 18, 14, 14, 14, 14, 14, 16])
    output.parent.mkdir(parents=True, exist_ok=True)
    # Replace only after a complete save, keeping an existing output intact on failure.
    fd, temporary = tempfile.mkstemp(suffix=".xlsx", dir=output.parent)
    os.close(fd)
    try:
        workbook.save(temporary)
        os.replace(temporary, output)
    finally:
        workbook.close()
        Path(temporary).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=ROOT / "requirements/sources/coverage-workbook.xlsx")
    parser.add_argument("--matrix", type=Path, default=ROOT / "requirements/requirements_matrix.csv")
    parser.add_argument("--evidence", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        build_workbook(args.source, args.matrix, args.evidence, args.output)
    except (ValueError, OSError) as exc:
        parser.exit(1, f"Coverage update failed: {exc}\n")


if __name__ == "__main__":
    main()
