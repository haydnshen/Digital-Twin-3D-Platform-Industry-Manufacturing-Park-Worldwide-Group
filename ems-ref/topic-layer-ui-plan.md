# Topic Layer UI Plan

## Goal

The three buttons in `专题图层` should become a specialty lens over the same 3D park:

- 电力: distribution room, transformers, meters, UPS, high-voltage and low-voltage equipment.
- 热网: boilers, chillers, heat exchangers, steam or hot-water pipes, pumps, valves.
- 能源: cross-category energy accounting, electricity/gas/water/steam/compressed air, cost/carbon/load.

## Frontend Interaction

1. User toggles one or more specialty buttons.
2. Scene dims unrelated devices and highlights matching assets by specialty color.
3. Right panel switches from generic alarm list to specialty summary when a layer is active.
4. Clicking a highlighted object opens a compact specialty detail:
   - latest values
   - trend sparkline placeholder
   - alarms
   - data quality

## Approved Deep Experience Requirements

### ELECTRICAL

When the electrical layer is active, unrelated assets should not merely become gray. They should move into a low-interference background state:

- non-electrical equipment darkened, blurred, or depth-hidden
- building mass retained as thin lineframe context
- electrical devices highlighted above the lineframe background
- main electrical trunk diagram visible in 3D space
- animated current direction along trunks and branches
- behavior changes by spatial level:
  - site level: whole campus power trunk and station-to-building feeders
  - building level: building intake, distribution room, risers, major branches
  - floor/workshop level: floor distribution boxes, cable trays, equipment feeders

Electrical cable segments must be semantic assets, not only visual decoration. Each segment needs stable identifiers for later data binding, alarms, inspection, and vendor replacement.

Substation must be a drill-down object. Clicking it opens a child window/modal with:

- 3D station-room model
- transformer and switchgear layout
- voltage, current, active power, reactive power, power factor, frequency, temperature, status, alarms
- line/cabinet/transformer parameter units

### THERMAL

The thermal layer follows the same principle as electrical:

- unrelated assets become low-interference context
- thermal equipment and pipe network highlighted
- pipe main/branch topology visible
- animated medium flow direction
- site/building/floor level views differ by granularity

Thermal pipe segments must also be semantic assets. Each segment needs stable identifiers for later flow, pressure, temperature, valve, leak, and maintenance binding.

### ENERGY

The energy layer does not need to use the same trunk/flow view as electrical and thermal. It should focus on dashboard-style comprehensive management:

- total energy dashboard
- electricity, gas, water, steam, compressed air, chilled water/heat where available
- load time curves
- energy category comparison
- base/building/line/system comparison
- cost and carbon display
- abnormal load and peak demand hints

Air compressor station and chiller station must be drill-down objects. Each opens a child station window/modal with:

- 3D station-room model
- equipment topology
- operating KPIs and parameter units
- station energy efficiency indicators
- alarms and trend views

### Dense Information Layout

Because electrical, thermal, and energy views contain many charts, tables, and parameter cards, the UI must save space and avoid decorative bulk:

- use compact cards, tabs, segmented controls, and dense tables
- right panel shows summary and selected-object parameters
- bottom panel can host trends, Sankey/flow, comparison, and alarms
- charts should be small multiples where possible
- no large marketing-style hero areas inside the operating console

### Flexible Vendor Architecture

The architecture must support vendors and suppliers who provide their own SCADA/HMI systems, signal data, and models.

Required extension points:

- vendor data upload/import entry
- vendor system connector entry
- vendor 3D/model upload entry
- semantic mapping review screen
- operator audit and confirm step before replacing or merging old self-owned systems
- slot binding so replacement models keep asset codes and anchors stable

The target workflow is:

```text
vendor package uploaded
  -> parse signals/models/system metadata
  -> semantic mapping preview
  -> operator reviews conflicts
  -> confirm import
  -> old system/model is iterated or replaced without breaking asset identity
```

## Layout

Left side:

- keep the existing `专题图层` buttons
- add only small active count badges later, not full charts

Center 3D:

- ELECTRICAL = cyan glow / line hints
- THERMAL = amber glow / pipe-flow hints
- ENERGY = green glow / consumption heat intensity

Right side:

- top: current selected asset
- middle: active topic layer summary
- bottom: alarms/workorders

## Data Contract Draft

```json
{
  "systemCode": "ELECTRICAL",
  "siteCode": "SITE-EAST-01",
  "summary": {
    "assetCount": 18,
    "pointCount": 96,
    "openAlarms": 2
  },
  "assets": [
    {
      "assetCode": "TR-01",
      "name": "1号变压器",
      "systemCodes": ["ELECTRICAL", "ENERGY"],
      "semanticCodes": ["ELEC.ACTIVE_POWER", "ELEC.ENERGY_KWH"],
      "status": "NORMAL"
    }
  ]
}
```

## Development Order

1. Add demo system membership data in frontend only.
2. Implement layer filter and highlight without backend dependency.
3. Add `/api/topic-layers/:systemCode` backend stub.
4. Later bind to real `systems`, `system_membership`, and `point_semantics` tables.

## Circuit Breaker

Complex graph tracing, pipe routing, and energy Sankey calculations are intentionally out of scope for the first skeleton.

```js
export function buildEnergyFlowGraph() {
  // TODO: complex flow graph later; keep first topic-layer skeleton compiling.
  return { nodes: [], edges: [] };
}
```
