# 模型交付与上传 SOP（仅 GLB/glTF 直传）

> 运行时已移除自动模型转换。此前 IFC/STEP/FBX 在服务端 worker 中被「伪转换」成改名 `.glb`，
> 导致观众端加载必崩（静默故障）。自本版起，平台**只接受 Web 原生可渲染的 glTF 2.0 容器格式（.glb / .gltf）**，
> 一切格式转换一律在**交付端离线完成**后上传成品。

## 1. 原则

- 上传入口只接受 `.glb` / `.gltf`，其余格式（IFC/STEP/FBX/OBJ/ZIP）直接 `415` 拒绝。
- 上传时校验 glTF/GLB 载荷头（GLB magic `glTF` / glTF JSON 起始），伪造扩展名会被拒绝。
- glTF 是 Khronos 的 Web 3D 事实标准，Blender/IfcOpenShell 等专业工具原生导出，交付端转换是行业惯例。

## 2. 离线转换（交付端，一次性）

| 源格式 | 推荐工具 | 命令示例 |
|---|---|---|
| IFC / BIM | IfcOpenShell (`IfcConvert`) | `IfcConvert input.ifc output.glb` |
| FBX / OBJ / 通用 | Blender（glTF 2.0 导出） | 文件 → 导出 → glTF 2.0 (.glb) |
| 压缩 / 优化 | gltf-transform / gltfpack | `gltf-transform optimize in.glb out.glb --compress draco` |

转换后务必在浏览器 Three.js 场景验证几何、材质、坐标与单位（米）正确后再上传。

## 3. 上传路径

### A. 平台单文件上传（绑定到资产）

```http
POST /api/model-uploads?assetCode=SUBSTATION-01&siteCode=SITE-EAST-01
Content-Type: application/octet-stream
Authorization: Bearer <token>
# body = .glb 二进制
```

- 成功后自动创建 `model_versions` 记录（`status='CONVERTED'`），并绑定 `assets.model_ref`。
- 公开 URI：`/uploaded-models/{siteCode}/{assetCode}/{uploadId}/{filename}`。

### B. 批量绑定（UAIR 映射，适合园区级分批交付）

先上传 GLB（或经对象存储/CDN 分发），再一次性把 `assetCode → modelRef` 映射写入：

```http
POST /api/models/bind
Authorization: Bearer <token>
Content-Type: application/json

{
  "bindings": [
    { "assetCode": "SUBSTATION-01", "modelRef": "/uploaded-models/SITE-EAST-01/SUBSTATION-01/upload-xxx/substation.glb" },
    { "assetCode": "CHILLER-01", "modelRef": "/models/suzhou_campus/main_plant/floor_11/chiller.glb" }
  ]
}
```

- `modelRef` 仅允许 `/uploaded-models/...`、`/models/...` 或 `http(s)://` URI。
- 绑定后前端 `loadOverride` 优先用后端 `model_ref`，3D 拾取、告警高亮、传感器槽位即命中真实精模。

## 4. glTF 优化建议

- 网格压缩：Draco（前端已内置 DRACOLoader）或 meshopt。
- 纹理：KTX2/Basis（前端已内置 KTX2Loader），避免超大 PNG/JPG。
- LOD：近/中/远三级，最远级可复用程序化切片兜底。
- 单文件建议 < 50MB，超大模型按楼宇/设备拆分上传。

## 5. 验证

1. `GET /api/model-versions?assetCode=SUBSTATION-01` → `status=CONVERTED`、`file_available=true`。
2. 浏览器打开 `/uploaded-models/.../model.glb` 应能下载。
3. 前端 `twin-3d` 中确认精模替换占位、可拾取、告警可高亮。
4. `GET /api/readiness` → `checks.storageMode` 为 `s3`（启用对象存储）或 `local`。

## 6. 存储

- 默认本地卷（`model-uploads`）；生产建议启用对象存储（S3/MinIO/OSS），见 `.env.example` 的 `S3_*` 变量。
