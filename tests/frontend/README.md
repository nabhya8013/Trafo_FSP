# Frontend tests

Run these files from the repository root. The CI workflow lists the enforced checks.

- `*_test.mjs` and `*.test.mjs` cover frontend contracts, security, sync and individual views.
- `*_browser_test.mjs`, `browser_sync_*.mjs` and `browser_routes_smoke.test.mjs` exercise Chromium. Install Playwright Core and set `PLAYWRIGHT_MODULE` and `CHROME_BIN` when needed. The route smoke test also accepts `CHROMIUM_PATH`.
- `phase5_*.test.mjs` are fast view-level checks. The separate `phase5_acceptance/` runner exercises real PostgreSQL browser workflows.
- Signed-in document and protection review assertions live in `phase6_browser_controls_test.mjs`. The former mock-only review test was removed after those checks were covered by the browser run.

Tests stay outside `js/` so they are not published with the application. See the root README for examples.
