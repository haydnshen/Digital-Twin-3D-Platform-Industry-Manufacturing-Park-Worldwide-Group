# frontend-init.md — 轻量化三维数字孪生前端脚手架 · Claude Code 点火手册

> 配套文件：`DIGITAL_TWIN_FRONTEND_SPEC.md`（单一事实源）。
> 用法：把本文件和 SPEC 一起放在仓库根目录，启动 `claude` 后按阶段把【点火指令】整段粘进会话。
> Claude Code 会自行读取仓库与 `@DIGITAL_TWIN_FRONTEND_SPEC.md`、创建/修改文件、并能自己跑验证命令。
> 与 Aider 的区别：**不需要手动圈文件作用域**，直接下指令即可。

---

## 0. 前置准备（一次性）

```bash
# Node ≥ 20（你本机 v25.9.0 满足）。进入项目目录
git init

# 把两份 md 拷进根目录
#   DIGITAL_TWIN_FRONTEND_SPEC.md
#   frontend-init.md

# 启动 Claude Code
claude
```

---

## 2026-06-13 · EMS/MyEMS 参考包与专题图层构思准备

**本次目标**：为“电力 / 热网 / 能源”三个专题图层做开发前置研究，并把 MyEMS 中可借鉴的架构与代码思想提炼到当前项目。

**已完成**：
1. 扫描当前项目，确认 `ARCHITECTURE_BASELINE.md` 已明确约定：
   - 专题图层应由 `system_membership` 专业标签过滤驱动；
   - 电力、热网、能源是共享资产树和共享测点数据之上的“视图/透镜”；
   - 不应为每个专业新建一棵资产树，也不应重建三维场景。
2. 参考上一级旧项目中的两个 MyEMS 来源：
   - `digital-twin-industrial-park/reference/MyEMS installed`
   - `digital-twin-industrial-park/reference/myems-2026 (r)`
3. 新建 `ems-ref/`：
   - `README.md`：提炼 MyEMS 服务拆分、数据流、点位模型、专题图层适配方式。
   - `semantics.json`：电力、热网、能源三类受控语义字典。
   - `myems-pipeline-primitives.js`：提炼 Modbus 地址校验、点值校准、点位存储分类、表计窗口归一化、专题摘要等小函数。
   - `topic-layer-ui-plan.md`：专题图层前端交互与布局方案。

**验证**：
- `node --check ems-ref/myems-pipeline-primitives.js` 通过。

**开发约束**：
- 后续进入专题图层深度重构时，遵守“非阻塞重构规约”：局部补丁、复杂逻辑熔断打桩、先打通骨架生命线。

---

## 2026-06-13 · 专题图层深度体验要求确认

**新增确认**：
- 电力专题需要完整电能干线图、电流动向、站房下钻、建筑线框背景、非电设备深度弱化。
- 热网专题同电力逻辑，需要热力管线拓扑、流向动画、管线分段资产语义标定。
- 能源综合管理以 dashboard 为核心，展示多能源曲线、对比、成本、碳排；空压机站和制冷机站需要站房三维下钻。
- 所有站房下钻窗口都要展示三维模型、运行指标、参数量纲、告警与趋势。
- 架构必须柔性，支持厂家/供应商上传上位机系统、信号数据、模型，并经过语义映射、审核、确认后迭代旧系统。

**已同步到**：
- `ems-ref/topic-layer-ui-plan.md`

---

## 2026-06-13 · 自动化开发红线指令落地

**目标**：在专题图层进入自动化开发前，固化安全红线和非阻塞重构规约。

**已完成**：
1. 新增 `AUTOMATION_GUARDRAILS.md`
   - 记录严格命令黑名单。
   - 记录凭证、越权访问、零幻觉协议、执行前双重自审。
   - 记录非阻塞重构原则。
2. 新增 `ems-ref/automation-guardrails.py`
   - `verify_security_command(command)`：拦截高危命令。
   - `verify_project_path(file_path, project_root)`：限制写入当前项目树内。
   - `guard_action(action, project_root)`：作为自动化 JSON action 执行前的安全检查入口。
3. 已将同等规则保存到 Codex 记忆：
   - `2026-06-13-critical-automation-guardrails.md`

**后续要求**：
- 专题图层自动化开发必须先遵守本红线，再执行任何代码修改、命令运行和重构。

---

## 2026-06-13 · 专题图层第一轮前端骨架

**本轮目标**：先打通电力 / 热网 / 能源专题图层的前端生命线，不进入复杂物理拓扑算法。

**已完成**：
1. 新增 `web/src/data/topic-layer-data.js`
   - 定义 `ELECTRICAL / THERMAL / ENERGY` 三类专题元数据。
   - 为演示设备推断专业归属。
   - 提供电力/热网干线占位网络 `buildPlaceholderNetwork()`。
2. 新增 `web/src/ui/topic-layer-controller.js`
   - 接管专题按钮开关后的三维高亮逻辑。
   - 打开专题后，非专题设备弱化，建筑切为线框/低透明背景。
   - 电力/热网生成带流向动画的占位干线。
   - 右侧告警区域切换为专题摘要。
   - 变电站、换热站、空压机站、制冷机站先提供下钻入口占位。
3. 修改 `web/src/main.js`
   - 接入 `createTopicLayerController()`。
   - 场景切换、多基地切换后自动重建专题覆盖层。
   - 渲染循环驱动专题流向动画。
4. 修改 `web/index.html`
   - 专题按钮默认不再全开，避免进入页面时三层叠加。
5. 修改 `web/src/ui/layout.css`
   - 新增专题摘要和站房下钻按钮样式。

**熔断说明**：
- 真实电能潮流、热网水力、复杂管线寻径暂不实现。
- 当前只保留可编译、可交互、可继续扩展的骨架和占位线段。

**验证**：
- `node --check web/src/data/topic-layer-data.js` 通过。
- `node --check web/src/ui/topic-layer-controller.js` 通过。
- `node --check web/src/main.js` 通过。
- `git diff --check` 通过，仅有 Windows 换行提示。
- `npm run build -- --configLoader runner` 通过。

---

## 2026-06-13 · 专题站房下钻模态窗口骨架

**本轮目标**：将电力/热网/能源专题中的站房下钻入口从 `alert` 占位升级为真实可扩展模态窗口。

**已完成**：
1. `web/src/data/topic-layer-data.js`
   - 新增 `STATION_PANEL_DEFS`。
   - 覆盖变电站、换热站、空压机站、制冷机站四类站房。
   - 每类站房包含标题、模型提示、KPI、参数行和单位量纲。
2. `web/src/ui/topic-layer-controller.js`
   - `openStationModal()` 不再使用 alert。
   - 点击专题摘要中的站房按钮后，填充站房模态窗口。
3. `web/index.html`
   - 新增 `#station-modal`。
   - 包含站房标题、三维站房占位模型、KPI、参数表、参数/趋势/告警标签和趋势占位图。
4. `web/src/ui/layout.css`
   - 新增站房窗口样式：紧凑双栏、站房三维占位、KPI 网格、参数行、标签页和小趋势图。
5. `web/src/main.js`
   - 挂载站房窗口关闭事件。

**熔断说明**：
- 真实站房 GLB/IFC 模型加载、站内设备拓扑和真实趋势图暂不展开。
- 当前保留稳定 UI 生命周期和可扩展 DOM 骨架。

**验证**：
- `node --check web/src/data/topic-layer-data.js` 通过。
- `node --check web/src/ui/topic-layer-controller.js` 通过。
- `node --check web/src/main.js` 通过。
- `git diff --check` 通过，仅有 Windows 换行提示。
- `npm run build -- --configLoader runner` 通过。

---

## 2026-06-13 · 左下角性能统计条上移

**问题**：左下角 `stats-gl` 性能统计条贴近窗口底边，底部文字显示不全。

**修改**：
- `web/src/main.js`：将 `stats.dom.style.cssText` 的 `bottom:8px` 调整为 `bottom:28px`，避免被底边裁切。

**验证记录**：
- 待本轮执行 `node --check web/src/main.js` 和 Vite build。

---

## 2026-06-13 · 园区总览改为下拉选择

**调整原因**：左侧园区总览不应平铺五个基地，占用侧栏空间且扫描负担较重。改为下拉选择后，客户先看到当前基地摘要，需要切换时再展开选择其他基地。

**已完成修改**：
1. `web/src/ui/overview.js`
   - 将五基地平铺按钮改为 `select` 下拉框。
   - 下拉切换后仍复用 `onSelectSite(site)`，继续触发三维园区切换、顶部 HUD 刷新、右侧摘要刷新。
   - 下拉框下方保留当前基地状态摘要，显示区域、类型标签、状态、告警和单体数量。
2. `web/src/ui/layout.css`
   - 新增 `.site-select-wrap`、`.site-select`、`.site-current` 样式。
   - 移除平铺 `.site-row` 的交互样式，避免界面继续呈现列表按钮感。

**验证记录**：
- `node --check web/src/ui/overview.js` 通过。
- `node --check web/src/main.js` 通过。
- `node --check web/src/data/site-scenes.js` 通过。
- `git diff --check -- web/src/ui/overview.js web/src/ui/layout.css frontend-init.md` 通过，仅有 Windows 换行提示。

---

## 2026-06-13 · 当前基地状态栏 + 左侧五基地总览面板

**本次目标**：把“多基地切换”从单纯地图入口，升级成平台首页级操作入口。客户进入系统后，左侧能直接看到苏州、深圳、成都、曼谷、德国五个基地的状态；点击任一基地即可切换到对应三维鸟瞰图；舞台顶部同步显示当前基地、区域、单体数量、设备规模和状态。

**已完成修改**：
1. `web/src/data/site-scenes.js`
   - 修复并重建五基地演示数据源，统一为 UTF-8 内容。
   - 五个基地保留不同建筑数量和形态：苏州均衡总部园区、深圳密集零部件厂房、成都少量大单体总装基地、曼谷小规模高层园区、德国小规模扁平园区。
2. `web/src/ui/overview.js`
   - 新增 `getSiteRuntime(site)`，为每个基地提供状态、告警数、负荷和标签。
   - `initOverview({ activeSite, onSelectSite })` 渲染左侧五基地列表，并支持点击切换。
   - 右侧“实时告警”区域临时作为当前基地摘要，显示当前基地、告警数量、设备规模、运行负荷。
3. `web/index.html`
   - 在舞台 HUD 下方增加 `#site-hud` 当前基地状态栏。
4. `web/src/ui/layout.css`
   - 新增 `.site-hud`、`.site-row`、`.site-state`、`.site-main`、`.site-metrics` 样式。
   - 左侧五基地列表采用紧凑可扫读布局，当前基地有 active 高亮。
5. `web/src/main.js`
   - 主流程引入 `getSiteRuntime`。
   - 新增 `updateSiteHud(...)`。
   - `loadSiteScene(site)` 完成切换后，同步刷新左侧 active 态、右侧摘要和舞台顶部状态栏。
   - 左侧基地列表与地图“进入基地”现在共用同一个 `loadSiteScene` 切换入口。

**验证记录**：
- `node --check web/src/main.js` 通过。
- `node --check web/src/ui/overview.js` 通过。
- `node --check web/src/data/site-scenes.js` 通过。

**下一步建议**：
- 运行 Vite build 验证全链路打包。
- 用浏览器实测左侧五基地点击切换，确认三维模型、顶部状态栏、右侧摘要同步变化。

---

## 2026-06-12 · 左下角地图基地搜索能力推进记录

**当前任务**：左下角搜索框输入 `华东 / 江苏 / 苏州 / 华南 / 广东 / 深圳` 后，自动列出基地 + 地图位置候选；点击候选后弹出地图并定位到精确位置；在地图弹窗点击“确定进入鸟瞰图”后回到对应园区三维鸟瞰视角。对应后端能力需同步提供。

**本轮已完成**

1. 后端 `backend/server.js`
   - `/api` 鉴权白名单新增公开 GET `/api/site-search`。
   - 新增 `/api/site-search?q=...` 基地候选接口。
   - 接口会先匹配数据库 `sites` 表中带经纬度的基地，再合并内置业务候选：
     - `SITE-EAST-01`：华东生产基地，江苏省苏州市示范园区，`31.298000, 120.585000`
     - `SITE-SOUTH-02`：华南生产基地，广东省深圳市示范园区，`22.543100, 114.057900`
   - 关键词覆盖：`华东 / 江苏 / 苏州 / 华南 / 广东 / 深圳` 以及对应英文拼写。

2. 前端 `web/src/ui/map.js`
   - `openMapAt(lat, lon, label, { site })` 支持从左下角搜索传入基地对象。
   - 地图弹窗会保存待确认基地 `pendingSite`。
   - 新增 `enterSite()` 统一进入鸟瞰图逻辑；地图 marker 弹窗按钮和确认按钮共用该逻辑。

3. 前端 `web/index.html`
   - 地图弹窗新增隐藏按钮 `#map-confirm`，仅当从左下角基地候选进入地图时显示。

4. 前端 `web/src/main.js`
   - 引入 `openMapAt`。
   - 左下角搜索增强为“本地三维对象 + 后端基地候选”混合搜索。
   - 为避免覆盖原有乱码段代码，采用克隆 `#search-input` 的方式移除旧监听器并挂载增强版监听器。
   - 点击基地候选不会直接进入三维，而是先打开地图弹窗并定位；点击“确定进入”后才执行 `initMap({ onEnterBase })` 中的鸟瞰视角回调。

**下一步验证建议**

1. 启动后端与前端。
2. 在左下角搜索框依次输入：`华东`、`江苏`、`苏州`、`华南`、`广东`、`深圳`。
3. 确认候选列表顶部出现对应基地。
4. 点击候选后确认地图弹窗打开，并定位到苏州或深圳附近。
5. 点击“确定进入：xxx生产基地”后确认回到三维鸟瞰图。

**接手注意**

- 当前工作区此前已有未提交改动，尤其 `web/src/ui/map.js`、`frontend/index.html`、`frontend/vendor/app.css` 等，后续不要直接回滚。
- `frontend-init.md` 文件旧内容在当前 PowerShell 输出中显示为乱码，但本轮追加记录为 UTF-8 中文，供 Claude / Codex 接续阅读。

### 2026-06-12 · 搜索框真实可用性修正

用户实测反馈：两个搜索框输入地名后没有确认按钮、按 Enter 没反应、后续流程不可达，体验像假功能。本轮针对该问题做了以下修正：

1. `web/src/ui/map.js`
   - 重写地图搜索模块，消除确认按钮文字/状态不可靠的问题。
   - 导出 `searchSiteCandidates()`，前端与地图弹窗共用同一套基地候选搜索。
   - 内置华东/苏州、华南/深圳兜底候选；后端不可用时仍可搜到基地。
   - 地图弹窗搜索框支持：
     - 输入后自动列候选。
     - 点击“搜索”按钮执行搜索。
     - 按 Enter：若已有候选则选择第一条；若尚未渲染候选，则立即搜索并自动选择第一条。
   - 选中基地后地图定位，并显示 `确定进入：基地名` 按钮。

2. `web/src/main.js`
   - 左下角搜索框改为调用 `searchSiteCandidates()`。
   - 输入后显示“正在搜索基地和地图候选...”状态。
   - 无候选时显示可操作提示：`试试 华东 / 江苏 / 苏州 / 华南 / 广东 / 深圳`。
   - 按 Enter：若已有候选则选择第一条；若候选尚未出现，则立即搜索并自动选择第一条。

3. `web/index.html` / `web/src/ui/layout.css`
   - 地图弹窗搜索框增加明确的“搜索”按钮。
   - 增加空状态样式 `.sb-empty`。
   - 地图搜索框改成输入框 + 搜索按钮并排布局。

新的验收标准：

1. 左下角输入 `华东` 后，不点候选直接按 Enter，应弹出地图并定位苏州附近，同时显示“确定进入：华东生产基地”。
2. 左下角输入 `深圳` 后按 Enter，应弹出地图并定位深圳附近，同时显示“确定进入：华南生产基地”。
3. 打开“园区地图定位”弹窗，在弹窗搜索框输入 `江苏` 后按 Enter，也应自动定位华东生产基地。
4. 弹窗搜索框输入 `广东` 后点击“搜索”，候选列表应出现华南生产基地；点击候选后显示确认按钮。

### 2026-06-12 · 真实客户基地目录与鸟瞰图对齐设计落地

用户进一步提出：`华东/江苏/苏州/华南/广东/深圳` 只是演示关键词，真实交付时客户会提供精确地名、地址和特定鸟瞰图，前端必须能导入、擦除演示数据，并让真实地图位置和三维鸟瞰图对齐。

本轮实现：

1. 前端 `web/src/ui/map.js`
   - 引入“现场基地目录”概念，本地持久化在 `localStorage`：
     - `digitalTwin.siteCatalog.v1`：客户导入的真实基地目录。
     - `digitalTwin.useDemoSites.v1`：是否启用演示基地。
   - 地图弹窗新增基地目录工具：
     - `导入基地目录`：支持 CSV / JSON。
     - `关闭演示`：关闭默认苏州/深圳演示基地。
     - `清空导入`：删除本地真实目录。
     - `恢复演示`：重新启用演示基地。
   - 搜索优先级：本地真实目录 > 后端 `/api/site-search` > 演示目录（仅当演示开关启用）。
   - 导入字段至少需要：`site_code,name,address,lat,lon`。
   - 可选绑定字段：`scene_key,overview_ref,keywords`。

2. 前端 `web/src/main.js`
   - `onEnterBase(site)` 现在接收完整基地对象。
   - 进入鸟瞰图时记录 `window.__activeSite = site`。
   - 右侧当前选中卡片会显示 `siteCode` 与 `sceneKey/overviewRef`，作为后续多园区场景加载入口。

3. 后端 `backend/server.js`
   - `POST /api/assets/import` 现在允许只导入 `sites`，不再强制必须有 assets。
   - sites 导入支持 `lat/lon`。
   - sites metadata 固化保存：
     - `sceneKey`
     - `overviewRef`
     - `keywords`
   - `/api/sites/geo` 和 `/api/site-search` 响应会带出 `sceneKey/overviewRef/keywords`。

4. 模板与说明
   - `frontend/templates/sites-template.csv` 增加列：
     `site_code,name,region,address,lat,lon,scene_key,overview_ref,keywords`
   - `frontend/templates/field-guide.md` 增加上述字段说明。

关键设计约定：

- `site_code` 是地图基地、资产树、后端数据、三维鸟瞰图之间的主对齐键。
- `scene_key` 是三维鸟瞰场景选择键；默认可等于 `site_code`。
- `overview_ref` 是未来真实鸟瞰图资源引用，可指向 GLB、tiles、3DGS、白模 profile 或后端资源路径。
- 真实客户交付时应先导入基地目录并关闭演示目录，避免演示苏州/深圳污染搜索结果。

### 2026-06-12 · 多基地目录返回列表体验修正

用户实测提出：导入一个包含 2 个或多个基地的文件后，先选 A 基地查看地图/鸟瞰，再想看 B 基地时，不应该重新导入文件；应能从当前地图定位状态返回上一级基地列表。

本轮实现：

1. `web/index.html`
   - 地图确认按钮区域改为动作行。
   - 新增 `#map-back-list` 按钮：`返回基地列表`。

2. `web/src/ui/map.js`
   - 新增 `currentCatalogList()`：优先返回已导入真实基地目录；若没有真实目录且演示开启，则返回演示目录。
   - 新增 `returnToCatalogList()`：清空当前待确认基地、清空搜索输入、重新渲染基地目录列表。
   - `setPendingSite(site)` 现在同步控制：
     - `确定进入：xxx`
     - `返回基地列表`
   - 打开地图弹窗时会直接渲染当前基地目录列表。
   - 导入/关闭演示/恢复演示后也会刷新当前目录列表。

3. `web/src/ui/layout.css`
   - 新增 `.map-action-row` 和 `.map-secondary-btn`。
   - “返回基地列表”和“确定进入”并排显示，选中基地时出现；未选中基地时隐藏。

验收：

1. 导入包含多个基地的 CSV/JSON。
2. 点击第一个基地候选，地图定位并显示 `确定进入：基地A` 与 `返回基地列表`。
3. 点击 `返回基地列表`，候选列表恢复为刚导入的全部基地。
4. 点击第二个基地候选，不需要重新导入即可定位到基地B。

### 2026-06-13 · 五基地多园区鸟瞰场景切换 MVP

用户要求用苏州、深圳、成都、曼谷、德国 5 个地方模拟多基地场景切换，并且每个园区的建筑数量和形态不同：

- 苏州：总部园区，默认总部白模风格，办公/研发/中试/仓储均衡。
- 深圳：零部件生产园区，厂房最多、排布最密。
- 成都：组装基地，厂房数量少但单体大。
- 曼谷：功能类似苏州但规模较小，房屋更高。
- 德国：功能类似苏州但规模较小，房屋更扁平。

本轮实现：

1. `web/src/data/site-scenes.js`
   - 新增五基地场景注册表。
   - 每个基地有：
     - `siteCode / sceneKey`
     - `title / description`
     - `deviceCount`
     - `origin`
     - `buildings`
   - 新增 `DEMO_SITE_DIRECTORY`，地图默认演示目录改为五基地。
   - 新增 `buildSceneGeoJson(scene)`，从米制矩形布局生成可供白模拉伸的 GeoJSON FeatureCollection。
   - 新增 `getSiteScene(site)`，根据 `sceneKey/siteCode` 找到对应园区场景。

2. `web/src/levels/level1-env.js`
   - `buildLevel1Env()` 现在既支持 URL，也支持直接传入 GeoJSON 对象。
   - 这样多基地场景可以从前端注册表、后端配置或未来真实资源直接加载。

3. `web/src/main.js`
   - 初始场景改为苏州总部园区。
   - `onEnterBase(site)` 改为调用 `loadSiteScene(site)`。
   - `loadSiteScene(site)` 会销毁旧白模/设备，按目标基地重建：
     - Level 1 白模建筑
     - Level 4 设备网格
     - 相机鸟瞰视角
     - 右侧当前场景摘要
   - 每个基地设备数量不同，用来配合园区规模差异。

4. `web/src/ui/map.js`
   - 演示基地目录改为从 `DEMO_SITE_DIRECTORY` 导入。
   - 地图搜索和基地列表现在默认覆盖苏州/深圳/成都/曼谷/德国。

5. `frontend/templates/sites-template.csv`
   - 模板扩展为五基地示例，包含 `scene_key/overview_ref/keywords`。

6. `backend/server.js`
   - 新增 `DEMO_SITE_CANDIDATES`，服务端搜索也可命中成都/曼谷/德国。
   - 修复中断点：`/api/site-search` 候选合并从只读旧 `CURATED_SITE_CANDIDATES` 改为合并 `CURATED_SITE_CANDIDATES + DEMO_SITE_CANDIDATES`。

验证：

- `node --check backend/server.js`
- `node --check web/src/data/site-scenes.js`
- `node --check web/src/levels/level1-env.js`
- `node --check web/src/main.js`
- `npm run build -- --configLoader runner`

下一步实测重点：

1. 打开地图弹窗，恢复演示目录。
2. 分别选择苏州、深圳、成都、曼谷、德国。
3. 点击确定进入后，确认三维鸟瞰场景的建筑数量和形态明显不同。
4. 从当前基地返回地图基地列表，再切换另一个基地，不需要重新导入。

> 若你把 SPEC 重命名为 `SPEC.md`，下文所有 `@DIGITAL_TWIN_FRONTEND_SPEC.md` 同步改名。

**全程铁律（每阶段都适用，已写入 SPEC B0）**：
- 渲染器 `WebGPURenderer`（r171+），`await renderer.init()` 后再首帧；自动回退 WebGL2。
- 自定义材质一律 **TSL / NodeMaterial**，禁止 `ShaderMaterial` 与裸 WGSL/GLSL。
- lazy-load 必配 lazy-dispose；Draw Call 目标 < 100/帧。
- 每阶段验证通过后再 commit，不通过不提交。

---

## 阶段 0 · 工程脚手架与布局骨架

**目标**：Vite + Three.js(WebGPU) 工程跑起来，三区控制室布局 + 更纱字体到位，空场景可启动。

**点火指令**（粘贴进 Claude Code）：
```
阅读 @DIGITAL_TWIN_FRONTEND_SPEC.md，先搭工程骨架，本阶段不写三维逻辑：

1. 用 Vite 初始化纯 JS 工程，安装依赖：
   three@^0.180.0、stats-gl（WebGPU 帧率监测）、lil-gui（调试面板）。
2. 目录结构：
   src/main.js（入口）
   src/core/{renderer.js,scene.js}
   src/levels/、src/materials/、src/interaction/、src/ui/、src/data/
   public/fonts/、public/fixtures/
3. index.html + src/ui/layout.css 实现 SPEC B5 的三区布局：
   窄的可收起左右栏（折叠成图标细条）+ 宽中屏 <canvas> 容器。
   左右栏用展开/收起式卡片，默认收起。
4. 接入更纱黑体（Sarasa Gothic 普通变体 + Sarasa Mono 等距变体），
   放 public/fonts/ 并在 layout.css 用 @font-face 注册；
   全局统一字号、缩小到与窄栏协调；数据读数类用等距变体。
5. main.js 暂时只把一个占位 div 渲染进中屏区，确认布局成立。

完成后用中文注释关键决策。先不要 commit，等我验证。
```

**验证**：
```bash
npm run dev      # 打开提示的 localhost
```
- 页面呈现"窄左栏 + 宽中屏 + 窄右栏"，中屏明显占主导（宽屏效果）。
- 左右栏能点击折叠成图标细条，展开为卡片。
- 中英文字体统一，数字里 1 / l / I / 0 / O 清晰可分辨。
- 通过后：`git add -A && git commit -m "chore(scaffold): vite + three.js webgpu skeleton, three-zone layout, sarasa fonts"`

---

## 阶段 1 · 渲染内核（WebGPU + 回退 + 主循环）

**目标**：空场景在 WebGPU 下稳定 60 帧，控制台明确打印当前后端，窗口/面板切换不拉伸。

**点火指令**：
```
参考 @DIGITAL_TWIN_FRONTEND_SPEC.md B0/B7，实现渲染内核：

1. src/core/renderer.js：
   - import { WebGPURenderer } from 'three/webgpu'
   - new WebGPURenderer({ antialias:true })，await renderer.init() 后才首帧
   - 启动后 console.log 实际后端（WebGPU 还是 WebGL2 回退）
   - 提供 forceWebGL 开关用于回退测试
2. src/core/scene.js：暗色工业背景、AmbientLight + DirectionalLight + 顶部 PointLight、
   自适应 PerspectiveCamera、OrbitControls。
3. main.js：requestAnimationFrame 主循环，接入 stats-gl 帧率覆盖层。
4. 用 ResizeObserver 监听中屏容器尺寸变化（含左右栏折叠/展开），
   实时更新 camera.aspect 与 renderer.setSize，避免画面拉伸。

完成后先不 commit，等我验证。
```

**验证**：
- 控制台打印后端类型；空场景 stats-gl 显示稳定 ~60 帧。
- 折叠/展开左右栏时，中屏画面不被拉伸变形。
- 临时打开 forceWebGL，确认回退路径也能正常出画。
- 通过后 commit：`feat(core): webgpu renderer with webgl2 fallback and resize-aware loop`

---

## 阶段 2 · Level 1 白模拉伸 + TSL Clay 材质

**目标**：用 footprint+height 拉伸出干净白模园区，clay 风格为平面材质（非剥色 shader），60 帧。

**点火指令**：
```
参考 @DIGITAL_TWIN_FRONTEND_SPEC.md A 部分与 B1 Level 1：

1. 在 public/fixtures/ 生成一个小样本 sample-buildings.geojson：
   含 8~12 个建筑 footprint（Polygon）+ height 属性，模拟 Overture 输出结构。
   （本阶段离线自测，不接真实 Overture 下载。）
2. src/levels/level1-env.js：
   - 解析 geojson，对每个 footprint 用 ExtrudeGeometry 按 height 拉伸为体块
   - 经纬度→局部平面坐标做简单投影（以包围盒中心为原点）
3. src/materials/clayMaterial.js：
   - 用 TSL / MeshStandardNodeMaterial 实现统一 clay 风格（浅灰、弱粗糙、无贴图）
   - 这是平面材质，不写任何剥色逻辑
4. 把白模园区加入场景，相机自动框选到包围盒。

完成后先不 commit，等我验证。
```

**验证**：
- 出现一组灰白色体块建筑，统一 clay 质感，无贴图杂色。
- 帧率仍稳定 60；旋转/缩放流畅。
- 通过后 commit：`feat(level1): geojson footprint extrusion with TSL clay material`

---

## 阶段 3 · Level 4 BatchedMesh + 拾取变色

**目标**：海量设备合批渲染，点击命中某设备能解析出 deviceId 并逐实例变色。

**点火指令**：
```
参考 @DIGITAL_TWIN_FRONTEND_SPEC.md B1 Level 4 / B6 Schema：

1. src/data/schema.js：落地 FactoryCoreSchema 骨架，含 instanceMap（instanceId→deviceId）。
2. src/levels/level4-assets.js：
   - 用 THREE.BatchedMesh 生成 ~2000 个设备方盒（可少量不同几何，验证同材质多几何）
   - 为每个实例分配 deviceId 并写入 instanceMap
   - 逐实例颜色用 BatchedMesh.setColorAt（不可逐实例换材质）
3. src/interaction/picking.js：
   - Raycaster 命中 BatchedMesh，取 batchId/instanceId
   - 经 instanceMap 反查 deviceId，console.log 出来
   - 命中实例临时变为高亮色（演示逐实例变色链路）

完成后先不 commit，等我验证。
```

**验证**：
- 满屏设备方盒，Draw Call 维持很低（renderer.info 查看），帧率稳定。
- 点击任一设备：控制台打印对应 deviceId，该实例变色。
- 通过后 commit：`feat(level4): batchedmesh assets with instanceId→deviceId picking and per-instance color`

---

## 阶段 4 · X-Ray 穿透交互（TSL NodeMaterial）

**目标**：点击厂房单体，外壳平滑过渡为半透明玻璃，内部主结构注入高亮色。

**点火指令**：
```
参考 @DIGITAL_TWIN_FRONTEND_SPEC.md B1 Level 2：

1. src/materials/xrayMaterial.js：
   - 用 TSL 实现 X-Ray 节点材质：外壳半透明玻璃感（fresnel 边缘高亮）
   - 内部主结构（梁/管道占位几何）注入高亮色（schema.highlightColor）
   - 严禁 ShaderMaterial / 裸 GLSL
2. 在 Level 1 选一栋白模作为"单体"，准备一份简单内部结构占位几何。
3. src/interaction/ 增加单体点击逻辑：
   - 点击 → 该单体材质在 clay 与 X-Ray 间平滑过渡（用 TSL uniform 做插值）
   - 再次点击 → 还原
   - 切换时演示 SPEC B1 的 Lazy Fetch 钩子（此处用 setTimeout 模拟异步加载内部数据，
     并在离场时 dispose 内部几何，验证 lazy-dispose）

完成后先不 commit，等我验证。
```

**验证**：
- 点击单体：外壳平滑变半透明玻璃，内部结构高亮显现；再点还原。
- 切换过程无突变、不掉帧。
- 离场后内部几何被 dispose（控制台日志或 renderer.info 验证显存未持续增长）。
- 通过后 commit：`feat(level2): TSL x-ray node material toggle with lazy fetch/dispose`

---

## 阶段 5 · 画布外标签面板（选中驱动）

**目标**：未选中无标签；选中对象时数据显示在大屏下方角落的收起/展开式 HTML 面板，零 WebGL 开销。

**点火指令**：
```
参考 @DIGITAL_TWIN_FRONTEND_SPEC.md B1 Level 5 / B3 参数模型：

1. src/ui/label-panel.js：
   - 在大屏下方角落创建一个纯 HTML/CSS 面板（画布外，不进 WebGL，不用 CSS3DRenderer）
   - 默认隐藏；可收起/展开
   - 选中对象时显示，未选中时隐藏
2. 数据分两类渲染（SPEC B3）：
   - 静态元数据（名称/厂家/型号/生产日期/质保期/尺寸/重量/装机功率/电压等级）：
     选中时 lazy-fetch 一次（此处用本地 mock 数据）
   - 实时遥测（电流/电压/频率/功率/转速/流量/温度/压力/振动/是否含化学品）：
     先用定时器 mock 推送，节流刷新面板（为后续 MQTT 预留接口）
   - 预留 "+" 按钮：向 schema 字段表追加自定义参数
3. 选中对象在三维中加描边/高亮，与面板做空间关联。
4. 各级标签对应各级对象：选中楼层显示楼层信息，选中设备显示设备信息。

完成后先不 commit，等我验证。
```

**验证**：
- 不点任何对象：无任何标签/面板浮现。
- 选中设备/单体：下方面板展开，显示静态元数据 + 实时字段（mock 跳动），三维中对应对象高亮。
- 面板可手动收起/展开；DOM 节点数不随设备总数膨胀（不是每台设备一个 DOM）。
- 通过后 commit：`feat(level5): off-canvas selection-driven label panel with static/realtime split`

---

## 全链路冒烟验证（6 阶段完成后）

```bash
npm run dev
```
依次确认：
1. 启动秒级，空场景 60 帧；控制台打印渲染后端。
2. 白模园区 clay 风格正常，旋转缩放流畅。
3. 满屏 BatchedMesh 设备，Draw Call 低；点击解析 deviceId 并变色。
4. 点击单体 X-Ray 平滑切换，离场资源被 dispose。
5. 未选中无标签；选中弹出下方面板，对象高亮，数据分静态/实时两类。
6. 左右栏折叠/展开时中屏不拉伸，字体统一清晰。

全部通过即脚手架底座成立，可进入下一步：接真实 Overture 数据、接 MQTT over WebSocket、做 B4 模型上传替换。

---

## 备注：后续阶段（非本次脚手架范围）

- **真实数据接入**：阶段 2 的样本 geojson 换成 Overture 下载链路（地名→bbox→download）。
- **实时通道**：阶段 5 的 mock 定时器换成 MQTT over WebSocket（ws://…:8083），仅订阅选中/可见对象。
- **模型迭代（SPEC B4）**：BIM/CAD 上传 → web-ifc / occt-import-js → glTF 轻量化 → 槽位绑定替换，
  导入时强制单位/朝向/原点归一化。
- **LOD / 图层剔除（SPEC B2）**：长产线设备三级 LOD，车间分 Layers 动态 disable。
```

---

## 2026-06-13 · 专题图层后端 API 与前端可选接入

**本轮目标**：让电力 / 热网 / 能源专题图层不只停留在前端 mock，而是先建立后端 API 骨架，并让前端在后端可用时自动读取，后端不可用时继续回退本地演示数据。

**完成内容**：
1. `backend/server.js`
   - 新增 `/api/topic-layers/:systemCode`。
   - 当前支持 `ELECTRICAL / THERMAL / ENERGY` 三类专题演示数据。
   - 返回 `semanticAssets / stationLinks / metrics / summary`，为后续真实资产语义、站房下钻、实时指标接入预留结构。
2. `web/src/data/data-client.js`
   - 新增 `apiBase()`，兼容 Vite 5174 与后端 3000 的开发环境。
   - 新增 `fetchTopicLayer(systemCode, siteCode)`。
3. `web/src/ui/topic-layer-controller.js`
   - 新增 `remoteLayers` 缓存。
   - 用户打开某个专题图层后，前端异步请求后端专题数据。
   - 请求成功后右侧专题摘要使用后端数据刷新；请求失败时保留本地 mock，不影响演示。

**验证**：
- `node --check web/src/data/data-client.js` 通过。
- `node --check web/src/ui/topic-layer-controller.js` 通过。
- `node --check web/src/main.js` 通过。
- `node --check backend/server.js` 通过。
- `git diff --check` 无尾随空白错误，仅有 Windows CRLF 提示。
- `npm run build -- --configLoader runner` 通过；Vite 仅提示当前 bundle 超过 500 kB，属于后续性能优化项。

**后续 TODO**：
- 将 `/api/topic-layers/:systemCode` 从 demo-fallback 改成读取真实基地、真实站房、真实电缆/管线/能源资产表。
- 专题图层三维线网仍是占位拓扑，下一轮应落地“资产语义分段 + 站房到建筑/车间的连接关系”。
- 站房模态窗口内三维模型当前仍是模型占位提示，后续接入真实 GLB/IFC 或供应商上传模型。
