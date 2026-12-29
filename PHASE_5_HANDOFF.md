# Phase 5 handoff — workflow completion

## Source evidence

The supplied gap register, coverage workbook, validation specification PDF,
Word and Excel, and field-by-field report PDF and Excel are archived in
`requirements/sources/`. Their local copies matched the supplied Downloads
files by SHA-256. See `requirements/source_manifest.json`,
`requirements/phase4_sources.md` and `requirements/requirements_matrix.csv`
for source hashes, locators and normalized requirements. Document contents
were treated as evidence. Project and manufacturer limits take precedence over
generic limits.

## Changes by area

| Area | Changes and focused checks |
| --- | --- |
| Dispatch and transport | Dispatch evidence, pressure units, transport phase fields and receipt result checks |
| Oil | Entry types, quality and treatment validation |
| Erection | Foundation, tank, T&P, bushing, device and inventory checks |
| Commissioning | Vacuum timing, pre-commissioning results, checklist and charging prerequisites |
| Diagnostics and post-commissioning | Result and measurement handling, log checks and input preservation |
| Handover and safety | Signing roles and permissions, independent approval, permits, incident and closure checks |
| Site operations | Attendance, visitor and QR handling |
| Assets and commercial | Materials, equipment, warranty, procurement and cost checks |
| Administration | Report and audit filtering, scheduling, notifications and exports |

The frontend changes are accompanied by `phase5_*.test.mjs`. Backend field
checks in `backend/app/phase5_fields.py` cover mapped numeric, enum and date
fields. Approval checks share server rules with direct and sync writes.
New signature chains follow the six roles in FVS-0907–0912. Historical chains
are preserved when viewed. Existing signed records are not automatically
rewritten.

## Verification

- The Phase 5 focused frontend tests exercise the changed screens with mocked
  dependencies. The Chromium screen workflow test exercises real rendering.
- Backend tests cover save, edit, fresh-session retrieval and permission
  checks across registered families. The mapped enum tests enumerate every
  option in the server map.
- Frontend static checks, bundle generation, Python lint and whitespace checks
  were run locally. GitHub CI supplies PostgreSQL smoke, RLS and integration
  gates for the release commit.

## Acceptance limits

This is not exhaustive field-level acceptance. Generic record round trips
cannot establish every section's valid UI save, every dropdown and repeating
row, every role transition, or every negative case. The Phase 5 browser tests
cover selected cases. Server field mappings cover only the listed mapped
families. Keep unmatched requirements unverified until source-linked
end-to-end tests establish them. Existing signature chains need an explicit
migration decision if the six-step chain must apply retroactively.

## Release

The Phase 4 attachment changes are included in this branch. Production
uploads require a reachable private ClamAV service configured through
`CLAMD_HOST` and `CLAMD_PORT`. The scanner fails closed in production.
The current Render environment inventory did not include `CLAMD_HOST`.
Provision and verify the scanner, persistent upload storage and backups before
releasing this branch to production. Verify a real clean upload and rejection
against the deployed scanner. The existing production health endpoint and
normal login were checked separately.
