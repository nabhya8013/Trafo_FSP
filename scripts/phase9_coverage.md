# Phase 9 section coverage

Run from the repository root with Python 3.11+ and openpyxl.

```powershell
python scripts/phase9_coverage.py
python -m unittest discover -s scripts -p phase9_coverage_test.py -v
```

An optional positional argument selects a separate output .xlsx file. The
default is `requirements/coverage-phase9.xlsx`. Inputs are read only.

The report preserves the 78 source sections in workbook order. Record types
come from the frontend and backend registries. Roles distinguish explicit
view access, record writes, and workflow review or approval where defined.
Unknown values are labeled. The evidence and test columns refer to the
checked-in Phase 5 ledger and scoped Phase 6/7 handoff summaries.
Native probes do not establish persistence. Partial means sampled evidence
exists. Blocked means linked verification is missing or a linked check failed
or was blocked. The generator does not rerun application tests.
