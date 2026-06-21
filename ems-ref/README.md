# EMS Reference Pack

This folder is a curated extraction from the two MyEMS references under:

- `E:\Codex_project\digital-twin-industrial-park\reference\MyEMS installed`
- `E:\Codex_project\digital-twin-industrial-park\reference\myems-2026 (r)`

It is not a direct copy of MyEMS. It keeps only patterns useful for the current 3D industrial park topic layers.

## Useful Patterns Extracted

1. Service split:
   - acquisition
   - cleaning
   - normalization
   - aggregation
   - API
   - web/admin UI

2. Data flow:
   - raw point values enter historical storage
   - cleaning removes or marks bad values
   - normalization converts cumulative meter readings into interval consumption
   - aggregation feeds dashboards, reporting, billing, carbon, and energy category views

3. Point model:
   - point belongs to one asset or meter
   - point has object type, trend flag, ratio, offset, address, and quality rules
   - latest values and trend values are separated

4. Topic layer adaptation:
   - electrical, thermal, and energy layers should be views over shared asset and telemetry data
   - do not create a second asset tree for each specialty
   - use `system_code`, `semantic_code`, and `system_membership` to filter and style the 3D scene

## Files

- `semantics.json`: controlled semantic dictionary for ELECTRICAL, THERMAL, ENERGY.
- `myems-pipeline-primitives.js`: small MyEMS-inspired pipeline helpers for future backend/frontend prototypes.
- `topic-layer-ui-plan.md`: frontend layout and interaction plan for the three topic layers.

## Implementation Rule

For this project, EMS modules should be built as an overlay lens:

```text
asset tree + telemetry points + system membership
  -> topic layer filter
  -> 3D highlight
  -> right-side specialty panel
  -> trend/detail modal when needed
```

The 3D scene should not be rebuilt for each specialty layer.
