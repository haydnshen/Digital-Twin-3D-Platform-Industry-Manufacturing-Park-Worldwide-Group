# 轻量化跨行业三维数字孪生前端框架 — 优化版 SPEC

> 本文档为单一事实源（Single Source of Truth），供 Aider / Claude Code 各阶段读取。
> 包含两部分：A. 可行性最高的城市底图生成基线（已验证）；B. 优化后的前端框架需求。

---

## A. 可行性基线：地名 → 白模园区（免费链路，已验证可行）

整条链路全自动、零授权成本、可商用，作为框架 Level 1 的数据来源：

| 环节 | 方案 | 成本 |
|---|---|---|
| 地名 → 坐标/边界 bbox | Nominatim 地理编码 (OSM) | 免费 |
| 城市底图（功能层白模） | Overture Maps building footprint + height → 拉伸 | 完全免费，ODbL 可商用 |
| 城市底图（展示层照片级，可选） | Google Photorealistic 3D Tiles | 1000 root-tile/月免费，超量付费 |
| 标志单体拟真（可选） | 自采无人机倾斜摄影 + Spark/gsplat 本地训练 | 软件免费，吃 GPU |
| 单体内部分层 | IFC→web-ifc / CAD→STEP 半自动 | 免费但需人工绑定 |

**关键决策**：
- 白模（拉伸多边形网格）= 功能层主力，承载 deviceId、绑数据、分层。
- 高斯泼溅（3DGS，照片级辐射场）= 仅用于单体特写的展示皮肤，**不做常驻背景**。
- 二者是不同表示、不同管线，不可混为一谈。

数据获取命令示例：
`overturemaps download --bbox=<minx,miny,maxx,maxy> --type=building -f geojson`

---

## B. 前端框架核心需求（优化版）

### B0. 全局技术铁律

1. **渲染器**：Three.js `WebGPURenderer`（r171+），默认 WebGPU 后端 + 自动 WebGL 2 回退。
2. **着色器**：所有自定义材质（X-Ray、clay、报警发光）**必须用 TSL / NodeMaterial**，
   禁止使用 `ShaderMaterial` 或裸 WGSL/GLSL（否则 WebGL 2 回退失效）。
3. **后处理**：使用 `RenderPipeline`（WebGPU 原生 + WebGL2 回退），不用 EffectComposer。
4. **内存**：lazy-load 必须配 lazy-dispose；按 LRU 淘汰离场资源，显式 `dispose()`
   geometry / material / texture / renderTarget。
5. **Draw Call**：目标 < 100/帧；用 InstancedMesh / BatchedMesh / 合批达成。

### B1. 五级金字塔式按需唤醒（Hydration）

- **Level 1 — 园区大环境**
  - 数据源：A 部分的 Overture 白模拉伸（**取代原 3DGS 背景方案**）。
  - 表现：无贴图干净几何体，clay 风格 = 平面材质，无需剥色 shader。
  - 3DGS（Spark, .spz/.ply）仅作为单体特写的按需可选皮肤。
- **Level 2 — 厂房单体**
  - 点击 → 外壳过渡为半透明玻璃（X-Ray，TSL NodeMaterial），内部主结构注入高亮色。
  - 点击后才 Lazy Fetch 内部细分数据；离场时 dispose。
- **Level 3 — 楼层剖切**
  - `ClippingPlanes` + 抽屉式 Exploded View；非选中楼层半透明或上浮。
- **Level 4 — 海量设备**
  - 用 **BatchedMesh**（同材质不同几何 + 逐实例剔除）承接，替代裸 InstancedMesh。
  - 完全相同的密集单体（化成柜、分选槽）仍用 InstancedMesh 合批。
  - **逐实例状态变色**：用 `instanceColor` / `InstancedBufferAttribute` + TSL 读取，
    不可逐实例换材质。
  - **拾取**：维护 `instanceId → deviceId` 映射表（写入 Schema）。
- **Level 5 — 实时参数标签（采纳补充需求，取代原"头顶挂卡片"方案）**
  - 未选中时标签全部隐藏。
  - 选中对象时，数据统一显示在**大屏下方角落的收起/展开式 HTML 面板**（画布外纯 DOM，零 WebGL 开销）。
  - 选中对象加描边/高亮做空间关联。
  - 各级标签对应各级对象：选中楼层显示楼层信息，选中设备显示设备信息。

### B2. 超高密度场景优化（锂电基地级）

1. **合批**：相同设备 InstancedMesh，不同几何同材质 BatchedMesh，合并 Draw Call。
2. **LOD**：`THREE.LOD()` 三级 —— 近景高精带状态 / 中景外壳 / 园区宏观退化为 12 面灰块。
3. **动态图层 + 视锥剔除**：前/中/后道车间分 `Layers`，定位工序时 disable 其余图层。

### B3. 参数数据模型（拆静态 / 实时两类）

```
静态元数据 (选中时 lazy-fetch 一次):
  name, manufacturer, model, productionDate, warrantyYear,
  dimensions, weight, ratedPower, voltageLevel
实时遥测 (仅对选中/可见对象 MQTT 订阅，禁止全量订阅):
  current, voltage, frequency, power, speed, flow,
  temperature, pressure, vibration, hasChemical
扩展: 支持 "+" 向 schema 追加自定义字段
```

### B4. 模型迭代：BIM/CAD 上传 → 轻量化 → 槽位绑定替换

格式处理：
- IFC（BIM）→ web-ifc / That Open Engine（浏览器 WASM）
- STEP（SolidWorks 导出的中性格式）→ occt-import-js（OpenCASCADE WASM）或后端转换
- SolidWorks 原生 .sldprt/.sldasm → **不可直接解析，需先导出 STEP/glTF**
- glTF/GLB/OBJ/STL → Three.js loader 直接加载

轻量化：统一转 glTF → gltf-transform（simplify/weld/draco/meshopt）；超大 BIM 用 xeokit .XKT。

**槽位绑定替换（非"自动匹配"）**：
- 占位体块在 Schema 带 `assetId/slot`。
- 上传时将模型绑定到目标槽位（用户选定或文件名约定）。
- 替换 = 保留占位体变换锚点（position/rotation/scale + pivot），换几何体，重绑 deviceId。
- **导入时强制单位/朝向/原点归一化**（CAD 常为 mm / Z-up / 偏移原点 →
  归一到场景的 米 / Y-up / 居中 pivot），否则替换后错位、错比例。

运行位置：中小模型浏览器端；大装配/批量用后端转换微服务。工具全免费，无需 Forge/APS。

### B5. UI / 布局 / 字体

- **布局**：三区控制室式 —— 窄的可收起左右栏（折叠成图标细条）+ 宽中屏画布。
  面板切换时用 ResizeObserver 更新 `camera.aspect` + `renderer.setSize`。
- **字体**：更纱黑体（Sarasa Gothic，免费开源，中英混排、1/l/I/0/O 区分清晰）；
  数据读数用等距变体（Sarasa Mono），标签用普通变体；全局统一字号、缩小至与窄栏协调。

### B6. 增强版驱动 Schema（白盒化）

```javascript
const FactoryCoreSchema = {
  projectName: "通用数字孪生基地",
  renderer: { type: "WebGPU", fallback: "WebGL2", shaderLang: "TSL" },
  levels: {
    level1_Env:   { name: "园区宏观", type: "WhiteModel_Extrude", src: "overture_buildings.geojson", style: "clay" },
    level2_Build: { name: "厂房单体", type: "XRay_NodeMaterial", highlightColor: 0x00ffff, lazyFetch: true },
    level3_Floor: { name: "楼层剖切", type: "ClippingBox", transition: "exploded" },
    level4_Asset: { name: "海量设备", type: "BatchedMesh", lod: ["high","shell","block12"] }
  },
  // 实例 ↔ 设备映射（拾取必需）
  instanceMap: { /* instanceId: deviceId */ },
  // 资产槽位（模型替换必需）
  assetSlots: { /* assetId: { deviceId, anchor:{pos,rot,scale,pivot}, replacedGlb:null } } */ },
  // 标签：选中驱动，渲染到画布外 DOM 面板，不进 WebGL
  labelBinding: (deviceId, payload, panelEl) => {
    // 仅当前选中对象触发；静态元数据 lazy-fetch，实时遥测 MQTT 节流刷新
  }
};
```

### B7. 初始脚手架交付（首阶段任务）

1. WebGPURenderer 初始化（async init + 自动回退），TSL clay 材质，Overture 白模拉伸 Level 1。
2. BatchedMesh 实例化渲染 + instanceId→deviceId 拾取原型。
3. 点击切换 X-Ray NodeMaterial（TSL）交互函数原型。
4. 画布外 DOM 标签面板（选中显示/隐藏 + 收起展开）。
5. 三区布局 + 更纱字体接入。
6. 验收：本地秒级启动、空场景稳定 60 帧、面板切换不拉伸。
```
