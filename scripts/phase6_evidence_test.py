import tempfile
import unittest
from pathlib import Path

from phase6_evidence import ROLES, summarize, verify_browser
import json


class EvidenceTest(unittest.TestCase):
    def test_only_executed_tests_supply_evidence(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "matrix.csv").write_text("requirement_id\nFVS-0001\nFVS-0002\n", encoding="utf-8")
            (root / "tests.xml").write_text("""<testsuite>
              <testcase name="ok"><properties><property name="requirement_ids" value="FVS-0001"/></properties></testcase>
              <testcase name="bad"><properties><property name="requirement_ids" value="FVS-0002"/></properties><failure/></testcase>
              <testcase name="skip"><skipped/></testcase>
            </testsuite>""", encoding="utf-8")
            result = summarize(root / "tests.xml", root / "matrix.csv")
            self.assertEqual(result["requirements"]["FVS-0001"]["status"], "Partial")
            self.assertEqual(result["requirements"]["FVS-0002"]["status"], "Fail")
            self.assertEqual(result["tests"][-1]["outcome"], "skip")
            (root / "matrix.csv").write_text("requirement_id\nFVS-0001\nFVS-0002\nFVS-0003\n", encoding="utf-8")
            self.assertEqual(summarize(root / "tests.xml", root / "matrix.csv")["requirements"]["FVS-0003"]["status"], "Unverified")

    def test_rejects_unknown_ids_and_empty_reports(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            matrix = root / "matrix.csv"
            matrix.write_text("requirement_id\nFVS-0001\n", encoding="utf-8")
            junit = root / "tests.xml"
            for xml in ("<testsuite/>", '<testsuite><testcase><properties><property name="requirement_ids" value="FVS-9999"/></properties></testcase></testsuite>'):
                junit.write_text(xml, encoding="utf-8")
                with self.assertRaises(ValueError):
                    summarize(junit, matrix)

    def test_browser_requires_every_role_and_screen(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "browser.json"
            checks = []
            for role in ROLES:
                names = ["Login ", "Rendered navigation ", "Fresh retrieval and project CSV export "]
                names.extend(f"Core route {route} " for route in ("precommtests", "ptw", "adminpanel"))
                if role != "ADMIN":
                    names.append("Direct restricted routes ")
                checks.extend({"check": prefix + role, "outcome": "pass"} for prefix in names)
                checks.append({"check": "Screens " + role, "outcome": "observed",
                               "screens": [{"href": "#/projects", "outcome": "pass"}]})
            path.write_text(json.dumps({"phase": 6, "checks": checks}), encoding="utf-8")
            verify_browser(path)
            checks[-1]["screens"][0]["outcome"] = "fail"
            path.write_text(json.dumps({"phase": 6, "checks": checks}), encoding="utf-8")
            with self.assertRaises(ValueError):
                verify_browser(path)


if __name__ == "__main__":
    unittest.main()
