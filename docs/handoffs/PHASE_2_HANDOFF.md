# Phase 2 security and data integrity handoff

## Changes

- Escaped user-controlled values in legacy view templates, including several list, detail and edit renderers. The existing HTML sanitizer and delegated-action protection remain in place.
- Added an authenticated vacuum result override endpoint. A separate QA inspector or plant head must supply a reason. The original derived result remains intact, with reviewer, timestamp and reason stored alongside it.
- Offline sync applies the same override rules and records an audit event. Overridden measurements cannot be changed or used to approve or release a record. Sync replay does not duplicate the audit event.
- Added tenant and record-type scope checks before sync deletion.
- Added Chromium field rendering and authenticated override regression tests to CI.

## Verification

- Local Chromium route smoke passed 93 checks across 85 registered routes.
- Six field rendering cases and document print escaping passed in Chromium.
- Backend validation tests, frontend regression tests, syntax checks and production bundle build passed.
- Authenticated override integration passed on isolated SQLite and PostgreSQL. PostgreSQL migration, API smoke and tenant RLS checks passed on an isolated cluster.

## Remaining limits

- Browser injection tests cover six selected field cases. Other changed renderers have syntax and route checks, but every QA field and rendering context has not been exercised individually.
- Override submission is available through the API and sync. The live account portal does not yet provide an override form.
- Production authenticated save and sync require an authorized account and an approved test record. No production records or accounts were created for this test.
- The frontend and backend are separate applications. A passing local browser smoke test does not establish a live authenticated cross-device sync.

## Release verification

Check GitHub Actions for the pushed commit, Render for the matching live revision and readiness, and Cloudflare Pages for the matching successful deployment. Use an authorized test account to verify a draft save, sync pull and review action in production. Record the resulting evidence before closing the full field-by-field and production gates.

## Normal-screen sync correction

Production browser testing found that queued INSERT and DELETE operations were sent as updates. Project and transformer write permissions also differed between the UI and API. The queue now maps operations explicitly, retains delete versions, and retries definite server rejections with a fresh operation ID. Network retries retain their ID for idempotency.

Project and transformer API permissions now match their existing UI permissions. All signed-in roles can inspect their own browser's sync queue. Account switching through the queue was removed. The header links directly to the queue and reports pending or failed sync.

The browser integration test signs in through the normal screen against an isolated API, creates and updates a project, saves a document, checks server persistence and deletes the project. The role tests cover direct and sync writes and denied roles. Both run in CI.

## Phase 3 carryover update

The local browser now has a vacuum result review control and regression tests
for 28 targeted QA field/view XSS cases, including the 12 fields where the QA
report observed script execution. The expanded tests run in CI. The critical
XSS and input-preservation regression checks pass locally. The full
field-by-field validation and rendering coverage remains open, as described in
`PHASE_3_HANDOFF.md`. An authenticated production review round trip for the
new control has not yet been recorded.
