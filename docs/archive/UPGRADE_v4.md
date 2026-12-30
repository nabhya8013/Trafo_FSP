# Transformer FSP — v4 Upgrade

**Date:** 2026-07-04
**Scope:** System-wide performance (lazy loading), storage scalability (IndexedDB failover), cache-safe upgrades (asset versioning), XSS hardening.
**Builds on:** v3 (PBKDF2 auth, debounced storage, undo/recycle-bin/snapshots — see `UPGRADE_v3.md`).
**Compatibility:** Fully backward-compatible. Existing databases, sessions and all routes work unchanged; no migration steps for users.

---

## 1. What changed at a glance

| Area | v3 (before) | v4 (after) |
|---|---|---|
| Boot | All ~85 view scripts (~2 MB JS) parsed before first paint | Core only (~10 scripts); views load **per-route on demand**, rest preloads in background after first paint |
| Storage capacity | localStorage only (~5–10 MB hard ceiling) | **Automatic failover to IndexedDB** on quota error or when the DB crosses ~4.5 MB — transparent, no data loss, no user action |
| Upgrade propagation | Stale-cache loops possible (HTTP cache ↔ SW cache could pin old files for days) | **Versioned assets (`?v=N`)** + SW precache with `cache:'reload'` + query-insensitive cache matching — new releases propagate deterministically |
| Factory reset / import | localStorage-only (would silently fail or resurrect data on the IDB backend) | Backend-aware: `DB._wipe()` clears both engines; imports/restores await backend commit before reloading |
| XSS surface | All interpolation unescaped | Shared `esc()` helper in `utils.js`; shell chrome hardened (breadcrumb labels, user chip name) |
| Version badge | v3 | v4 |

Originals of every modified file are preserved in `_backup_v3_original/` (and v2 originals remain in `_backup_v2_original/`).

---

## 2. Lazy view loading (`js/lazyload.js` — new, `js/router.js`, `index.html`)

- `index.html` now loads only the core: `db.js`, `auth.js`, `router.js`, `utils.js`, `lazyload.js`, three infrastructure views the shell itself needs (`sync.js`, `notifications.js`, `search.js`), and `app.js`.
- On navigation, `Router.dispatch` asks `LazyViews.missingForHandler(handler)` which view modules the route handler references (static scan of the handler source for `View*` globals), loads them **plus their transitive render-time dependencies**, then renders. A loading skeleton shows while fetching.
- The dependency map was extracted statically from the codebase (e.g. `workorders ↔ commissioning ↔ testrecords`, `settings ↔ reports`); cycles are handled.
- ~1.2 s after first paint, `LazyViews.preloadAll()` fetches the remaining modules in background chunks of 8, so cross-view calls and full offline behaviour match the old eager-load world within a couple of seconds — without blocking boot.
- Because top-level `const` in classic scripts does not create `window` properties, "loaded" state is tracked in the loader, not probed via `window[name]`.

## 3. IndexedDB storage failover (`js/db.js`)

- New backends: `'ls'` (localStorage, default) and `'idb'` (IndexedDB database `tfsp_primary`, key-value store — separate from the `tfsp_backups` snapshot DB).
- **Trigger:** a localStorage write that throws (quota), or a serialized store larger than 4.5 MB. The blob is written to IndexedDB, the marker `tfsp_v2_backend=idb` is set, and the localStorage copy is removed **only after the IDB write commits**.
- **Boot:** `DB.ready()` resolves once the store is loaded from the active backend. `app.js` bootstrap awaits it before the first render (localStorage backend resolves synchronously — no boot cost).
- IDB writes are serialized through a promise chain; the debounced-write/flush-on-hide behaviour from v3 is unchanged.
- New API: `DB.ready()`, `DB.backend()`, `DB._wipe()` (factory reset across both backends). `DB.flush()` and `DB._setRaw()` now return promises so import/restore paths can await the commit before `location.reload()`.
- Backend-aware fixes rolled into dependent views:
  - `settings.js` — storage panel, JSON export, JSON merge-import and seed-reset now go through the `DB` facade instead of raw localStorage (on the IDB backend the old code would have read empty data and lost imports).
  - `adminpanel.js` — factory reset uses `DB._wipe()`; backup import awaits the commit.
  - `datatools.js` — database import awaits the commit before reloading.

## 4. Cache-safe upgrades (`index.html`, `sw.js`, `js/lazyload.js`)

Found and fixed during verification: the old cache-first SW combined with the browser's heuristic HTTP cache could pin stale JS across releases (the SW re-precached *from the HTTP cache*).

- All local scripts now carry a version query (`js/db.js?v=4`); the lazy loader stamps the same version on injected view scripts. Bump `?v=` and `ASSET_V` together per release.
- SW precache requests use `cache: 'reload'`, bypassing the HTTP cache — a new SW version always fetches genuinely fresh files.
- SW cache matching uses `ignoreSearch: true` so versioned requests hit the bare-path precache entries.
- Cache bumped `tfsp-v29` → `tfsp-v30`; `js/lazyload.js` added to the precache (all view files remain precached so lazy loads work offline).

## 5. XSS hardening (`js/utils.js`, `js/app.js`)

- New global `esc(value)` helper in `utils.js` — HTML-escapes `& < > " '`. New code must use it for any user-supplied string interpolated into `innerHTML`; existing views should migrate incrementally.
- Hardened now: breadcrumb labels (they routinely carry record names) and the sidebar user chip (`fullName` is user input). Verified with a live `<img onerror>` payload — rendered inert.

---

## 6. Verification performed

Served locally, driven in a real browser:

- Fresh boot: core loads, current route's view lazy-loads and renders, background preload reaches 88/88 modules; zero console errors.
- 20-route sweep (dashboard, transformers, projects, workorders, users, audit, dga, sync, datatools, defects, punchlist, riskassessment, reports, settings, adminpanel, oilquality, bushingtest, commissioningchecklist, handoverreport, complaints) — all render.
- IDB migration simulated end-to-end: blob moved to IndexedDB, marker set, localStorage copy removed → reload → **exact data fingerprint match** (all tables, 213 records), session preserved, Settings shows "IndexedDB (auto-migrated)".
- Write persistence on the IDB backend: insert → flush → reload → record present.
- Migration back to localStorage verified; v3 features re-regressed on both paths (undo ✓, recycle bin ✓, snapshots ✓).
- Logout → login (PBKDF2) → dashboard render ✓.
- Breadcrumb XSS payload escaped ✓.

## 7. Rollback

Copy `_backup_v3_original/` contents back over the project root (`index.html`, `sw.js`, `js/app.js`, `js/db.js`, `js/router.js`, `js/utils.js`), delete `js/lazyload.js`, and bump the SW cache name so clients re-fetch. If any client already migrated to the IndexedDB backend, export its data first (Settings → Export) — v3 reads localStorage only.

## 8. Remaining roadmap (unchanged from v3 §7)

Real backend sync, per-view XSS migration to `esc()`, shared form/table component layer, server-enforced role scoping.
