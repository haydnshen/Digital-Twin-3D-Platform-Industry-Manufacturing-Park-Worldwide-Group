# Topic Layer Development Log

## 2026-06-13 - Semantic bindings and real import path

Goal: move electrical / thermal / energy topic layers from pure demo data toward a flexible architecture that can accept real customer and vendor asset mappings.

Completed:

1. `db/init.sql`
   - Added `topic_layer_bindings`.
   - Covered `system_code`, `asset_code`, `semantic_role`, `station_kind`, `segment_code`, `route_order`, `from_asset_code`, `to_asset_code`, `flow_direction`, `phase`, and flexible `properties`.
   - This table can describe cable segments, thermal pipe segments, station rooms, meters, station equipment, and vendor-specific semantic data.

2. `backend/server.js`
   - Extended import parsing with `topicBindings`.
   - CSV import now accepts `topicBindingsCsv`.
   - Excel import now recognizes a fifth sheet: `topic-bindings`.
   - `/api/topic-layers/:systemCode` now reads `topic_layer_bindings` first and falls back to demo data only when no real bindings exist.

3. `frontend/templates/`
   - Rebuilt `assets-template.csv` so demo topic bindings reference real importable assets.
   - Added `topic-bindings-template.csv`.
   - Added `topic-bindings-guide.md`.

4. `web/src/ui/topic-layer-controller.js` and `web/src/ui/layout.css`
   - Topic summaries now show asset, station, and segment counts when returned by the backend.

Validation:

- `node --check backend/server.js` passed.
- `node --check web/src/data/data-client.js` passed.
- `node --check web/src/ui/topic-layer-controller.js` passed.
- `node --check web/src/main.js` passed.
- `git diff --check` passed with only Windows CRLF warnings.
- `npm run build -- --configLoader runner` passed. Vite still warns about bundle size above 500 kB, which remains a later performance task.

Next TODO:

- Use real `networkSegments` from `topic_layer_bindings` to drive 3D cable and pipe lines instead of placeholder routes.
- Connect station drilldown windows to `model_ref` and aggregate station metrics from `telemetry_points` / `telemetry_data`.
- Add a lightweight review-and-confirm workflow for supplier-uploaded topic bindings before they affect the production view.

## 2026-06-13 - Frontend semantic network first pass

Goal: make the 3D overlay consume backend `networkSegments` instead of being completely hard-coded.

Completed:

- `web/src/ui/topic-layer-controller.js`
  - `addNetwork()` now checks `remoteLayers.get(systemCode)?.networkSegments`.
  - When real segments exist, each generated line stores `semanticAssetCode` and the original `topicSegment` in `line.userData`.
  - After a topic API refresh succeeds, the overlay rebuilds with the remote semantic segments.
  - Added `buildSemanticRoutes()` as a temporary bbox-based layout stub. This keeps the UI compiling while deferring real cable/pipe routing.

Validation:

- `node --check web/src/ui/topic-layer-controller.js` passed.
- `node --check backend/server.js` passed.
- `git diff --check` passed with only Windows CRLF warnings.
- `npm run build -- --configLoader runner` passed.

Next TODO:

- Replace `buildSemanticRoutes()` with asset-position-aware routing once station/building/workshop coordinates are available.
- Add hover/click inspection for a cable or pipe segment so users can see `segment_code`, upstream/downstream asset, direction, phase, and vendor properties.

## 2026-06-13 - Topic segment picking and inspection

Goal: make electrical cable segments and thermal pipe segments clickable, so the topic layer is inspectable instead of only decorative.

Completed:

- `web/src/interaction/picking.js`
  - Raycaster now checks `topicLines` before buildings and batched devices.
  - Line picking uses a wider threshold so thin cable/pipe segments can be selected reliably.
  - Pick result now includes `kind: "topic-segment"` and the original semantic segment payload.

- `web/src/ui/topic-layer-controller.js`
  - Exposes `getPickTargets()` for topic overlay lines.
  - Exposes `selectSegment(line)` to highlight the selected segment and dim sibling segments.

- `web/src/main.js`
  - Picking now passes topic overlay lines into `setupPicking()`.
  - Selecting a topic segment fills the selected object card with segment code, upstream/downstream asset, flow direction, phase/branch, and vendor properties.
  - Device/building selection clears topic segment highlighting.

Validation:

- `node --check web/src/interaction/picking.js` passed.
- `node --check web/src/ui/topic-layer-controller.js` passed.
- `node --check web/src/main.js` passed.
- `npm run build -- --configLoader runner` passed before the interruption.

Known note:

- Local dev-server smoke test was retried after the interruption. Vite starts, but this managed environment blocks dependency optimizer temp directory creation with `EPERM: operation not permitted, mkdir ... .vite-cache ... deps_temp_*`.
- `web/vite.config.js` now sets `cacheDir: ".vite-cache"` to avoid writing under `node_modules`, but the current shell still blocks optimizer temp mkdir. Production build remains healthy.
- Code-level and production-build checks passed; browser click verification should be retried in the normal desktop/browser environment.

## 2026-06-13 - Station drilldown real data first pass

Goal: make station drilldown windows read real backend station assets and telemetry instead of staying fully static.

Completed:

- `backend/server.js`
  - Added public GET endpoint `GET /api/stations/:assetCode`.
  - The endpoint returns station asset metadata, child assets, telemetry point catalog, latest telemetry values, open alarms, and summary counts.
  - Public API guard now allows read-only `/api/stations/*` access, matching the topic layer demo flow.

- `web/src/data/data-client.js`
  - Added `fetchStationDetail(assetCode)`.

- `web/src/ui/topic-layer-controller.js`
  - Station buttons now carry `data-station-code`.
  - `openStationModal()` still opens immediately with local fallback content.
  - If a station code is available, the modal asynchronously calls the backend and refreshes title, subtitle, model hint, KPIs, and parameter rows with real DB data.
  - If the backend returns 404 or is unavailable, the modal keeps the existing static fallback.

Validation:

- `node --check backend/server.js` passed.
- `node --check web/src/data/data-client.js` passed.
- `node --check web/src/ui/topic-layer-controller.js` passed.
- `node --check web/src/main.js` passed.
- `git diff --check` passed with only Windows CRLF warnings.
- `npm run build -- --configLoader runner` passed.

Next TODO:

- Expand station modal tabs: Parameters / Trend / Alarms should switch real panels instead of showing one static chart.
- Add child equipment list for station rooms, with click-to-focus links back into the 3D scene.
- Add station model loading from `asset.model_ref` when a real GLB/IFC reference exists.

## 2026-06-13 - Station modal real tabs

Goal: turn station modal tabs into real content panels instead of a static placeholder chart.

Completed:

- `web/index.html`
  - Replaced the fixed station chart with `#station-tab-body`.
  - Added `data-station-tab="params|trend|alarms"` to the three station buttons.

- `web/src/ui/layout.css`
  - Added compact station tab panel styles.
  - Added rows for parameters, alarm rows, and a mini trend chart placeholder.

- `web/src/ui/topic-layer-controller.js`
  - Added station detail cache and active tab state.
  - Parameters tab renders station metrics from backend station detail.
  - Trend tab renders a compact snapshot chart and leaves a clear hook for real history curves.
  - Alarms tab renders open alarms from backend station detail.
  - Static fallback station data still renders when backend detail is unavailable.

Validation:

- `node --check web/src/ui/topic-layer-controller.js` passed.
- `node --check web/src/main.js` passed.
- `node --check backend/server.js` passed.
- `git diff --check` passed with only Windows CRLF warnings.
- `npm run build -- --configLoader runner` passed.

Next TODO:

- Add a backend station history endpoint so the Trend tab can render real time-series curves instead of latest-value snapshot bars.
- Add station child equipment list and click-to-focus behavior in the modal.

## 2026-06-13 - Station history API and real trend curves

Goal: upgrade the station Trend tab from latest-value snapshot bars to real telemetry time-series curves.

Completed:

- `backend/server.js`
  - Added `GET /api/stations/:assetCode/history`.
  - Supports optional `metricNames=a,b,c` and `limit`.
  - Returns multiple metric series using a window function, capped per metric.

- `web/src/data/data-client.js`
  - Added `fetchStationHistory(assetCode, metricNames)`.

- `web/src/ui/topic-layer-controller.js`
  - After station detail loads, the modal asynchronously requests station history.
  - If history returns while the same station is still open, the Trend tab refreshes.
  - Trend tab now renders SVG sparkline curves for real series.
  - If history is absent or backend unavailable, latest-value snapshot bars remain as fallback.

- `web/src/ui/layout.css`
  - Added compact station trend row and sparkline styles.

Validation:

- `node --check backend/server.js` passed.
- `node --check web/src/data/data-client.js` passed.
- `node --check web/src/ui/topic-layer-controller.js` passed.
- `node --check web/src/main.js` passed.
- `git diff --check` passed with only Windows CRLF warnings.
- `npm run build -- --configLoader runner` passed.

Next TODO:

- Add station child equipment list in the modal and make each child clickable/focusable in the 3D scene.
- Add better metric unit labels on trend rows by joining history series to the station metric catalog.

## 2026-06-13 - Station child equipment tab and focus hook

Goal: make station drilldown show child equipment and provide a first click-to-focus path back into the 3D scene.

Completed:

- `web/index.html`
  - Added a fourth station tab: `children`.

- `web/src/ui/topic-layer-controller.js`
  - `createTopicLayerController()` now accepts `onFocusAsset`.
  - `children` tab renders station child assets returned by `GET /api/stations/:assetCode`.
  - Each child row includes a focus button that emits the child `asset_code`.

- `web/src/main.js`
  - Added `focusAssetByCode(assetCode)`.
  - It reuses the existing scene search index and `handlePick()` path.
  - If the asset exists in the station DB but is not currently bound to the 3D scene, the selected card explains that the model slot is not yet bound.

- `web/src/ui/layout.css`
  - Added compact styles for child equipment rows and focus buttons.

Validation:

- `node --check web/src/ui/topic-layer-controller.js` passed.
- `node --check web/src/main.js` passed.
- `git diff --check` passed with only Windows CRLF warnings.
- `npm run build -- --configLoader runner` passed.

Next TODO:

- Build a real `asset_code -> 3D object/instance` binding map from imported assets, so station children can reliably focus even when their names differ from generated demo IDs.
- Add model slot binding review for assets that exist in DB but have no current 3D representation.

## 2026-06-13 - Runtime asset slot binding map

Goal: make station child equipment focus use a reliable runtime binding map instead of only relying on fuzzy search labels.

Completed:

- `web/src/main.js`
  - Added `registerSceneAssetSlots()`.
  - Clears and rebuilds `FactoryCoreSchema.assetSlots` whenever the active scene is created, switched, or replaced by an imported asset tree.
  - Registers building meshes by `mesh.userData.assetCode`.
  - Registers BatchedMesh device instances by `FactoryCoreSchema.instanceMap` device IDs.
  - `focusAssetByCode(assetCode)` now checks `FactoryCoreSchema.assetSlots` first.
  - If no slot exists, the selected card now explains that the DB asset exists but has no current 3D model slot, and shows current slot count for debugging.

Validation:

- `node --check web/src/main.js` passed.
- `node --check web/src/ui/topic-layer-controller.js` passed.
- `git diff --check` passed with only Windows CRLF warnings.
- `npm run build -- --configLoader runner` passed.

Next TODO:

- Persist model slot bindings from imported asset rows: `asset_code / model_ref / slot / instanceId`.
- Add a small review panel for DB assets that are not currently bound to any 3D object.

## 2026-06-13 - Unbound asset slot review panel

Goal: let users see which DB assets are not currently bound to a 3D object or BatchedMesh instance.

Completed:

- `backend/server.js`
  - Public read guard now allows `GET /api/assets` and `GET /api/assets/tree` for the demo review flow.

- `web/src/data/data-client.js`
  - Added `fetchAssets(limit)`.

- `web/index.html`
  - Added `槽位审查` button under the model iteration card.
  - Added `#slot-review-modal` with summary and result list.

- `web/src/main.js`
  - Added `openSlotReview()`.
  - Fetches backend assets, compares `asset_code` with `FactoryCoreSchema.assetSlots`.
  - Shows total, bound, unbound, and current runtime slot counts.
  - Lists unbound assets first, then bound assets for quick audit.

- `web/src/ui/layout.css`
  - Added compact slot review row styles.

Validation:

- `node --check backend/server.js` passed.
- `node --check web/src/data/data-client.js` passed.
- `node --check web/src/main.js` passed.
- `git diff --check` passed with only Windows CRLF warnings.
- `npm run build -- --configLoader runner` passed.

Next TODO:

- Add a confirmable binding workflow: select an unbound asset, choose a scene slot/model reference, review, then persist the binding.
- Add server-side support for saving model-slot binding decisions.

## 2026-06-13 - Confirmable slot binding workflow

Goal: allow users to confirm a model/slot reference for assets that are present in DB but not currently bound to a runtime 3D slot.

Completed:

- `backend/server.js`
  - Added `PATCH /api/assets/:assetCode/slot-binding`.
  - Saves `model_ref` and `parameters.slotBinding`.
  - Stores `slotRef`, `modelRef`, `confirmedBy`, and `confirmedAt`.
  - The demo API guard allows this specific patch route so the review flow can run without a login wall during development.

- `web/src/data/data-client.js`
  - Added `saveAssetSlotBinding(assetCode, slotRef)`.

- `web/src/main.js`
  - Slot review rows for unbound assets now include a slot reference input and confirm button.
  - Confirming a row persists the binding through the backend and refreshes the review modal.
  - Bound rows remain read-only status rows.

- `web/src/ui/layout.css`
  - Added compact form styles for bindable slot review rows.

Validation:

- `node --check backend/server.js` passed.
- `node --check web/src/data/data-client.js` passed.
- `node --check web/src/main.js` passed.
- `git diff --check` passed with only Windows CRLF warnings.
- `npm run build -- --configLoader runner` passed.

Next TODO:

- Promote slot binding from a persisted reference to a live runtime binding by loading saved `model_ref / parameters.slotBinding` when constructing the scene.
- Add role-based protection back around the patch route before production deployment.

## 2026-06-13 - Persisted slot bindings loaded into runtime

Goal: complete the loop from saved DB slot binding to runtime `assetSlots` aliases.

Completed:

- `web/src/main.js`
  - Added `refreshPersistedSlotBindings()`.
  - Fetches backend assets and reads `parameters.slotBinding.slotRef` or `model_ref`.
  - If the reference points to an existing runtime slot, registers the DB asset code as an alias in `FactoryCoreSchema.assetSlots`.
  - Runs after initial scene registration, after site scene switching, and after asset-tree import.
  - Slot review now refreshes persisted bindings before calculating bound/unbound state.
  - Saving a slot binding now immediately reloads persisted bindings before refreshing the review modal.

Validation:

- `node --check web/src/main.js` passed.
- `node --check backend/server.js` passed.
- `node --check web/src/data/data-client.js` passed.
- `git diff --check` passed with only Windows CRLF warnings.
- `npm run build -- --configLoader runner` passed.

Next TODO:

- Add UI affordance to choose an existing runtime slot from a dropdown instead of free-text entry.
- Add production RBAC protection back to `PATCH /api/assets/:assetCode/slot-binding`.

## 2026-06-13 - Runtime slot datalist selector

Goal: make asset-to-model binding easier and reduce free-text slot mistakes during supplier model integration.

Completed:

- `web/src/main.js`
  - Added `slotOptionsHtml()` to expose current runtime scene slots as an HTML datalist.
  - Slot review unbound rows now attach `list="runtime-slot-options"` to the slot input.
  - The datalist excludes alias bindings so users choose real scene slots/buildings/devices, not previously mapped DB aliases.

Validation:

- `node --check web/src/main.js` passed.

Next TODO:

- Add a stronger review step that previews the selected scene slot before persisting the binding.
- Add production RBAC protection back to `PATCH /api/assets/:assetCode/slot-binding`.

## 2026-06-13 - Slot binding preview before confirm

Goal: prevent wrong asset-to-model mappings by letting users preview a selected runtime slot before saving the binding.

Completed:

- `web/src/main.js`
  - Added a `预览` action beside each unbound asset binding row.
  - Preview validates whether the typed/selected slot exists in `FactoryCoreSchema.assetSlots`.
  - If valid, preview focuses the existing scene slot through `focusAssetByCode()` and updates the modal summary with the selected slot reference.
  - Confirm remains the explicit persistence action.

- `web/src/ui/layout.css`
  - Adjusted bindable slot review row columns to fit input + preview + confirm controls.

Validation:

- `node --check web/src/main.js` passed.
- `git diff --check` passed with only Windows CRLF warnings.
- `npm run build -- --configLoader runner` passed.

Next TODO:

- Add production RBAC protection back to `PATCH /api/assets/:assetCode/slot-binding`.
- Add a visual selected-row state in the slot review modal after preview.

## 2026-06-13 - Slot binding RBAC guard restored

Goal: close the temporary public demo write path for model slot binding before the workflow grows further.

Completed:

- `backend/server.js`
  - Added `DEMO_PUBLIC_SLOT_BINDING`.
  - `PATCH /api/assets/:assetCode/slot-binding` now uses the existing asset write RBAC rule by default.
  - Public demo save can still be explicitly enabled with `DEMO_PUBLIC_SLOT_BINDING=1` during controlled local demonstrations.

Validation:

- `node --check backend/server.js` passed.
- `git diff --check` passed with only Windows CRLF warnings.
- `npm run build -- --configLoader runner` passed.

Next TODO:

- Add auth token handling to the frontend data client before production use of slot binding save.
- Add a visual selected-row state in the slot review modal after preview.

## 2026-06-13 - Topic layer completion batch 1: dashboard, supplier entry, auth token

Goal: advance the remaining topic-layer work items together without rewriting the large runtime files.

Completed:

- `web/src/data/energy-dashboard.js`
  - Added an ENERGY dashboard renderer with KPI cards, 24h load curve, multi-site energy comparison, and system energy mix.

- `web/src/ui/topic-layer-controller.js`
  - ENERGY topic now renders the dashboard in the right-side topic panel.
  - ENERGY no longer draws the electrical/thermal-style route overlay.
  - Station modal model area now switches visual class by station kind.

- `web/src/main.js`
  - Segment selection card now shows richer physical semantics: medium, asset code, role, upstream/downstream, flow direction, and phase/supply-return.
  - Slot review preview now highlights the previewed row.
  - Added login and supplier-entry modal event binding.

- `web/src/data/auth-client.js`
  - Added local token/user storage and Authorization header helper.

- `web/src/data/data-client.js`
  - Slot-binding writes now include Bearer token when logged in.
  - Added supplier-package submission client.

- `web/index.html`
  - Added Login Authorization and Supplier Integration entry buttons.
  - Added supplier-entry and login modals.

- `web/src/ui/layout.css`
  - Added compact ENERGY dashboard styling.
  - Added station-room visual variants for substation, thermal station, air-compressor station, and chiller station.
  - Added previewed slot-review row styling.

- `db/init.sql`
  - Added `supplier_packages` table for vendor-provided upper systems, signal maps, and model refs.

- `backend/server.js`
  - Added RBAC write rule for supplier package submissions.
  - Added `GET /api/supplier-packages` and `POST /api/supplier-packages`.
  - Supplier submission writes an audit log entry.

Validation:

- `node --check web/src/main.js` passed.
- `node --check web/src/ui/topic-layer-controller.js` passed.
- `node --check web/src/data/data-client.js` passed.
- `node --check backend/server.js` passed.
- `npm run build -- --configLoader runner` passed.

Next TODO:

- Do a browser smoke test when the Vite dev-server optimizer is stable in this environment.
- Add real approval actions for supplier packages: approve, reject, bind to imported assets/model versions.
- Replace demo ENERGY dashboard values with backend-driven aggregated telemetry when real data is available.

## 2026-06-13 - Supplier package review loop

Goal: turn the supplier entry point into a first usable review workflow for vendor upper systems, signal maps, and model references.

Completed:

- `backend/server.js`
  - Added `PATCH /api/supplier-packages/:id/status`.
  - Supports `PENDING_REVIEW`, `APPROVED`, `REJECTED`, and `ITERATING_LEGACY`.
  - Writes audit log rows for review status changes.

- `web/src/data/data-client.js`
  - Added `fetchSupplierPackages()`.
  - Added `updateSupplierPackageStatus(id, status, reviewNote)`.

- `web/index.html`
  - Added a supplier package list area inside the supplier modal.

- `web/src/main.js`
  - Supplier modal now loads recent packages.
  - Each package can be approved, rejected, or marked as legacy-system iteration.
  - Submission refreshes the package list immediately.

- `web/src/ui/layout.css`
  - Added compact supplier review row styles and status colors.

Validation:

- `node --check web/src/main.js` passed.
- `node --check web/src/data/data-client.js` passed.
- `node --check backend/server.js` passed.
- `git diff --check` passed with only Windows CRLF warnings.
- `npm run build -- --configLoader runner` passed.

Next TODO:

- Bind approved supplier packages to asset import jobs and model version records.
- Replace demo ENERGY dashboard values with backend-driven aggregated telemetry when real data is available.
- Do browser smoke testing once the local dev-server optimizer issue is stable.

## 2026-06-13 - Productionization pass: telemetry, topology, model versions

Goal: move topic layers from demo-only behavior toward deployable runtime behavior while keeping demo fallback.

Completed:

- `db/init.sql`
  - Added `model_versions`.
  - Approved supplier packages can now produce model-version records instead of stopping at review status.

- `backend/server.js`
  - Added public-read `GET /api/energy/summary`.
  - Energy summary aggregates real `telemetry_data` from the last 24 hours when present.
  - Falls back to explicit `demo-fallback` data when telemetry is empty.
  - Added `GET /api/model-versions` with optional `assetCode` and `supplierPackageId` filters.
  - Supplier package approval now inserts a model version record.

- `web/src/data/data-client.js`
  - Added `fetchEnergySummary()`.
  - Added `fetchModelVersions()`.
  - Write/API errors now distinguish `401 未登录或登录已过期` and `403 当前账号权限不足`.

- `web/src/data/energy-dashboard.js`
  - Dashboard now accepts backend telemetry summary data.
  - It still renders demo data when the backend reports fallback mode.

- `web/src/ui/topic-layer-controller.js`
  - ENERGY layer fetches backend energy summary per active site and renders it in the topic dashboard.
  - Electrical/thermal semantic routes now support imported real route coordinates through `properties.route_points`, `routePoints`, or `points`.

- `web/src/main.js`
  - Supplier workbench now reads model versions and shows the approved model-version chain in the package list.

- `frontend/templates/topic-bindings-guide.md`
  - Documented production route coordinate formats for cable/pipe topology imports.

Validation:

- `node --check backend/server.js` passed.
- `node --check web/src/main.js` passed.
- `node --check web/src/data/data-client.js` passed.
- `node --check web/src/ui/topic-layer-controller.js` passed.
- `git diff --check` passed with only Windows CRLF warnings.
- `npm run build -- --configLoader runner` passed.

Next TODO:

- Add real model file storage/upload metadata for GLB/IFC conversion outputs.
- Add seeded realistic telemetry and topic route data for offline demos.
- Add browser smoke test once the local dev server optimizer is stable.

## 2026-06-13 - Offline deployable demo seed and model file metadata

Goal: make a clean local deployment useful for customer demos even before live gateways, real meters, or converted GLB/IFC files are connected.

Completed:

- `db/init.sql`
  - Extended `model_versions` with `file_uri`, `file_format`, `file_size_bytes`, and `checksum_sha256`.
  - Added offline EMS demo seed assets:
    - `SUBSTATION-01`
    - `ELEC-SEG-01`
    - `HEAT-EX-01`
    - `THERM-SEG-01`
    - `AIR-STATION-01`
    - `CHILLER-01`
  - Added production-like topic bindings with real `route_points` for electrical and thermal segments.
  - Added telemetry points for substation power/energy, air station energy/pressure, chiller energy/COP, and thermal station heat/temp.
  - Added 24h telemetry seed rows through `generate_series()` so `/api/energy/summary` can return telemetry mode instead of demo fallback on a clean DB.
  - Added approved demo model-version records for substation, air station, and chiller station.

- `backend/server.js`
  - Supplier package approval now stores `file_uri` and inferred `file_format` when creating a model version.

- `frontend/templates/topic-bindings-template.csv`
  - Added `route_points` column and realistic electrical/thermal examples.

Validation:

- `node --check backend/server.js` passed.
- `node --check web/src/main.js` passed.
- `node --check web/src/data/data-client.js` passed.
- `node --check web/src/ui/topic-layer-controller.js` passed.
- `git diff --check` passed with only Windows CRLF warnings.
- `npm run build -- --configLoader runner` passed.

Next TODO:

- Add actual GLB placeholder files or a file registry endpoint for converted models.
- Add browser smoke test once the local dev server optimizer issue is stable.
- Add a deployment/readiness checklist page or endpoint for integrators.

## 2026-06-13 - Deployment readiness and model file availability

Goal: give integrators a direct way to verify whether a local deployment is ready for demo/deployment, and whether approved model versions point to deployed model files.

Completed:

- `backend/server.js`
  - Added `GET /api/readiness`.
  - Readiness checks database, site count, asset count, topic binding count, last-24h telemetry count, model version count, frontend build output, template directory, and JWT secret configuration.
  - Added `modelFileAvailable()` and now returns `file_available` on `GET /api/model-versions`.
  - Model file availability checks local frontend/backend public paths and accepts remote `http(s)` model URIs as available.

- `web/index.html`
  - Added `部署检查` button and readiness modal.

- `web/src/data/data-client.js`
  - Added `fetchReadiness()`.
  - Allows HTTP 503 readiness responses to render as actionable incomplete status instead of throwing generic errors.

- `web/src/main.js`
  - Added readiness modal binding and checklist rendering.
  - Supplier workbench now displays model version file state: `文件就绪` or `文件待部署`.

- `web/src/ui/layout.css`
  - Added compact readiness checklist styles with OK/TODO status markers.

Validation:

- `node --check backend/server.js` passed.
- `node --check web/src/main.js` passed.
- `node --check web/src/data/data-client.js` passed.
- `node --check web/src/ui/topic-layer-controller.js` passed.
- `git diff --check` passed with only Windows CRLF warnings.
- `npm run build -- --configLoader runner` passed.

Next TODO:

- Add actual GLB placeholder files or generated low-poly station model assets under a served model path.
- Add browser smoke test once the local dev server optimizer issue is stable.
- Add a deployment guide that explains `/api/readiness`, seed data, auth, model file placement, and topic route import.

## 2026-06-13 - Served low-poly station model assets

Goal: make approved demo model versions point to real, loadable model files instead of metadata-only references.

Completed:

- `backend/server.js`
  - Added `/models` static route served from `backend/public/models`.

- `backend/public/models/stations/`
  - Added four lightweight glTF 2.0 station models:
    - `substation-demo.gltf`
    - `thermal-demo.gltf`
    - `air-compressor-demo.gltf`
    - `chiller-demo.gltf`
  - These are low-poly placeholder station models intended for deployment validation and early demos before vendor GLB/IFC conversions are available.

- `db/init.sql`
  - Updated offline seed model references from `.glb` to the served `.gltf` files.
  - Updated model version metadata to `file_format='gltf'` and lightweight file sizes.

- `scripts/generate-station-glb.mjs`
  - Added a local utility script for future station model generation from Three.js primitives.
  - Note: current checked-in demo assets are text `.gltf` files created directly because shell directory creation was blocked by Windows permissions in this session.

Validation:

- Confirmed all four `.gltf` files exist and parse as glTF asset version `2.0`.
- `node --check backend/server.js` passed.
- `node --check scripts/generate-station-glb.mjs` passed.
- `git diff --check` passed with only Windows CRLF warnings.
- `npm run build -- --configLoader runner` passed.

Next TODO:

- Wire station modal to load and preview the served glTF model file instead of only showing the CSS placeholder model.
- Add browser smoke test once the local dev server optimizer issue is stable.
- Add a deployment guide that explains `/api/readiness`, seed data, auth, model file placement, and topic route import.

## 2026-06-13 - Station modal glTF model preview

Goal: make station drilldown load actual served model assets instead of only showing the CSS placeholder station diagram.

Completed:

- `web/src/ui/station-model-preview.js`
  - Added a small station preview renderer for the station modal.
  - Loads `asset.model_ref` through `GLTFLoader`.
  - Uses lazy dynamic import for `GLTFLoader` so the loader is split into a separate build chunk.
  - Falls back to the existing CSS station placeholder if the model ref is missing or loading fails.

- `web/src/ui/topic-layer-controller.js`
  - Station modal now calls the preview loader after `fetchStationDetail()` returns an asset with `model_ref`.
  - Opening a new station resets to the placeholder first, then swaps to the served model when ready.

- `web/src/ui/layout.css`
  - Added `.station-preview-canvas` and modal layout styles for model preview mode.

- `backend/server.js`
  - Added `/models` static route served from `backend/public/models`.

- `backend/public/models/stations/`
  - Added low-poly glTF placeholder files:
    - `substation-demo.gltf`
    - `thermal-demo.gltf`
    - `air-compressor-demo.gltf`
    - `chiller-demo.gltf`

- `db/init.sql`
  - Updated seeded station/model version refs to `.gltf` paths that are served by `/models`.

Validation:

- All four `.gltf` files exist and parse as glTF asset version `2.0`.
- `node --check backend/server.js` passed.
- `node --check web/src/ui/station-model-preview.js` passed.
- `node --check web/src/ui/topic-layer-controller.js` passed.
- `git diff --check` passed with only Windows CRLF warnings.
- `npm run build -- --configLoader runner` passed.
- Build output now lazy-splits `GLTFLoader` into a separate chunk.

Next TODO:

- Add a deployment guide that explains `/api/readiness`, seed data, auth, model file placement, and topic route import.
- Add browser smoke test once the local dev server optimizer issue is stable.

## 2026-06-13 - Deployment readiness guide

Goal: give integrators and future agents a concrete deployment/acceptance document instead of relying on chat history.

Completed:

- `DEPLOYMENT_READINESS.md`
  - Added build/start steps.
  - Documented required production environment variables.
  - Documented `/api/readiness` checks and expected deployable-demo status.
  - Documented login/write permission expectations.
  - Documented topic-layer import order and `route_points` examples.
  - Documented model file serving path and `file_available`.
  - Documented supplier integration workflow.
  - Documented offline EMS seed behavior.
  - Added customer demo acceptance checklist and known deployment gaps.

Validation:

- `DEPLOYMENT_READINESS.md` exists.
- Targeted `rg` checks found readiness, route import, model availability, acceptance checklist, and known gaps sections.
- `git diff --check` passed for the guide and dev log.

Next TODO:

- Add browser smoke test once the local dev server optimizer issue is stable.
- Add object-storage or upload-pipeline design for real vendor model files.

## 2026-06-14 - Energy dashboard layout rework

Goal: make the center-stage energy management experience usable after moving search away from the bottom-left corner.

Completed:

- `web/index.html`
  - Added `#energy-dock` inside the center stage.
  - Added `#energy-detail-modal` for enlarged energy module views.

- `web/src/ui/layout.css`
  - Moved the main search box from bottom-left to top-left.
  - Added fixed-height bottom `energy-dock`.
  - Bottom energy dock now uses horizontal scrolling only (`overflow-x:auto`, `overflow-y:hidden`).
  - Energy modules use fixed columns/heights so cards align in one row.
  - Added enlarged energy detail modal styles.

- `web/src/data/energy-dashboard.js`
  - Added electric / heat / gas / cold cumulative mini trend modules.
  - Added data markers (`data-energy-pop`) so small modules can open as larger detail windows.
  - Kept summary chart, energy mix chart, today report, and air/chiller station links.

- `web/src/ui/topic-layer-controller.js`
  - ENERGY dashboard now renders only in the bottom center-stage dock.
  - Right sidebar no longer duplicates the full ENERGY dashboard; it keeps only compact topic summary and station links.
  - Energy modules in the bottom dock can open enlarged modal views.
  - ENERGY summary refresh remains on a 3-minute interval while the layer is active.

- `web/src/main.js`
  - Added close handling for the enlarged energy detail modal.

Validation:

- `node --check web/src/main.js` passed.
- `node --check web/src/ui/topic-layer-controller.js` passed.
- `node --check web/src/data/energy-dashboard.js` passed.
- `npm run build -- --configLoader runner` passed before this log entry.

Next TODO:

- Browser smoke test the dock at desktop width to verify no vertical scroll, aligned module heights, station-link click behavior, and enlarged modal layout.

## 2026-06-14 - Neutral gray button interaction color

Goal: remove the purple button interaction feeling and switch active/clickable highlights to a neutral light-gray style that still contrasts with the dark panels.

Completed:

- `web/src/ui/layout.css`
  - Changed the design-system `--accent` from purple to light gray (`#d1d5db`).
  - Replaced translucent purple backgrounds on active buttons, search buttons, station buttons, supplier buttons, review buttons, mini buttons, and hover states with translucent light gray.
  - Updated station room and mini chart accent tint where it depended on the old purple accent, so modal/subwindow interactions stay visually consistent.

Validation:

- CSS scan for `167,139,250`, `#a78bfa`, `purple`, and `紫` in `web/src/ui/layout.css` returned no matches.
- `git diff --check -- "web/src/ui/layout.css" "topic-layer-dev-log.md"` passed, with only the existing CRLF warning for `layout.css`.
- `npm run build -- --configLoader runner` passed from `web/`.

## 2026-06-14 - Sidebar margin and stats overlay alignment

Goal: make sidebar card margins visually equal and move the FPS/CPU stats overlay out of the left sidebar.

Completed:

- `web/src/ui/layout.css`
  - Changed `.side-body` padding to equal left/right values (`10px`) so layer cards align evenly inside both sidebars.

- `web/src/main.js`
  - Moved the `stats-gl` FPS/CPU overlay from fixed bottom-left of the page to the top-right of the center 3D stage.
  - The stats overlay is now appended to `#stage`, so it stays inside the middle viewport and does not block either sidebar.

Validation:

- `node --check web/src/main.js` passed.
- `git diff --check -- "web/src/main.js" "web/src/ui/layout.css"` passed, with existing CRLF warnings only.
- `npm run build -- --configLoader runner` passed from `web/`.

## 2026-06-14 - Multi-topic bottom dock and stats reposition

Goal: move the FPS/CPU stats overlay farther left/up so it no longer covers the right sidebar, and restore bottom dock panels for ELECTRICAL and THERMAL in addition to ENERGY.

Completed:

- `web/src/main.js`
  - Moved the `stats-gl` overlay farther left and up with `right: calc(var(--side-w) + 170px); top: 8px`.
  - Reduced the overlay scale to `0.56` and kept pointer events disabled.

- `web/src/ui/topic-layer-controller.js`
  - Changed the bottom dock visibility rule from `ENERGY only` to `any active topic layer`.
  - Active topic layers now render into one horizontal `topic-dock-board`.
  - ENERGY still uses the full energy dashboard.
  - ELECTRICAL and THERMAL now render their own bottom dock panels with KPIs, trend line, asset semantic counts, flow status, and station entry buttons.
  - If one topic is selected, one panel is shown; two selected topics show two panels; all three selected topics show all three panels in the same horizontal scroll area.

- `web/src/ui/layout.css`
  - Added `topic-dock-board`, `topic-dock-panel`, KPI/chart/assets/link styling for electrical and thermal bottom panels.
  - Kept the dock horizontal-scroll-only behavior.

Validation:

- `node --check web/src/main.js` passed.
- `node --check web/src/ui/topic-layer-controller.js` passed.
- `git diff --check -- "web/src/main.js" "web/src/ui/topic-layer-controller.js" "web/src/ui/layout.css"` passed, with existing CRLF warnings only.
- `npm run build -- --configLoader runner` passed from `web/`.

## 2026-06-14 - Unified dock and sidebar scrollbar sizing

Goal: make the bottom dock horizontal scrollbar match the left/right sidebar scrollbar width and reduce oversized bottom dock title headers.

Completed:

- `web/src/ui/layout.css`
  - Unified `.side` and `.energy-dock` WebKit scrollbar styling: both vertical and horizontal bars now use 6px thickness with the same translucent light-gray thumb.
  - Added standard `scrollbar-width: thin` and matching `scrollbar-color` to `.energy-dock`.
  - Increased the bottom padding of `.energy-dock` slightly so the thin horizontal scrollbar has breathing room and aligns visually with the sidebar scrollbar style.
  - Reduced `.energy-head` from full-row width to content width with a small minimum width.
  - Reduced `.topic-dock-head` from full-row width to the first two columns only, leaving only enough width for the title and metadata instead of stretching across the entire panel.

Validation:

- `git diff --check -- "web/src/ui/layout.css"` passed, with existing CRLF warning only.
- `npm run build -- --configLoader runner` passed from `web/`.

## 2026-06-14 - Right sidebar offset and sub-station entries

Goal: move right-sidebar cards more aggressively left inside the sidebar background and add lower-level station entry buttons under the topic dock station buttons.

Completed:

- `web/src/ui/layout.css`
  - Increased `.side-right .side-body` right padding to `44px` and reduced left padding to `4px`, shifting `当前选中`, `实时状态参数`, and `模型迭代` cards farther left within the right sidebar.
  - Widened the topic dock station-link column so the additional child station buttons fit without feeling cramped.

- `web/src/ui/topic-layer-controller.js`
  - ELECTRICAL dock now appends `配电间1`, `配电间2`, and `配电间3` under `总变电站`.
  - THERMAL dock now appends `子站1`, `子站2`, and `子站3` under `换热站`.
  - The new child entries reuse the existing station modal flow and station detail rendering.

Validation:

- `node --check web/src/ui/topic-layer-controller.js` passed.
- `git diff --check -- "web/src/ui/layout.css" "web/src/ui/topic-layer-controller.js"` passed, with existing CRLF warning only.
- `npm run build -- --configLoader runner` passed from `web/`.

## 2026-06-14 - Remove duplicated legacy label panel

Goal: remove the duplicate right-sidebar parameter display caused by the old `label-panel` running alongside the new unified `object-status-panel`.

Completed:

- `web/src/main.js`
  - Removed `createLabelPanel` import and instantiation.
  - Removed `labelPanel.onSelect(...)` calls from site switching, asset-tree replacement, empty selection, topic segment selection, and device/building selection.
  - Changed telemetry hook to a no-op placeholder until live telemetry is wired into `objectStatusPanel`.
  - Removed `labelPanel` from the debug object export.

- `web/index.html`
  - Removed the old `#detail-card` panel containing the circular gauge / KPI / mini trend line display.

Notes:

- `web/src/ui/label-panel.js` remains on disk for now but is no longer imported or used, so it is not included in the current Vite production bundle.
- The right sidebar now has one object-parameter authority: `object-status-panel`, including the `完整` popup.

Validation:

- `node --check web/src/main.js` passed.
- `git diff --check -- "web/src/main.js" "web/index.html"` passed, with existing CRLF warnings only.
- `npm run build -- --configLoader runner` passed from `web/`.

## 2026-06-14 - Real model upload pipeline and SOP

Goal: add a real controlled model upload path while keeping a documented manual site-placement fallback.

Completed:

- `backend/server.js`
  - Added controlled upload storage root: `backend/storage/model-uploads` by default, configurable with `MODEL_UPLOAD_ROOT`.
  - Added static read path `/uploaded-models`.
  - Added RBAC write rule for `/api/model-uploads`.
  - Added `POST /api/model-uploads` using `multipart/form-data` upload, with `application/octet-stream` kept as a compatibility fallback.
  - Sanitizes site/asset/upload/filename path parts and verifies resolved paths stay under the upload root.
  - Allows `.glb`, `.gltf`, `.ifc`, `.step`, `.stp`, `.fbx`, `.obj`, `.zip`.
  - Computes SHA-256 and writes `model_versions`.
  - `.glb/.gltf` uploads are marked `CONVERTED` and can be referenced immediately.
  - IFC/STEP/FBX/OBJ/ZIP uploads are marked `QUEUED_FOR_CONVERSION` with conversion-worker placeholder metadata.
  - Updates `assets.model_ref` for direct GLB/GLTF uploads when an `assetCode` is provided.
  - `modelFileAvailable()` now recognizes `/uploaded-models/...`.

- `db/init.sql`
  - Added comments documenting the `model_versions.status` lifecycle and uploaded file URI convention.

- `web/src/data/data-client.js`
  - Added `uploadModelFile(file, metadata)` API client using `FormData` multipart upload.

- `web/src/ui/upload.js`
  - Model upload modal now performs a real upload and shows `CONVERTED` vs `QUEUED_FOR_CONVERSION` status.

- `web/src/main.js`
  - Connected the model upload modal to `uploadModelFile()` with active site code, target slot/asset code, model type, vendor name, and version note.

- `MODEL_UPLOAD_SOP.md`
  - Added platform upload workflow.
  - Added manual placement fallback SOP.
  - Added SQL examples for manual `model_versions` and `assets.model_ref` updates.
  - Added verification checklist.

Validation:

- `node --check backend/server.js` passed.
- `node --check web/src/data/data-client.js` passed.
- `node --check web/src/ui/upload.js` passed.
- `node --check web/src/main.js` passed.
- `git diff --check -- "backend/server.js" "db/init.sql" "web/src/data/data-client.js" "web/src/ui/upload.js" "web/src/main.js" "MODEL_UPLOAD_SOP.md"` passed, with existing CRLF warnings only.
- `npm run build -- --configLoader runner` passed from `web/`.
- Follow-up multipart correction: `node --check backend/server.js`, `node --check web/src/data/data-client.js`, `git diff --check -- "backend/server.js" "web/src/data/data-client.js"`, and `npm run build -- --configLoader runner` passed.

Next TODO:

- Add a real conversion worker for `QUEUED_FOR_CONVERSION` model versions.
- Add object storage adapter if deployment uses S3/MinIO/OSS instead of local controlled storage.
- Add a browser/API smoke upload test with a small GLB fixture after backend service is running with auth.

## 2026-06-14 - Explicit dock block placement fix

Goal: fix the bottom topic panels that still looked wrong because the browser auto-placed short text blocks and chart blocks into poor columns.

Completed:

- `web/src/ui/layout.css`
  - Explicitly assigned ELECTRICAL / THERMAL dock blocks to grid columns instead of relying on auto placement.
  - Short text/status blocks now stay in narrow columns.
  - Station-entry buttons such as `总变电站` stay in a narrow button column.
  - Trend chart blocks now occupy the wide central column.
  - KPI blocks such as `总负荷` and `功率因素` stay in a narrow right-side column.
  - ENERGY dashboard blocks are also explicitly assigned: station links narrow, KPI narrow, channel curves wide, comprehensive load curve wide, report compact.

- `web/src/data/energy-dashboard.js`
  - Added explicit section classes for `energy-load-section`, `energy-compare-section`, and `energy-mix-section` so CSS can place them deterministically.

Validation:

- `node --check web/src/data/energy-dashboard.js` passed.
- `git diff --check -- "web/src/ui/layout.css" "web/src/data/energy-dashboard.js"` passed, with existing CRLF warning only.
- `npm run build -- --configLoader runner` passed from `web/`.

## 2026-06-14 - Remove topic dock truncation and right sidebar recenter

Goal: stop bottom topic text blocks from showing incomplete `...` text and move right-sidebar cards leftward so they sit more comfortably inside the sidebar background.

Completed:

- `web/src/ui/layout.css`
  - Widened the short text/status column enough for labels like `运行状态`, `带电正常`, and `流向动画`.
  - Removed ellipsis truncation from ELECTRICAL / THERMAL topic dock KPI and status text.
  - Allowed bottom topic text blocks to wrap slightly instead of cutting words with `...`.
  - Kept the trend chart column wide.
  - Increased right-sidebar right padding and reduced left padding so cards such as `当前选中`, `实时状态参数`, and `模型迭代` shift left and look centered within the background panel.

Validation:

- `git diff --check -- "web/src/ui/layout.css"` passed, with existing CRLF warning only.
- `npm run build -- --configLoader runner` passed from `web/`.

## 2026-06-14 - Content-priority dock width correction

Goal: correct the bottom topic dock layout by assigning width according to content value, not by visually even columns.

Completed:

- `web/src/ui/layout.css`
  - ELECTRICAL / THERMAL dock panels now use narrow columns for short text KPI blocks and station-link buttons.
  - The station-link column was reduced to the minimum needed for labels such as `总变电站`.
  - The KPI column for labels like `总负荷` and `功率因素` was narrowed.
  - The trend chart column was widened significantly and chart height increased.
  - ENERGY dashboard now narrows KPI/short-text/station-entry blocks and widens the electric/heat/gas/cold curve group plus the comprehensive load curve.
  - Overflow protection remains in place so narrow text blocks truncate instead of expanding the layout.

Validation:

- `git diff --check -- "web/src/ui/layout.css"` passed, with existing CRLF warning only.
- `npm run build -- --configLoader runner` passed from `web/`.

## 2026-06-14 - Bottom dock adaptive visual widths

Goal: make the bottom ELECTRICAL / THERMAL / ENERGY panels look compact and ordered by reducing oversized text blocks, widening chart blocks, and balancing the right sidebar card margins.

Completed:

- `web/src/ui/layout.css`
  - Added a right-sidebar-specific `.side-right .side-body` padding rule so the right sidebar card margins are visually balanced instead of inheriting the left-sidebar scrollbar compensation.
  - Rebalanced the ENERGY dashboard grid from wide KPI/text columns toward wider curve/chart columns.
  - Rebalanced ELECTRICAL / THERMAL topic dock panels by narrowing text KPI/link areas and widening the trend chart area.
  - Reduced KPI number font overflow pressure and added ellipsis protection.
  - Increased small curve heights in topic and channel cards so chart blocks read as chart blocks rather than cramped thumbnails.

Validation:

- `git diff --check -- "web/src/ui/layout.css"` passed, with existing CRLF warning only.
- `npm run build -- --configLoader runner` passed from `web/`.

## 2026-06-14 - Corrected sidebar visual offset and stats placement

Goal: fix the previous visual regression where the stats panel still covered the right sidebar and sidebar cards did not visually balance against the scrollbar/gutter.

Completed:

- `web/src/ui/layout.css`
  - Adjusted `.side-body` to `padding: 11px 15px 11px 7px`, moving sidebar cards slightly left while keeping a larger right-side visual buffer for the scrollbar/gutter.
  - Added `overflow: hidden` to `.stage` so stage overlays cannot spill into sidebars.

- `web/src/main.js`
  - Moved `stats-gl` back to `document.body` with a fixed position that explicitly avoids the right sidebar: `right: calc(var(--side-w) + 16px)`.
  - Scaled the stats overlay to `0.62` and disabled pointer events, keeping it readable but much less intrusive.

Validation:

- `node --check web/src/main.js` passed.
- `git diff --check -- "web/src/main.js" "web/src/ui/layout.css"` passed, with existing CRLF warnings only.
- `npm run build -- --configLoader runner` passed from `web/`.
- Root-level `npm run build` was not used because root `package.json` is an empty `{}`; the actual frontend script lives in `web/package.json`.

Note:

- Existing non-button data visualization colors in `label-panel.js` and `map.js` still contain `#a78bfa`; those are map/metric colors, not button click states, so they were left unchanged for now.

## 2026-06-14 - Pre-review side panel refinement

Goal: finish two pre-review UX changes before handing the current work to Claude review.

Completed:

- `web/index.html`
  - Replaced the right sidebar `实时告警` area with `实时状态参数`.
  - Added a `完整` button and `#object-status-modal` for full parameter review without a 3D model preview.
  - Added a left sidebar bottom card `基地年度累计能源`.

- `web/src/ui/object-status-panel.js`
  - Added a unified object-status renderer for site / building / floor / workshop / line / device / topic segment style selections.
  - Right sidebar now shows a compact live-status parameter list.
  - Full popup shows all current parameters with value and unit fields.

- `web/src/main.js`
  - Connected 3D picking, topic segment picking, site switching, search focus, and asset-tree replacement to the new object status panel.
  - Default state now shows the current site parameters.
  - Topic layer controller now receives `alarmBody: null`, so topic summaries no longer overwrite the right sidebar status panel.

- `web/src/ui/overview.js`
  - Added daily-refresh-style yearly cumulative site energy data for electric, gas, heat, cold, and carbon equivalent.
  - Updated the left sidebar card whenever the active site changes.
  - Disabled the previous overview alarm-list write path so it cannot overwrite object status.

- `web/src/ui/layout.css`
  - Added aligned styles for the left yearly energy card, right object status list, and full parameter popup.

Validation:

- `node --check web/src/main.js` passed.
- `node --check web/src/ui/object-status-panel.js` passed.
- `node --check web/src/ui/overview.js` passed.
- `node --check web/src/ui/topic-layer-controller.js` passed.
- `npm run build -- --configLoader runner` passed from `web/`.

Next TODO:

- Browser smoke test object picking across building / device / topic segment and confirm the right panel updates visually without being overwritten by topic layer toggles.
- Replace demo-derived yearly energy values with `/api/energy/summary` or a dedicated daily rollup endpoint once backend real metering data is connected.

## 2026-06-14 - Sidebar scrollbar refinement

Goal: prevent the left and right sidebar vertical scrollbars from covering card content and topic-layer buttons.

Completed:

- `web/src/ui/layout.css`
  - Added thin sidebar scrollbar styling for standard/Firefox and WebKit/Chromium engines.
  - Changed scrollbar thumb to a translucent light gray that matches the neutral interaction color.
  - Added stable scrollbar gutter and slightly increased right padding inside `.side-body`, so cards and buttons no longer sit under the scrollbar.

Validation:

- `git diff --check -- "web/src/ui/layout.css" "topic-layer-dev-log.md"` passed, with only the existing CRLF warning for `layout.css`.
- `npm run build -- --configLoader runner` passed from `web/`.
## 2026-06-15 - API data wiring, alarm entry, production GET boundary, bundle split

Scope:
- Continue review items 3-6 after upload pipeline and duplicate right-panel removal were completed.

Changed:
- Added `GET /api/site-overview/:siteCode` in `backend/server.js`.
  - Aggregates site status from `sites`, `assets`, `alarm_events`, and `telemetry_data`.
  - Returns yearly energy fields for the left sidebar annual energy card.
  - Falls back to deterministic backend demo values only when telemetry is empty.
- Extended `GET /api/alarms` with `siteCode` filtering.
- Tightened API public GET boundary:
  - Always-public GETs are now limited to geocode/readiness/site geo/site search.
  - Demo GETs for assets, stations, topic layers, alarms, energy, model versions, and site overview are controlled by `PUBLIC_DEMO_GETS`.
  - In production, `PUBLIC_DEMO_GETS` defaults off unless explicitly set to `1`.
- Split right sidebar responsibilities:
  - `#alarm-body` was replaced by `#object-status-body-inline`.
  - Added independent `#alarm-list` and refresh button under a separate realtime alarm card.
- Added `web/src/ui/alarm-panel.js`.
  - Reads `/api/alarms?siteCode=&status=OPEN`.
  - Refreshes on button click and site switch.
- Added frontend API clients:
  - `fetchSiteOverview(siteCode)`
  - `fetchObjectStatus(assetCode)`
  - `fetchAlarms(...)`
- Updated `object-status-panel` to API-hydrate selected asset telemetry from `/api/assets/:assetCode`, while preserving local fallback rows for demo-only scene objects.
- Updated `overview` to render API site overview and yearly energy values when available, with local fallback if API is unavailable.
- Added Vite manual chunk splitting for `three`, `leaflet`, `stats`, and generic `vendor`.

Verification:
- `node --check backend/server.js`
- `node --check web/src/data/data-client.js`
- `node --check web/src/ui/alarm-panel.js`
- `node --check web/src/ui/object-status-panel.js`
- `node --check web/src/ui/overview.js`
- `node --check web/src/main.js`
- `npm run build -- --configLoader runner`

Notes:
- Production build passes.
- Bundle splitting is active, but `three` remains a large chunk because the app imports Three/WebGPU on the initial route. Further size work should use dynamic imports for the 3D runtime rather than simply hiding the warning.
- Browser tool was not available in this tool session, so normal in-browser smoke was not completed here.

## 2026-06-15 - Review fixes: WS telemetry, production readiness, upload risk note

Scope:
- Address review findings after items 3-6.

Changed:
- Reconnected frontend WebSocket telemetry path:
  - `createDataClient({ onTelemetry })` no longer drops messages.
  - `object-status-panel` exposes `applyTelemetry(deviceId, data)`.
  - When the current selected object matches the pushed `deviceId/assetCode`, WS telemetry updates the realtime status rows immediately.
  - Existing `/api/assets/:assetCode` hydration remains as the full-state fallback.
- Strengthened production readiness:
  - `/api/readiness` now reports `nodeEnv`, `productionNodeEnv`, `publicDemoGets`, and `streamingUpload`.
  - `productionNodeEnv` is part of the required readiness gate, so deployment with `NODE_ENV=development` is visibly blocked.
  - Frontend deployment check modal now surfaces `NODE_ENV`, public demo GET status, and buffered-vs-streaming upload status.
- Updated `DEPLOYMENT_READINESS.md`:
  - Production must set `NODE_ENV=production`.
  - Production must keep `PUBLIC_DEMO_GETS` unset or `0`.
  - Current model upload path is documented as a buffered MVP; production large BIM/IFC ingestion should move to streaming multipart or chunked/object-storage upload.
- Removed the unused `alarmBody` variable from `overview.js`.

Verification:
- `node --check backend/server.js`
- `node --check web/src/main.js`
- `node --check web/src/ui/object-status-panel.js`
- `node --check web/src/ui/overview.js`
- `npm run build -- --configLoader runner`

Notes:
- `overview.js` still contains a disabled `if (false)` branch from the old alarm panel. It no longer references old DOM variables and build passes, but the remaining stale block should be removed in a later encoding-cleanup pass because the file has legacy mojibake that made exact patch deletion unstable.

## 2026-06-16 - Platform Studio architecture skeleton and module registry

Scope:
- Absorb the reference O&M platform's strong software architecture while preserving this project's multi-base industrial park logic, electrical/thermal/energy topic layers, lightweight model style, and gray/green visual language.

Changed:
- Added `PLATFORM_STUDIO_REFACTOR_PLAN.md`.
  - Documents the target platform architecture: Platform Shell, Menu Registry, Page Registry, Layout Renderer, Card Registry, Data Binding Layer, Studio Tools, Runtime, and module workspaces.
  - Records what to copy from the reference system: module separation, layout-as-data, card registry, Studio/Runtime split, object-center operations, simulator, and card debugger.
  - Records what must stay ours: multi-base parks, industrial asset semantics, topic layers, supplier/model upload, lightweight 3D, and current neutral visual style.
- Added frontend platform skeleton under `web/src/platform/`.
  - `platform-config.js`: platform menu, page registry, card registry, and default layouts for cockpit, 3D, process, water quality, dosing, equipment, work order, network, alarms, video, safety, inspection, energy, analytics, admin, simulator, and card debugger.
  - `platform-shell.js`: left-sidebar module navigation and center-stage workspace overlay.
  - `layout-renderer.js`: JSON layout renderer using a configurable grid.
  - `card-registry.js`: first-pass renderers for KPI, line, table, list, timeline, scene, asset detail, station links, and module summary cards.
  - `data-bindings.js`: demo binding adapter; future API/WS/simulator bindings can replace these values without changing page layouts.
- Added a left-sidebar `平台模块` card in `web/index.html`.
- Connected `initPlatformShell()` in `web/src/main.js`.
  - `M02 三维` remains the native current Three.js runtime.
  - Other module buttons open data-driven workspace overlays on the center stage.
- Added platform shell/card/layout styles to `web/src/ui/layout.css`, keeping the current gray panel system and green health accent rather than copying the reference blue theme.

Verification:
- `node --check web/src/platform/platform-config.js`
- `node --check web/src/platform/card-registry.js`
- `node --check web/src/platform/layout-renderer.js`
- `node --check web/src/platform/platform-shell.js`
- `node --check web/src/main.js`
- `npm run build -- --configLoader runner`

Notes:
- Production build passes.
- Vite still reports the known `three` chunk >500KB warning. This is expected until the 3D runtime is dynamically imported or split into a separate route.
- The reference `app-config.json` only exposed cockpit/equipment layout samples, so this implementation uses the reference protocol pattern instead of depending on an incomplete export.

## 2026-06-25 - 山海鲸供应商方案审核与集成开发说明

Scope:
- Review supplier document `E:\Codex_project\mrzhaofu\tech\mow.txt` for replacing part of the current self-built frontend and middle-platform channel deployment work.

Changed:
- Added `SHANHAIJING_VENDOR_INTEGRATION_DEV.md`.
  - Summarizes supplier strengths: zero-code editor, viewer deployment, data manager, report portal, GIS/3D integration, IoT/video protocols, CSaaS/private deployment, iframe/postMessage/API/SSO integration.
  - Defines the recommended hybrid architecture: supplier product handles mature visualization/runtime/editor/report delivery; this project retains business data, asset semantics, EMS/topic layers, security, deployment readiness, and fallback Three.js runtime.
  - Provides Claude Code implementation tasks for vendor config, backend API proxy, iframe runtime component, postMessage bridge, platform registry integration, asset mapping, readiness checks, and phased acceptance criteria.
  - Lists supplier confirmation questions for licensing, offline deployment, postMessage schema, API capability, SAML2.0, viewer Web sharing, data manager outputs, video authorization, and model/runtime performance.

Notes:
- Do not hardcode supplier credentials or tokens.
- Do not replace existing Three.js runtime immediately; keep it as fallback and as the project-owned business/EMS demonstration surface.
- Production postMessage must use origin allowlists and action/payload validation.

## 2026-06-25 - Phase A: 山海鲸运行端 iframe 嵌入 + 安全 postMessage 桥 + 后端配置接口

Scope:
- 按 SHANHAIJING_VENDOR_INTEGRATION_DEV.md 落地 Phase A：只做运行端嵌入 + 安全桥 + 后端供应商配置接口。不碰编辑端嵌入、SAML2.0、供应商项目管理 API、真实账号登录。

前置修复 (重要):
- 发现 `backend/server.js` 在 commit 9a33987 被意外截断为 1 行 mojibake (`1 insertion(+), 3075 deletions(-)`)，即项目记录在案的 PowerShell/BOM 写入损坏。已从 commit fed5a7f 恢复完整 3075 行 Express 服务 (readiness/alarms/energy/model/supplier 等端点齐全)，`node --check` 通过，与当前 `lib/batch-ingestor.js` (BatchIngestor/add/addAlarmEval/setAlarmEvaluator/getMetrics/close) API 兼容。未 commit，仅恢复工作区。

Changed:
- 配置层:
  - 新增 `config/vendor-shanhaijing.example.json` (enabled/runtimeOrigin/runtimeUrl/editorOrigin/editorUrl/allowedOrigins/visitorMode/ssoMode/apiBaseUrl/projectId/featureFlags.*，无任何凭证)。
  - `.env.example` 增加 `SHANHAIJING_ENABLED/_RUNTIME_URL/_RUNTIME_ORIGIN/_EDITOR_URL/_EDITOR_ORIGIN/_API_BASE_URL/_API_USERNAME/_API_PASSWORD/_API_TOKEN/_ALLOWED_ORIGINS`，全部空值。
  - `.gitignore` 忽略 `config/vendor-shanhaijing.local.json` (example 保留入库)。
- 后端:
  - 新增 `backend/vendor-shanhaijing.js`: loadVendorConfig(env>local.json>默认，凭证只来自 env)、getPublicVendorConfig (只返回公开字段，绝不返回账号/密码/token/apiBaseUrl)、getVendorReadiness (4 字段)、validateProductionVendorConfig (enabled=true 时强制非空且非 * 的 allowedOrigins + runtimeOrigin)、registerVendorRoutes。
  - `backend/server.js` 增量接线: require vendor 模块; `ALWAYS_PUBLIC_GETS` 增 `/vendor/shanhaijing/config`; `validateProductionConfig` 增供应商生产校验; `/api/readiness` 增 `checks.vendor` (不纳入 ready 硬门槛); 注册 `GET /api/vendor/shanhaijing/config` (公开) 与 `POST /api/vendor/shanhaijing/message-audit` (需登录，DB 表缺失回退日志)。
- 前端:
  - 新增 `web/src/platform/vendor-iframe.js`: 拉取公开配置; enabled=false 或 runtimeUrl 空 → 渲染"未启用"空态并返回 `state=disabled` 让壳回退 layout; 启用则 sandbox iframe + loading/error 状态; 默认入站 handlers 审计 + 派发 `vendor:*` 自定义事件。
  - 新增 `web/src/platform/vendor-bridge.js`: sendVendorMessage (出站 action 白名单 + targetOrigin 锁死 runtimeOrigin，禁 *); createVendorMessageListener (入站逐条校验 origin∈allowedOrigins/action 白名单/payload 对象; "*" 不当通配放行); postMessageAudit best-effort。禁 eval/Function/任意跳转/storage。
  - `web/src/data/data-client.js` 增 fetchVendorConfig/normalizeVendorConfig/disabledVendorConfig。
- 平台壳:
  - `web/src/platform/platform-config.js`: PAGE_REGISTRY.mode 支持 native-3d/layout/vendor-runtime/vendor-editor; 13 业务模块 (cockpit/process/water-quality/dosing/equipment/workorder/network/alarms/video/safety/inspection/energy/analytics) 标 vendor-runtime; twin-3d 仍 native-3d; admin/simulator/card-debugger/bigscreen 仍 layout。
  - `web/src/platform/platform-shell.js`: vendor-runtime 启用→中区挂 iframe 并持有 cleanup; 未启用/出错→回退 renderPlatformLayout 骨架; 切页/native-3d 自动拆卸 iframe 与 message 监听。
  - `web/src/ui/layout.css`: 增 vendor-runtime 容器/iframe/loading/error/disabled 样式。
- 文档: `DEPLOYMENT_READINESS.md` 增 §2 vendor readiness 字段与 §11 供应商运行端集成章节。

Security:
- 凭证只走 env，公开配置接口无任何 secret (运行时验证 hasSecret=false)。
- 生产 enabled=true 且 allowedOrigins 空或含 * 时后端拒绝启动。
- postMessage targetOrigin 禁 *；入站 origin/action/payload 三重校验。

Verification:
- `node --check backend/server.js / backend/vendor-shanhaijing.js / web/src/main.js / web/src/platform/platform-shell.js / web/src/platform/platform-config.js / web/src/platform/vendor-iframe.js / web/src/platform/vendor-bridge.js / web/src/data/data-client.js` 全部通过。
- 供应商配置逻辑运行时冒烟通过 (默认 disabled 无 secret; 启用后 readiness 正确; 通配 origin 被生产校验拦截)。
- `npm run build -- --configLoader runner` 通过 (仅遗留 three chunk >500KB 已知告警)。
- PAGE_REGISTRY 模式校验: vendor-runtime 13 个 / native-3d 仅 twin-3d / layout 4 个。

Next TODO (Phase B/C/D):
- Phase B: vendor_asset_bindings / JSON 映射 + locateAsset/openStation/switchSite 双向联动 + assetSelected→右侧对象状态实时刷新。
- Phase C: backend token 缓存与刷新 + project list/add/copy 代理 + RBAC 限管理员。
- Phase D: vendor-editor 编辑端 iframe (本轮仅预留 mode，不启用) + SAML2.0/SSO + admin/studio 权限边界。
- `vendor_message_audit` 建表 (db/init.sql) 以替代当前日志回退。
- 浏览器联调 (本环境 Vite optimizer 受限) 验证 iframe 加载/失败空态/入站消息审计。

## 2026-06-26 - Phase B/C/D: 供应商资产映射联动 + API 代理骨架 + 编辑端/SSO 骨架

Scope:
- 在 Phase A 基础上一次性推进 B/C/D 可运行骨架，严格安全边界：不硬编码凭证、默认关闭一切远程联调、保留 Three.js runtime 与业务后端。

Changed:
- DB (独立幂等迁移，不动 init.sql 已有表):
  - 新增 `db/migrations/vendor-shanhaijing.sql`：`vendor_projects` / `vendor_asset_bindings` (含 vendor+site+asset 唯一索引) / `vendor_message_audit` (BIGSERIAL)，全部 `CREATE TABLE IF NOT EXISTS`。
- 后端 (`backend/vendor-shanhaijing.js` 大幅扩展 + `server.js` 增量接线):
  - 配置层增 `editorEnabled/projectProxyEnabled/allowRemoteCalls/ssoEnabled/ssoIssuer/ssoEntryPoint/ssoCert/tokenCacheTtl` (凭证/safety 字段仅 env)。
  - `ensureVendorSchema(q)`：启动时读迁移 SQL 经 `pool.query` 应用；失败不阻塞主服务。
  - Phase B 接口：`GET/POST/PUT/DELETE /api/vendor/shanhaijing/bindings`、`GET /api/vendor/shanhaijing/projects`、`POST /api/vendor/shanhaijing/projects/local`；写操作校验 siteCode/assetCode/vendorElementId；upsert 走唯一索引。
  - Phase C 接口：`POST /auth/token`、`GET/POST /remote-projects`、`POST /remote-projects/copy`；admin only；`callVendorApi` 带 AbortController 超时 + baseUrl origin 校验；`projectProxyEnabled && allowRemoteCalls && apiConfigured` 全满足才发请求，否则 `proxyNotReady` 返回 501/502；token 缓存服务端内存 (`tokenCache` Map + TTL)，永不下发。
  - Phase D 接口：`GET /editor-config` (admin only)、`GET /sso/metadata` (stub)、`POST /sso/assertion` (stub 501，不造假 SAML)。
  - readiness 增 `shanhaijingApiConfigured/shanhaijingProjectProxyEnabled/shanhaijingTokenMode/shanhaijingRemoteApiSafe/shanhaijingEditorConfigured`；生产校验扩展 editor/sso/proxy。
  - `server.js`：WRITE_RULES 增 bindings(OPS_UP)/projects-local(OPS_UP)；start() 在 applySchema 后调 `ensureVendorSchema(q)`；公开 GET 仍只 `/vendor/shanhaijing/config`。
- 前端:
  - `vendor-bridge.js` 增出站语义封装 `locateAsset/openStation/switchSite` (只构造白名单 payload，校验仍在 sendVendorMessage)。
  - `vendor-iframe.js` 重构为通用 `mountIframe`，新增 `renderVendorEditor` (严格门禁：editorEnabled+editorUrl+editorOrigin+admin 角色，缺失显示 disabled/forbidden；编辑端 sandbox 去掉 popups/forms)。
  - `data-client.js` 增 `fetchVendorBindings/saveVendorBinding/updateVendorBinding/deleteVendorBinding/fetchVendorProjects/createVendorProjectLocal/fetchVendorEditorConfig/fetchVendorSsoMetadata`。
  - `platform-config.js` 增 `vendor-editor` 页面 (mode vendor-editor，仅 ADMIN/SUPER_ADMIN)。
  - `platform-shell.js` 处理 vendor-editor 模式；暴露 `vendorBridge` API (locateAsset 解析绑定后发送 / openStation / switchSite)，跟踪活动 `vendorSend`。
  - `main.js` 接入 `vendor:asset-selected→objectStatusPanel`、`vendor:alarm-selected→alarmPanel.refresh`、`vendor:station-selected→站房入口(预留)`、`vendor:runtime-error→toast`；暴露 `window.__vendor` 出站桥。
- 配置/文档: `config/vendor-shanhaijing.example.json` + `.env.example` 增 Phase C/D 字段 (全空值/说明)；`DEPLOYMENT_READINESS.md` §2 增 readiness 字段、§11 扩为 A/B/C/D + §11.8 人工待提供清单。

Security:
- 公开配置/编辑端配置运行时验证无 secret (apiToken/username/password/apiBaseUrl/ssoCert/allowRemoteCalls 均不在对外接口)。
- 远程供应商 API 默认不调用 (PROJECT_PROXY_ENABLED=0 且 ALLOW_REMOTE_CALLS=0)；token 仅服务端内存；所有远程请求带超时 + origin 校验；代理/编辑端 admin only。
- postMessage targetOrigin 锁死 (runtime/editor origin)，禁 *；入站 origin/action/payload 三重校验；编辑端 sandbox 更严。
- SAML 断言接口 stub 501，不生成假登录态；SSO 证书只走 env。

Verification:
- `node --check` 全过：backend/server.js、backend/vendor-shanhaijing.js、web/src/main.js、platform-shell.js、platform-config.js、vendor-iframe.js、vendor-bridge.js、data-client.js。
- vendor 模块运行时冒烟：15 路由注册正常；默认 readiness 全 false/none、remoteApiSafe=true；公开配置无 secret。
- `npm run build -- --configLoader runner` 通过 (仅遗留 three chunk 告警)。

Next TODO (需人工/真实供应商信息):
- 真实运行端/编辑端 URL+origin、供应商 API base_url+凭证、postMessage 正式 action/payload schema、elementUID 稳定性。
- SAML IdP Issuer/Entry Point/证书 (仅 env)。
- 批准联调后置 PROJECT_PROXY_ENABLED=1 + ALLOW_REMOTE_CALLS=1，并在 auth/token 解析真实 token 写入服务端缓存。
- 浏览器联调 (本环境 Vite optimizer 受限) 验证 iframe/双向联动/编辑端门禁。


