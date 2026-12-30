# Phase 9 role and approval evidence

The mock-only `phase6_review_ui.test.mjs` was later retired. Its document and
protection review checks are covered by `tests/frontend/phase6_browser_controls_test.mjs`.
The commands below record the original verification run.

## Result

PASS for the targeted API and browser checks on base commit `9b92a93`. API tests used isolated SQLite tenants. Browser acceptance used a fresh disposable PostgreSQL 19 database and Chromium.

## Evidence

| Command | Result |
| --- | --- |
| From `backend`, `python -m pytest -q test_phase6_roles.py test_phase6_approvals.py test_phase6_security.py` | 128 passed, three deprecation warnings |
| `node --test phase6_review_ui.test.mjs` | 2 passed |
| `node phase6_browser_controls_test.mjs` | PASS for document/settings review and approval controls and filtered audit CSV |
| `node phase6_acceptance/run.mjs` | Exit 0, 76 checks passed, 11 navigation observations, 466 rendered screen visits passed |

The API suite includes 110 role tests, 12 approval tests and 6 security tests. Role tests cover permitted and denied certificate decisions and work-order approvals, record ownership, restricted reads and writes, attachment access, tenant isolation and audit/sync visibility. Approval tests cover separate preparer, reviewer and approver identities, skipped review, locked approved records, rejection and resubmission, and audit actor attribution.

Browser acceptance exercised 11 roles including admin and field engineer. It checked login, sidebar and representative direct routes, restricted routes, fresh retrieval, and project CSV export or its restriction. The controls test exercised distinct signed-in actors for document and protection-settings transitions.

For a repeat of browser acceptance, create a new empty local database named `phase6_test_<unique>`, set `TFSP_PHASE6_DATABASE_URL` to its PostgreSQL URL and set `PLAYWRIGHT_MODULE` and `CHROME_BIN` to local installations. The runner can write evidence to `TFSP_PHASE6_EVIDENCE_DIR`. See `phase6_acceptance/README.md`.

## Limits

Rendered navigation establishes that views load, including empty states. It does not verify every control or every role/record combination. Browser export coverage is project CSV. The tests do not establish historical role provenance for every legacy record or validate a production identity provider.
