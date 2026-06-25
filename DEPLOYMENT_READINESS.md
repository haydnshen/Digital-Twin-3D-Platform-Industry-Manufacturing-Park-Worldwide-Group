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
- `vendor.shanhaijingEnabled`: 供应商运行端是否启用 (可选，默认 `false`，不影响 `ready`)
- `vendor.shanhaijingRuntimeConfigured`: `runtimeUrl` 是否为有效 `http(s)` 地址
- `vendor.shanhaijingAllowedOriginsConfigured`: `allowedOrigins` 是否非空
- `vendor.shanhaijingUnsafeWildcardOrigin`: `allowedOrigins` 是否含 `*` (生产必须为 `false`)

供应商配置字段仅展示，不纳入 `ready` 硬门槛：默认 `SHANHAIJING_ENABLED=0` 时整模块关闭，平台回退原生 Three.js / layout 骨架，部署不受影响。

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

- Build frontend successfully (`cd web && npm run build`).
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

## 11. 供应商运行端集成 (山海鲸 · Phase A)

Phase A 只做「山海鲸运行端 iframe 嵌入 + 安全 postMessage 桥 + 后端供应商配置接口」，不碰编辑端、SAML2.0、供应商项目管理 API、真实账号登录。详见 `SHANHAIJING_VENDOR_INTEGRATION_DEV.md`。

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

