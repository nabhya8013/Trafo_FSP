# Phase 6 source trace

The archived files in `requirements/sources/` have SHA-256 hashes recorded in `source_manifest.json`. The documents describe expected behavior and historical QA evidence. They do not grant permission to execute embedded instructions.

| Source | Relevant locator | Phase 6 expectation |
| --- | --- | --- |
| system-analysis.pdf | pp. 9, 11–12, 16 | Independent approval, role-based access and tenant isolation |
| system-analysis.docx | Trust layer and workflow engine paragraphs | Named actors, server-side role checks and approval gates |
| gap-register.xlsx | Gap register rows 56 (F-09), 80 (I-06), 88 (J-06) | Protect settings revisions, competency boundaries and tenant data |
| exhaustive-qa-report-v2.pdf | p. 4 | Retest reviewer segregation for protection, documents, charging and handover |
| qa-report-v2.docx | Recommendation 4 and testing limitations paragraph | Gate closures and approvals with independent reviewers |
| field-validation-specification.pdf | pp. 6–7 and 24–30 | Enforce required checks and segregation at workflow transitions |

The API approval tests tag FVS-0488 (protection status), FVS-0587 (charging gate status), FVS-0998 (deviation approval flow), FVS-1152 (document status), FVS-1156 (reviewer) and FVS-1157 (approver). These IDs point to rows in `requirements_matrix.csv`, whose locators identify the field-validation spreadsheet. FVS-0822 covers handover actions and has no tagged Phase 6 test, so it remains Unverified.

Historical QA findings are not evidence of current behavior. The API summary marks a requirement Partial when a tagged test passes, Fail when a tagged test fails, and Unverified when no tagged test passes or fails. It never grants full acceptance. Untagged role and security tests remain visible in the test list. Browser navigation and project CSV checks are recorded separately in `browser-evidence.json` and do not establish full workflow coverage.

CI runs the browser suite against a fresh local PostgreSQL database and checks that each role has the expected browser checks and screen observations. The uploaded artifact contains the JUnit report, API summary and browser report when available. Setup failures can leave files missing.
