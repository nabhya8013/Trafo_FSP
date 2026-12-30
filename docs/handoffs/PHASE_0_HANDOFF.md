# Transformer FSP — Phase 0 handoff and Phase 1 work

## Phase 0 scope

The supplied project brief defines Phase 0 as baseline, source ingestion and safety. Phase 1 is requirements normalization and traceability. The repository also has an older document called `PHASE_1_SETUP.md` about developer setup. The Phase 1 below follows the supplied brief.

## Work completed

- Established the application architecture and ownership baseline in `docs/PHASE_0_PLAN.md` in commit `6adbd3a`. It describes roles, environments, data flow, access controls and risks. Planning notes were subsequently removed from tracked files in `f4e1de2` to keep them local.
- Reviewed the repository and deployed frontend/API references during the security work. Preserved unrelated local backend edits.
- Hardened the frontend beyond the baseline scope. Removed inline handlers, extracted inline CSS, added a strict Pages CSP, and sanitized dynamic HTML sinks.
- Fixed delegated-action injection by keeping interpolated values separate from action expressions. One-use tokens are bound to individual DOM elements and consumed on insertion. Pending tokens have a time limit and size cap.
- Fixed compatibility issues in shift handover checkbox display changes and substation row removal. Added sanitization for `insertAdjacentHTML`.
- Tested a Pages preview before pushing. The browser smoke suite passed 93 checks across 85 registered top-level routes, including seeded navigation and role-denial checks. Focused browser tests covered injection, token replay, cloning, expiry, and compatibility. Static frontend checks, JavaScript syntax checks, and the frontend build passed.
- Pushed `059a5ba` directly to `main` by fast-forward. No pull request was merged. Cloudflare reported a successful production deployment and Render reported the same commit live. The live Pages response included the expected CSP and API readiness returned database OK. Production browser smoke also passed 93 checks.

## Evidence and limitations

- Production frontend — https://trafo-frp.pages.dev
- API readiness — https://transformer-fsp-api.onrender.com/health/ready
- Tests — `browser_routes_smoke.test.mjs`, `delegation_security_test.mjs`, `delegated_compat.test.mjs`, `frontend_ci_test.mjs`, `reports_xss_test.mjs`
- Browser smoke used seeded local sessions against the deployed frontend. Real-user authenticated end-to-end workflows were not verified.
- The supplied brief also requires a saved source index, complete module inventory, migration-head evidence and a baseline failure register. The architecture note alone does not establish all those gates. Locate or complete those artifacts before declaring the entire Phase 0 gate passed.
- Uncommitted backend edits and migration `0009_attachment_content.py` were excluded from the release. They were removed from the working tree after review and preserved locally in `.git/local-review-backup/`. The text-stripping logic could alter valid data, and the attachment change did not migrate existing file contents.

## Phase 1 — requirements normalization and traceability

### Status

Phase 1 requirements normalization is complete on the Phase 1 branch. The
handoff and generated authority are in `requirements/phase1_handoff.md`. CI
now verifies the 1,185-field, 170-rule catalogue contract before the existing
frontend and security checks.

### Inputs

Provide the field validation specification in PDF, Excel and Word, plus the gap register Excel workbook. The field validation specification defines expected field behavior. Use the gap register for remaining work, system analysis for workflow intent, and QA reports for evidence. Historical coverage is supporting evidence.

### Deliverables

1. Index the source documents, locations, duplicate findings and conflicts. Record decisions and exceptions with source locators.
2. Create a normalized requirements matrix with requirement ID, group, workflow, section, record type, field name and type, required or optional status, allowed values, min/max, precision and scale, date rules, cross-field rules, uniqueness rules, security rules, role and approval restrictions, export requirements, source locator, implementation owner, test owner and status.
3. Create one canonical field/rule catalogue for frontend validation, backend validation, API schemas, integration tests and coverage reporting.
4. Map each requirement to implementation and test evidence. Mark missing or conflicting evidence explicitly. Do not mark a requirement passed on inspection alone.
5. Record exceptions to the specification and resolve or assign conflicting rules before later implementation.

### Exit gate

No later implementation may introduce a rule that contradicts the normalized specification without a documented exception. Verify the catalogue and traceability matrix against the supplied sources before starting Phase 2.

The verified catalogue and matrix are committed under `requirements/`.
Existing view-local validators and record-specific API payloads remain an
explicit migration item; they may not introduce new rules without a catalogue
Rule ID or a documented exception in `requirements/exceptions.md`.
