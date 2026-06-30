# 自托管 three-editor 集成说明（替换商业山海鲸）

本文件取代旧的 `SHANHAIJING_VENDOR_INTEGRATION_DEV.md`。平台原先通过 iframe 嵌入商业「山海鲸可视化」做三维运行/编辑端，存在供应商锁定、授权费用、私有化/离线限制等问题。现已全量替换为开源 `three-editor`（内核 `three-editor-cores`，木兰 PSL v2；UI `three-editor-dev`，Vue3 + Element Plus），**自托管、同源 iframe 嵌入、无外部凭证、无 SaaS**。

## 1. 架构

```
平台壳 platform-shell.js (page.mode = vendor-runtime | vendor-editor)
        │  renderVendorRuntime / renderVendorEditor
        ▼
vendor-iframe.js  ──iframe(src=/editor/)──►  自托管 three-editor (editor/dist)
        │                                          │
vendor-bridge.js  ◄──同源 postMessage──►  editor/src/host-bridge.js
 (action 白名单 / origin 校验)              (挂载真实 ThreeEditor 实例)
        │                                          │
  vendor:* 自定义事件                       选中/定位/装载模型/场景
        ▼
objectStatusPanel / alarmPanel / ...
```

- 编辑器源码 vendoring 在仓库根 `editor/`（独立 Vite 工程，源自 `ref/editor/three-editor-dev`）。
- 内核 `three-editor-cores` 走 npm（已发布带 dist），`ref/three-editor-cores-0.0.0/` 为离线兜底源码。
- 原生 `twin-3d` 页（`AssetTwinEngine`）与编辑器层完全解耦，不受影响。

## 2. 构建 / 托管

### 构建
```bash
cd editor && npm install && npm run build      # 产物 editor/dist/
```
构建配置要点（`editor/vite.config.js`）：
- `base: '/editor/'` —— 统一在此前缀下托管。
- 已移除上游 `transformIndexHtml` 注入的 AdSense / GA / 百度统计。
- `__SITE_URLS__`（原 github.io 外链）置空。
- draco 路径用 `import.meta.env.BASE_URL + 'draco/'`，dev/prod 一致。

### 静态托管
- **后端**（`backend/server.js`）：`app.use('/editor', express.static(editorDist))`，`EDITOR_DIST` 环境变量（默认 `../editor/dist`）。
- **生产 nginx**（`deployment/nginx-prod.conf`）：`location ^~ /editor/ { alias /app/editor-dist/; }`（`^~` 优先于正则缓存 location）。
- **docker**（`docker-compose.prod.yml`）：backend 与 nginx 容器均挂载 `./editor/dist:/app/editor-dist:ro`，backend 额外设 `EDITOR_DIST=/app/editor-dist`。
- **开发**（`web/vite.config.js`）：proxy `/editor` → 编辑器自身 vite（默认 7070，`EDITOR_URL` 可覆盖）。开发时需同时运行 `cd editor && npm start`。

### 嵌入地址
- 运行端（13 个业务模块中区）：`/editor/?preview=1` —— 隐藏头部/左右面板，仅留三维运行视图。
- 编辑端（`vendor-editor` 页，admin/super_admin）：`/editor/#/editor` —— 完整编辑器 UI。
- 可选启动参数：`?scene=<url>`（载入 sceneParams JSON）、`?model=<url>[&assetCode=]`（载入单个 GLTF 并打 assetCode 标签）。

## 3. 双向联动桥（host-bridge）

协议与平台侧 `web/src/platform/vendor-bridge.js` 对齐，同源（origin = `location.origin`）：

| 方向 | action | 说明 |
|------|--------|------|
| 平台→编辑器 | `locateAsset` | 按 `assetCode`（对象 `name` 或 `userData.assetCode`）查找并聚焦+高亮 |
| 平台→编辑器 | `openStation` / `switchSite` | 站房/站点（v1：回报 sceneReady，按站点加载场景待场景映射完善） |
| 平台→编辑器 | `loadScene` / `loadModel` | 载入场景 JSON / 单个模型 |
| 编辑器→平台 | `sceneReady` | 编辑器就绪 |
| 编辑器→平台 | `assetSelected` | 双击选中对象 → 上报 `{assetCode,name,type,floor}` |
| 编辑器→平台 | `runtimeError` | 异常上报 |

资产身份约定：场景对象以 `name` 或 `userData.assetCode` 携带平台资产编码，**取代**山海鲸的 `vendorElementId`。选中（`scene.vue` 的 `getSceneEvent`）与定位（`findObjectByAssetCode`）均据此双向映射。

接入点：`editor/src/editor/scene.vue`（`createScene` 创建实例后 `installHostBridge(...)`，`getEvent` 回调 `notifySelection`）。

## 4. 与山海鲸的差异（已移除项）

- ❌ 商业 SaaS / iframe 外链 / SSO / API 代理 / token 缓存 / `SHANHAIJING_*` 环境变量。
- ❌ 后端 `backend/vendor-shanhaijing.js` 及 `/api/vendor/shanhaijing/*` 全部路由。
- ❌ 数据库 `vendor_projects` / `vendor_asset_bindings` / `vendor_message_audit` 及迁移 `db/migrations/vendor-shanhaijing.sql`。
- ❌ `config/vendor-shanhaijing.example.json`、`vendor-bridge.js` 的 `postMessageAudit`（已降级 no-op）。
- ❌ 前端绑定表查询：`vendorBridge.locateAsset` 改为直接按 `assetCode` 定位，不再需要绑定。

> 说明：前端平台文件名仍保留 `vendor-*`（vendor 为该槽位的通用抽象名，非山海鲸专有）。如需彻底改名为 `editor-*`，属机械批量重构，列为后续可选清理。

## 5. 验证

1. 构建：`cd editor && npm run build`；确认 `editor/dist/index.html` 无统计脚本、`base=/editor/`。
2. 后端：`node --check backend/server.js`；`/api/vendor/shanhaijing/*` 应全部 404。
3. 前端：`cd web && npm run build`。
4. 联调（dev）：起 `editor`(7070) + `web`(5175) + 后端(3000)；打开任一 `vendor-runtime` 模块 → iframe 加载 `/editor/`；双击对象 → 右侧对象状态面板更新；平台侧定位 → 编辑器聚焦对象。
5. 回归：`twin-3d` 仍为原生 Three.js，不受影响。

## 6. 运行端启用策略（绝不空白 · 布局优先）

13 个业务模块（cockpit/process/alarms/energy…）的中区渲染遵循**布局优先**：

- **默认 disabled**：`fetchVendorConfig()` 在未配置真实园区内容时返回 `enabled:false` → 平台壳回退到**卡片布局**（`layout-renderer`，真实 `/api` 数据 + demo 兜底），**绝不显示空白画布**。
- **配内容才启用**：仅当配置了真实园区内容时 `enabled:true`，iframe 带 `?model=`/`?scene=`，编辑器 `host-bridge` autoboot 加载真实园区。
- **完整真实园区始终在线**：`twin-3d` 原生页（`AssetTwinEngine` 直渲 `asset_tree_core.json`，100 栋楼）不受编辑器开关影响，是当前唯一完整真实的三维园区视图。

### 如何让编辑器显示真实园区（A 的落地）

编辑器是 **GLB 模型驱动**的，而园区数据是程序化的 `asset_tree_core.json`（仅 `AssetTwinEngine` 能直渲）。故编辑器要显示园区，需先有一份**园区 GLB**：

1. **产出园区 GLB**（任选其一）：
   - 流水线：`python scripts/build_whitemodel.py --arch <arch.dxf>` 产出建筑白模 GLB（当前仓库无源 DXF，需客户提供图纸）。
   - 后台上传：经 `/api/model-uploads` 上传 GLB → 落到 `/uploaded-models/<x>.glb`。
2. **注入默认场景 URL**：在 `web/index.html`（或部署模板）置
   ```html
   <script>window.__EDITOR_RUNTIME_MODEL__ = '/uploaded-models/campus.glb';</script>
   ```
   （或 `window.__EDITOR_RUNTIME_SCENE__` 指向 sceneParams JSON）。`data-client.js` 据此把 `enabled` 置 true，并在 iframe URL 拼 `?model=…`，编辑器 autoboot 加载。
3. 未注入前：13 模块显示卡片布局；`vendor-editor`（admin）页仍可手动载入模型作者。

## 7. 已知限制 / 后续

- 自动载入「我们的场景」目前走 GLB 路径（见 §6）；把 `asset_tree_core.json` 直接转 three-editor `sceneParams` 的转换器为后续工作。
- GIS/Cesium 地图功能在开源编辑器内仍依赖外部瓦片服务，离线场景下不可用（非核心路径）。
- 前端平台文件名仍保留 `vendor-*`（槽位通用名，非山海鲸专有）；机械改名为 `editor-*` 列为后续可选清理。
