# Security and delivery checklist

This file maps the application plan to verifiable repository checks. CI verifies
the application and source-controlled configuration. Infrastructure controls that
require a deployed host, DNS, certificate, firewall, WAF, or secret manager are
explicitly marked as deployment-owned and are not claimed as passing locally.

## Implemented and CI-tested

- Versioned FastAPI routes with Pydantic request validation and tenant scoping.
- Argon2 password hashes, expiring/revocable HttpOnly sessions, CSRF checks, and
  role checks on write endpoints.
- Request size limits, security response headers, login backoff, pagination,
  attachment size/type/hash validation, audit events, idempotent sync, and
  optimistic version conflicts.
- Migration smoke test, API integration smoke test, JavaScript syntax checks,
  frontend asset/secret/accessibility checks, and repository secret scan.
- `.env.example` contains placeholders only; real `.env` files are ignored.

## Accepted tooling risk

- The local-only presentation tooling keeps `pptxgenjs`, whose transitive
  `image-size` dependency has unresolved high-severity denial-of-service
  advisories in JXL, HEIF, and ICNS parsing. It is not part of the backend or
  deployed frontend. Only trusted local images may be supplied to the deck
  scripts until an upstream fix is available.

## Deployment-owned before production

- HTTPS certificate issuance/renewal, HTTP-to-HTTPS redirect, HSTS validation.
- CDN/WAF, public port scan, firewall default-deny rules, private database
  networking, non-root process/container verification, and OS/image patching.
- Managed secret storage, production backup/restore drills, retention policy,
  malware scanning for uploaded files, email delivery for password reset and
  verification, MFA provider, and incident/backup ownership assignments.

These items require the target hosting account and should be completed in the
staging deployment gate before production promotion.
