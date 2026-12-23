# 变更说明 (Changelog)

## 2026-12-23 — 站房模型页面内上传替换 + 融合 main 的 MQTT 加固

- **站房模型**：管理员登录后在「工具 → 系统管理 → 站房模型」选文件、预览、确认替换，立即生效；可恢复历史版本或撤下。上传、绑定、审计在同一事务内，失败时线上模型不变。
- **修复上传链路**：带资产编码上传必报 500；首次登录没有改密入口导致管理员无法操作；`init.sql` 在每次启动时把模型引用重置为种子值；中文文件名上传后 404；CSP 拦截 GLB 内嵌贴图；模型加载失败时显示占位方块。
- **访客可见站房模型**：公开演示站免登录即可查看；德国园区不再加载苏州模型。原始文件名与上传账号不返回给访客。
- **海报入库**，缺失的 `/posters`、`/models`、`/uploaded-models` 返回 404 而不是首页。
- **合并 main**：数据库首启重试、EMQX 密码同步、MQTT watchdog；启动顺序固定为 模型/资产 → MQTT 账号 → 阈值 → 连接。
- **CI**：新增模型上传集成测试，以及「重启 + 访客免登录」复测。

## 2026-12-22 — 首页改为「实时数据的书本」，三维打通四级下钻，全站数据同源

### 新增

- **书本式首页与 77 页目录**（`web/index.html` + `web/src/book/`）：打开链接即访客；封面 + 三张实时卡 + 目录；每页有页码、面包屑、上一页/下一页，链接可分享、刷新留在原页；600 台设备各有一页。不依赖 three.js。
- **三维驾驶舱独立页**（`web/cockpit.html`）：园区 → 车间 → 产线 → 设备四级下钻、面包屑、搜索到设备、真实加载进度与失败出口；可直接打开，也可嵌入书本。
- **园区模型**（`web/src/model/`）：前端、后端、仿真器共用一份，逐级求和一致。
- `GET /api/live/snapshot?site=`：园区实时快照，数据中断 45 秒后回退为模型推算并标明来源。
- `GET /api/auth/options`：是否开放自助注册。
- 环境变量 `DEMO_PLANT_SYNC` / `TELEMETRY_PERSIST_MS` / `TELEMETRY_RETENTION_HOURS`，见 `docs/VPS_CLOUDFLARE_DEMO_DEPLOY.md`。

### 修复

- 匿名发送畸形 WebSocket 帧、PostgreSQL 重启会让后端进程退出；MQTT 鉴权失败后不再重连。
- 不存在的 `/assets/*` 返回首页 HTML 导致旧缓存白屏；未知 `/api/*` 返回 JSON 404。
- 匿名响应剔除口令字段；日志不再打印初始密码；公网访问 `/metrics` 返回 404。
- 仿真器不再内置默认口令。

### 移除

- 登录页首屏、单页旧布局与不再引用的平台卡片模块（`web/src/platform/`、`ui/layout.*` 等）。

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
