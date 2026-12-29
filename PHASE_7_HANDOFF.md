# Phase 7 handoff — architecture decomposition

## Baseline and sources

Built on Phase 6 PR #7 commit d86b0d1. The supplied system analysis PDF and Word and gap workbook match `requirements/sources` by SHA-256. Phase 7 is a separate branch; the original checkout and its uncommitted files were untouched.

## Changes

- Moved request models, request authentication, and attachment routes out of `backend/app/main.py`. The API entry point and route contracts remain the same.
- Moved demo store construction from `js/db.js` to `js/db-seed.js`, attachment payload handling from `js/views/sync.js` to `js/views/sync-payload.js`, and page effects from `js/app.js` to `js/app-effects.js`.
- Added script order and cache version checks. The canonical record registry remains `js/record-registry.js` and its server counterpart.
- Added browser coverage for distinct document and protection settings review/approval users, return and resubmission, and filtered audit CSV.

## Verification

- Backend CI selection: 1080 passed after updating the registry test to inspect the moved seed source. The preceding run exposed only that test fixture mismatch.
- Focused backend tests, Ruff E9/F, compileall, frontend static and syntax checks, sync queue/reliability/input preservation tests, and the screen/browser controls tests passed locally.
- GitHub CI on the Phase 7 PR is the final integration gate.

## Remaining limits

- Browser controls beyond documents and protection settings and other export formats remain unverified individually. The audit CSV exercised is device local.
- Missing mandatory sync versions and incomplete catalogue mappings remain documented in `requirements/exceptions.md`; enforcing versions requires migration of existing offline queue entries.
- No production or tenant data changed.
