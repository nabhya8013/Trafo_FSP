# Transformer FSP backend

The backend is a FastAPI service backed by PostgreSQL. It owns authentication,
tenant scope, permissions, accepted record versions, audit history, sync
idempotency, and private attachment metadata. The existing PWA can continue to
work offline and use the API for push/pull when server mode is enabled.


## Architecture

```mermaid
flowchart LR
    PWA[Static PWA\nIndexedDB + offline outbox]
    API[FastAPI\n/api/v1]
    DB[(PostgreSQL\ntransformer_fsp)]
    FILES[(Private attachment\nfilesystem / object storage adapter)]
    PWA <-->|HTTPS login, push, pull| API
    API --> DB
    API --> FILES
    API --> AUDIT[Audit events\nand change log]
```

## Local setup

PostgreSQL must be running locally. The configured development database is
`transformer_fsp` on `127.0.0.1:5432`.

```powershell
cd D:\Trafo_FSP\backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
# Edit .env and set DATABASE_URL with the local PostgreSQL password.
python -m app.seed
alembic upgrade head
uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload
```

Useful URLs:

- API: `http://127.0.0.1:8001`
- OpenAPI UI: `http://127.0.0.1:8001/docs`
- Liveness: `http://127.0.0.1:8001/health/live`
- Readiness: `http://127.0.0.1:8001/health/ready`

The local seed creates `admin@transformer-fsp.local` with the password supplied
in `ADMIN_PASSWORD`. The variable is mandatory; no fallback administrator
password is used.

### Presentation tooling security note

The optional local deck-generation scripts under `scripts/` retain the
`pptxgenjs` dependency. Its transitive `image-size` dependency currently has
known high-severity denial-of-service advisories in its JXL, HEIF, and ICNS
parsers, with no clean non-breaking upstream fix available. This dependency is
not used by the FastAPI backend or deployed frontend. Treat all images supplied
to the deck scripts as trusted local inputs, do not run them on untrusted or
internet-uploaded files, and review `npm audit` before using the tooling in CI.

## Authentication and authorization

```mermaid
sequenceDiagram
    participant Browser
    participant API
    participant PostgreSQL
    Browser->>API: POST /api/v1/auth/login
    API->>PostgreSQL: Verify Argon2 password hash
    PostgreSQL-->>API: User + tenant membership + role
    API-->>Browser: HttpOnly session cookie + CSRF token
    Browser->>API: Mutating request + X-CSRF-Token
    API->>PostgreSQL: Validate session, tenant scope, and role
    API-->>Browser: Accepted result or structured error
```

Mutating requests require the CSRF token returned by login. Sessions are stored
server-side and can expire or be revoked. Password hashes are never returned by
the API.

## Offline synchronization

```mermaid
sequenceDiagram
    participant PWA
    participant Outbox as IndexedDB outbox
    participant API
    participant DB as PostgreSQL
    PWA->>Outbox: Save local record + full operation
    Note over Outbox: operation_id, device_id, entity_id, base_version
    PWA->>API: POST /api/v1/sync/push
    API->>DB: Check idempotency key
    alt First submission
        API->>DB: Check scope and base_version
        API->>DB: Write row, change_log, audit_event
        API-->>PWA: accepted + server_version
    else Replay
        API-->>PWA: Original result
    end
    PWA->>API: GET /api/v1/sync/pull?cursor=...
    API-->>PWA: Ordered changes + next_cursor
```

Stale versions return `409` with the current authorized row. The server decides
the accepted version; client timestamps never win conflicts.

### Files inside records

Photos, signatures and documents are held in the browser as `data:` URLs. Before
a record is pushed, each one is replaced by the marker
`tfsp-attachment:sha256:<hash>`; the file itself is then uploaded to
`/api/v1/attachments` for that record. Other devices list and download the files
and restore the markers. Files are limited to `MAX_ATTACHMENT_BYTES` (25 MiB by default)
and to PDF, JPEG, PNG, WebP, plain text, DOCX and XLSX. Names, extensions, declared
types, content signatures, lengths and SHA-256 hashes are checked on the server.
Office packages with external relationships, embedded objects or macros are rejected.
Deletion is restricted to unreferenced files and recorded in the audit log.
Production uploads require a private ClamAV daemon configured through `CLAMD_HOST`
and `CLAMD_PORT`. Uploads fail closed if scanning is unavailable. Configure the
daemon's stream limit to accommodate `MAX_ATTACHMENT_BYTES`. Development skips
scanning when no host is configured.

File contents are stored on disk under `UPLOAD_DIR`; PostgreSQL holds only their
metadata. **Production needs a persistent disk there** (on Render, attach a disk
and set `UPLOAD_DIR` to a folder on its mount path) and the disk must be part of
the backup plan. The default container disk is erased on every redeploy or
restart. If that happens the API reports the affected files as unavailable, and
they return only when a device that still holds them syncs that record again.

## Core data model

```mermaid
erDiagram
    TENANTS ||--o{ USERS : contains
    TENANTS ||--o{ TENANT_MEMBERSHIPS : scopes
    USERS ||--o{ TENANT_MEMBERSHIPS : belongs_to
    TENANTS ||--o{ SESSIONS : owns
    TENANTS ||--o{ PROJECTS : owns
    PROJECTS ||--o{ TRANSFORMERS : contains
    TENANTS ||--o{ COMMISSIONING_RECORDS : owns
    TENANTS ||--o{ SYNC_OPERATIONS : deduplicates
    TENANTS ||--o{ CHANGE_LOG : records
    TENANTS ||--o{ AUDIT_EVENTS : records
    TENANTS ||--o{ ATTACHMENTS : owns
```

## API groups

| Group | Routes | Purpose |
|---|---|---|
| Auth | `/api/v1/auth/login`, `/me`, `/logout` | Server sessions and identity |
| Projects | `/api/v1/projects` | Tenant-scoped project list/create/update |
| Transformers | `/api/v1/transformers` | Tenant-scoped asset list/create/update |
| Records | `/api/v1/records/{record_type}` | Registered commissioning and safety records |
| Sync | `/api/v1/sync/push`, `/pull` | Offline outbox submission and ordered change feed |
| Attachments | `/api/v1/attachments/*` | Private file initialization, upload, listing, and download |
| Health | `/health/live`, `/health/ready` | Process and database checks |

## Verification

```powershell
python -m compileall -q app
python smoke_test.py
alembic upgrade head
```

The smoke test exercises login, CSRF, project creation, sync acceptance,
idempotent replay, and change-feed retrieval. Production CI should run the same
tests against a disposable PostgreSQL database rather than using SQLite as the
only database.
