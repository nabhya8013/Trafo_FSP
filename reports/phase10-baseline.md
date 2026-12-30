# Phase 10 production baseline

Read-only verification on 2026-12-30 UTC. No deployment or production configuration changes were made.

## Evidence

| Surface | Observed |
| --- | --- |
| Render | `srv-dcmgbqvlk1mc738jffc0`, `transformer-fsp-api`, web service, not suspended, branch `main`, auto-deploy off, health check `/health/ready` |
| Render live deploy | `dep-dcqbdf2jnfac73ev0psg`, status `live`, finished 2026-12-30 07:47:00 UTC, commit `9b92a9302655f66c67b6af397cf860d1ae885b6b` |
| Cloudflare Pages | `trafo-frp`, production branch `main`, canonical and latest deployment `5dc5cd53-4507-4bc3-91a1-439f582a21ee`, deploy stage `success`, finished 2026-12-30 07:47:26 UTC |
| Pages commit | `9b92a9302655f66c67b6af397cf860d1ae885b6b`, same as Render and local HEAD |
| Public API liveness | `GET https://transformer-fsp-api.onrender.com/health/live` → 200, `{"status":"ok"}` |
| Public API readiness | `GET https://transformer-fsp-api.onrender.com/health/ready` → 200, `{"status":"ready","database":"ok"}` |
| Public frontend | `GET https://trafo-frp.pages.dev/` → 200, `text/html` |

The API responses included `Access-Control-Allow-Origin: https://trafo-frp.pages.dev` and `Access-Control-Allow-Credentials: true` for the supplied Pages origin, `Vary: Origin`, `CF-Cache-Status: DYNAMIC`, and `X-Render-Origin-Server: uvicorn`. Both exposed `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and `Permissions-Policy: camera=(), microphone=(), geolocation=()`.

The frontend returned a CSP allowing connections to the Render API, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, the same permissions policy, `Access-Control-Allow-Origin: *` and `Cache-Control: public, max-age=0, must-revalidate`. The full CSP is in the HTTP command output below.

Public `index.html` and `js/api.js` matched the corresponding Git blobs at the reported commit byte for byte. SHA-256 values

- `index.html` · `991fcf9e4413907a6bcac24ecce6297f593ef8a2fc232df0641efca536adf3bc`
- `js/api.js` · `f2ed75a7ac4e71c87a85506cbcd8591415becd5cf6a7b6b43f379cd33f3ae217`

## Commands and tool calls

Render connector calls

```javascript
await tools.mcp__render__get_service({serviceId:"srv-dcmgbqvlk1mc738jffc0"})
await tools.mcp__render__list_deploys({serviceId:"srv-dcmgbqvlk1mc738jffc0",limit:5})
```

The service returned `https://transformer-fsp-api.onrender.com` and `healthCheckPath: /health/ready`. The first deploy in the list was the live deploy above.

Cloudflare connector call

```javascript
await tools.mcp__cloudflare__execute({code:"async () => {const p=(await cloudflare.request({method:'GET',path:`/accounts/${accountId}/pages/projects/trafo-frp`})).result; const ds=(await cloudflare.request({method:'GET',path:`/accounts/${accountId}/pages/projects/trafo-frp/deployments`,query:{env:'production',per_page:5}})).result; const pick=d=>d&&({id:d.id,url:d.url,environment:d.environment,created_on:d.created_on,modified_on:d.modified_on,latest_stage:d.latest_stage,commit_hash:d.deployment_trigger?.metadata?.commit_hash,branch:d.deployment_trigger?.metadata?.branch,commit_message:d.deployment_trigger?.metadata?.commit_message}); return {project:{name:p.name,subdomain:p.subdomain,domains:p.domains,production_branch:p.production_branch,canonical_deployment:pick(p.canonical_deployment),latest_deployment:pick(p.latest_deployment)},production_deployments:ds.map(pick)} }"})
```

The connector used GET for the project and its production deployment list. The canonical deployment URL was `https://5dc5cd53.trafo-frp.pages.dev`.

PowerShell HTTP checks from `D:\Trafo_FSP_phase9`

```powershell
$urls = @('https://transformer-fsp-api.onrender.com/health/live','https://transformer-fsp-api.onrender.com/health/ready','https://trafo-frp.pages.dev/'); foreach ($url in $urls) { Write-Output "GET $url"; curl.exe -sS --max-time 90 -H 'Origin: https://trafo-frp.pages.dev' --dump-header - --output NUL $url | Where-Object { $_ -match '^(HTTP/|content-type:|content-security-policy:|strict-transport-security:|x-content-type-options:|x-frame-options:|referrer-policy:|permissions-policy:|access-control-allow-origin:|access-control-allow-credentials:|vary:|cache-control:|server:|cf-cache-status:|x-render-.*:|x-.*(commit|version|revision).*:)' } }; foreach ($path in @('/health/live','/health/ready')) { Write-Output "GET $path body and status"; curl.exe -sS --max-time 90 -w "`nHTTP %{http_code}`n" "https://transformer-fsp-api.onrender.com$path" }
```

Selected API header output included `HTTP/1.1 200 OK`, `Content-Type: application/json`, `access-control-allow-origin: https://trafo-frp.pages.dev`, `access-control-allow-credentials: true` and the security headers above. Frontend header output included `HTTP/1.1 200 OK`, `Content-Type: text/html; charset=utf-8` and

```text
content-security-policy: default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' https://fonts.googleapis.com; style-src-attr 'none'; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' https://transformer-fsp-api.onrender.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'
```

Public file comparison from `D:\Trafo_FSP_phase9`

```powershell
@'
import hashlib, subprocess
commit = '9b92a9302655f66c67b6af397cf860d1ae885b6b'
for path, url in [('index.html', 'https://trafo-frp.pages.dev/'), ('js/api.js', 'https://trafo-frp.pages.dev/js/api.js')]:
    deployed = subprocess.check_output(['curl.exe', '-fsS', '--max-time', '90', url])
    source = subprocess.check_output(['git', 'show', f'{commit}:{path}'])
    digest = lambda b: hashlib.sha256(b).hexdigest()
    print(f'{path}: deployed={digest(deployed)} source={digest(source)} match={deployed == source}')
'@ | python -
```

Both comparisons printed `match=True`. Local `git rev-parse HEAD` returned the commit above.

## Unknowns and limits

- The public responses did not expose a commit or revision header. Render's commit is supported by live deployment metadata. The running API binary was not independently attested.
- Readiness reports the database check as OK at request time. Database contents, migrations, backups and ongoing availability were not inspected.
- Only two frontend files were compared. Authentication, authenticated workflows, browser execution and sustained performance were not tested.
- Results are a point-in-time observation. No secrets, cookies, environment values or credentials are included.
