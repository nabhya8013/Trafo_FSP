# Phase 3 backend, sync, deletion, and tenancy handoff

## Scope and sources

The supplied system analysis, gap register, validation specification,
field-by-field report, and coverage workbook are indexed in
`requirements/phase3_sources.md`. The new coverage workbook is copied to
`requirements/sources/coverage-workbook.xlsx`; `requirements/source_manifest.json`
contains hashes for all supplied source files. The validation specification
defines expected behavior. Embedded document instructions are source evidence.

## Implemented

- Registered the 21 supported browser record families centrally and added
  separate Pydantic business schemas and transport envelopes. The direct record
  routes and sync push now call the typed payload validator before persistence.
- Added tenant-scoped direct GET, PATCH, and soft DELETE routes for projects,
  transformers, and commissioning records. Record writes enforce creator or
  administrator ownership, with a narrow independent approval and vacuum
  override path. Attachment creation checks owner and tenant.
  Viewer memberships cannot create records or attachments through direct or
  sync routes.
- Direct and sync deletes create one versioned tombstone and an audit event with
  before/after values. Repeated deletes leave the stored version and change log
  unchanged. Pull returns tenant-scoped tombstones.
- Sync separates server envelope fields from business payloads. Browser
  `serverVersion` carries concurrency state, leaving the document's business
  `version` revision intact. Sync replay is idempotent; reuse of an operation ID
  with different content is rejected. Updates with a supplied stale version
  return a conflict.
- The browser retains local pending data when a server tombstone conflicts and
  reports the conflict in the queue. Pending, processing, and failed changes
  no longer display as Saved.
- Carried Phase 2 forward: added 28 targeted browser XSS field/view regressions,
  including all 12 script-executing fields identified in the exhaustive QA
  report. Added the vacuum result review control and audited sync submission.

## Verification performed

- Disposable PostgreSQL: Alembic migration, API smoke, tenant RLS, and Phase 3
  integration all passed. Integration covers create/update/replay, altered-key
  denial, version conflicts, approvals, tenant denial, direct CRUD, soft delete,
  tombstones, attachments, persistence, and fresh-client retrieval.
- Python: 24 schema and record-validation tests, API smoke, direct/sync role
  permissions, vacuum override integration, Ruff, and compilation passed.
- Chromium: 28 QA XSS field/view cases, six earlier field cases, normal-screen
  authenticated local save/sync/pull, reviewer override UI, document revision,
  and pull-deletion conflict passed. Frontend syntax, catalogue, queue,
  preservation, result, and static checks passed.
- CI now runs the Phase 3 PostgreSQL integration and the expanded browser
  regression suite before its existing deployment job.

## Remaining coverage and release facts

The Phase 2 **critical XSS and input-preservation regressions pass**, but its
full field-by-field validation gate remains open. The browser suite tests the
known script-executing fields and 28 targeted contexts; it does not establish
safe rendering for every field and export path. The override UI browser test
uses a simulated API response; the backend override route has its own
authenticated integration test.

Phase 3 schemas have verified typed keys for 19 of 21 registered families (55
keys). The two legacy aliases without confirmed browser payload keys use
distinct, extensible schemas. Unmapped specification rows are not yet fully
validated by typed payload fields. Existing clients may omit `base_version` on
some update/delete paths; conflicts are enforced when provided. These gaps are
recorded in `requirements/exceptions.md` and must be closed before claiming
complete field-level specification parity.

The PostgreSQL and browser tests use isolated test data. They do not establish
authenticated production save/sync for this Phase 3 revision. Confirm the
tested GitHub commit, Render readiness, Cloudflare Pages deployment, and a
tenant-approved production test record before treating production behavior as
verified.
