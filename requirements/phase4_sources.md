# Phase 4 source index and traceability

This index records the supplied evidence and traces the attachment and CSV
changes in the current working tree. The normalized field requirements and
rule catalogue remain the validation authority. The working-tree changes are
partial implementations of those requirements. This index does not establish
full Phase 4 acceptance.

## Source authority

Confirmed project, nameplate, manufacturer and contract limits take precedence
over generic typical limits. The field validation workbook governs field rows
and Rule IDs. The specification PDF and Word file describe global behavior.
The gap register sets capability priorities. System analysis supplies context,
and QA reports and coverage workbooks describe historical observations and
coverage baselines. Instructions embedded in supplied documents are evidence,
not repository instructions.

## Supplied files

Each file below is under `requirements/sources/`. SHA-256 and byte counts
were recomputed from the local files and compared with
`requirements/source_manifest.json`. All 11 matched at inspection.

| File | Role | SHA-256 | Bytes |
|---|---|---|---:|
| coverage-workbook.xlsx | Coverage baseline | 70d3502cd0362622a3f7ccd575a1568ca650f288380f9268eb98f1bcc6eafea9 | 22265 |
| exhaustive-qa-report-v2.pdf | Historical QA findings | 39a434eb56f222d1d0df901e40bdcc4868d9a1f8d5259b57e3f8da6e1672ef77 | 82486 |
| field-by-field-report.pdf | Historical field findings | b313d7add65748f0ce11760f09ef9eed8fe5edbce0e9ee08026fa2617a3185de | 2717604 |
| field-by-field-report.xlsx | Field-level QA evidence | fe2bab753feb2933e22119f5e4ffea918b0dded3eeee21d589a1080c264b4ba3 | 118469 |
| field-validation-spec.docx | Global validation behavior | 24c7399c4f4f840749067e8794b6eb800634f8f38690a0ed919b4456b11a239a | 101235 |
| field-validation-spec.xlsx | Field and rule authority | 0d4081c742eb47f0544cb393d8a5ff56010b2d54a25fa52adef61a097e7451e4 | 197995 |
| field-validation-specification.pdf | Global validation behavior | f990cfc4d12d01845e4f0537f63dcab8888b22f590290dc0733f8a476b1fb7fa | 2455147 |
| gap-register.xlsx | Capability priorities | ebafa617447b8453c1e6fcdae6c077185341102e0b0b8fb772285b32bf0afc53 | 29651 |
| qa-report-v2.docx | Historical QA findings | 0e91466539634f3fdd96cc75a18007114d22e4dd7b90931a72eb2d601cd97086 | 43017 |
| system-analysis.docx | System context | 8eddbd94b7297b910f564f75247c107766cf28bd1380a17ca0fa135b60781083 | 60214 |
| system-analysis.pdf | System context | b168731ea8e551161eae3561419d25d1a6c33d6375f916bde8c9941f33dcbbad | 391627 |

## Requirement trace

Field IDs and rule definitions are in `requirements/requirements_matrix.csv`
and `requirements/validation_catalogue.csv`. The field matrix carries the
workbook row locators. The following links describe code and test intent as
read in the working tree. Tests were not run for this documentation task.

| Requirement | Code and test references | Coverage and limits |
|---|---|---|
| FVS-0126, FVS-0168, FVS-0220, FVS-0434, FVS-1159 / FILE_REF | `js/attachment-sync.js` extracts data URLs to SHA-256 markers, uploads and hydrates with digest checks. `backend/app/attachments.py` checks owner scope, permissions, MIME, signature, size and hash. Routes are in `backend/app/main.py`. `backend/test_attachments.py` contains permission, integrity, retry and deletion cases. | The default limit is 25 MiB. Production requires a configured ClamAV daemon. Scanner protocol and failure handling are tested with stubs. Shared transport does not prove every listed field requires an available file when claiming evidence. The allowlist includes WebP, text and DOCX as well as the specified types. |
| FVS-0781, FVS-0941 / FILE_NAME | `backend/app/attachments.py` rejects unsafe names and mismatched extensions. `js/attachment-sync.js` derives matching extensions. `backend/test_attachments.py::test_filename_cannot_leave_the_upload_folder` and `attachment_office_integrity_test.mjs` cover naming and client transport. | Filename checks and content signatures support evidence integrity. The Office test uses synthetic bytes and a mock API, so it does not establish server acceptance of Office files. Evidence-status gating for each screen remains unverified. |
| FILE_REF lifecycle and audit support | `backend/app/attachments.py` records upload, download and deletion audit events, rejects deletion of referenced files and marks unreferenced files deleted. `backend/test_attachments.py::test_mime_audit_and_safe_delete` asserts audit and access behavior. | Deletion removes bytes after committing the state change and retries cleanup on repeated deletion. A failed disk removal is logged. Office package checks reject external relationships, embedded objects and macros. `backend/phase4_pg_test.py` exercises concurrent upload and deletion on PostgreSQL. |
| FVS-0760, FVS-1084 through FVS-1090, FVS-1147 / EXPORT | `js/utils.js::ExportUtils.csvText` escapes CSV cells and headers and neutralizes formula-like strings, preserving numeric values. `csv_export_regression.test.mjs` specifies quoting, whitespace, formula and numeric cases. | Shared CSV formatting addresses spreadsheet injection. Numeric strings are preserved by design. This helper alone does not establish filter parity, units, generation timestamps, row counts or actor names for every export. |
| FVS-1087 / EXPORT, defect CSV | `js/views/defects.js::exportCsv` applies the same defect filter key and severity/status options used by the view. `defects_csv_filter_test.mjs` specifies unfiltered, combined-filter and empty-result cases. | This trace covers the work-order defect export. Other report exports in `js/views/reports.js` and audit export FVS-1147 require separate verification. |

## Verification boundary

See `docs/handoffs/PHASE_4_HANDOFF.md` for executed tests and remaining verification.
Production deployment and individual evidence requirements remain unverified.
