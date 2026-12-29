# Phase 4 handoff — attachments and exports

## Scope and sources

The five requested files were found in Downloads and matched byte-for-byte to
`requirements/sources/`. The validation specification is also archived there.
`requirements/phase4_sources.md` records the source hashes and requirement links.
Source document instructions were treated as requirement evidence.

## Changes

- Hardened private attachment upload and download with owner and tenant checks,
  filename and extension checks, MIME and signature checks, size and SHA-256
  verification, duplicate handling, and audit events.
- Serialized attachment lifecycle changes with owner locks. Deletion rejects
  referenced files, removes unreferenced bytes after the state change, and
  allows cleanup to be retried. Deleted references cannot be reintroduced until
  the file is initialized again.
- Added bounded DOCX and XLSX package checks. Added ClamAV scanning with
  production fail-closed behavior and a configurable 25 MiB upload limit.
- Replaced filename-only document registration with a file picker and download
  control. Photo logs now accept actual images. Existing reference metadata is
  retained for legacy records.
- Corrected CSV escaping and formula protection, and made defect exports match
  active filters. Updated asset versions and CI checks.

## Verification

- Backend pytest suite passed, followed by the updated attachment and scanner
  tests. Real source PDFs, DOCX and XLSX files were uploaded and downloaded with
  matching hashes in the attachment tests.
- API smoke, PostgreSQL RLS, Phase 3 PostgreSQL integration and Phase 4 concurrent
  upload/delete tests passed against disposable local databases.
- Frontend static checks, attachment sync, Office integrity, CSV and filtered
  export tests passed. The Chromium screen workflow test passed.
- Python lint and `git diff --check` passed.

## Deployment and remaining verification

This work is on a local branch. It has not been pushed or deployed. Configure
`CLAMD_HOST` and `CLAMD_PORT` to a private ClamAV service before enabling new
production uploads. Confirm its stream limit and signature updates, and verify
an actual clean and rejected upload in staging. Scanner tests used a stub.
Production also needs a persistent `UPLOAD_DIR` and backups. Verify existing
deployment environment overrides for size and MIME limits.

Shared transport tests cover file behavior, but every field in the source
specification has not received a separate browser upload/download test. Legacy
photo reference IDs in dispatch, receipt and oil records remain supported.
Verify their links to actual photo records and required evidence before marking
those individual field requirements Pass. Failed disk deletion is logged and
requires a retry or operational cleanup.
