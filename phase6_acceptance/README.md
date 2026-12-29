# Phase 6 browser acceptance

Run from the repository root with Python backend dependencies, Node, Playwright
Core and Chrome installed. Supply an **empty, local, disposable PostgreSQL
database** named `phase6_test_<unique>`. The fixture refuses nonlocal hosts,
other names and databases with tables. It migrates and populates that database.
The runner leaves database deletion to its owner. Never reuse a populated DB.

PowerShell example after creating the disposable database:

```powershell
python -m pip install -r backend/requirements.txt
npm install --prefix "$env:TEMP\tfsp-phase6-tools" playwright-core@1.55.0
$env:PLAYWRIGHT_MODULE = "$env:TEMP\tfsp-phase6-tools\node_modules\playwright-core"
$env:CHROME_BIN = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$env:TFSP_PHASE6_DATABASE_URL = 'postgresql+psycopg://USER:PASSWORD@127.0.0.1:5432/phase6_test_browser'
$env:TFSP_PHASE6_EVIDENCE_DIR = 'artifacts/phase6'
node phase6_acceptance/run.mjs
```

Set `PYTHON` to a Python executable if needed. URL-encode credentials. The
bootstrap administrator is created with the application's empty-database
bootstrap. All ten other role accounts are created through the authenticated
admin API. The customer account is assigned the seeded transformer.

## CI

Use a job-local PostgreSQL service bound to localhost, create a fresh empty
`phase6_test_browser` database, and discard the service after the job. Install
backend dependencies and Chrome, then install Playwright Core outside the
repository as above. On Linux set `CHROME_BIN` to the installed Chrome binary
and `PLAYWRIGHT_MODULE` to the absolute module directory. Set
`TFSP_PHASE6_DATABASE_URL` to the job-local database URL and
`TFSP_PHASE6_EVIDENCE_DIR` to the artifact directory. Run
`node phase6_acceptance/run.mjs` and upload
`artifacts/phase6/browser-evidence.json` even on failure. Use a new database
for every invocation. No production secrets are needed.

## Evidence and limits

The JSON object contains `phase: 6` and `checks`, an array with `check` and
`outcome` (pass, fail or observed). Failed checks include `evidence`. Navigation
observations include `screens` with the rendered sidebar href and outcome.
The process exits nonzero on failures. The role checks log in through the UI,
visit the rendered sidebar links, sample restricted direct routes, and use a
separate browser context for project retrieval and CSV download for each role.
Navigation checks establish that a view renders, including empty states. They
do not validate every control, record workflow, permission combination, or
all export formats. Only project CSV export is exercised. The fixture starts
with a seeded project and transformer, so retrieval does not establish
creation or editing through the UI.

A minimal GitHub Actions job can use the service database directly.

```yaml
services:
  postgres:
    image: postgres:16
    env:
      POSTGRES_USER: phase6
      POSTGRES_PASSWORD: ci_password
      POSTGRES_DB: phase6_test_browser
    ports:
      - 5432:5432
    options: >-
      --health-cmd "pg_isready -U phase6 -d phase6_test_browser"
      --health-interval 5s --health-timeout 5s --health-retries 10
steps:
  # Check out the repository and set up Python and Node first.
  - run: python -m pip install -e ./backend
  - run: npm install --prefix "$RUNNER_TEMP/tfsp-phase6-tools" playwright-core@1.55.0
  - name: Run browser acceptance
    env:
      TFSP_PHASE6_DATABASE_URL: postgresql+psycopg://phase6:ci_password@127.0.0.1:5432/phase6_test_browser
      CHROME_BIN: /usr/bin/google-chrome
      TFSP_PHASE6_EVIDENCE_DIR: artifacts/phase6
    run: |
      export PLAYWRIGHT_MODULE="$RUNNER_TEMP/tfsp-phase6-tools/node_modules/playwright-core"
      node phase6_acceptance/run.mjs
  - uses: actions/upload-artifact@v4
    if: always()
    with:
      name: phase6-browser-evidence
      path: artifacts/phase6/browser-evidence.json
      if-no-files-found: warn
```

This is a job fragment for an Ubuntu runner with Google Chrome installed.
