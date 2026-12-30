# Phase 9 risk register

| Risk | Evidence | Impact and action |
|---|---|---|
| System of record readiness | `requirements/coverage-phase9.xlsx` and `reports/phase9-gaps.md` | Not safe to designate as system of record. Close every applicable section criterion with linked evidence. |
| Offline overwrite | `requirements/exceptions.md`, `backend/app/main.py` optional base version checks | Enforce versions with a migration and conflict recovery for legacy queues. |
| Field validation gaps | `reports/phase9-validation-matrix.csv`, `backend/app/record_schemas.py` | Map source rules to actual payload keys and test boundaries before claiming acceptance. |
| Production attachment scanning | `reports/phase9-attachments.md` | Verify private scanner configuration and fail closed behavior in production. |
| Recovery and operational capacity | `reports/phase9-performance.md` | Local load is not production capacity. Verify backups, restore and sustained workload. |
| Live user identity and workflow | `reports/phase10-baseline.md` | Verify fresh login and read-only retrieval with an authorized account. |
