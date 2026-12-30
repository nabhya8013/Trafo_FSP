# Transformer FSP — v5 Upgrade

**Date:** 2026-07-22
**Theme:** From records to intelligence — the standards engine now drives automated
screening, alerting and fleet ranking; plus security and resilience hardening.
**Builds on:** v4 (lazy loading, IndexedDB failover, versioned assets — `UPGRADE_v4.md`).
**Compatibility:** Fully backward-compatible; no data migration required.

---

## 1. What shipped in the v5 cycle (this release + the preceding v5-cycle drops)

| Area | Change |
|---|---|
| **Standards engine** | `js/standards.js` — acceptance criteria transcribed from the site's own licensed library: IEEE C57.104-2008 Tables 1 & 3, IEC 60422:2005 Tables 2 & 5, IEC 60599 ratio codes |
| **DGA** | Per-gas condition classification (worst gas *or* TDCG governs), rate-of-change vs previous sample, Table-3 sampling interval & operating procedure in the analysis modal; list badge shows Condition 1–4 |
| **Oil Quality** | Category-based (O/A/B/C by voltage class) Good/Fair/Poor grading per IEC 60422 Table 5 with recommended actions — replaces generic hardcoded thresholds |
| **Test records** | Direction-aware auto-verdict with ±5 % marginal band, IEC/IEEE presets per type, IR 20 °C correction (doubling/10 K), PI computation, calibration-validity guard, override-with-justification discipline, trend vs previous test |
| **R1 review sweep** | All Section 01–09 document feedback implemented (multimodal dispatch, IIC-001 internal-inspection checklist, CT checks per IEC 61869, access-road/foundation fields, etc.) |
| **UX** | Sticky modal save bars, unsaved-changes guard, autofocus, sidebar expand/collapse-all, back-to-top, print affordance, focus rings |

## 2. New in this release

### Standards-driven alerting (`js/app.js` mutation hook)
Every new DGA sample and oil test is screened by the standards engine at save:
- DGA **Condition 3/4** → notification + on-screen alert naming the driving gases,
  TDCG and the C57.104 requirement.
- Oil **POOR** (IEC 60422 Table 5, category-correct) → notification + alert naming
  the out-of-limit parameters.
Alerting is wrapped so it can never break a save.

### Evidence-based Fleet Health Index (`js/standards.js` + dashboard)
`TransformerStandards.computeHealthIndex(txId)` — weighted 0–100 score from what
the system actually knows:

| Factor | Weight | Source |
|---|---|---|
| DGA condition | 30 % | Latest sample, C57.104-2008 classification |
| Oil quality | 25 % | Latest test, IEC 60422 Table 5 by category |
| Electrical tests | 20 % | Pass ratio of the unit's test records |
| Open defects | 15 % | Worst open severity governs |
| Service age | 10 % | Linear derating 10 → 40 years |

Missing evidence re-weights across available factors; a **confidence** figure
reports how much of the full weight was present. Bands follow the fleet-strategy
scale (≥85 very good … <30 critical). The dashboard shows a ranked
**Fleet Health Index** card (worst first, factor breakdown in the tooltip,
click-through to the unit's health page).

### Global error telemetry (`js/app.js`, `errorLog` table)
Uncaught errors and unhandled rejections are captured (message, source, user,
timestamp) to a new `errorLog` table, capped at the newest 100, excluded from
sync/undo/recycle machinery. Field incidents become diagnosable after the fact.

### Content-Security-Policy (`index.html`)
Meta CSP limits scripts to the app itself plus the pinned chart.js CDN, blocks
plugins/objects and foreign frame embedding. (`'unsafe-inline'` remains required
by the app's inline handlers — full nonce migration is roadmap work.)

### Housekeeping
Version badge v4 → **v5** · assets `?v=9` · service-worker cache `tfsp-v35`.

## 3. Verification performed
- Fleet Health card renders ranked units with evidence percentages; HI sample
  cross-checked (Condition-2 DGA → 65, tests 100 %, open MAJOR defect → 40 ⇒ HI 70/GOOD at 65 % confidence).
- Condition-4 DGA insert raised notification + toast naming C₂H₂; POOR oil insert
  raised the IEC 60422 alert naming BDV and water. Both cleaned up after test.
- Deliberate uncaught error captured to `errorLog` with user attribution.
- CSP active with zero console violations; chart.js CDN unaffected.
- 8-route regression sweep all OK; zero console errors.

## 4. Roadmap (beyond v5)
Backend sync with conflict resolution · per-view `esc()` migration and CSP nonce
adoption · IEC 60076-7 loading-limit checks in the loading guide · IEC 60137
bushing criteria in the bushing module · shared form/table component layer.
