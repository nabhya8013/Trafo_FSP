# Transformer FSP — v3 Upgrade

**Date:** 2026-06-11
**Scope:** Security hardening, data-layer rewrite, data-recovery tooling, PWA fixes.
**Compatibility:** Fully backward-compatible. Existing databases (`tfsp_v2` localStorage key), all 80+ view modules, and all routes work unchanged. No data migration is required — upgrades happen transparently at runtime.

---

## 1. What changed at a glance

| Area | v2 (before) | v3 (after) |
|---|---|---|
| Passwords | Stored and compared as **plaintext** | Salted **PBKDF2-SHA256** (100,000 iterations, Web Crypto); transparent upgrade on first login |
| Brute force | Unlimited login attempts | 5 failed attempts → 60 s account lockout |
| Sessions | 8 h fixed TTL; "remember me" never expired | Sliding 8 h idle window; "remember me" capped at 30 days absolute |
| Storage reads | Entire DB JSON blob **re-parsed on every DB call** | Parsed once per session (in-memory cache) |
| Storage writes | Full-blob synchronous write on every mutation | Debounced (150 ms) coalesced writes; synchronous flush on tab hide/close; quota-failure alert |
| Migrations | Table/field forward-migrations ran on **every** `getStore()` call | Run once per session |
| Deletes | Permanent, instantly | Captured in a **recycle bin** (newest 300), restorable from UI |
| Undo | None | In-session journal of last 50 mutations; **Ctrl+Z** anywhere reverses the latest |
| Backups | Manual JSON export only | **IndexedDB snapshots**: 1 automatic/day + manual, 10 retained, restore/download/delete from UI |
| Admin tooling | Scattered (Sync view, Settings) | New **Data & Backup** module (`#/datatools`) |
| Offline boot | `js/utils.js` **missing from the service-worker precache** → app could fail to boot offline | Fixed; cache bumped to `tfsp-v29`; new module precached |

Originals of every modified file are preserved in `_backup_v2_original/`.

---

## 2. Security upgrade (`js/auth.js`, `js/views/users.js`)

### 2.1 Password hashing
- New storage format: `pbkdf2$<iterations>$<saltHex>$<hashHex>` (PBKDF2-SHA256, 100,000 iterations, 16-byte random salt, via `crypto.subtle`).
- **Transparent migration:** legacy plaintext credentials still authenticate once; on that first successful login the credential is immediately re-written as a hash. No reset campaign needed — demo accounts keep working.
- The Users admin view now hashes passwords **before** saving on both *create user* and *change password* — plaintext never reaches storage anymore.
- New public API: `Auth.hashPassword(pw)`, `Auth.verifyPassword(pw, stored)`, `Auth.setPassword(userId, newPw, actorId)`, `Auth.isHashed(stored)` (all async except `isHashed`).
- Note: `crypto.subtle` requires a secure context (HTTPS or `localhost`). On `file://` the system degrades to legacy behavior rather than breaking.

### 2.2 Brute-force guard
- Per-account failure counter in `tfsp_login_guard`; 5 consecutive failures lock the account for 60 seconds with a countdown in the error message. Cleared on successful login.

### 2.3 Session lifecycle
- Sessions now carry `lastActiveAt`. Non-persistent sessions expire after **8 h of inactivity** (sliding, refreshed at most once/minute to avoid storage churn) instead of 8 h after login.
- "Remember me" sessions — previously immortal — now expire **30 days** after login.
- `Auth.login()` is now `async`; the login form handler in `app.js` awaits it.

### 2.4 Honest limits
This remains a client-side, offline-first app: anyone with DevTools access to the device can read the *data*. Hashing protects the *credentials* (which users reuse elsewhere) — it does not turn localStorage into a server-grade security boundary. See roadmap (§7).

---

## 3. Data-layer rewrite (`js/db.js`)

### 3.1 Read cache + debounced persistence
- The store is parsed from localStorage **once**; all subsequent `DB.*` calls hit the in-memory object. On a seeded database this removes a full-database `JSON.parse` from every table read (every render did many).
- Writes are coalesced: a mutation marks the store dirty and schedules a single serialize+write 150 ms later, so bulk operations (imports, checklist toggles) no longer write the full blob N times.
- Safety: the cache is flushed synchronously on `beforeunload` and on tab-hide (`visibilitychange`), and explicitly before any export/snapshot. A write failure (storage quota) now surfaces a visible toast instead of failing silently.
- Forward-migrations (`_NEW_TABLES`, `_FIELD_MIGRATIONS`) run once per session instead of on every call.

### 3.2 Recycle bin
- `DB.delete()` now captures the victim record into a `recycleBin` table before removal (newest **300** entries kept; records over 500 KB — e.g. embedded photos — skip the bin to protect quota; internal tables are excluded).
- API: `DB.binAll()`, `DB.binRestore(binId)`, `DB.binPurge(binId|null)`.

### 3.3 Undo journal
- Every insert/update/delete is journaled in memory (last **50**). `DB.undoLast()` reverses the most recent mutation (insert→remove, update→revert, delete→restore) and fires the normal mutation hooks so the sync queue stays consistent.
- **Ctrl+Z** works globally (ignored while typing in a field). `DB.undoCount()` reports depth.

### 3.4 Snapshots (`Backup` engine)
- Whole-store snapshots are stored in **IndexedDB** (`tfsp_backups`), which has far more headroom than localStorage.
- One **automatic snapshot per calendar day** is taken ~4 s after app start; manual snapshots from the UI. The newest **10** are retained.
- API: `Backup.snapshot(label)`, `Backup.list()`, `Backup.get(id)`, `Backup.remove(id)`, `Backup.restore(id)` (replaces live store + reloads), `Backup.autoDaily()`.

### 3.5 Misc
- `DB.stats()` — per-table record counts and byte sizes, totals.
- `DB.flush()` — force the debounced write immediately.
- `DB._setRaw()` (import path) now cancels pending writes, invalidates the cache, and re-runs forward-migrations against the imported data.

---

## 4. New module: Data & Backup (`js/views/datatools.js`, route `#/datatools`)

Admin-only (`manageSync` permission; sidebar → Administration → **Data & Backup**). Panels:

1. **Storage Overview** — total records/bytes, per-table usage bars, per-table **CSV export** (nested objects flattened to JSON strings).
2. **Session Undo** — journal depth + one-click undo (same as Ctrl+Z).
3. **Snapshots** — list with age/record-count/size and `auto` badge; **Create / Restore / Download / Delete**. Restore confirms with a danger dialog before replacing the live store.
4. **Recycle Bin** — newest deletions with human-readable record labels; **Restore / Purge / Empty bin**.
5. **Import Database** — replace the store from an exported JSON file. The file is sanity-checked (must contain a `users` table) and a **pre-import safety snapshot** is taken automatically.

All dynamic strings in this module are HTML-escaped before rendering.

---

## 5. PWA / service worker (`sw.js`, `index.html`)

- **Bug fix:** `/js/utils.js` was absent from the precache list — first offline launch after a cache wipe could boot without `Paginator`/`Fmt`/`ExportUtils` and crash every view. Now precached.
- Cache bumped `tfsp-v28` → `tfsp-v29` so the upgrade propagates to installed clients on next visit.
- `js/views/datatools.js` added to the shell and to the precache.
- Sidebar header now shows a **v3** badge.

---

## 6. Verification performed

Served locally and exercised in a real browser:

- Login as Admin (plaintext seed) → succeeds; credential transparently re-written as `pbkdf2$100000$…` and **stays hashed across reload**.
- Re-login against the hashed credential → succeeds (PBKDF2 verify path).
- 5 wrong passwords → "Account locked for 60s"; correct password while locked → rejected; lock clears.
- Insert → `DB.undoLast()` removes the record; delete → appears in bin → `binRestore` puts it back.
- Manual snapshot created (full store, 220+ records), listed, downloaded shape OK, deleted; daily auto-snapshot appears on boot.
- Debounced write: mutation visible in the raw localStorage blob ~150 ms later; flush-on-hide verified by reload persistence.
- Regression sweep over `/dashboard, /transformers, /projects, /workorders, /dga, /users, /audit, /sync, /datatools` — all render, no console errors.
- Full reload: clean boot, session persists, totals intact.

---

## 7. Roadmap (recommended next, not included in v3)

1. **IndexedDB as primary store** — localStorage caps at ~5–10 MB; photo-heavy sites will hit it. The `DB` facade is now the single choke-point, making an async-backed swap feasible.
2. **Real backend sync** — the `actionQueue` already journals mutations; pair it with a server and conflict resolution (currently last-write-wins).
3. **XSS hardening across legacy views** — most of the 80 views interpolate data into `innerHTML`. A shared escaped-template helper should be retrofitted view-by-view.
4. **Code-splitting** — all views load eagerly (~1.5 MB JS). Dynamic `import()` per route would cut first paint substantially.
5. **Shared form/table component layer** — the per-view modal/table boilerplate (~70% duplication) should collapse into `utils.js`-level components.
6. **Server-enforced scoping** — `CUSTOMER_REP` scoping is view-level only; a backend must enforce it for real multi-tenant use.

---

## 8. Rollback

Copy the files in `_backup_v2_original/` back over the project root (they are byte-identical v2 originals of `index.html`, `sw.js`, `js/app.js`, `js/auth.js`, `js/db.js`, `js/users.js` → `js/views/users.js`) and delete `js/views/datatools.js`. Hashed passwords remain valid only under v3 — after a rollback, accounts that already logged in under v3 will need their password reset by an admin (v2 compares plaintext).
