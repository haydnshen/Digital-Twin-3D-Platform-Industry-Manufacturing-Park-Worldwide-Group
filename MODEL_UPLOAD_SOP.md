# Model Upload And Manual Placement SOP

This project supports two deployment paths for 3D model files.

## A. Platform Upload Path

Use the frontend `上传模型` modal.

1. Log in with an account that has `ADMIN` or `SUPER_ADMIN` permission.
2. Open `模型迭代 -> 上传模型`.
3. Choose a model file.
4. Fill `目标槽位 assetCode`.
   - Example: `SUBSTATION-01`, `HEAT-EX-01`, `AIR-STATION-01`, `CHILLER-01`, or a runtime building/device slot.
5. Click `确认提交转换`.
6. Backend stores the file under:
   - `backend/storage/model-uploads/{siteCode}/{assetCode}/{uploadId}/`
7. Backend creates a `model_versions` record.

Supported upload extensions:

- Directly usable: `.glb`, `.gltf`
- Conversion queue placeholder: `.ifc`, `.step`, `.stp`, `.fbx`, `.obj`, `.zip`

Status meaning:

- `CONVERTED`: file is already GLB/GLTF and can be referenced immediately.
- `QUEUED_FOR_CONVERSION`: file is safely stored, but a real conversion worker is still required.

Public model URI format:

- `/uploaded-models/{siteCode}/{assetCode}/{uploadId}/{filename}`

The upload API is:

```http
POST /api/model-uploads?filename=model.glb&siteCode=SITE-EAST-01&assetCode=SUBSTATION-01
Content-Type: application/octet-stream
Authorization: Bearer <token>
```

## B. Manual Site Placement Path

Use this when a site engineer must place files without using the upload UI.

1. Put model files under the controlled project directory:
   - `backend/storage/model-uploads/manual/{assetCode}/{version}/`
2. Do not place files outside the project directory.
3. Use safe filenames:
   - letters, numbers, `-`, `_`, `.`
   - avoid spaces and Chinese punctuation in filenames
4. Use `/uploaded-models/...` as the frontend-visible URI.

Example:

```text
backend/storage/model-uploads/manual/SUBSTATION-01/v2026-06/substation.glb
/uploaded-models/manual/SUBSTATION-01/v2026-06/substation.glb
```

Then insert or update `model_versions`:

```sql
INSERT INTO model_versions
  (id, asset_code, slot_ref, model_ref, file_uri, file_format, version_label, status, metadata)
VALUES
  ('model-substation-manual-v2026-06', 'SUBSTATION-01', 'SUBSTATION-01',
   '/uploaded-models/manual/SUBSTATION-01/v2026-06/substation.glb',
   '/uploaded-models/manual/SUBSTATION-01/v2026-06/substation.glb',
   'glb', 'manual-v2026-06', 'CONVERTED',
   '{"source":"manual-placement"}'::jsonb)
ON CONFLICT (id) DO UPDATE SET
  model_ref=EXCLUDED.model_ref,
  file_uri=EXCLUDED.file_uri,
  status=EXCLUDED.status,
  updated_at=NOW();
```

Optionally update the asset reference:

```sql
UPDATE assets
SET model_ref='/uploaded-models/manual/SUBSTATION-01/v2026-06/substation.glb',
    parameters = parameters || '{"slotBinding":{"slotRef":"SUBSTATION-01","modelRef":"/uploaded-models/manual/SUBSTATION-01/v2026-06/substation.glb"}}'::jsonb,
    updated_at=NOW()
WHERE asset_code='SUBSTATION-01';
```

## C. Verification

1. Open:
   - `/api/model-versions?assetCode=SUBSTATION-01`
2. Confirm:
   - `status` is `CONVERTED`
   - `file_available` is `true`
3. Open the public URI in browser:
   - `/uploaded-models/.../model.glb`
4. Open the frontend station modal and confirm the model reference is visible or preview-ready.

## D. Future Conversion Worker Hook

Current conversion is a placeholder. For production conversion, connect one of:

- Blender batch conversion
- IfcConvert
- Vendor lightweight model service
- Object storage event callback

The worker should update `model_versions.status` from `QUEUED_FOR_CONVERSION` to `CONVERTED` or `FAILED`, and set `model_ref` / `file_uri` to the converted GLB/GLTF output.
