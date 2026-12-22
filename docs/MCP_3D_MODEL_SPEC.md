# 三维模型交付规范（设计院 BIM/CAD/3D & AI/MCP 通用版）

本文档用于交给**设计院工程师（Revit/BIM、SketchUp、3ds Max、Rhino、CAD 等）**及 **AI + MCP（如 Blender MCP）**建模人员，确保导出的 `.glb` 模型可直接放入本项目 `deployment/models/stations/` 并在前端 Three.js 场景中无返工加载。

## 1. 首批交付清单（对应数据库 `db/init.sql` 资产）

| 文件名（建议优先 `.glb`） | 对应资产编码 | 中文名称 | 参考占地（米） |
| :--- | :--- | :--- | :--- |
| `substation-demo.glb` | `SUBSTATION-01` | 220kV 总变电站 | `16m × 12m × 8m` |
| `thermal-demo.glb` | `HEAT-EX-01` | 换热站 | `14m × 10m × 6m` |
| `air-compressor-demo.glb` | `AIR-STATION-01` | 空压机站 | `15m × 9m × 5.5m` |
| `chiller-demo.glb` | `CHILLER-01` | 制冷机站 | `16m × 11m × 7m` |

> 可选加分项：如需替换园区主厂房或核心设备特写，可额外导出 `factory-main.glb`、`cooling-tower.glb`、`solar-array.glb`。

## 2. 技术硬指标（Web 首屏秒开标准）

- **格式**：二进制 **`.glb`（glTF 2.0）**，贴图内嵌（不要交散落的 `.obj/.fbx/.blend` 代替）。
- **坐标与单位**：**1 单位 = 1 米**，**Y 轴向上（+Y Up）**，模型**底面中心对齐世界原点 `(0, 0, 0)`**，正面朝 `+Z`。
- **命名规范**：英文/数字/下划线（避免中文空格），关键子组件建议命名（如 `transformer_01`、`cooling_fan_01`、`pipe_supply`），便于后续做告警高亮或风扇旋转动画。
- **面数预算**：
  - 单个站房模型：**≤ 50k–120k triangles**
  - 单个主厂房/园区地标：**≤ 200k triangles**
- **材质与贴图**：
  - 使用标准 **PBR Metallic-Roughness** 工作流（`BaseColor` / `Normal` / `Roughness` / `Metallic` / 可选 `Emissive` 指示灯）。
  - 贴图尺寸：`1024×1024` 或 `2048×2048`（2 的幂次），禁止 4K/8K 贴图堆叠。
- **文件体积**：
  - 未压缩单站房目标 **< 15 MB**；启用 **Draco 几何压缩**（仓库已内置解码器）后通常 **1–5 MB**。
  - 若使用 KTX2/Basis 纹理，仓库 `web/public/vendor/basis` 也已就位。

## 3. 交付与热更新路径（Docker VPS）

将导出的 `.glb` 放到 VPS 仓库目录：

```text
deployment/models/stations/
├── substation-demo.glb
├── thermal-demo.glb
├── air-compressor-demo.glb
└── chiller-demo.glb
```

`docker-compose.demo.yml` 已将该目录只读挂载到容器 `/app/public/models/`，放入后无需重建镜像即可通过以下地址访问：

```text
http://<你的VPS_IP或域名>/models/stations/substation-demo.glb
```

*(注：当前 `db/init.sql` 种子记录后缀是 `.gltf`；拿到 `.glb` 后在 Stage 3 统一切换引用为 `.glb`，或在导出时同步确认扩展名。)*

## 4. 设计院 BIM / Revit / SketchUp / 3ds Max 导出转 GLB 要点

设计院源文件直接导出 Web 端 `.glb` 最容易踩以下四个坑，交付前请按清单处理：

### 4.1 四个常见踩坑与必改项

1. **单位换算（毫米 → 米）**  
   导出前必须将**毫米（mm）统一换算为米（m）**，即 `1 单位 = 1 米`，否则模型进网页后会放大 1000 倍。
2. **轴向与原点（+Y 向上、去真实坐标偏移）**  
   - 统一为 **Y 轴向上（+Y Up）**，正面朝向 **`+Z`**。
   - **清除真实测绘 / GIS 大坐标偏移**，将建筑或站房**底面中心**移至世界原点 `(0, 0, 0)`，避免模型在场景中“飞出屏幕”。
3. **面数与细节瘦身**  
   - 清理内部不可见的机电螺栓、钢筋、暗敷管道、室内家具以及隐藏 BIM 族/图层。
   - 合并或简化重复构件，**Apply / Reset 变换**，确保单个站房 **≤ 50k–120k triangles**、主厂房 **≤ 200k triangles**。
4. **材质与贴图规范（标准 PBR + 内嵌）**  
   - 将 V-Ray、Corona、Revit 专属材质**烘焙或转换为标准 PBR Metallic-Roughness**（如 Blender `Principled BSDF` / 通用 Physical PBR）。
   - 贴图分辨率控制在 **`1024×1024`–`2048×2048`**，且**全部贴图内嵌进 `.glb`**（避免外部贴图路径丢失导致变白模）。

### 4.2 各软件推荐导出路径

| 源软件 | 推荐转换链路 | 关键操作提示 |
| :--- | :--- | :--- |
| **Revit / BIM** | 导出 `.fbx` / `.ifc` / `.obj`（米制，仅保留外立面与关键设备）→ 导入 **Blender** 减面、归零原点、整理 PBR → 导出 **`.glb`（启用 Draco 压缩）** | 如装有 glTF 导出插件也可直接导出，但导完务必用 Blender 或 `gltf.report` 复核面数、轴向与贴图 |
| **SketchUp** | 清理未使用组件/材质（Purge Unused），必要时炸开过深嵌套组并检查**法线朝向**（避免背面反转）→ 导出 `.dae` / `.fbx` 或用 glTF 插件 → 经 **Blender** 整理 → 导出 **`.glb`** | 优先剔除隐藏图层与室内细节，防止碎面和双面材质导致体积暴涨 |
| **3ds Max** | V-Ray / Physical 材质转换为 glTF / Physical PBR → 执行 **Reset XForm** → 轴心移至底面中心 `(0, 0, 0)` → 导出 glTF 2.0 **`.glb`**（或 `.fbx` → Blender → `.glb`） | 导出前确认单位为 Meters，贴图已烘焙为普通位图（避免程序化贴图丢失） |

### 4.3 无法直接导出 `.glb` 时的兜底方案

如果对方软件环境不方便导出 `.glb`，可直接交付清理后的以下源文件（任选其一）：

- **`.fbx`** / **`.obj`**（需附带完整贴图文件夹）
- **`.ifc`** / **`.skp`**

交付时请**明确注明原始单位（`mm` 还是 `m`）和向上轴（`Z-Up` 还是 `Y-Up`）**，由我们这边统一用 Blender / `gltf-transform` 转换并压缩为 `.glb`。

### 4.4 发回前的 10 秒自检

将导出的 `.glb` 拖入任一在线查看器快速核对：

- [https://gltf.report/](https://gltf.report/)（推荐：可同时查看三角面数、贴图分辨率与 Draco 压缩后体积）
- [https://sandbox.babylonjs.com/](https://sandbox.babylonjs.com/)

确认三点即可交付：**① 模型正立且站在原点地面上**、**② 贴图与颜色正常显示**、**③ 面数与文件体积符合第 2 节预算**。

## 5. 给建模人员的 MCP 提示词模板

```text
请使用 Blender MCP 构建一座现代工业园区【总变电站】低-中模 PBR 三维模型，用于 Web Three.js 数字孪生公开演示：
1. 风格：写实偏精密工业风（深灰混凝土基座 + 浅灰钢结构框架 + 蓝灰/金属变压器本体 + 黄色安全护栏 + 散热片/瓷套管/电缆桥架/警示灯细节），整体干净克制、光影层次分明。
2. 尺寸：占地约 16m × 12m，高约 8m，1 Blender unit = 1m，底面中心放在原点 (0,0,0)。
3. 结构拆分：主体建筑、变压器_01/02、散热器、绝缘子、屋顶排气、外围护栏分别独立命名。
4. 材质：全部使用 Principled BSDF（Metallic/Roughness 数值合理，避免纯黑或过曝纯白），少许 Emissive 状态灯增加科技感。
5. 性能：总三角面控制在 60,000 以内，不要使用过多高细分曲面或布尔碎面。
6. 导出：Apply All Transforms 后导出为 glTF Binary (.glb)，勾选 Y Up、压缩/保留命名，文件名 substation-demo.glb。
```
