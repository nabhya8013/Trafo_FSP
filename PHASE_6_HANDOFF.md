# Phase 6 handoff — roles and approvals

## Changes

- Added disposable API and PostgreSQL/Chromium acceptance suites. Test accounts are created through the admin API after bootstrapping the initial administrator.
- Added authenticated review transitions for documents and protection settings. Approval requires a separate author, reviewer and approver, with the review verified against change history.
- Blocked legacy approved-to-draft resets and invalidated outstanding password reset tokens and other sessions on password changes.
- Added CI evidence generation, role navigation checks and source traceability.

## Verification

- Phase 6 API tests passed, including actual role authorization, tenant isolation, attachments, approval/rejection and audit attribution.
- Chromium passed against a disposable local PostgreSQL database for 11 roles, including fresh login, rendered navigation and project CSV access.
- Existing backend CI selection, frontend build, static checks, reviewer UI tests and lint were run locally.
- GitHub Actions results are the release gate. See the PR checks for the exact pushed commit.

## Limits and release considerations

- Navigation rendering does not establish every control's behavior. Project CSV is the browser export exercised here. Other formats and all workflow combinations remain unverified.
- The evidence generator keeps tagged requirements Partial and untested requirements Unverified. A passing test does not establish the entire source requirement.
- Legacy pending reviews may need to return to the pending state and receive a fresh authenticated review. Existing approved records are not rewritten.
- The earlier review also identified missing mandatory sync versions and incomplete catalogue rule implementations. Those remain open.
- No production deployment or data changes were made.

## Evidence

CI uploads the Phase 6 JUnit, API summary and browser evidence. Source hashes and locators are in `requirements/source_manifest.json` and `requirements/phase6-source-trace.md`.
