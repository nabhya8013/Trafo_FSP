"""Summarize executed Phase 6 tests without treating partial evidence as acceptance."""
import argparse
import csv
import json
from pathlib import Path
from xml.etree import ElementTree

ROLES = ("ADMIN", "FIELD_ENGINEER", "PROJECT_MANAGER", "SERVICE_MANAGER", "PLANT_HEAD",
         "MANUFACTURER_ENGINEER", "QA_INSPECTOR", "CUSTOMER_REP", "THIRD_PARTY_INSPECTOR",
         "SAFETY_OFFICER", "VIEWER")


def verify_browser(path: Path):
    report = json.loads(path.read_text(encoding="utf-8"))
    if report.get("phase") != 6:
        raise ValueError("Expected Phase 6 browser evidence")
    checks = report["checks"]
    for role in ROLES:
        names = ["Login ", "Rendered navigation ", "Fresh retrieval and project CSV export "]
        for route in ("precommtests", "ptw", "adminpanel"):
            names.append(f"Core route {route} ")
        if role != "ADMIN":
            names.append("Direct restricted routes ")
        for name in names:
            matches = [c for c in checks if c["check"] == name + role]
            if len(matches) != 1 or matches[0]["outcome"] != "pass":
                raise ValueError(f"Missing or unsuccessful browser check: {name}{role}")
        screens = [c for c in checks if c["check"] == "Screens " + role]
        if (len(screens) != 1 or screens[0].get("outcome") != "observed" or not screens[0].get("screens")
                or any(s["outcome"] != "pass" for s in screens[0]["screens"])):
            raise ValueError(f"Missing or unsuccessful browser screens: {role}")
    if any(c["outcome"] == "fail" for c in checks):
        raise ValueError("Browser report contains failed checks")


def summarize(junit: Path, matrix: Path) -> dict:
    with matrix.open(encoding="utf-8-sig", newline="") as stream:
        known = {row["requirement_id"] for row in csv.DictReader(stream)}
    if not known or "" in known:
        raise ValueError("Requirement matrix is empty or contains a blank ID")
    evidence = []
    for case in ElementTree.parse(junit).iter("testcase"):
        properties = [p.get("value", "") for p in case.findall("./properties/property")
                      if p.get("name") == "requirement_ids"]
        if len(properties) > 1:
            raise ValueError("Duplicate requirement_ids property")
        ids = [item.strip() for item in (properties or [""])[0].split(",") if item.strip()]
        if set(ids) - known:
            raise ValueError(f"Unknown requirement IDs: {set(ids) - known}")
        outcome = ("fail" if case.find("failure") is not None or case.find("error") is not None
                   else "skip" if case.find("skipped") is not None else "pass")
        evidence.append({"test": f"{case.get('classname')}.{case.get('name')}",
                         "outcome": outcome, "requirement_ids": ids})
    if not evidence:
        raise ValueError("JUnit report contains no test cases")
    # A passing test provides evidence for a requirement, but cannot establish
    # complete acceptance of every role and transition on its own.
    return {"tests": evidence, "requirements": {
        rid: {"status": "Fail" if any(e["outcome"] == "fail" for e in evidence if rid in e["requirement_ids"])
              else "Partial" if any(e["outcome"] == "pass" for e in evidence if rid in e["requirement_ids"])
              else "Unverified",
              "tests": [e["test"] for e in evidence if rid in e["requirement_ids"]]}
        for rid in sorted(known)}}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--junit", type=Path, required=True)
    parser.add_argument("--matrix", type=Path, default=Path("requirements/requirements_matrix.csv"))
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--browser", type=Path)
    args = parser.parse_args()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(summarize(args.junit, args.matrix), indent=2) + "\n", encoding="utf-8")
    if args.browser:
        verify_browser(args.browser)


if __name__ == "__main__":
    main()
