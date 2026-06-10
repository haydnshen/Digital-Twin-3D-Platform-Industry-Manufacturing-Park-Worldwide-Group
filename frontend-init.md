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
