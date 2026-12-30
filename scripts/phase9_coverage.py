"""Build the Phase 9 section coverage workbook from the checked-in evidence."""
from __future__ import annotations

import argparse
import csv
import json
import math
import os
import re
import sys
import tempfile
from collections import defaultdict
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.table import Table, TableStyleInfo

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.app.approval_rules import WORKFLOWS
from backend.app.policy import PROJECT_WRITE_ROLES, RECORD_TYPE_WRITERS, TRANSFORMER_WRITE_ROLES
from backend.app.record_registry import LOCAL_ONLY_TABLES, LOCAL_RECORD_TYPES

HEADERS = ("Section", "Group", "Frontend view", "Local table", "Backend record type",
           "Required roles", "Status", "Evidence", "Remaining reason for every non-Pass row",
           "Tests executed", "Source document references")

# Section names follow the coverage workbook. Tables follow js/record-registry.js.
VIEWS = """Dashboard|dashboard|-
Projects|projects|projects
Transformers|transformers|transformers
Work Orders|workorders|workOrders
Dispatch Data|dispatchdata|factoryDispatchData
Transport Log|transportationlog|transportationLogs
Receipt Insp.|receiptinspection|receiptInspections
Oil Log|oillog|oilLog
Oil Quality|oilquality|oilQualityTests
Foundation Chk|foundationcheck|foundationChecks
T&P Checks|tpchecks|tpReadinessChecks
Tank Checks|tankcheck|tankChecks
Bushing Tests|bushingtest|bushingTests
Device IR Chk|erectiondevicechecks|erectionDeviceChecks
Erection Log|erectionlog|erectionLogs
T&P Inventory|tandinventory|tandpItems
Oil Treatment|oiltreatment|oilTreatmentLogs
Vacuum Proc.|vacuumprocessing|vacuumLogs
Pre-Comm Tests|precommtests|preCommTests
Cable Tests|cabletests|cableTests
Relay Tests|relaytest|relayTests
Protection Stgs.|protectionsettings|protectionSettings
Loading Guide|loadingguide|loadingCalculations
Efficiency Calc|efficiencycalc|efficiencyCalcs
Calibration|calibration|instruments
Comm Checklist|commissioningchecklist|commissioningChecklists
Charging Gate|chargingclearance|chargingClearances
Post-Charging|postcharging|postChargingChecks
DGA Analysis|dga|dgaReadings
Short Circuit|shortcircuit|shortCircuitRecords
Partial Discharge|pdtest|pdTests
Dielectric Tests|dielectrictest|dielectricTests
Health Index|healthindex|healthSnapshots
Insulation Life|insulationaging|insulationAssessments
Tap Changer|tapchanger|oltcLog,oltcSettings
Post-Comm Log|postcommissioninglog|postCommLogs
Noise/Vib|noisevib|noiseVibRecords
Load Profile|loadprofile|loadReadings
Energy Meter|energymeter|meterReadings
Thermal Img|thermal|thermalRecords
Weather Log|weatherlog|weatherLogs
Performance|performancereport|performanceTests
Handover Rpt|handoverreport|handoverReports
Permits (PTW)|ptw|permitsToWork
Risk Assess.|riskassessment|riskAssessments
Hot Work|hotwork|hotWorkPermits
Incidents|incidents|incidents
Toolbox Talk|toolboxtalk|toolboxTalks
Env Gates|envgates|envGates
Complaints|complaints|complaints
Signatures|signatures|signatures
Defects|defects|defects
Punch List|punchlist|punchItems
Photo Log|photolog|photoLog
Shift Handover|shifthandover|shiftHandovers
Visitors|visitors|visitors
Attendance|attendance|attendanceRecords
Deviations|deviation|deviations
Alarms|alarmmanager|alarmConfigs,alarmEvents
Spare Parts|spareparts|spareParts,sparePartsTransactions
Materials|materials|materialCatalog,materialIssues
Procurement|procurement|procurementOrders
Equipment|equipment|siteEquipment,equipmentLog
QR Manager|qrmanager|transformers
Warranty|warranty|warrantyClaims
Substation|substation|substationBays
Reports|reports|-
Daily Reports|dailyreport|dailyReports
Milestones|milestones|milestones
WCC|workcertificate|workCertificates
Cost Tracker|costtracker|costBudgets,costActuals
Failure RCA|failureanalysis|failureReports
Audit Trail|audit|auditTrail
Documents|documents|documents
Training|training|trainingCourses,trainingRecords
Contacts|contacts|contacts
Schedule|schedule|workOrders
Notifications|notifications|notifications"""

ALIASES = {"Receipt Insp.": "Receipt Inspection", "Foundation Chk": "Foundation Check",
           "Device IR Chk": "Device IR Check", "Protection Stgs.": "Protection Settings"}
HANDOFFS = {
    "Protection Stgs.": ("docs/handoffs/PHASE_6_HANDOFF.md; docs/handoffs/PHASE_7_HANDOFF.md", "Authenticated review and separate approval"),
    "Documents": ("docs/handoffs/PHASE_6_HANDOFF.md; docs/handoffs/PHASE_7_HANDOFF.md", "Separate review, approval and resubmission"),
    "Charging Gate": ("backend/test_phase6_approvals.py; docs/handoffs/PHASE_6_HANDOFF.md", "Incomplete checklist issuance"),
    "Work Orders": ("backend/test_phase6_roles.py; docs/handoffs/PHASE_6_HANDOFF.md", "Work-order approval authority"),
    "Audit Trail": ("docs/handoffs/PHASE_7_HANDOFF.md", "Filtered audit CSV, device local"),
}


def view_roles(view):
    """Resolve explicit router permissions against the frontend permission list."""
    source = (ROOT / "js/views" / f"{view}.js").read_text(encoding="utf-8")
    symbol = re.search(r"const (View\w+) = globalThis\.", source)
    if not symbol:
        return set()
    routes = (ROOT / "js/app.js").read_text(encoding="utf-8")
    auth = (ROOT / "js/auth.js").read_text(encoding="utf-8")
    permissions = dict(re.findall(r"^\s*(\w+):\s*\[([^\]]*)\]", auth, re.M))
    roles = set()
    for line in routes.splitlines():
        if f"=> {symbol[1]}." not in line:
            continue
        gate = re.search(r",\s*'(\w+)'\s*\);", line)
        if gate and gate[1] in permissions:
            roles.update(re.findall(r"'([A-Z_]+)'", permissions[gate[1]]))
    return roles


def role_text(tables, registry, view):
    """Report server write and workflow approval roles separately."""
    parts = []
    for table in tables:
        record = registry.get(table)
        writers = (PROJECT_WRITE_ROLES if record == "project" else
                   TRANSFORMER_WRITE_ROLES if record == "transformer" else RECORD_TYPE_WRITERS.get(record))
        if writers is None:
            parts.append(f"{table}: Unknown (no registered write policy)")
            continue
        text = f"{record}: write {', '.join(sorted(writers))}"
        workflow = WORKFLOWS.get(record)
        if workflow:
            for label, roles in (
                ("review", set().union(*(s.roles for (_, end), s in workflow.steps.items() if end == "REVIEWED"))),
                ("approve", set().union(*(s.roles for s in workflow.steps.values() if s.approval))),
            ):
                if roles:
                    text += f"; {label} {', '.join(sorted(roles))}"
        parts.append(text)
    access = view_roles(view)
    if access:
        parts.insert(0, "View access: " + ", ".join(sorted(access)))
    return "\n".join(parts) or "Unknown (no explicit role policy found)"


def build_rows(source, matrix, ledger, registry):
    if len(source) != 79 or tuple(source[0][:5]) != ("Section", "Group", "Batch", "Status", "Key notes"):
        raise ValueError("Expected 78 source sections")
    sections = [r[0] for r in source[1:]]
    views = {s: (view, tables) for s, view, tables in (line.split("|") for line in VIEWS.splitlines())}
    if len(set(sections)) != 78 or set(sections) != set(views):
        raise ValueError("View mapping must match the 78 unique source sections")
    ids, field_rows = {}, defaultdict(list)
    for row in matrix:
        name = row["section"]
        matches = [s for s in sections if name == ALIASES.get(s, s) or name.startswith(ALIASES.get(s, s) + " (")]
        rid = row["requirement_id"]
        if len(matches) != 1 or not rid or rid in ids:
            raise ValueError(f"Invalid matrix mapping {rid}: {name}")
        section = matches[0]
        ids[rid] = section
        match = re.search(r"Validation spec row (\d+)", row["source_document_locator"])
        if not match:
            raise ValueError(f"Unknown source locator for {rid}")
        field_rows[section].append(int(match[1]))
    if not ids or any(not field_rows[s] for s in sections):
        raise ValueError("Every section must have matrix rows")
    evidence = defaultdict(list)
    for number, line in enumerate(ledger, 1):
        if not line.strip():
            continue
        item = json.loads(line)
        keys = item.get("requirementIds")
        if (not isinstance(keys, list) or not keys or len(set(keys)) != len(keys)
                or any(k not in ids for k in keys) or not isinstance(item.get("check"), str)
                or not item["check"].strip() or not isinstance(item.get("evidence"), str)
                or not item["evidence"].strip() or item.get("outcome") not in {"pass", "partial", "fail", "blocked", "skip"}):
            raise ValueError(f"Invalid evidence at line {number}")
        for section in {ids[k] for k in keys}:
            evidence[section].append((number, item))
    result = []
    for source_row, (section, group, _, _, _) in enumerate(source[1:], 2):
        view, raw_tables = views[section]
        tables = [] if raw_tables == "-" else raw_tables.split(",")
        if not (ROOT / "js/views" / f"{view}.js").is_file():
            raise ValueError(f"Unknown frontend view: {view}")
        for table in tables:
            if table not in registry and table not in LOCAL_ONLY_TABLES:
                raise ValueError(f"Unknown local table: {table}")
        types = [registry.get(t, "Unknown (no registered record type)") for t in tables]
        records = evidence[section]
        handoff = HANDOFFS.get(section)
        failed = any(r["outcome"] in {"fail", "blocked"} for _, r in records)
        useful = any(r["outcome"] in {"pass", "partial"} for _, r in records)
        status = "Blocked" if failed else "Partial" if useful or handoff else "Blocked"
        details, tests = [], []
        for n, item in records:
            check = item["check"]
            native = bool(re.search(r" field \d+$", check, re.I))
            clean = re.sub(r"\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b", "[record]", item["evidence"], flags=re.I)
            details.append(f"L{n} {item['outcome']}: {check}" + (" (native probe only)" if native else f" — {clean[:360]}"))
            tests.append(f"{'Native probe' if native else 'Check'} L{n}: {check}")
        if handoff:
            details.append(f"{handoff[0]}: {handoff[1]} (handoff summary)")
            tests.append(f"Reported in handoff: {handoff[1]}")
        if failed:
            reason = "Resolve failed or blocked linked checks and rerun. Full acceptance remains open."
        elif status == "Blocked":
            reason = ("No linked verification in the supplied evidence. Section-specific tests are required. "
                      f"Historical finding to retest: {source[source_row - 1][4]}")
        else:
            limits = []
            for _, item in records:
                if re.search(r" field \d+$", item["check"], re.I):
                    continue
                for sentence in re.split(r"(?<=[.!?])\s+", item["evidence"]):
                    if re.search(r"\b(untested|unverified|not verified|not established|absent from|unavailable|not tested)\b", sentence, re.I):
                        if not re.match(r"(Other source conditions|Full field rules|Full validation rules)", sentence, re.I):
                            limits.append(sentence)
            reason = " ".join(dict.fromkeys(limits))
            reason = (reason + " " if reason else "") + (
                "Only sampled checks or handoff summaries are available. Verify remaining fields, conditional cases, roles and exports.")
        if records and all(re.search(r" field \d+$", r["check"], re.I) for _, r in records) and not handoff:
            reason = "Native control probes do not establish save, server validation or readback. " + reason
        refs = [f"coverage-workbook.xlsx — Coverage by section row {source_row}",
                "field-validation-spec.xlsx — Validation spec rows " + ranges(field_rows[section])]
        if records:
            refs.append("phase5-browser-evidence.jsonl lines " + ", ".join(str(n) for n, _ in records))
        if handoff:
            refs.append(handoff[0])
        result.append((section, group, f"js/views/{view}.js",
                       ", ".join(tables) or "Unknown (derived view)",
                       ", ".join(types) or "Unknown (derived view)", role_text(tables, registry, view),
                       status, "\n".join(details) or "Unknown (no linked evidence)", reason,
                       "\n".join(tests) or "Unknown (no linked test execution)", "\n".join(refs)))
    return result


def ranges(numbers):
    spans = []
    for n in sorted(set(numbers)):
        if spans and n == spans[-1][1] + 1:
            spans[-1][1] = n
        else:
            spans.append([n, n])
    return ", ".join(str(a) if a == b else f"{a}–{b}" for a, b in spans)


def build(output):
    inputs = [ROOT / "requirements/sources/coverage-workbook.xlsx",
              ROOT / "requirements/requirements_matrix.csv",
              ROOT / "requirements/phase5-browser-evidence.jsonl", ROOT / "js/record-registry.js"]
    if output.suffix.lower() != ".xlsx" or any(
            output.resolve() == p.resolve() or (output.exists() and output.samefile(p)) for p in inputs):
        raise ValueError("Output must be a separate .xlsx file")
    book = load_workbook(inputs[0], read_only=True, data_only=True)
    try:
        source = list(book["Coverage by section"].values)
    finally:
        book.close()
    with inputs[1].open(encoding="utf-8-sig", newline="") as stream:
        matrix = list(csv.DictReader(stream))
    ledger = inputs[2].read_text(encoding="utf-8-sig").splitlines()
    js = inputs[3].read_text(encoding="utf-8")
    registry = dict(re.findall(r"(\w+):\s*'([^']+)'", js.split("const RecordRegistryReverse")[0]))
    if any(registry.get(k) != v for k, v in LOCAL_RECORD_TYPES.items()):
        raise ValueError("Frontend and backend record registries differ")
    rows = build_rows(source, matrix, ledger, registry)
    out = Workbook()
    sheet = out.active
    sheet.title = "Section coverage"
    sheet.append(HEADERS)
    for row in rows:
        sheet.append(row)
    widths = (26, 26, 32, 32, 30, 65, 14, 90, 60, 70, 65)
    for i, width in enumerate(widths, 1):
        sheet.column_dimensions[get_column_letter(i)].width = width
    for row in sheet:
        for cell in row:
            if isinstance(cell.value, str):
                cell.data_type = "s"  # Source text must never become an Excel formula.
            cell.alignment = Alignment(vertical="top", wrap_text=True)
            if cell.row == 1:
                cell.font = Font(bold=True, color="FFFFFF")
                cell.fill = PatternFill("solid", fgColor="24476A")
        if row[0].row > 1:
            lines = max(sum(max(1, math.ceil(len(line) / width)) for line in str(cell.value).split("\n"))
                        for cell, width in zip(row, widths))
            sheet.row_dimensions[row[0].row].height = min(400, max(30, lines * 15 + 8))
    sheet.freeze_panes = "C2"
    table = Table(displayName="SectionCoverage", ref=f"A1:K{len(rows) + 1}")
    table.tableStyleInfo = TableStyleInfo(name="TableStyleMedium2", showRowStripes=True)
    sheet.add_table(table)
    output.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(suffix=".xlsx", dir=output.parent)
    os.close(fd)
    try:
        out.save(temporary)
        os.replace(temporary, output)
    finally:
        Path(temporary).unlink(missing_ok=True)
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", nargs="?", type=Path, default=ROOT / "requirements/coverage-phase9.xlsx")
    args = parser.parse_args()
    try:
        rows = build(args.output)
    except (ValueError, OSError, KeyError) as exc:
        parser.exit(1, f"Coverage generation failed: {exc}\n")
    print(f"Wrote {len(rows)} sections to {args.output}")


if __name__ == "__main__":
    main()
