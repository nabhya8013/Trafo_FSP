# Phase 5 coverage workbook

Requires Python 3.10+ and openpyxl (3.1 recommended). The source workbook
and requirements matrix are read only. The output retains the historical
sheets and adds Requirement coverage and Evidence ledger.

Run from the repository root

    python scripts/phase5_coverage.py --evidence path/to/results.jsonl --output requirements/coverage-phase5.xlsx
    python -m unittest discover -s scripts -p phase5_coverage_test.py -v

The runner writes UTF-8 JSONL, one object per check. For example

    {"requirementIds":["FVS-0001"],"check":"search filtering","outcome":"pass","evidence":"run-123/assertion-4"}

Use exact, case-sensitive IDs from requirements_matrix.csv. Each listed ID
must be directly verified by the check. Outcomes are pass, fail, blocked,
partial or skip. Check and evidence must be nonempty text. Evidence should
identify the run and assertion or artifact that demonstrates the result.
Unknown IDs and malformed records abort the update.

Only explicit pass records can produce Pass. Any fail, blocked, partial or
skip linked to the same ID prevents Pass. A skip alone is Skipped, and a skip
with a pass is Partial. No linked evidence is Unverified. Historical section
statuses are never promoted to requirement results. An empty JSONL file
produces an entirely Unverified requirement sheet.
