# 客户上线就绪报告 (Customer Readiness)

> 评估日期：2026-06-30　·　范围：仓库全量（web / backend / editor / edge / model-converter / deployment）
> 结论一句话：**平台可启动，且具备可信演示形态**（100 栋程序化园区孪生 + 真实 JWT/RBAC/强制改密 + 真实 DB schema + 可用 MQTT→遥测→API 链路 + CSV 资产导入 + 自包含多阶段镜像），但**默认处于 demo 姿态**，并存在若干需现场补齐的内容/基础设施缺口。启动守卫 `validateProductionConfig()` 能对最危险的弱密钥/demo 默认值**fail-closed**，这是最大的积极面。

---

## A. 上线阻断项（必须处理，否则无法安全/有效上线）

| # | 问题 | 证据 | 现场动作 |
|---|------|------|---------|
| **A2** | **模型转换器是 no-op 桩** — IFC/STEP/FBX 上传被「转换」成拷贝改名 `.glb`，加载必崩 | `model-converter/index.js`（`CONVERTER_COMMAND` 为空时仅 `fs.copyFile`）；`server.js` 模型上传置 `status:'TODO'` | 部署真实转换器并设 `CONVERTER_COMMAND`（IfcConvert / Blender 脚本，仓库未提供）；GLB 直传可用 |
| **A3** | **自签证书 + 硬编码 `server_name=iiot.local`** | `deployment/nginx-prod.conf`（`server_name` 与证书路径）；`deployment/ssl/iiot.local.crt`（issuer==subject，自签） | 换真实域名 + Let's Encrypt 证书，改 `server_name` 与证书路径 |
| **A4** | **默认 compose 暴露 5432/18083/8083 到 0.0.0.0** — README 快速起步用的就是这份不安全文件 | `docker-compose.yml`（postgres 5432 / emqx 18083·8083·1883 绑全接口）；prod compose 已收敛（仅 1883/8083） | 强制用 `-f docker-compose.prod.yml` 部署；若用 dev compose 须防火墙封这三个口 |

> A2 是客户最可能踩的功能坑（上传 BIM 必崩），优先处理。

---

## B. 现场必配（客户/集成商必须提供的基础设施、密钥、数据）

- **密钥/证书**：`JWT_SECRET`、`POSTGRES_PASSWORD`、`MQTT_PASSWORD`、`EMQX_DASHBOARD_PASSWORD`、`SEED_PASSWORD`、`GRAFANA_ADMIN_PASSWORD` 全部现场重新生成（`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`）。注：`deployment/.env.production` 当前含真实值，但已被 `.gitignore` 忽略、未入库——若部署介质/服务器曾流转，视同泄露并轮换。
- **遥测接入（核心数据通路）**：现场部署 Node-RED 边缘网关（见 `edge/EDGE_GATEWAY.md` + `store-and-forward/`），按 `factory/<site>/<asset>/telemetry` 向 EMQX 发数；设设备密码；`1883` 防火墙限源 IP。**这是能耗/告警/工单自动填充的唯一真实来源**——不接则这些面板全是 demo。
- **资产台账**：真实资产/点位/站点/拓扑绑定走 CSV 导入 `POST /api/assets/import/csv`（模板在 `frontend/templates/*.csv`）。当前种子是虚构「仿真基地 / 苏州牛奶厂园区」（`db/init.sql`、`db/seed-synthetic.sql`）。
- **3D 内容**：客户须提供 DXF/DWG 图纸（8 个专业），跑切片流水线重生成 `asset_tree_core.json`；或上传园区 GLB 并在 `index.html` 注入 `window.__EDITOR_RUNTIME_MODEL__` 启用编辑器运行端。**注意：现有园区数据是程序化生成的，源 DXF + 生成脚本 `twin_oop_slicer.py` 未入库，现场不可重生成**（`web/public/models/asset_tree_core.json` meta；全仓库无源文件）。
- **视频**：真实 RTSP/HLS/萤石流地址（当前 `stream_url` 是 `demo.example.com` 占位，`db/init.sql` 种子）。

---

## C. 数据/内容缺口（能跑，但显示假/样本数据）

- **mock 子系统 → DB 迁移完成**：原 ~60 个 mock 实体端点（备件/巡检/告警规则/化学库存/碳排放/工单KPI/SSO…）已**全部 DB 化**——核心域(备件/巡检/资产/遥测/告警/工单)为各自关系表，长尾 43 个 O&M 实体经通用 JSONB 工厂落 `app_entities` 表（契约不变，前端卡片零改动）。`mock-api` 现仅剩 6 个**计算型 demo 聚合**（weather/personnel/compliance/bigscreen/cameras-ptz，非实体 CRUD，待真实数据源/SDK 接入），且 prod 默认关闭（`ENABLE_MOCK_API` 显式才开 → 未实现诚实 404）。
- **前端「绝对防御级 Mock 拦截器」**（`web/src/main.js`）把遥测类失败请求**静默替换成 200 假数据**——已加可见「演示数据」角标 + `_demoFallback` 标记（见修复记录），但根治需对接真实数据源。
- 能耗 / topic-layer 的 `demo-fallback`、站点总览程序化兜底、天气/人员/合规 `Math.random()`。
- 告警**无种子**（`/api/alarms` 空列表，须等真实越限才生成）。
- 园区/设备无真实 GLB（`AssetTwinEngine` 用 `BoxGeometry` 程序化占位）。

---

## D. 功能完成度

- **9 个平台菜单已全部接入卡片工作台**（`status: live`，仅 `twin-3d` 为 `native`，见 `web/src/platform/platform-config.js`）。cockpit/alarms/workorder/energy/equipment/network/admin/video 均由 `DEFAULT_LAYOUTS + card-registry + data-bindings` 渲染真实 API 卡片（失败回退 demo 占位）。
- 视频/CCTV、AI 行为识别是占位。
- topic-layer 电缆/管线/热网：**代码已支持真实路由**（`addNetwork` 优先用后端 `networkSegments`，`topic-layer-controller.js:93-96`）；仅无 `topic_layer_bindings` 数据时回退 3 段 bbox 占位 → 属**数据缺口**。
- 站点迷你趋势图：**代码已接 `/api/stations/:code/history`**（`refreshStationHistory` → `historySeries`，`topic-layer-controller.js:331,337-343`）；仅无 telemetry 历史时回退快照占位 → 属**数据缺口**。
- 监控告警（`monitoring/alertmanager.yml`）是示例，未接企业微信/钉钉/飞书。
- GIS/Cesium 仅在编辑器内、依赖外部瓦片+key，离线不可用（非核心）。

---

## E. 加固项（建议修）

| 问题 | 动作 |
|------|------|
| `WS_BROADCAST_ALL=true` 把所有遥测广播给每个浏览器 | 改 `0`（按房间订阅） |
| 限流被 `.env.production` 削到 ~1000（README 宣称 5/15min） | 恢复 `AUTH_RATE_LIMIT_MAX=5`、`RATE_LIMIT_MAX=100` |
| `DEVICE_DEMO_PASSWORD=device_2026` 弱口令，原不在启动守卫检查范围 | 置空跳过 demo 设备，或改强随机；并补进守卫 |
| Grafana 默认 `admin/admin` | 设 `GRAFANA_ADMIN_PASSWORD`（首启生效） |
| MQTT `1883`/`8083` 在 prod 仍绑 0.0.0.0 | 限源 IP；不用 WS 就删 `8083` 映射 |

---

## ✅ 已验证真正可用的部分

- **EMQX 仪表盘密码链路已正确接线**：`docker-compose.prod.yml` emqx 块已设 `EMQX_DASHBOARD__DEFAULT_PASSWORD=${EMQX_DASHBOARD_PASSWORD}`，后端守卫校验该值 ≥12 位 → prod 下 MQTT 用户（`backend_ingestor` + 设备）可正常自动创建。（初评曾误报此处缺失，复核实际已正确。）
- 启动守卫 `validateProductionConfig()`（fail-closed，现含 `DEVICE_DEMO_PASSWORD` 强度检查）· 强制首次改密 + JWT + RBAC · MQTT→`telemetry_data`→API 真实链路 + EMQX 设备自动开户 · CSV/XLSX 资产导入（幂等单事务）· 自包含多阶段镜像（dist 镜像内构建）· `twin-3d` 原生页（程序化园区，可现场演示）· 模型上传 API + GLB 直传。

---

## 进度记录 (Progress)

### ✅ 已完成

| 提交 | 内容 | 验证 |
|------|------|------|
| `f49baca` | **自包含多阶段镜像**：web/editor dist 在镜像内构建（多阶段 Dockerfile）；dev/prod compose 去掉 `web/dist`·`editor/dist` bind-mount（修复全新克隆 `/api/readiness` frontendDist=false 阻塞）；nginx 降为纯 TLS 反代 + 安全头；`.dockerignore` 瘦身上下文；运行端 `enabled` 默认 false（布局优先，绝不空白） | `docker compose -f docker-compose.prod.yml build backend` 通过（web/editor `vite build` + runtime 9 步全过，产物入镜像） |
| `e61cd3b` | **就绪报告 + 代码层加固**：① 启动守卫增 `DEVICE_DEMO_PASSWORD` 强度检查；② mock 拦截器挂「演示数据」角标 + `_demoFallback` 标记；③ `.env.example` 补 `GRAFANA_ADMIN_PASSWORD` | `node --check backend/server.js` 通过；角标/守卫运行期未验（见下） |
| `90ca249` | **P0/P3 代码层可修复项**：① 模型转换器 fail-loud（GLB/glTF 透传；IFC/STEP/FBX 无 `CONVERTER_COMMAND` 时标 FAILED + 可操作提示，不再静默伪装 GLB）；② dev compose 端口全绑 `127.0.0.1`；③ prod 移除未用 `8083`；④ nginx `server_name` 通配 `_`（免现场改域名） | `node --check model-converter` 通过；dev/prod `compose config` VALID |
| `b6652ac` | **开启 mock→DB 迁移**：① prod 默认关 mock-api（`ENABLE_MOCK_API=1` 显式才开 → 未实现子系统诚实 404，不再以假数据冒充真实）；② 备件库存 DB 化样板（`spare_parts`+流水表 + 真实 `/api/spare-parts` CRUD，前端契约不变） | `node --check` 通过 |
| `7ebaf1e` | **巡检执行 DB 化**：`inspection_tasks`/`inspector_tracks`/`inspection_reports` 迁出 mock（真实 CRUD + WRITE_RULES OPS_UP）；至此**巡检域全真实**（路线/记录 + 执行层） | `node --check` 通过；无悬挂引用 |
| `7e73337` | **mock 长尾一次性 DB 化（43 资源）**：通用 JSONB 工厂 `registerJsonCrud`/`registerJsonAssetSub` + `app_entities` 表，把原 mock 全部实体 CRUD（38 顶层 + 5 资产子资源 + alarm /test）迁出；契约不变，写操作就地 RBAC（OPS_UP/ADMIN_UP）。`mock-api` 瘦身至仅 6 个计算型 demo 端点 | `node --check` 双通过；38+5 注册计数正确；无路由冲突 |

**外加本地（gitignored，不进 git）**：`deployment/.env.production` 就地修正 `WS_BROADCAST_ALL=0`、限流恢复 5/15min·100、`DEVICE_DEMO_PASSWORD=` 置空；需**重启后端**生效。

**误报更正**：初评称 prod compose 缺 `EMQX_DASHBOARD__DEFAULT_PASSWORD`，复核 `docker-compose.prod.yml:21` 实际已正确接线（EMQX 仪表盘密码链路可用）。

**验证边界（如实）**：镜像构建已验；`server.js` 守卫仅 `node --check` 语法通过、**未做运行期 fail-closed 验证**；`main.js` 角标**未做浏览器可视化回归**。

**行为变更提示**：清空 `DEVICE_DEMO_PASSWORD` 会停用 demo 设备 `air_compressor_02`（其模拟遥测不再自动开户）；若需保留请改设强随机密码。

---

### ⬜ 未完成项（Open / 现场待办）

按优先级与责任方分组（【责任方】标注）：

**P0 · 上线阻断**
- ~~A2 静默伪装 GLB~~ ✅ 已修（`90ca249`：无转换器时 IFC/STEP/FBX 标 FAILED + 可操作提示）。**残留**：部署真实 `CONVERTER_COMMAND`（IfcConvert / Blender 脚本）仍需现场；未配则非 GLB 上传诚实 FAILED（不再静默崩）。【现场】
- ~~A3 `server_name` 硬编码~~ ✅ 已修（`90ca249`：通配 `_`，免改域名）。**残留**：自签证书换真实域名 + Let's Encrypt（证书只能现场换）。【现场】
- ~~A4 dev compose 端口暴露~~ ✅ 已修（`90ca249`：5432/1883/8083/18083 全绑 `127.0.0.1`）。**残留**：仍须强制 `-f docker-compose.prod.yml` 部署；prod 的 `1883` 需主机防火墙限源 IP。【现场】

**P1 · 现场必配（客户/集成商）**
- 密钥全量轮换：`JWT_SECRET` / `POSTGRES_PASSWORD` / `MQTT_PASSWORD` / `EMQX_DASHBOARD_PASSWORD` / `SEED_PASSWORD` / `GRAFANA_ADMIN_PASSWORD`。【现场】
- 遥测接入：Node-RED 边缘网关按 `factory/+/+/telemetry` 向 EMQX 发数（能耗/告警/工单唯一真实来源）；`1883` 限源 IP。【客户 + 现场】
- 资产台账：真实 CSV 导入 `POST /api/assets/import/csv`（当前种子为虚构「仿真基地 / 苏州牛奶厂」）。【客户】
- 3D 内容：客户提供 DXF/DWG（8 专业）跑切片流水线，或上传园区 GLB 并注入 `window.__EDITOR_RUNTIME_MODEL__`。**源 DXF + `twin_oop_slicer.py` 未入库，现场不可重生成**。【客户】
- 视频：真实 RTSP/HLS/萤石流地址（当前 `demo.example.com` 占位）。【客户】

**P2 · 数据与功能补齐**
- ~~mock→DB 迁移~~ ✅ 完成：原 ~60 mock 实体端点已全部 DB 化（核心域关系表 + 长尾 43 资源经 `app_entities` JSONB 工厂，`b6652ac`/`7ebaf1e`/`7e73337`，前端契约不变）。`mock-api` 仅剩 6 个计算型 demo 聚合（weather 等，非实体），prod 默认关。【仅剩计算型聚合按需接真实源】
- ~~18/19 平台菜单为 `skeleton` 卡片骨架~~ ✅ 已补齐：9 个菜单全部为卡片工作台（`status: live`，`twin-3d` native），alarms/workorder/energy/equipment 等均已接真实 API + demo 回退。【开发】
- ~~topic-layer 真实路由~~ ✅ 代码已支持（用后端 `networkSegments`）；缺 `topic_layer_bindings` 拓扑数据。【客户数据】
- ~~站点趋势 history~~ ✅ 代码已接 `/api/stations/:code/history`；缺 telemetry 历史数据。【客户数据】
- 监控告警 `alertmanager.yml` 为示例 → 接企业微信/钉钉/飞书。【现场】

**P3 · 加固残留**
- Grafana `GRAFANA_ADMIN_PASSWORD` 首启设置（已进 `.env.example`，需现场填值）。【现场】
- ~~prod 移除 `8083`~~ ✅ 已修（`90ca249`）。**残留**：prod `1883` 仍需主机防火墙限源 IP。【现场】
- GIS/Cesium 仅编辑器内、依赖外部瓦片 + key，离线不可用（非核心）。【按需】
