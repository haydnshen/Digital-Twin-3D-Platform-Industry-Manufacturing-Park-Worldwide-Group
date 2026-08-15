# 变更说明 (Changelog)

## 2026-08-15 — 移除运行时模型转换，改人工作业 GLB 直传 + 模型管线硬化

### 背景

原架构含一个 `model-converter` 异步 worker，负责把 IFC/STEP/FBX 转成 GLB。但转换命令未接入真实工具时是 no-op 桩（仅 `fs.copyFile` 改名），导致上传 IFC/STEP/FBX 后观众端加载必崩（静默故障，即客户就绪报告 A2 阻断项）。同时 3D 内容依赖程序化 DXF 切片，源文件未入库、现场不可重生成。

本次变更的核心方向：**取消运行时模型转换**（转换下沉到交付端离线完成），**3D 内容改人工建模 GLB 上传**（程序化切片降级为兜底底图），并补齐模型管线硬化。

### 移除

- 删除 `model-converter` 服务与整个目录：`docker-compose.yml` / `docker-compose.prod.yml` 移除 model-converter 服务；删除 `model-converter/`（Dockerfile / index.js / package.json 等）。
- 删除重试转换端点 `PATCH /api/model-versions/:id/retry-conversion`。
- 移除转换相关环境变量 `CONVERTER_COMMAND` / `CONVERTER_POLL_MS` / `CONVERTER_PARALLEL`（`.env.example`）。

### 新增

- **GLB/glTF 直传 + fail-fast 校验**：上传入口仅接受 `.glb` / `.gltf`，其余格式（IFC/STEP/FBX/OBJ/ZIP）一律 `415`；并校验 glTF/GLB 载荷头（GLB magic `glTF` / glTF JSON 起始），伪造扩展名拒绝。
- **批量模型绑定** `POST /api/models/bind`（UAIR 映射骨架）：把 `assetCode → modelRef` 批量写入资产，供 3D 拾取、告警高亮命中真实精模（`ADMIN_UP` 权限）。
- **前端 LOD 距离门控加载**：`AssetTwinEngine` 新增 `setCamera` / `requestOverride` / `updateLod`，相机远离保持占位、靠近阈值（60m）才异步加载精模，避免海量精模一次性拉爆带宽/显存。
- **TimescaleDB 压缩策略**：`telemetry_data` 7 天前 chunk 自动列式压缩（不删数据）；附保留策略模板（需手动启用）。

### 优化

- `GET /api/readiness` 新增 `checks.storageMode`（`local` / `s3`）。
- `db/init.sql` 更新 `model_versions.status` 注释，移除转换状态语义。
- `monitoring/RUNBOOK.md` 模型故障条目改为「模型上传被拒」排查指引。

### 文档

- 重写 `MODEL_UPLOAD_SOP.md`：交付端离线转换（Blender / IfcOpenShell / gltf-transform）→ 上传 / 批量绑定 → glTF 优化建议 → 验证 → 存储。

### 验证

- `node --check backend/server.js` 通过
- `npm run build`（web，71 modules）通过
- `docker compose config`（dev / prod）通过

### 影响与后续

- 运行时不再做任何模型格式转换；供应商须按 SOP 交付标准 GLB。
- 程序化 DXF 切片保留为 GLB 未就绪时的兜底底图 + 最远 LOD 级。
- 内容缺口（真实精模 GLB、真实告警阈值）仍需供应商/客户提供；代码已做到「内容到位即生效」。
