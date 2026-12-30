# Phase 5 browser evidence

The runner creates a uniquely named disposable PostgreSQL database for each
group, runs at most two local API and Chromium pairs concurrently, and drops
each database after its group. All groups still run and evidence is collected
in the original group order.
It requires a `phase5_test_` URL and permission to create databases. The supplied
database is never modified. Individual group runs require an empty test database
and refuse databases containing tables. Never supply production credentials.

Install the backend test dependencies, Playwright Core and Chromium. Set
`TFSP_PHASE5_DATABASE_URL` to the disposable database URL, `CHROME_BIN` to the
Chromium executable and optionally `PLAYWRIGHT_MODULE` to the installed
Playwright Core module. Run from the repository root.

```sh
node phase5_acceptance/run.mjs
python scripts/phase5_coverage.py --evidence artifacts/phase5/browser-evidence.jsonl --output requirements/coverage-phase5.xlsx
python -m unittest discover -s scripts -p phase5_coverage_test.py
```

Use `--group ab`, `--group cd`, etc. for individual groups or `--smoke` for
fixture startup and login. Set `TFSP_PHASE5_EVIDENCE_DIR` to choose another output
directory. Browser evidence includes the checks, outcomes and gaps. Only linked
records are written to the JSONL ledger used for the workbook. CI publishes the
generated workbook and evidence as an artifact even if a check fails.

Partial means the exercised behavior is supported by the run, while other
conditions on the source row remain unverified. Native form constraints and
option inventories do not establish server validation or successful saves.
The inventory probes each visible supported scalar control in an isolated
document and records browser-native validity, including its limitations.
Select options are exercised individually in the live dialog without submitting.
Unlinked and untested requirements remain Unverified. Review the evidence ledger
before promoting any requirement to Pass. The original source workbook is
preserved.
