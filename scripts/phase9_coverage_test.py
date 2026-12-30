import csv
import json
import tempfile
import unittest
from pathlib import Path

from openpyxl import load_workbook
from phase9_coverage import HEADERS, ROOT, build, build_rows, ranges, view_roles


class CoverageTests(unittest.TestCase):
    def test_workbook_contract(self):
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / "coverage.xlsx"
            build(output)
            book = load_workbook(output, read_only=True, data_only=False)
            source = load_workbook(ROOT / "requirements/sources/coverage-workbook.xlsx", read_only=True, data_only=True)
            try:
                rows = list(book["Section coverage"].values)
                sections = list(source["Coverage by section"].values)[1:]
                self.assertEqual(tuple(rows[0]), HEADERS)
                self.assertEqual(len(rows), 79)
                self.assertEqual([r[0] for r in rows[1:]], [r[0] for r in sections])
                self.assertEqual(len({r[0] for r in rows[1:]}), 78)
                self.assertTrue(all(len(r) == 11 and all(r) for r in rows[1:]))
                self.assertTrue(all(r[6] in {"Partial", "Blocked"} for r in rows[1:]))
                by_name = {r[0]: r for r in rows[1:]}
                self.assertEqual(by_name["Dispatch Data"][3:5], ("factoryDispatchData", "factoryDispatchData"))
                self.assertIn("permit_to_work", by_name["Permits (PTW)"][4])
                self.assertIn("SAFETY_OFFICER", by_name["Permits (PTW)"][5])
                self.assertIn("view access", by_name["Audit Trail"][5].lower())
                self.assertEqual(by_name["Dashboard"][6], "Blocked")
                self.assertIn("L1 ", by_name["Dispatch Data"][7])
                self.assertIn("Validation spec rows", by_name["Dispatch Data"][10])
            finally:
                book.close()
                source.close()

    def test_invalid_evidence_and_mapping_rejected(self):
        book = load_workbook(ROOT / "requirements/sources/coverage-workbook.xlsx", read_only=True, data_only=True)
        try:
            source = list(book["Coverage by section"].values)
        finally:
            book.close()
        with (ROOT / "requirements/requirements_matrix.csv").open(encoding="utf-8-sig", newline="") as stream:
            matrix = list(csv.DictReader(stream))
        with self.assertRaises(ValueError):
            build_rows(source, matrix, [json.dumps({"requirementIds": ["FVS-9999"], "check": "x",
                                                   "evidence": "x", "outcome": "pass"})], {})
        with self.assertRaises(ValueError):
            build_rows(source[:-1] + [source[1]], matrix, [], {})
        self.assertEqual(ranges([1, 2, 3, 6, 6]), "1–3, 6")
        self.assertIn("PLANT_HEAD", view_roles("audit"))

    def test_input_cannot_be_overwritten(self):
        with self.assertRaises(ValueError):
            build(ROOT / "requirements/sources/coverage-workbook.xlsx")


if __name__ == "__main__":
    unittest.main()
