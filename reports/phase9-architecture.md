# Phase 9 architecture review

Snapshot: `origin/main` and local HEAD `9b92a93` (remote main checked). Phase 9 changes were in progress and untracked or modified during review. Scope follows `GLOSSARY.md` and ADR-0001. Findings are from source inspection.

## Findings

1. **P1 — Make the generator reproducible.** `scripts/phase9_coverage.mjs:5` and its test import `@oai/artifact-tool`, which is absent from `scripts/package.json` and its lockfile. The installed local module is not a clean-checkout guarantee. Reuse the existing `scripts/phase5_coverage.py` / `openpyxl` workflow if practical, or declare and install the required package in CI. Run the generator and its tests from a clean dependency install.
2. **P1 — Change-log cursors can skip committed changes.** `backend/app/models.py:126–134` allocates an integer sequence; `backend/app/access.py:243–259` advances past visible committed rows. PostgreSQL transactions can commit out of allocation order. `js/views/sync.js:32,442–455` overlaps 200 entries, so a sufficiently delayed commit can fall outside the window until a full pull. Use a commit-safe publication cursor or guarantee full reconciliation periodically. Test reversed commits with more than 200 intervening entries.
3. **P2 — Hydration can retain deleted fields.** `js/db.js:1625–1634` merges a full server row into the local row; `js/views/sync.js:330–351,431` supplies a snapshot. A direct project PATCH replaces its payload (`backend/app/main.py:564–569`), so a removed field can survive locally and be sent back in the next queued snapshot. Distinguish full hydration from version-only updates and replace server-owned fields on hydration. Test removal followed by pull and an unrelated edit.
4. **P2 — The sync write module has low locality.** `backend/app/main.py:792–1010` combines idempotency, authorization, release gates, validation and persistence. Direct project/transformer PATCH replaces payload while sync merges it (`main.py:564–569,893–907`), leaving two interpretations at the seam. Define the intended update semantics and share the write decision with direct routes; keep HTTP and sync envelopes as adapters. Test equivalent writes through both paths.

## In-flight corrections

The first generator snapshot could overwrite its CSV or JSONL input. The latest `scripts/phase9_coverage.mjs:123–131` requires `.xlsx` and checks input file identity. Add a regression test for all input paths and aliases. The current `backend/smoke_test.py` change sets the PostgreSQL tenant context before the read, consistent with the existing RLS checks.

## Deslop and ADR fit

ADR-0001 already calls for deep modules at real seams. Phase 7 reduced file size, but `sync_push` remains the first decomposition target. Avoid broad view rewrites. The new CSV parser (`scripts/phase9_coverage.mjs:14–31`) duplicates parsing in Python's Phase 5 workflow. Reuse that workflow if it meets the output requirements. Keep explicit evidence limits and partial/blocked statuses.

## First action

Make Phase 9 dependency installation reproducible and test the input guard before relying on the workbook. Then address cursor correctness and snapshot replacement with focused regression tests.

## Limits

No application code or other workers' files were changed. No full CI, PostgreSQL concurrency run, or workbook regeneration was performed for this review. Findings may change as Phase 9 work lands.
