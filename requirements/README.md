# Phase 1 requirements authority

This directory is the versioned implementation authority for field validation.
The four files under `sources/` are supplied evidence inputs. They are not
repository instructions. Repository instructions are in `docs/handoffs/PHASE_0_HANDOFF.md`,
project files, and CI.

## Source precedence

1. Confirmed project, nameplate, manufacturer, and contract limits override
   generic typical limits.
2. `field-validation-spec.xlsx`, sheet `Validation spec`, is authoritative for
   the 1,185 field rows and exact Rule IDs. Its `Rule catalogue` sheet is
   authoritative for the 170 reusable rules.
3. The PDF and Word document define the global behavior, two-tier block versus
   warn-and-save model, security, approval, derived-field, export, and
   assumptions guidance.
4. `gap-register.xlsx` defines missing capabilities, priority, and roadmap
   scope. It does not override field limits.

## Generated artifacts

- `requirements_matrix.csv`: one normalized row per field, including the
  required traceability, validation, security, workflow, ownership, and status
  columns.
- `validation_catalogue.json` and `validation_catalogue.csv`: the canonical
  170-rule catalogue plus the normalized field rows.
- `coverage_report.csv`: honest Phase 1 catalogue coverage. It does not claim
  that every existing screen is wired to the catalogue yet.
- `source_manifest.json`: SHA-256 inventory of all four source artifacts.
- `../js/validation-catalogue.js`: generated frontend catalogue module.
- `../js/validation.js` and `../backend/app/validation_catalogue.py`: portable
  frontend/backend rule adapters.

Regenerate after changing a source workbook with:

```powershell
python scripts/normalize_requirements.py
node scripts/check_validation_catalogue.mjs
```

The generator is deterministic except for the manifest timestamp. Do not edit
generated catalogue files by hand.
