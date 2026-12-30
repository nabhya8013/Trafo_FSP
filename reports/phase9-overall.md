# Phase 9 regression and release report

The commands below record the original run. Frontend tests now live under
`tests/frontend/`, and the mock-only Phase 6 review test was retired in favor of
the signed-in browser controls test.

Baseline `9b92a9302655f66c67b6af397cf860d1ae885b6b`. Source documents are archived under `requirements/sources`.

## Verification

Local static checks passed using `node frontend_ci_test.mjs`, `node scripts/build_frontend.mjs`, `node scripts/check_validation_catalogue.mjs`, and `node --test js/app-effects.test.mjs phase6_review_ui.test.mjs` (3 tests). From `backend`, `ruff check app smoke_test.py bootstrap_test.py rls_test.py --select E9,F`, `python -m compileall -q app`, and `python -m pip check` passed.

See the individual reports for database, security, role, attachment, performance, source reconciliation and section evidence. The section report is authoritative for acceptance. A partial section is not a release pass.

## Risks

System of record readiness requires every applicable section criterion to be evidenced. Existing offline queue version enforcement and full field rule mapping require further work. Production scanner configuration and operational restore procedures require independent verification. No real approvals or notifications are issued during verification.

## Full backend regression

From `backend`, the following command exited 0 with **1,098 passed, 3 deprecation warnings in 450.58 seconds**.

```powershell
python -m pytest -q test_policy.py test_record_schemas.py test_registry_contract.py test_record_permissions.py test_approval_integrity.py test_screen_workflows.py test_read_scope.py test_mfa_reauth.py test_attachments.py test_file_scanner.py test_phase5_fields.py test_phase5_workflow_contracts.py test_deviation_resubmission.py test_ptw_assignees.py test_phase6_roles.py test_phase6_approvals.py test_phase6_security.py test_phase8_load.py
```

The smoke harness was subsequently corrected to set the transaction tenant context under restricted PostgreSQL roles. See the PostgreSQL report for the rerun.

## Source and implementation reconciliation

All 11 files in the Downloads list matched the archived source SHA-256 hashes. The field matrix and gap register retain historical source locators and current evidence. The 78-section workbook contains 60 Partial and 18 Blocked sections, with zero Pass. The 115 gap rows contain 88 Partial and 27 Open.

Implementation history includes merge commits `86a8a86` (Phase 5), `4625fe1` (Phase 6), `c057cd5` (Phase 7), and `9b92a93` (Phase 8). The architecture review records outstanding design concerns. The production baseline and commands are in `phase10-baseline.md`.

**System of record decision** — Not safe for system of record use. See `phase9-risks.md` for unresolved risks. Deployment of reporting and test changes does not close the acceptance gaps.
