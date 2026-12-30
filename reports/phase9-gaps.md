# Phase 9 gaps and source reconciliation

All 11 archived files matched the SHA-256 and byte counts in `requirements/source_manifest.json`. The archives were read without modification. These are archived-copy checks; original external files were not rechecked.

## Source index

| Archived file | Role and locator | Reconciliation | SHA-256 | Bytes |
|---|---|---|---|---:|
| coverage-workbook.xlsx | Historical coverage, bug and blocker inventory, Summary; Coverage by section; Bug register; Gap-fill & blockers | Approximate overlapping instances; not a current pass count. | `70d3502cd0362622a3f7ccd575a1568ca650f288380f9268eb98f1bcc6eafea9` | 22265 |
| exhaustive-qa-report-v2.pdf | Historical QA summary, pp. 1–4 | Summarises 78 sections and ~313 fields with at least one failure; sampling was incomplete. | `39a434eb56f222d1d0df901e40bdcc4868d9a1f8d5259b57e3f8da6e1672ef77` | 82486 |
| field-by-field-report.pdf | Historical field QA, p. 1; field tables pp. 2–52 | Reports 1,185 rows, including 425 Fail; use the workbook for row-level mapping. | `b313d7add65748f0ce11760f09ef9eed8fe5edbce0e9ee08026fa2617a3185de` | 2717604 |
| field-by-field-report.xlsx | Historical field QA rows, Field matrix A1:I1186; Blocked & gap-fill | Field identity and historical result match the validation workbook on all 1,185 rows. | `fe2bab753feb2933e22119f5e4ffea918b0dded3eeee21d589a1080c264b4ba3` | 118469 |
| field-validation-spec.docx | Global validation and assumptions, Sections 1–5; section 6 field tables | Companion narrative for two-tier behavior and provisional limits. | `24c7399c4f4f840749067e8794b6eb800634f8f38690a0ed919b4456b11a239a` | 101235 |
| field-validation-spec.xlsx | Field and rule authority, Validation spec A1:O1186; Rule catalogue A1:I171; Assumptions & confirm | 1,185 field rows, 170 rules; normalized IDs and rule links checked. | `0d4081c742eb47f0544cb393d8a5ff56010b2d54a25fa52adef61a097e7451e4` | 197995 |
| field-validation-specification.pdf | Global validation and assumptions, pp. 1–5; field tables pp. 6–75 | Typical values require project/nameplate/manufacturer/contract confirmation. | `f990cfc4d12d01845e4f0537f63dcab8888b22f590290dc0733f8a476b1fb7fa` | 2455147 |
| gap-register.xlsx | Capability priorities, Gap register A1:J116; Roadmap A1:C5 | 115 gap IDs match both system-analysis copies. | `ebafa617447b8453c1e6fcdae6c077185341102e0b0b8fb772285b32bf0afc53` | 29651 |
| qa-report-v2.docx | Historical QA narrative, Sections 1–7 | Companion to the QA summary; historical observations do not establish current behavior. | `0e91466539634f3fdd96cc75a18007114d22e4dd7b90931a72eb2d601cd97086` | 43017 |
| system-analysis.docx | System context and capability analysis, Gap analysis by domain A–M | 115 gap IDs match the register and PDF. | `8eddbd94b7297b910f564f75247c107766cf28bd1380a17ca0fa135b60781083` | 60214 |
| system-analysis.pdf | System context and capability analysis, Gap analysis by domain A–M | 115 gap IDs match the register and Word copy. | `b168731ea8e551161eae3561419d25d1a6c33d6375f916bde8c9941f33dcbbad` | 391627 |

## Decisions and conflicts

- The validation workbook controls field IDs and rules. The PDF and Word specify global behavior. Project, nameplate, manufacturer and contract limits override typical values.
- The field-by-field workbook and validation workbook agree on the first six identity columns and historical results for all 1,185 rows. Historical QA counts are 39 Pass, 661 Partial, 425 Fail and 60 Blocked.
- The coverage workbook and exhaustive QA PDF cite about 1,146 overlapping instances and about 313 fields with at least one failure. Those approximate figures use a different denominator from the 1,185-row field matrix. They are not current implementation results.
- The specification has 91 distinct section labels and uses 165 of the 170 catalogue rules. The historical coverage workbook has 78 section labels. Subtypes and naming differences prevent direct section-count comparison.
- The existing normalized CSV labels source rows by field number. The Phase 9 matrix uses physical Excel rows, one row later because of the header.
- System analysis and the gap register share all 115 gap IDs. The register governs priority and roadmap. QA and coverage files describe the earlier tested site. Instructions embedded in source documents were treated as evidence.
- The source PDF and Word companions were reconciled by scope and headings. Exact page-by-page equivalence was not established.

## Gap register

[`phase9-gaps.csv`](phase9-gaps.csv) retains all 115 source rows, priorities (P0 33, P1 54, P2 28), risk, proposed scope and roadmap. Phase 9 assessment adds 88 Partial and 27 Open rows.

Partial means some of the core capability exists, with remaining acceptance work. Open means no dedicated implementation of the core capability was found. Nearby screens are listed as context. No gap is marked closed on source or code inspection alone. References point to relevant code or tests and do not imply every referenced test was run.

## Validation implementation and test matrix

[`phase9-validation-matrix.csv`](phase9-validation-matrix.csv) contains every FVS ID once. The source action, limits, workflow rule and historical result are preserved alongside implementation and evidence columns.

Current assessment covers 1185 rows — Binding mismatch 3, Observed only 62, Partial 322, Rule gap 2, Unverified 796. Partial means a scoped test or browser exercise exists. Observed only means inventory/native observations without a linked submission exercise. Unverified means neither is linked. Binding mismatch means the browser and server rule use different keys. Rule gap means a bound rule has no portable implementation. No row is promoted to Pass. Portable helper tests do not prove a field is bound or that direct/sync behavior matches the whole specification.

Browser line numbers refer to `requirements/phase5-browser-evidence.jsonl`, the recorded Phase 5 run. Inventory includes isolated native constraints and options. Browser exercises are historical partial evidence and were not rerun for this report.

## Binding findings

The document title and protection relay serial/firmware fields use different browser and server keys. The server schema allows extra keys. A direct schema check accepted document title x and firmwareVersion ? while rejecting the same values under documentTitle and firmware. Protection relay make/model use TEXT_SHORT, which has no portable validation branch. The same check accepted a 500-character relayMake. These findings need targeted direct and sync tests before closure.

## Tests run for this assessment

- `node scripts/check_validation_catalogue.mjs` and `node validation_catalogue_test.mjs` passed. These check catalogue shape and selected portable examples.
- From `backend`, `python -m pytest -q -p no:cacheprovider test_validation_catalogue.py test_phase5_fields.py test_record_validation.py test_record_schemas.py -o junit_family=legacy` passed 69 tests.
- From `backend`, `python -m pytest -q -p no:cacheprovider test_phase6_approvals.py` passed 12 tests on disposable SQLite tenants. Tagged tests cover selected approval transitions, separation and charging prerequisites.
- The corresponding JUnit files are in `phase9-evidence/`. The approval run emitted deprecation and JUnit property warnings. The field tests cover selected helpers and mapped keys, not all 1,185 fields.

## Remaining gates

Full browser and PostgreSQL suites were not rerun for this report. Production deployment, scanner, backup/restore, real identity assurance and performance remain environment-specific. Optional sync base versions and unmapped catalogue rules remain documented in `requirements/exceptions.md`. Confirm engineering limits with the governing project evidence before closing validation rows.
