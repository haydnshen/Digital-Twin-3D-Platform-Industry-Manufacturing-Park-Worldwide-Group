# Deployment Readiness Guide

This guide turns the EMS/topic-layer demo into a repeatable deployment and acceptance workflow.

## 1. Build And Start

### 1.1 Local Development

From the project root:

```powershell
cd "E:\Codex_project\three D industrial park"
cd web
npm run build -- --configLoader runner
cd ..
node backend/server.js
```

Run API tests against a running backend:

```bash
cd backend
npm test
```

### 1.2 Production Deployment

1. Copy and fill `.env`:
   ```bash
   cp .env.example .env
   # 必须替换所有 <MUST_SET_IN_PROD> 占位符为真实强密码/域名
   ```
2. Run the production environment pre-check:
   ```bash
   node scripts/prod-env-check.js
   ```
3. Start with the hardened production compose file:
   ```bash
   docker compose -f docker-compose.prod.yml up -d --build
   ```
4. Place the provided `nginx/nginx.conf` (or your own Traefik/ALB equivalent) in front of the backend for HTTPS termination. The production compose exposes backend only on `127.0.0.1:3000`.

### 1.3 Required Production Environment Variables

| Variable | Requirement |
|---|---|
| `NODE_ENV` | Must be `production`. |
| `JWT_SECRET` | ≥ 32 chars, cryptographically random. |
| `SEED_PASSWORD` | Strong, not the default `Twin@2026`. |
| `POSTGRES_PASSWORD` / `PGPASSWORD` | Strong, ≥ 12 chars. |
| `MQTT_PASSWORD` | Strong, matches `backend_ingestor` in EMQX. |
| `EMQX_DASHBOARD_PASSWORD` | Strong. |
| `CORS_ORIGIN` | Exact frontend origin, e.g. `https://twin.example.com`. `*` is rejected. |
| `PUBLIC_DEMO_GETS` | Must be `0`. |
| `DEMO_PUBLIC_SLOT_BINDING` | Must be `0` or unset. |
| `HELMET_CSP` | Recommended `strict` for CSP headers. |

Do not hard-code passwords or tokens in source files. Use environment variables.

## 2. Readiness Check

Open the frontend and use:

- Right panel -> `部署检查`

Or call:

```text
GET /api/readiness
```

Expected deployable demo status:

- `database`: true
- `sites`: greater than 0
- `assets`: greater than 0
- `topicBindings`: greater than 0
- `telemetry24h`: greater than 0
- `modelVersions`: greater than 0
- `frontendDist`: true
- `productionNodeEnv`: true
- `jwtSecretStrong`: true
- `corsNotWildcard`: true
- `publicDemoOff`: true
- `demoSlotBindingOff`: true
- `helmetCsp`: true (recommended)
- `streamingUpload`: true
- `batchIngestor`: 含 `buffered`, `inserted`, `flushed`, `errors`
- `editorDist`: 自托管 three-editor 构建产物是否就位 (`editor/dist/index.html`，由后端 `EDITOR_DIST` 静态托管于 `/editor`)。可选字段，缺失仅影响 13 个业务模块的三维运行端嵌入（回退 layout 骨架），不影响 `ready` 硬门槛。

> 三维编辑/运行端已由商业山海鲸全量替换为自托管开源 three-editor（同源 iframe，无 SaaS / 无凭证 / 无环境变量）。详见 `THREE_EDITOR_INTEGRATION.md`。原 `vendor.shanhaijing*` readiness 字段与 `SHANHAIJING_*` 环境变量已移除。

`jwtSecretStrong=false`, `corsNotWildcard=false`, `publicDemoOff=false`, or `demoSlotBindingOff=false` are acceptable only for local development and will make `/api/readiness` return `ready=false` in production.

## 3. Login And Write Permissions

Write actions require an ADMIN or SUPER_ADMIN token:

- Slot binding save
- Supplier package submission
- Supplier package approval/rejection
- Asset import

Frontend path:

- Right panel -> `登录授权`

The backend seeds `super` and `admin` only when the `users` table is empty. Replace the default seed password immediately after first login.

## 4. Topic Layer Data

Import order:

1. `sites`
2. `assets`
3. `points`
4. `topic-bindings`

Templates:

- `/templates/sites-template.csv`
- `/templates/assets-template.csv`
- `/templates/points-template.csv`
- `/templates/topic-bindings-template.csv`
- `/templates/topic-bindings-guide.md`

Electrical and thermal route coordinates are supported through `route_points`, `routePoints`, or `points`.

Examples:

```csv
SITE-EAST-01,ELECTRICAL,ELEC-SEG-01,trunk,,ELEC-SEG-01,2,SUBSTATION-01,BUILDING-01,outbound,A/B/C,"[[-86,1.8,-38],[-42,1.8,-30],[12,1.8,-18],[58,1.8,-8]]"
SITE-EAST-01,THERMAL,THERM-SEG-01,supply,,THERM-SEG-01,2,HEAT-EX-01,BUILDING-02,supply,supply-water,"-76,1.2,34;-30,1.2,22;18,1.2,14;62,1.2,20"
```

## 5. Model Files

Served model path:

```text
backend/public/models/
```

Public URL:

```text
/models/...
```

Current demo station models:

- `/models/stations/substation-demo.gltf`
- `/models/stations/thermal-demo.gltf`
- `/models/stations/air-compressor-demo.gltf`
- `/models/stations/chiller-demo.gltf`

Model version records are stored in `model_versions`.

`GET /api/model-versions` returns `file_available`:

- `true`: the model URI is remote `http(s)` or exists in served local model paths.
- `false`: the database has a model reference, but the file has not been deployed yet.

## 6. Supplier Integration Workflow

Frontend path:

- Right panel -> `厂家接入`

Workflow:

1. Supplier submits vendor name, system type, model/API reference, and scope.
2. Admin reviews the package.
3. Admin approves, rejects, or marks it as legacy-system iteration.
4. Approval creates a `model_versions` row.
5. Model file availability is shown in the supplier package list.

## 7. Offline Demo Seed

`db/init.sql` includes an offline EMS seed:

- Station assets
- Electrical/thermal semantic routes
- 24h telemetry rows
- Topic layer bindings
- Approved model version metadata
- Low-poly station model file references

This lets the platform demonstrate telemetry-driven topic layers before customer gateways are connected.

## 8. Acceptance Checklist

For a customer-facing demo:

- 前端构建产物 (`web/dist` + `editor/dist`) 由多阶段 Dockerfile 在 `docker compose up -d --build` 时自动构建进后端镜像(自包含)；仅非 Docker 本地运行才需手动 `cd web && npm run build` / `cd editor && npm run build`。
- Run `node scripts/prod-env-check.js` and confirm `[PASS]`.
- Start backend successfully with `NODE_ENV=production`.
- Confirm backend refuses to start if `CORS_ORIGIN=*`, default `SEED_PASSWORD`, or `PUBLIC_DEMO_GETS=1`.
- Keep `PUBLIC_DEMO_GETS=0` and `DEMO_PUBLIC_SLOT_BINDING=0` in production.
- Confirm PostgreSQL `5432` and EMQX Dashboard `18083` are not exposed to the public internet.
- Confirm HTTPS/TLS is terminated by Nginx/Traefik/ALB in front of backend.
- `/api/readiness` returns `ready=true`; all security checks are `true`.
- Login as `super`/`admin`, confirm first-login password change is enforced.
- Publish MQTT telemetry from a new device and confirm it is auto-provisioned and ingested.
- Open ENERGY layer and confirm dashboard mode is `telemetry`, not only `demo-fallback`.
- Open ELECTRICAL layer and click a cable segment; verify route, upstream/downstream, phase, and properties.
- Open THERMAL layer and click a pipe segment; verify route, flow direction, and pipe properties.
- Open station links for substation, air station, and chiller station; verify glTF preview loads.
- Open supplier workbench and verify approved model versions show `文件就绪`.

## 9. Operations

### 9.1 Monitoring

启动可选监控栈：

```bash
cd monitoring
export EMQX_DASHBOARD_PASSWORD=$(grep EMQX_DASHBOARD_PASSWORD ../.env | cut -d= -f2)
docker compose -f docker-compose.monitoring.yml up -d
```

Prometheus 抓取 `/metrics`、`/healthz`，Alertmanager 可按需接入企业通知渠道。详见 `monitoring/RUNBOOK.md`。

### 9.2 Backup & Restore

每日自动备份 PG：

```cron
0 2 * * * cd /opt/digital-twin && ./scripts/backup-postgres.sh >> /var/log/dt-backup.log 2>&1
```

恢复：`./scripts/restore-postgres.sh backups/iiot_db_YYYYMMDD_HHMMSS.sql.gz`

模型文件通过 `rsync` 或对象存储同步。详见 `scripts/BACKUP_RESTORE.md`。

## 10. Known Gaps

- Browser smoke testing depends on the local Vite optimizer being stable in this Windows environment.
- Current station models are low-poly placeholders; real BIM/IFC 转换需配置 `CONVERTER_COMMAND` 与对应工具镜像。
- `/api/model-uploads` 已改为流式磁盘上传 + 可选 S3/MinIO，大文件场景建议对象存储。
- 平台模块卡片目前绑定最常用的能源/告警/工单/设备/审计/网关数据，其余工艺/水质/药剂/视频/安全/巡检模块仍需业务定制。

## 11. 三维编辑/运行端 (自托管开源 three-editor)

商业「山海鲸」供应商集成（Phase A–D：iframe 运行端、postMessage 桥、API 代理、SSO）已**全量移除并替换**为自托管开源 `three-editor`：同源 iframe 嵌入、无 SaaS、无凭证、无 `SHANHAIJING_*` 环境变量。构建/托管/双向联动桥/验收详见 `THREE_EDITOR_INTEGRATION.md`。

要点：编辑器源码 vendoring 于仓库根 `editor/`（构建产物 `editor/dist` 由多阶段 Dockerfile 在 `docker compose up --build` 时构建进镜像）；后端 `app.use('/editor', express.static(EDITOR_DIST))` 托管于 `/editor`，生产 nginx 仅做 TLS 终止与反代（静态全交后端 express.static），开发 `web` vite proxy `/editor`→7070；运行端 `/editor/?preview=1`、编辑端 `/editor/#/editor`；双向联动走 `editor/src/host-bridge.js` 同源 postMessage（资产身份用 `assetCode`，取代 `vendorElementId`）；原生 `twin-3d` 不受影响。

> ⚠️ 下文 §11.1–§11.8 为**已废弃**的山海鲸历史细节（涉及的 `SHANHAIJING_*` 环境变量、`/api/vendor/shanhaijing/*` 路由、`vendor_*` 数据表均已删除），仅作迁移溯源保留，不再适用。

### 11.1 配置来源 (凭证只走环境变量)

- 示例：`config/vendor-shanhaijing.example.json`（URL/origin/projectId/featureFlags 模板，不含任何凭证）。
- 本地覆盖：`config/vendor-shanhaijing.local.json`（已加入 `.gitignore`，可放本地 URL/origin，**禁止放账号/密码/token**）。
- 环境变量：`SHANHAIJING_*`（见 `.env.example`），优先级最高；账号/密码/token 只能来自 `SHANHAIJING_API_USERNAME / _PASSWORD / _TOKEN`，且**永不下发浏览器**。

### 11.2 后端接口

- `GET /api/vendor/shanhaijing/config`：公开返回 `enabled / runtimeUrl / runtimeOrigin / editorUrl / editorOrigin / allowedOrigins / visitorMode / ssoMode / projectId / featureFlags`；**绝不返回** username/password/token/apiBaseUrl/SAML 证书。
- `POST /api/vendor/shanhaijing/message-audit`：记录 iframe 关键消息（direction/action/siteCode/assetCode/payload/createdAt）。`vendor_message_audit` 表存在则落库，否则回退结构化日志；接口始终返回 `{ok, persisted, vendor}`。
- `/api/readiness` 新增 `checks.vendor` 四字段（见 §2）。

### 11.3 生产安全要求

- `SHANHAIJING_ENABLED=1` 时 `SHANHAIJING_ALLOWED_ORIGINS` 必须非空且**不得包含 `*`**，否则后端启动时 `validateProductionConfig` 拒绝启动。
- postMessage 的 `targetOrigin` 锁死为 `runtimeOrigin`，**生产禁止 `*`**；前端桥对入站消息逐条校验 origin/action/payload。
- 未配置（`SHANHAIJING_ENABLED=0`）时整模块关闭，13 个业务模块中区回退现有 layout 骨架，`twin-3d` 始终走原生 Three.js。

### 11.4 验收要点

- 未启用供应商：平台正常运行，点击模块显示原 layout skeleton，`/api/readiness` 不受影响。
- 启用并配置 `runtimeUrl`：点击 vendor-runtime 模块中区加载 iframe；加载失败显示明确错误，不白屏。
- 收到 `assetSelected / alarmSelected / stationSelected` 等入站消息：写入审计接口并派发 `vendor:*` 自定义事件。
- 生产 `targetOrigin` 不允许为 `*`。

### 11.5 Phase B：资产/告警/站房双向联动

- 数据表：`vendor_projects` / `vendor_asset_bindings` / `vendor_message_audit`（独立幂等迁移 `db/migrations/vendor-shanhaijing.sql`，启动时由 `ensureVendorSchema()` 应用，不改动 `init.sql` 已有表）。
- 后端接口（本地映射管理，不调真实供应商 API）：
  - `GET/POST/PUT/DELETE /api/vendor/shanhaijing/bindings[?siteCode=&assetCode=]` —— 写操作需 OPERATOR+（`WRITE_RULES` 守卫）；校验 `siteCode/assetCode/vendorElementId`。
  - `GET /api/vendor/shanhaijing/projects`、`POST /api/vendor/shanhaijing/projects/local` —— 本地项目登记。
- 前端：`vendor-bridge.js` 出站 `locateAsset/openStation/switchSite`；`platform-shell.vendorBridge` 解析绑定后发送；`main.js` 把 `vendor:asset-selected → objectStatusPanel`、`vendor:alarm-selected → alarmPanel.refresh`、`vendor:station-selected → 站房入口(预留)`。
- 未建立映射时 `vendorBridge.locateAsset` 返回 `{sent:false, reason:'no-binding'}`，不报错。

### 11.6 Phase C：供应商 API 代理与项目管理 (默认 501)

- 接口（均 admin/studio，feature flag 默认关闭）：
  - `POST /api/vendor/shanhaijing/auth/token`、`GET/POST /api/vendor/shanhaijing/remote-projects`、`POST /api/vendor/shanhaijing/remote-projects/copy`。
- 启用条件（全部满足才发起真实调用，否则 501）：`SHANHAIJING_PROJECT_PROXY_ENABLED=1` **且** `SHANHAIJING_ALLOW_REMOTE_CALLS=1`（人工批准）**且** `API_BASE_URL + TOKEN/USERNAME+PASSWORD` 已配置。
- token 缓存只在服务端内存（`SHANHAIJING_TOKEN_CACHE_TTL_SECONDS`），**永不下发浏览器**；所有远程请求带超时 + baseUrl origin 校验。
- readiness 新增字段（见 §2）：`shanhaijingApiConfigured / shanhaijingProjectProxyEnabled / shanhaijingTokenMode / shanhaijingRemoteApiSafe`。

### 11.7 Phase D：编辑端嵌入与 SSO/RBAC 骨架

- 前端：`PAGE_REGISTRY` 支持 `vendor-editor` 模式（默认不启用，菜单仅 ADMIN/SUPER_ADMIN 可见）；`vendor-iframe.renderVendorEditor` 严格门禁——需 `editorEnabled + editorUrl + editorOrigin + admin/studio 角色`，任一缺失显示 disabled/forbidden 空态；编辑端 sandbox 更严（无 popups/forms）。
- 后端：
  - `GET /api/vendor/shanhaijing/editor-config` —— 仅 admin/studio 返回 `editorUrl/editorOrigin/featureFlags/ssoMode`，不含凭证。
  - `GET /api/vendor/shanhaijing/sso/metadata` —— stub，未配置返回 `configured:false` + 说明。
  - `POST /api/vendor/shanhaijing/sso/assertion` —— stub 返回 501，**不生成任何假 SAML / 假登录态**，待人工提供 IdP 证书/Entry Point/Issuer 后接入。
- SSO：真实 SAML 证书（`SHANHAIJING_SSO_CERT`）只走环境变量，**绝不写入仓库**；metadata 仅暴露公开 issuer/entryPoint。

### 11.8 需人工提供的供应商信息 (阻塞真实联调)

- 已发布运行端 / 编辑端 URL 与 origin（`RUNTIME_URL/ORIGIN`、`EDITOR_URL/ORIGIN`）。
- 供应商服务端 API `base_url` + 账号/密码或 token（仅写 `.env`）。
- 正式 postMessage action 列表与 payload schema、elementUID 稳定性确认。
- SAML IdP Issuer / Entry Point / 公钥证书（仅写 `SHANHAIJING_SSO_*` 环境变量）。
- 授权与商务确认后，方置 `SHANHAIJING_PROJECT_PROXY_ENABLED=1` 与 `SHANHAIJING_ALLOW_REMOTE_CALLS=1`。

