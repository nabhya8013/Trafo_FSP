# Phase 9 attachment evidence

## Result

PASS for targeted API, browser sync, Office integrity and PostgreSQL lifecycle checks on base commit `9b92a93`.

## Evidence

| Command | Result |
| --- | --- |
| From `backend`, `python -m pytest -q test_attachments.py test_file_scanner.py test_phase8_load.py` | 42 passed, three deprecation warnings, including 23 attachment, 2 scanner and 17 load-harness tests |
| `node attachment_sync_test.mjs` | PASS |
| `node attachment_office_integrity_test.mjs` | PASS |
| From `backend`, `python -m alembic upgrade head` then `python phase4_pg_test.py` | PASS against a fresh disposable PostgreSQL 19 database |

The API tests cover owner and tenant permissions, idempotent initialization, retries and missing files, concurrent duplicate uploads, size and streaming limits, MIME and signature validation, path traversal, safe deletion and audit events. Supplied PDF, DOCX and XLSX files round-trip with matching hashes. Unsafe Office packages and infected/unavailable scanner responses are rejected in tests.

The PostgreSQL test ran five upload/delete races, checked that another tenant could not download and verified that deleted files were inaccessible. The database and upload storage were disposable.

## Limits

Scanner protocol and failure responses were simulated. No live ClamAV service or production object storage was tested. The suite covers supplied file types and selected malformed packages, not all possible malicious files.
