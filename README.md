# Transformer FSP

Transformer FSP is a field-service platform for transformer projects, commissioning, safety, records and approvals. The browser app communicates with a FastAPI backend backed by PostgreSQL. The backend owns tenant access, validation, audit history, sync and attachment metadata.

## Repository map

| Location | Purpose |
| --- | --- |
| `index.html`, `js/`, `styles*.css` | Deployed browser application and hash routes |
| `backend/app/` | FastAPI routes, write rules, permissions and persistence |
| `backend/alembic/` | PostgreSQL migrations |
| `backend/test_*.py` | Backend regression tests |
| `tests/frontend/` | Frontend unit and browser regression tests |
| `phase5_acceptance/`, `phase6_acceptance/` | Disposable PostgreSQL browser acceptance runners |
| `scripts/` | Build, verification, coverage and deployment tools |
| `scripts/legacy/` | Older manual documentation and screenshot tools |
| `requirements/` | Source workbooks and normalized requirement evidence |
| `reports/` | Verification and risk reports |
| `docs/adr/` | Architecture decisions |
| `docs/handoffs/` | Phase handoffs |
| `docs/archive/`, `docs/security/` | Historical upgrades and security checklist |
| `.github/workflows/` | CI and deployment automation |

`GLOSSARY.md` defines the project terminology. Historical reports may reference commands or paths used when the evidence was collected.

## Architecture

```mermaid
flowchart LR
    Browser[Browser app and local queue] <-->|HTTPS| API[FastAPI]
    API --> DB[(PostgreSQL)]
    API --> Files[(Private attachment storage)]
    API --> Audit[Audit and change log]
```

The browser uses hash routes such as `#/projects` and `#/sync`. The route registry lives in `js/app.js` and the dispatcher in `js/router.js`. Backend routes use `/api/v1/` and are documented at `/docs` in a local development server. Moving test or documentation files does not change either set of routes.

## Local development

Install Python 3.11 or newer, Node.js 22 and PostgreSQL. Run these commands from the repository root in PowerShell.

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e '.[test]' openpyxl
Copy-Item .env.example .env
# Edit .env with your local PostgreSQL connection string.
alembic upgrade head
# Set ADMIN_PASSWORD to a unique local password before seeding.
$env:ADMIN_EMAIL = 'admin@transformer-fsp.local'
python -m app.seed
uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload
```

In a second terminal, serve the browser app from the repository root:

```powershell
python -m http.server 8000 --bind 127.0.0.1
```

Open `http://127.0.0.1:8000`. Local browser requests default to `http://127.0.0.1:8001`. The backend environment example allows that origin. Health endpoints are `/health/live` and `/health/ready`.

## Verification

Run commands from the repository root unless a working directory is shown.

```powershell
node tests/frontend/frontend_ci_test.mjs
node tests/frontend/sync_queue_test.mjs
node tests/frontend/sync_reliability_test.mjs
node --test tests/frontend/app-effects.test.mjs
node scripts/check_validation_catalogue.mjs
node scripts/build_frontend.mjs
```

For browser checks, install Playwright Core and provide Chromium through `CHROME_BIN` or `CHROMIUM_PATH` as supported by the test. Set `PLAYWRIGHT_MODULE` if the module is installed outside the repository.

```powershell
npm install --no-save --no-package-lock playwright-core@1.55.0
node tests/frontend/field_xss_browser_test.mjs
node tests/frontend/phase6_browser_controls_test.mjs
```

The Phase 5 and Phase 6 acceptance runners require separate disposable local PostgreSQL databases. See [Phase 5](phase5_acceptance/README.md) and [Phase 6](phase6_acceptance/README.md) for setup and cleanup. Never point tests at production. The complete test selection, PostgreSQL checks and deployment gates are in [CI](.github/workflows/ci.yml).

From `backend`, run focused backend tests:

```powershell
python -m pytest -q test_write_parity.py test_approval_integrity.py
python -m compileall -q app
ruff check app --select E9,F
```

## Deployment and security

CI builds the frontend into `frontend-dist/`. On a successful push to `main`, the deployment job releases the tested backend to Render, verifies readiness, then publishes the matching frontend to Cloudflare Pages. The static bundle excludes test files.

Production attachments require persistent storage at `UPLOAD_DIR` and a private ClamAV daemon configured with `CLAMD_HOST` and `CLAMD_PORT`. Uploads fail closed when scanning is unavailable. Keep credentials out of Git and include attachment storage in backups. See the [security checklist](docs/security/SECURITY_CHECKLIST.md).

The optional deck-generation tooling under `scripts/deck/` uses `pptxgenjs`. Its transitive `image-size` dependency has had high-severity parser advisories. Use trusted local inputs and review `npm audit` before running it in CI.
