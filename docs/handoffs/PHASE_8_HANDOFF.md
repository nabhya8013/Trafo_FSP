# Phase 8 handoff — disposable performance tests

## Sources and boundaries

The supplied system analysis PDF and Word, gap register, and exhaustive QA PDF and Word match the copies in `requirements/sources` by SHA-256. Tests create a `phase8_test_*` PostgreSQL database, a temporary upload directory, and a loopback API. They do not use production or send notifications.

## Workloads

The bounded API runner measures list, detail, authentication, audit, attachment metadata and download, project/transformer/record create and update, sync create/update, idempotent replay, version conflict, pull hydration, and a 100-row payload. Browser export checks exercise active filters, CSV/JSON, and defect CSV with 1,000 and 5,000 synthetic records.

## Reproduce

Set `PHASE8_ADMIN_URL` to a local PostgreSQL maintenance database (`postgres`) with database creation permission. Then run `python scripts/phase8_load.py --workers 1 --iterations 5 --output phase8-load.json`. Run `node phase8_export_load.test.mjs` with local Chrome and Playwright. The runner rejects remote targets and caps workers, operations, duration, and upload size. CI executes 1, 4, and 8 worker runs and uploads per-request metrics and summaries.

## Metrics and interpretation

API output records request counts, latency percentiles, status/error rates, database connections/commits/deadlocks/size, API process memory, and threshold results. Thresholds are initial local investigation limits, not production capacity promises. The browser benchmark reports elapsed time, output bytes, and observed heap change. Heap changes fluctuate with garbage collection.

## Remaining limits

The API does not expose server-side search or export routes. Search/filter and exports are measured on browser data. No sustained production-like load or notification pathway was exercised. Phase 6 controls and formats outside the targeted document, settings, project CSV, and audit CSV tests remain unverified individually. Catalogue mapping and mandatory sync version migration remain documented exceptions.
