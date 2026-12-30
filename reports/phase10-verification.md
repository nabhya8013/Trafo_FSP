# Phase 10 live verification

## Deployment evidence

The gated [main workflow](https://github.com/nabhya8013/Trafo_FSP/actions/runs/52737738010) passed its test and deployment jobs for `757fff675d5b6b5907de09bf4f91b2ec1039b965`.

| Target | Result |
|---|---|
| Render backend | Live, deploy `dep-dcqenlf40ujc73apa8vg`, commit `757fff675d5b6b5907de09bf4f91b2ec1039b965` |
| Cloudflare Pages frontend | Success, deployment `4fea86ce-d4df-4563-b186-da191884b7df`, commit `757fff675d5b6b5907de09bf4f91b2ec1039b965` |
| API liveness | 200, status ok |
| API readiness | 200, status ready, database ok |
| Frontend | 200, CSP permits the Render API and denies framing |
| API CSP | default-src none, frame-ancestors none |
| Fresh Chromium context | Normal login succeeded, dashboard opened, one project loaded, sync pull 200, zero page errors |

## Commands

```powershell
Invoke-WebRequest https://transformer-fsp-api.onrender.com/health/live
Invoke-WebRequest https://transformer-fsp-api.onrender.com/health/ready
Invoke-WebRequest https://trafo-frp.pages.dev/
```

The response headers were inspected for Content-Security-Policy. Render and Cloudflare deployment records were read through their connected APIs.

The browser command used a temporary Playwright installation and the supplied account. The password was passed through standard input and is omitted here.

```powershell
$env:PLAYWRIGHT_MODULE = Join-Path $env:TEMP 'tfsp-phase6-tools/node_modules/playwright-core'
$env:TFSP_LOGIN_EMAIL = '<authorized account email>'
# Supply the password on standard input
node scripts/phase10_live_verify.cjs
```

## Limits

No live write, approval or notification was tested. Login creates a normal authentication session. Live tenant isolation and migration revision were not independently queried from the production database. The local PostgreSQL migration head was `0009_mfa_reauth`; restricted-role smoke and RLS passed as recorded in `phase9-postgres.md`.

The new commit containing this report will trigger another deployment. Its commit hashes must be checked independently after release. The system remains unsafe for system of record use while the coverage and risk findings in Phase 9 remain open.
