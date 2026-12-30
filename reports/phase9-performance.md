# Phase 9 performance evidence

## Result

PASS for the bounded local API load harness and Chromium export benchmark on base commit `9b92a93`. Measurements are from a fresh loopback PostgreSQL 19 cluster and a local API process on Windows. Each API run created and dropped its own database and used temporary upload storage.

## Commands

Set `PHASE8_ADMIN_URL` to the local PostgreSQL maintenance database, then run from the repository root.

```powershell
python scripts/phase8_load.py --workers 1 --iterations 20 --seconds 60 --output "$env:TEMP\tfsp-phase9-api-1.json"
python scripts/phase8_load.py --workers 4 --iterations 20 --seconds 60 --output "$env:TEMP\tfsp-phase9-api-4.json"
python scripts/phase8_load.py --workers 8 --iterations 20 --seconds 60 --output "$env:TEMP\tfsp-phase9-api-8.json"
node phase8_export_load.test.mjs
```

## API measurements

| Workers | HTTP samples | Elapsed s | Requests/s | Peak API RSS MiB | Unexpected errors | Expected version conflicts | Deadlocks |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 409 | 7.12 | 56.14 | 97.6 | 0 | 0 | 0 |
| 4 | 1,611 | 9.27 | 172.89 | 100.0 | 0 | 1 | 0 |
| 8 | 3,211 | 31.31 | 102.26 | 102.0 | 0 | 1 | 0 |

HTTP samples include setup requests and exclude local filtering. Throughput and elapsed time are as reported by the harness. All runs exited 0 with no stop reason or threshold failures. Runs used 64 KiB uploads and one operation per sync batch.

| Endpoint / operation | 1 worker p95 ms | 4 workers p95 ms | 8 workers p95 ms |
| --- | ---: | ---: | ---: |
| Projects list | 16.32 | 20.91 | 108.40 |
| Large record list | 26.49 | 29.70 | 164.57 |
| Record update | 24.62 | 29.78 | 140.76 |
| Sync push | 27.56 | 35.98 | 177.42 |
| Attachment upload | 26.85 | 43.42 | 160.32 |

The harness applies provisional p95 limits of 500 ms for reads, 1,000 ms for writes/sync and 2,000 ms for attachment upload/download. No limit was exceeded.

## Browser export measurements

| Synthetic rows | Filter ms | CSV ms | JSON ms | Defect CSV ms |
| ---: | ---: | ---: | ---: | ---: |
| 1,000 | 0.6 | 1.7 | 1.7 | 11.7 |
| 5,000 | 0.8 | 4.1 | 4.6 | 4.3 |

Both sizes passed selection and output checks. The browser test reports elapsed time, output bytes and heap deltas without enforcing a latency budget. Heap deltas can be negative due to garbage collection.

## Limits

This is a short, single-host synthetic run. The lower throughput at eight workers warrants investigation before extrapolating capacity. Search/filter and export are measured in the browser, and the results do not establish sustained production throughput, network latency or a production SLA.
