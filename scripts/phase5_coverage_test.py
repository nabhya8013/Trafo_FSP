import csv
import json
import tempfile
import unittest
from pathlib import Path

from openpyxl import Workbook, load_workbook
from phase5_coverage import build_workbook, coverage_status


class CoverageTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.source = root / "source.xlsx"
        self.matrix = root / "matrix.csv"
        self.evidence = root / "evidence.jsonl"
        self.output = root / "output.xlsx"
        book = Workbook()
        book.active.title = "Historical"
        book.active.append(["Status", "Pass"])
        book.save(self.source)
        self.original = self.source.read_bytes()
        with self.matrix.open("w", newline="", encoding="utf-8") as stream:
            writer = csv.writer(stream)
            writer.writerows([["requirement_id", "section", "field_name", "rule_id"],
                              ["FVS-0001", "A", "Name", "R1"],
                              ["FVS-0002", "B", "Value", "R2"]])
        self.evidence.write_text("", encoding="utf-8")

    def write_records(self, *records):
        self.evidence.write_text("".join(json.dumps(r) + "\n" for r in records), encoding="utf-8")

    def record(self, ids=None, outcome="pass"):
        return dict(requirementIds=ids if ids is not None else ["FVS-0001"],
                    check="check", outcome=outcome, evidence="run artifact")

    def build(self):
        build_workbook(self.source, self.matrix, self.evidence, self.output)
        self.assertEqual(self.source.read_bytes(), self.original)
        book = load_workbook(self.output)
        self.addCleanup(book.close)
        return book

    def test_empty_never_passes(self):
        book = self.build()
        self.assertEqual(book["Historical"]["B1"].value, "Pass")
        self.assertEqual(book["Requirement coverage"]["E2"].value, "Unverified")
        self.assertEqual(book["Evidence ledger"].max_row, 1)

    def test_exact_mapping_and_conflicts(self):
        self.write_records(self.record(), self.record(["FVS-0002"], "fail"))
        book = self.build()
        self.assertEqual(book["Requirement coverage"]["E2"].value, "Pass")
        self.assertEqual(book["Requirement coverage"]["E3"].value, "Fail")
        self.assertEqual(book["Evidence ledger"].max_row, 3)
        self.assertEqual(coverage_status([self.record(), self.record(outcome="blocked")]), "Blocked")

    def test_invalid_evidence_rejected_before_write(self):
        for record in [self.record(["FVS-0001 "]), self.record(["UNKNOWN"]),
                       self.record([]), self.record(outcome="passed"),
                       {**self.record(), "evidence": " "},
                       {**self.record(), "check": ""}]:
            with self.subTest(record=record):
                self.write_records(record)
                with self.assertRaises(ValueError):
                    build_workbook(self.source, self.matrix, self.evidence, self.output)
                self.assertFalse(self.output.exists())

    def test_source_cannot_be_overwritten(self):
        with self.assertRaises(ValueError):
            build_workbook(self.source, self.matrix, self.evidence, self.source)
        self.assertEqual(self.source.read_bytes(), self.original)

    def test_evidence_is_literal_excel_text(self):
        self.write_records({**self.record(), "evidence": "=1+1"})
        book = self.build()
        cell = book["Evidence ledger"]["E2"]
        self.assertEqual(cell.value, "=1+1")
        self.assertEqual(cell.data_type, "s")


if __name__ == "__main__":
    unittest.main()
