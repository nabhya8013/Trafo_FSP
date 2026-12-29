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

## Browser acceptance evidence

The PostgreSQL-backed Chromium suite lives in `phase5_acceptance/`. It creates
and removes a separate disposable database for each workflow group. See its
README for setup. CI publishes the complete browser evidence and generated
workbook. The checked-in `requirements/coverage-phase5.xlsx` preserves the
source workbook and adds requirement coverage, evidence ledger and section
summary sheets. `requirements/phase5-browser-evidence.jsonl` is the linked
evidence used to generate those sheets.

The suite exercises selected real saves, edits, independent approvals, server
readback, fresh-browser retrieval and exports. It inventories visible controls
and probes dropdown options and isolated native constraints. Native validity
does not establish application validation or server persistence. Conditional
combinations, all repeating-row variants, per-field authorization and complete
export reconciliation remain open where the ledger says Partial or Unverified.
No requirement is promoted to Pass on inventory evidence alone.

The local PostgreSQL/Chromium run covered 15 groups. The initial integrated
run exposed a warranty calculation timing failure. The corrected E/F group
and the final inventory were rerun successfully. The resulting workbook has
380 Partial and 805 Unverified requirements, with zero Pass. These counts
describe the normalized 1,185-row matrix. The ledger links 447 evidence rows
to the source IDs. Full raw inventory observations are available in the CI
artifact. Phase 5 acceptance remains open.

Browser findings corrected in this branch include lost zero rates, invalid
purchase quantities, dispatch pressure limits and duplicate pressure storage,
unsafe project and handover rendering, QR search, filtered project exports,
incident timestamps, shift acknowledgment identity, deviation resubmission,
permit assignee lookup, and conditional tank, OLTC and post-commissioning forms.

## Release

The Phase 4 attachment changes are included in this branch. Production
uploads require a reachable private ClamAV service configured through
`CLAMD_HOST` and `CLAMD_PORT`. The scanner fails closed in production.
The current Render environment inventory did not include `CLAMD_HOST`.
Provision and verify the scanner, persistent upload storage and backups before
releasing this branch to production. Verify a real clean upload and rejection
against the deployed scanner. The existing production health endpoint and
normal login were checked separately.
