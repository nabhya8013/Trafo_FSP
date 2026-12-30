# Phase 9 local PostgreSQL integration

## Restricted-owner rerun after harness fix

**PASS** — Fresh PostgreSQL 19.0 disposable cluster, restricted owner without SUPERUSER or BYPASSRLS. Migration, API smoke and tenant RLS all exited 0.

`backend/smoke_test.py` now sets `app.tenant_id` transaction-locally before the direct record read on PostgreSQL. The session context manager closes the transaction even if the assertion fails. SQLite retains its existing behavior.

| Command | Result |
|---|---|
| `python -m alembic upgrade head` / `python -m alembic current` | Exit 0, `0009_mfa_reauth (head)` |
| `python smoke_test.py` | Exit 0, `API smoke: PASS` |
| `python rls_test.py` | Exit 0, `PostgreSQL tenant RLS: PASS` |

Catalog inspection confirmed `tfsp_phase9_owner` has `rolsuper=false`, `rolbypassrls=false`. All seven tenant tables had RLS enabled and forced, with one policy each. The disposable database `tfsp_phase9_disposable` contained the following rows at inspection.

| Table | Rows |
|---|---:|
| alembic_version | 1 |
| attachments | 1 |
| audit_events | 22 |
| auth_tokens | 2 |
| change_log | 10 |
| commissioning_records | 1 |
| projects | 5 |
| rate_limits | 3 |
| sessions | 10 |
| sync_operations | 11 |
| tenant_memberships | 5 |
| tenants | 2 |
| transformers | 5 |
| users | 5 |

### Exact rerun commands

Each block ran in a separate PowerShell invocation. The cluster was bound to `127.0.0.1:62102`; the data directory was verified before creating the role and database. Uploads were confined to the temporary root. No production connection was used.
```powershell
$root=Join-Path ([IO.Path]::GetTempPath()) ('tfsp_phase9_'+[guid]::NewGuid().ToString('N')); New-Item -ItemType Directory -Path $root | Out-Null; Write-Output $root
```
```powershell
$ErrorActionPreference='Stop'
$root='C:\Users\nabhy\AppData\Local\Temp\tfsp_phase9_4f03d5fff9a448f28bd94406ef48cbc4'
$data=Join-Path $root 'data'
initdb -D $data -U postgres -A trust -E UTF8 --no-locale
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
$listener.Start(); $port=$listener.LocalEndpoint.Port; $listener.Stop()
Write-Output "PORT=$port"
pg_ctl -D $data -l (Join-Path $root 'postgres.log') -o "-h 127.0.0.1 -p $port" -w start
exit $LASTEXITCODE
```
```powershell
$ErrorActionPreference='Stop'
$root='C:\Users\nabhy\AppData\Local\Temp\tfsp_phase9_4f03d5fff9a448f28bd94406ef48cbc4'
$actual = & psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 62102 -U postgres -d postgres -At -c "SHOW data_directory"
if ($LASTEXITCODE -ne 0 -or [IO.Path]::GetFullPath($actual.Replace('/','\')) -ne [IO.Path]::GetFullPath((Join-Path $root 'data'))) { throw "Cluster identity mismatch: $actual" }
Write-Output "Verified data_directory: $actual"
psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 62102 -U postgres -d postgres -c "CREATE ROLE tfsp_phase9_owner LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 62102 -U postgres -d postgres -c "CREATE DATABASE tfsp_phase9_disposable OWNER tfsp_phase9_owner"
exit $LASTEXITCODE
```
```powershell
$ErrorActionPreference='Stop'
$root='C:\Users\nabhy\AppData\Local\Temp\tfsp_phase9_4f03d5fff9a448f28bd94406ef48cbc4'
$env:DATABASE_URL='postgresql+psycopg://tfsp_phase9_owner@127.0.0.1:62102/tfsp_phase9_disposable'
$env:SMOKE_DATABASE_URL=$env:DATABASE_URL
$env:UPLOAD_DIR=Join-Path $root 'attachments'
$env:APP_ENV='development'
$env:SMTP_HOST=''
$env:CLAMD_HOST=''
$env:PYTHONDONTWRITEBYTECODE='1'
Set-Location D:\Trafo_FSP_phase9\backend
python -m alembic upgrade head
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
python -m alembic current
exit $LASTEXITCODE
```
```powershell
$ErrorActionPreference='Stop'
$root='C:\Users\nabhy\AppData\Local\Temp\tfsp_phase9_4f03d5fff9a448f28bd94406ef48cbc4'
$env:DATABASE_URL='postgresql+psycopg://tfsp_phase9_owner@127.0.0.1:62102/tfsp_phase9_disposable'
$env:SMOKE_DATABASE_URL=$env:DATABASE_URL
$env:UPLOAD_DIR=Join-Path $root 'attachments'
$env:APP_ENV='development'
$env:SMTP_HOST=''
$env:CLAMD_HOST=''
$env:PYTHONDONTWRITEBYTECODE='1'
Set-Location D:\Trafo_FSP_phase9\backend
python smoke_test.py
exit $LASTEXITCODE
```
```powershell
$ErrorActionPreference='Stop'
$root='C:\Users\nabhy\AppData\Local\Temp\tfsp_phase9_4f03d5fff9a448f28bd94406ef48cbc4'
$env:DATABASE_URL='postgresql+psycopg://tfsp_phase9_owner@127.0.0.1:62102/tfsp_phase9_disposable'
$env:SMOKE_DATABASE_URL=$env:DATABASE_URL
$env:UPLOAD_DIR=Join-Path $root 'attachments'
$env:APP_ENV='development'
$env:SMTP_HOST=''
$env:CLAMD_HOST=''
$env:PYTHONDONTWRITEBYTECODE='1'
Set-Location D:\Trafo_FSP_phase9\backend
python rls_test.py
exit $LASTEXITCODE
```
```powershell
$ErrorActionPreference='Stop'
$sql = @'
SELECT current_database() AS db, current_user;
SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname IN ('postgres','tfsp_phase9_owner') OR rolname LIKE 'tfsp_rls_probe_%' ORDER BY rolname;
SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity, count(p.polname) AS policies
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
LEFT JOIN pg_policy p ON p.polrelid=c.oid
WHERE n.nspname='public' AND c.relname IN ('projects','transformers','commissioning_records','sync_operations','change_log','audit_events','attachments')
GROUP BY c.relname,c.relrowsecurity,c.relforcerowsecurity ORDER BY c.relname;
SELECT format('SELECT %L AS table_name, count(*) AS rows FROM public.%I;', tablename, tablename)
FROM pg_tables WHERE schemaname='public' ORDER BY tablename
\gexec
'@
foreach ($db in @('tfsp_phase9_disposable')) {
    Write-Output "=== $db ==="
    $sql | psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 62102 -U postgres -d $db
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
exit 0
```

### Rerun cleanup
```powershell
$ErrorActionPreference='Stop'
$root='C:\Users\nabhy\AppData\Local\Temp\tfsp_phase9_4f03d5fff9a448f28bd94406ef48cbc4'
$data=Join-Path $root 'data'
pg_ctl -D $data -m fast -w stop
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
pg_ctl -D $data status
if ($LASTEXITCODE -ne 3) { throw "Expected stopped server, got $LASTEXITCODE" }
exit 0
```
```powershell
$ErrorActionPreference='Stop'
$root='C:\Users\nabhy\AppData\Local\Temp\tfsp_phase9_4f03d5fff9a448f28bd94406ef48cbc4'
$resolved=(Resolve-Path -LiteralPath $root).Path
$parent=(Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path.TrimEnd('\')
if ((Split-Path $resolved -Parent) -ne $parent -or (Split-Path $resolved -Leaf) -ne 'tfsp_phase9_4f03d5fff9a448f28bd94406ef48cbc4' -or ((Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe cleanup target' }
Write-Output "Verified cleanup target: $resolved"
[IO.Directory]::Delete($resolved, $true)
Write-Output "Directory exists after cleanup: $([IO.Directory]::Exists($resolved))"
```
Server stopped; status reported no server running. The verified temporary directory no longer exists (`False`), removing the database, role, uploads and logs.

---

## Previous run before the harness fix


**Result** — CI-style migration, API smoke and RLS passed. Restricted-owner migration and RLS passed; restricted-owner API smoke failed at `backend/smoke_test.py:306`.

## Scope and environment

- Repository `D:\Trafo_FSP_phase9`, commit `9b92a9302655f66c67b6af397cf860d1ae885b6b`.
- PostgreSQL 19.0 on Windows, Python 3.12.10, SQLAlchemy 2.0.36, psycopg 3.3.10, Alembic 1.20.1. CI specifies PostgreSQL 16.
- Fresh local cluster on `127.0.0.1:56171`, with temporary trust authentication. The data directory was verified before creating roles or databases. No production connection was used.
- Two disposable databases were created in that cluster. The restricted owner had neither superuser nor BYPASSRLS privileges. The second run used the cluster superuser to match the CI service's default privilege model.
- Uploads were redirected into the disposable directory. No application or test code was edited.

## Results

| Check | Restricted owner | CI-style superuser |
|---|---|---|
| `alembic upgrade head` / `alembic current` | PASS, exit 0, `0009_mfa_reauth (head)` | PASS, exit 0, same head |
| `python smoke_test.py` | FAIL, exit 1 | PASS, exit 0, `API smoke: PASS` |
| `python rls_test.py` | PASS, exit 0 | PASS, exit 0 |

Both RLS runs printed `PostgreSQL tenant RLS: PASS`. Catalog inspection confirmed RLS enabled and forced, with one policy each, on `attachments`, `audit_events`, `change_log`, `commissioning_records`, `projects`, `sync_operations` and `transformers`. The RLS test checks project visibility with and without tenant context. In the superuser run it uses a temporary non-bypass role inside a rolled-back transaction. No probe role remained in the catalog.

The restricted smoke run reached the direct `db.get(Record, ...)` assertion without setting `app.tenant_id`; it returned `None` and raised `AttributeError: 'NoneType' object has no attribute 'payload'`. The restricted-owner RLS check subsequently passed. The CI-style run completed all smoke assertions. This is a test-harness compatibility issue observed with a non-bypass owner; the remaining restricted smoke assertions were not reached.

## Created entities

Cluster role `tfsp_phase9_owner` (LOGIN, NOSUPERUSER, NOBYPASSRLS, NOCREATEDB, NOCREATEROLE); databases `tfsp_phase9_disposable` and `tfsp_phase9_ci_disposable`. The superuser RLS run also created a `tfsp_rls_probe_*` role and grants inside a transaction that rolled back. Counts below are stored rows at inspection time, including any soft-deleted rows, and include migration bookkeeping.

| Table | Restricted | CI-style |
|---|---:|---:|
| alembic_version | 1 | 1 |
| attachments | 1 | 1 |
| audit_events | 21 | 22 |
| auth_tokens | 1 | 2 |
| change_log | 10 | 10 |
| commissioning_records | 1 | 1 |
| projects | 5 | 5 |
| rate_limits | 2 | 3 |
| sessions | 9 | 10 |
| sync_operations | 11 | 11 |
| tenant_memberships | 5 | 5 |
| tenants | 2 | 2 |
| transformers | 5 | 5 |
| users | 5 | 5 |

## Exact commands

PowerShell commands below use the observed temporary path and port. Each block ran in a separate shell invocation unless noted.

### Create temporary directory and start cluster
```powershell
$root=Join-Path ([IO.Path]::GetTempPath()) ('tfsp_phase9_'+[guid]::NewGuid().ToString('N')); New-Item -ItemType Directory -Path $root | Out-Null; Write-Output $root
```
```powershell
$ErrorActionPreference='Stop'
$root='C:\Users\nabhy\AppData\Local\Temp\tfsp_phase9_d57fddbaa12543138fcbaaa76990ae88'
$data=Join-Path $root 'data'
initdb -D $data -U postgres -A trust -E UTF8 --no-locale
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
$listener.Start(); $port=$listener.LocalEndpoint.Port; $listener.Stop()
Write-Output "PORT=$port"
pg_ctl -D $data -l (Join-Path $root 'postgres.log') -o "-h 127.0.0.1 -p $port" -w start
exit $LASTEXITCODE
```
Result: `initdb` and `pg_ctl start` exit 0; server started on port 56171.
```powershell
$ErrorActionPreference='Stop'
$root='C:\Users\nabhy\AppData\Local\Temp\tfsp_phase9_d57fddbaa12543138fcbaaa76990ae88'
$actual = & psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 56171 -U postgres -d postgres -At -c "SHOW data_directory"
if ($LASTEXITCODE -ne 0 -or [IO.Path]::GetFullPath($actual.Replace('/','\')) -ne [IO.Path]::GetFullPath((Join-Path $root 'data'))) { throw "Cluster identity mismatch: $actual" }
Write-Output "Verified data_directory: $actual"
psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 56171 -U postgres -d postgres -c "CREATE ROLE tfsp_phase9_owner LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 56171 -U postgres -d postgres -c "CREATE DATABASE tfsp_phase9_disposable OWNER tfsp_phase9_owner"
exit $LASTEXITCODE
```
Result: verified `data_directory`; `CREATE ROLE` and `CREATE DATABASE` succeeded.

### Restricted-owner checks
Each of the following invocations used the same environment setup. Migration, smoke and RLS were run separately.
```powershell
$ErrorActionPreference='Stop'
$root='C:\Users\nabhy\AppData\Local\Temp\tfsp_phase9_d57fddbaa12543138fcbaaa76990ae88'
$env:DATABASE_URL='postgresql+psycopg://tfsp_phase9_owner@127.0.0.1:56171/tfsp_phase9_disposable'
$env:SMOKE_DATABASE_URL=$env:DATABASE_URL
$env:UPLOAD_DIR=Join-Path $root 'attachments'
$env:APP_ENV='development'
$env:SMTP_HOST=''
$env:CLAMD_HOST=''
$env:PYTHONDONTWRITEBYTECODE='1'
Set-Location D:\Trafo_FSP_phase9\backend
python -m alembic upgrade head
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
python -m alembic current
exit $LASTEXITCODE
```
```powershell
$ErrorActionPreference='Stop'
$root='C:\Users\nabhy\AppData\Local\Temp\tfsp_phase9_d57fddbaa12543138fcbaaa76990ae88'
$env:DATABASE_URL='postgresql+psycopg://tfsp_phase9_owner@127.0.0.1:56171/tfsp_phase9_disposable'
$env:SMOKE_DATABASE_URL=$env:DATABASE_URL
$env:UPLOAD_DIR=Join-Path $root 'attachments'
$env:APP_ENV='development'
$env:SMTP_HOST=''
$env:CLAMD_HOST=''
$env:PYTHONDONTWRITEBYTECODE='1'
Set-Location D:\Trafo_FSP_phase9\backend
python smoke_test.py
exit $LASTEXITCODE
```
```powershell
$ErrorActionPreference='Stop'
$root='C:\Users\nabhy\AppData\Local\Temp\tfsp_phase9_d57fddbaa12543138fcbaaa76990ae88'
$env:DATABASE_URL='postgresql+psycopg://tfsp_phase9_owner@127.0.0.1:56171/tfsp_phase9_disposable'
$env:SMOKE_DATABASE_URL=$env:DATABASE_URL
$env:UPLOAD_DIR=Join-Path $root 'attachments'
$env:APP_ENV='development'
$env:SMTP_HOST=''
$env:CLAMD_HOST=''
$env:PYTHONDONTWRITEBYTECODE='1'
Set-Location D:\Trafo_FSP_phase9\backend
python rls_test.py
exit $LASTEXITCODE
```

### CI-style checks
```powershell
$ErrorActionPreference='Stop'
psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 56171 -U postgres -d postgres -c "CREATE DATABASE tfsp_phase9_ci_disposable OWNER postgres"
exit $LASTEXITCODE
```
```powershell
$ErrorActionPreference='Stop'
$root='C:\Users\nabhy\AppData\Local\Temp\tfsp_phase9_d57fddbaa12543138fcbaaa76990ae88'
$env:DATABASE_URL='postgresql+psycopg://postgres@127.0.0.1:56171/tfsp_phase9_ci_disposable'
$env:SMOKE_DATABASE_URL=$env:DATABASE_URL
$env:UPLOAD_DIR=Join-Path $root 'ci-attachments'
$env:APP_ENV='development'
$env:SMTP_HOST=''
$env:CLAMD_HOST=''
$env:PYTHONDONTWRITEBYTECODE='1'
Set-Location D:\Trafo_FSP_phase9\backend
python -m alembic upgrade head
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
python -m alembic current
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
python smoke_test.py
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
python rls_test.py
exit $LASTEXITCODE
```
Result: database creation and all four commands succeeded.

### Catalog and row counts
```powershell
$ErrorActionPreference='Stop'
$sql = @'
SELECT current_database() AS db, current_user;
SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname IN ('postgres','tfsp_phase9_owner') OR rolname LIKE 'tfsp_rls_probe_%' ORDER BY rolname;
SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity, count(p.polname) AS policies
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
LEFT JOIN pg_policy p ON p.polrelid=c.oid
WHERE n.nspname='public' AND c.relname IN ('projects','transformers','commissioning_records','sync_operations','change_log','audit_events','attachments')
GROUP BY c.relname,c.relrowsecurity,c.relforcerowsecurity ORDER BY c.relname;
SELECT format('SELECT %L AS table_name, count(*) AS rows FROM public.%I;', tablename, tablename)
FROM pg_tables WHERE schemaname='public' ORDER BY tablename
\gexec
'@
foreach ($db in @('tfsp_phase9_disposable','tfsp_phase9_ci_disposable')) {
    Write-Output "=== $db ==="
    $sql | psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 56171 -U postgres -d $db
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
exit 0
```
Result: exit 0; policy flags, role privileges and counts are recorded above.

### Cleanup
```powershell
$ErrorActionPreference='Stop'
$root='C:\Users\nabhy\AppData\Local\Temp\tfsp_phase9_d57fddbaa12543138fcbaaa76990ae88'
$data=Join-Path $root 'data'
pg_ctl -D $data -m fast -w stop
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
pg_ctl -D $data status
if ($LASTEXITCODE -ne 3) { throw "Expected stopped server, got $LASTEXITCODE" }
exit 0
```
Result: server stopped; `pg_ctl status` reported no server running (exit 3, as expected).
```powershell
$ErrorActionPreference='Stop'
$root='C:\Users\nabhy\AppData\Local\Temp\tfsp_phase9_d57fddbaa12543138fcbaaa76990ae88'
$resolved=(Resolve-Path -LiteralPath $root).Path
$parent=(Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path.TrimEnd('\')
if ((Split-Path $resolved -Parent) -ne $parent -or (Split-Path $resolved -Leaf) -ne 'tfsp_phase9_d57fddbaa12543138fcbaaa76990ae88' -or ((Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe cleanup target' }
Write-Output "Verified cleanup target: $resolved"
[IO.Directory]::Delete($resolved, $true)
Write-Output "Directory exists after cleanup: $([IO.Directory]::Exists($resolved))"
```
Result: verified the exact temporary directory and removed it; directory exists after cleanup: `False`. Both databases, the role, uploaded files and server logs were removed with the cluster.

## Limits

Only the requested migration, smoke and RLS checks were run. No production environment, full CI suite, PostgreSQL 16 instance, or application fixes were tested.
