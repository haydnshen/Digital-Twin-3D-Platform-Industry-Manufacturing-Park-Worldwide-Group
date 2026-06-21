# Topic layer bindings guide

Use `topic-bindings-template.csv` or the `topic-bindings` sheet in the Excel import template to map real assets into the 3D topic layers.

Columns:

| column | required | meaning |
|---|---:|---|
| site_code | yes | Site code from `sites` sheet, for example `SITE-EAST-01`. |
| system_code | yes | `ELECTRICAL`, `THERMAL`, or `ENERGY`. |
| asset_code | yes | Existing asset code from the `assets` sheet. |
| semantic_role | yes | Asset role in this topic layer, for example `station`, `trunk`, `supply`, `return`, `meter`, `station-equipment`. |
| station_kind | no | Drilldown window type: `substation`, `thermal-station`, `air-compressor-station`, `chiller-station`. |
| segment_code | no | Stable code for a cable or pipe segment. |
| route_order | no | Drawing and summary order for segments. |
| from_asset_code | no | Upstream asset or station code. |
| to_asset_code | no | Downstream asset, building, workshop, or station code. |
| flow_direction | no | `outbound`, `inbound`, `supply`, `return`, or vendor-specific value. |
| phase | no | Electrical phase or system branch label. |

Import behavior:

- The system imports `sites`, `assets`, `points`, then `topic-bindings` in one transaction.
- Rows referencing an unknown `site_code` or `asset_code` are skipped instead of breaking the whole import.
- Extra columns are preserved in the binding `properties` JSON for vendor-specific data.
- Re-importing the same binding updates the existing row.

Production topology coordinates:

- Add an extra column named `route_points`, `routePoints`, or `points` to describe a real cable/pipe route.
- Supported JSON format: `[[x,y,z],[x,y,z],[x,y,z]]`.
- Supported compact CSV format: `x,y,z;x,y,z;x,y,z`.
- Coordinates are scene-space coordinates. Use `y=1.2` for ground thermal pipes and `y=1.8` or higher for electrical bridge/cable trays.
- When route points are present, the topic layer draws the real polyline. When absent, the frontend uses a demo fallback route so the layer remains visible.

Example:

```csv
site_code,system_code,asset_code,semantic_role,station_kind,segment_code,route_order,from_asset_code,to_asset_code,flow_direction,phase,route_points
SITE-EAST-01,ELECTRICAL,ELEC-SEG-01,trunk,,ELEC-SEG-01,1,SUBSTATION-01,B01,outbound,A/B/C,"[[-80,1.8,-40],[-20,1.8,-22],[36,1.8,-10]]"
SITE-EAST-01,THERMAL,THERM-SEG-01,supply,,THERM-SEG-01,1,HEAT-EX-01,B02,supply,供水,"-72,1.2,28;-30,1.2,18;42,1.2,12"
```
