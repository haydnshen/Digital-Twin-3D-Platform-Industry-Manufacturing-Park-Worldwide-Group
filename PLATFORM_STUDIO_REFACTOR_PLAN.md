# Platform Studio Refactor Plan

## Goal

Build a deployable platform architecture that keeps this project's stronger business model while absorbing the best software-operation patterns from the reference wastewater O&M system.

The target is not to copy the visual theme. We keep the current lightweight 3D model style, restrained gray/green palette, multi-base park switching, electrical/thermal/energy topic layers, supplier upload pipeline, and asset semantic binding. What we borrow is the software architecture: module registry, page registry, card registry, JSON layouts, Studio/Runtime split, data binding, and operations modules.

## Reference Strengths To Absorb

1. Module navigation: cockpit, 3D, process, water quality, dosing, equipment, work order, pipe network, alarms, video, safety, inspection, energy, reports, settings, simulator, and card debugger are separate business workspaces.
2. Layout-as-data: pages are not hard-coded screens only. A page has a layout JSON, and each card has `type`, `variant`, `grid`, and `config`.
3. Card registry: KPIs, charts, detail panels, lists, timelines, scene cards, and operation panels are reusable components.
4. Studio/Runtime split: operators use Runtime; integrators configure menu, brand, cards, and layout in Studio.
5. Object-center thinking: equipment/detail/alarms/workorders/documents are all attached to a selected asset.
6. O&M completeness: alarms, work orders, inspection, safety, video, water quality, dosing, pipe network, reporting, and admin are first-class modules, not decorative placeholders.
7. Debug tools: simulator and card debugger make data bindings testable before a real plant is fully connected.

## Project Strengths To Preserve

1. Multi-base industrial park scenario: Suzhou, Shenzhen, Chengdu, Bangkok, and Germany can switch with different building density and morphology.
2. Industrial park semantics: base, building, floor, line, device, cable segment, pipe segment, station room, and supplier model slot are already important concepts.
3. Electrical, thermal, and energy topic layers: physical flow lines, segment assets, station-room drill-downs, and EMS dashboards are strategic differentiators.
4. Lightweight 3D runtime: keep the current white/light model and efficient BatchedMesh direction rather than importing heavy ornamental models by default.
5. Neutral industrial UI: keep the current gray panel system and green health color. Do not switch to the reference's saturated blue theme.
6. Vendor integration route: model upload, slot review, supplier package review, legacy system iteration, and deployment readiness remain part of the product.

## Target Architecture

```mermaid
flowchart LR
  A["Platform Shell"] --> B["Menu Registry"]
  A --> C["Page Registry"]
  C --> D["Layout Renderer"]
  D --> E["Card Registry"]
  E --> F["Data Binding Layer"]
  F --> G["REST API"]
  F --> H["WebSocket Telemetry"]
  F --> I["Simulator"]
  A --> J["3D Runtime"]
  J --> K["Asset Semantic Model"]
  K --> F
  L["Studio Tools"] --> B
  L --> C
  L --> D
  L --> E
```

### Platform Shell

Owns navigation, active page state, Runtime/Studio mode, and common chrome. It must not own business logic for every module.

### Page Registry

Defines which pages exist, their names, module group, permissions, default layout, and whether the current implementation is native, embedded, or placeholder.

### Card Registry

Defines reusable cards. A card type exposes a renderer contract:

- `type`: stable card type id.
- `variant`: `micro`, `std`, `wide`, `detail`, or module-specific variants.
- `config`: title, bindings, action links, asset filters, display options.
- `bindings`: telemetry/stat/alarm/API input.

### Layout Renderer

Consumes layout JSON and renders cards into a 24-column grid. This lets exported customer layouts, vendor templates, or Studio-edited pages be loaded without rewriting the page.

### Data Binding Layer

Normalizes API, WebSocket, and simulator data into card-readable values. It should support:

- `statId` for summary numbers.
- `tagId` for live telemetry points.
- `assetCode` for asset detail.
- `query` for tables and lists.
- `mockPolicy` for demo fallback versus production strict mode.

### Module Workspaces

Each module becomes a page, even if initial cards are placeholders:

- Cockpit: multi-base operational overview.
- Twin 3D: current 3D park runtime.
- Process: process graph and topic-layer physical flow.
- Water Quality: influent/effluent, lab ledger, compliance.
- Dosing: chemical inventory, dosing curves, sludge logistics.
- Equipment: equipment list, detail, documents, health.
- Work Order: board, detail, dispatch, acceptance.
- Pipe Network: pipe/cable semantic segments, archive, CCTV/checkwell.
- Alarms: alarm list, map/3D locate, acknowledgement flow.
- Video: CCTV wall, AI events, PTZ controls.
- Safety: gas, evacuation, emergency SOP.
- Inspection: route playback, checklist, anomaly reporting.
- Energy: EMS Sankey, load curves, station links, carbon.
- Analytics/Reports: templates, exports, correlation, what-if model.
- Admin: users, roles, data sources, menu/brand, deployment.
- Simulator: telemetry, commands, alarms, integration test bench.
- Card Debugger: card variants, bindings, and visual QA.

## Data Model Direction

MVP can keep JSON files and in-memory registries. Production should persist these tables:

- `platform_config`: global brand, theme, feature flags.
- `platform_menu_items`: page id, name, order, visibility, permission.
- `platform_pages`: page metadata and module ownership.
- `platform_layouts`: page id, device, version, layout JSON.
- `platform_card_registry`: card type, variants, schema, capability flags.
- `platform_data_bindings`: binding id, source type, endpoint/tag/stat metadata.
- `platform_permissions`: role-to-module and role-to-action rules.
- `platform_audit_events`: Studio edits, imports, exports, approvals.

## Phased Delivery

### Phase 0: Non-Invasive Skeleton

Add page/menu/card registries and a layout renderer without breaking the current 3D page. The existing 3D runtime remains the default page.

Acceptance:

- Left sidebar shows platform modules.
- Clicking non-3D modules opens a configured workspace overlay.
- Clicking 3D returns to current Three.js runtime.
- Build passes.

### Phase 1: Module Coverage

Create first-pass layouts for all reference modules, mapped to our industrial-park semantics.

Acceptance:

- Every module has at least a meaningful layout skeleton.
- Equipment, alarms, energy, and admin reuse current real APIs where available.
- Placeholder cards clearly indicate TODO integration points.

### Phase 2: Card Registry Hardening

Convert repeated UI blocks into card renderers: KPI, line chart, list, table, asset detail, alarm timeline, work order board, station link, scene mount, and module placeholder.

Acceptance:

- Cards are data-driven by `config`.
- Cards can render from demo bindings now and API bindings later.
- Card sizing follows grid layout rather than ad hoc CSS.

### Phase 3: Real Data Boundary

Wire stat/tag/query bindings to backend APIs and WebSocket telemetry. Keep simulator as a development-only data source.

Acceptance:

- Production mode refuses public demo data unless explicitly enabled.
- Runtime can distinguish live, fallback, and stale data.
- WebSocket updates selected object and live cards.

### Phase 4: Studio Tools

Add menu/brand/layout editor, card debugger, and export/import. This follows the reference's pattern but with our stronger asset/model semantics.

Acceptance:

- Menu visibility/order/name can be edited.
- Layout JSON can be exported.
- Card variants can be previewed.
- Studio actions produce audit events.

### Phase 5: Deployment Hardening

Move platform config into DB, stream large uploads, add role boundaries, add smoke tests, and document SOP.

Acceptance:

- `NODE_ENV=production` readiness gate is mandatory.
- `PUBLIC_DEMO_GETS=0` in production.
- Upload pipeline supports streaming or chunked/object-storage flow.
- Browser smoke covers navigation, 3D, topic layers, upload, and API health.

## Immediate Implementation Contract

The first implementation will add a platform shell and registry skeleton. It is intentionally non-invasive:

- It does not rewrite `main.js`.
- It does not remove the current sidebars, topic layers, energy dock, or map search.
- It adds a module navigation card to the left sidebar.
- It overlays configured module pages over the center stage only when the operator leaves the 3D runtime page.
- It keeps current colors and model rendering.

## Next Engineering Notes

- The reference `app-config.json` only exported cockpit and equipment layouts. Treat it as a sample of the layout protocol, not as the full source of truth.
- Avoid copying credentials or remote URLs into repository docs.
- Future JSON import should validate card types, grid bounds, and allowed data-binding ids before saving.
- Card/debug/simulator tools should be marked development or admin-only in production.
