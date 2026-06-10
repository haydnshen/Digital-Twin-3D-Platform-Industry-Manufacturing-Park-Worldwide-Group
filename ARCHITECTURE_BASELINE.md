# 架构基线 · 单一事实源（ARCHITECTURE BASELINE）

> 本文件是「难改的地基」的权威定义，供 Claude Code / aider / codex 各阶段对齐。
> 业务功能可以渐进迭代，但本文件约定的**标识体系、数据分层、专业矩阵、边缘自治、槽位绑定**一旦落地就视为承重结构，改动需评审。
>
> 配套：`DIGITAL_TWIN_FRONTEND_SPEC.md`（前端框架规格）、`README.md`（部署）、`db/init.sql`（现行 schema）。
> 适用对象：将来部署到锂电池等大型工厂的多基地、海量实时数据、三维数字孪生平台。

---

## 0. 一句话纲领

**横向按"空间"渐进部署（一个车间一条垂直链路打穿），纵向按"专业"渐进挂模块（电力/热网/能源/VPP…），二者用「空间树 + 专业标签(多对多) + 测点语义字典」的矩阵模型解耦，互不打架。**

钱要砸在地基上：**标识体系、Topic 层级、时序分层、批量+共享订阅摄入、边缘自治、槽位绑定、专业矩阵、测点语义** —— 这些定错后期推倒重来；渲染器(WebGL↔WebGPU)、TimescaleDB、真实模型都能以后平滑加。

---

## 1. 两维模型：空间 × 专业（矩阵，不是两棵树）

物理世界是两个正交维度，一个设备/测点可同时属于一个空间位置和**多个**专业系统。

### 1.1 空间维（横向，已实现）

```
site(生产基地) → area(区域/车间) → line(产线) → device(设备) → component(部件)
```
- 表：`sites` / `assets`(自引用树, `level_code` ∈ AREA/LINE/DEVICE/COMPONENT) / `telemetry_points`。
- 业务键稳定：`asset_code = MQTT deviceId`，`point_code` 全局唯一。
- 渐进部署 = 往这棵树上**加子树**（导一个车间的资产），纯加法，不动其他分支。

### 1.2 专业维（纵向，目标模型，加法实现）

专业系统用「注册表 + 多对多成员表」表达，**严禁做成第二棵硬树**。

```sql
-- 专业系统注册表
CREATE TABLE IF NOT EXISTS systems (
    id          TEXT PRIMARY KEY,
    system_code TEXT NOT NULL UNIQUE,         -- ELECTRICAL / THERMAL_NET / ENERGY_MGMT / WHP_RECOVERY / PEAK_SHAVING / VPP ...
    name        TEXT NOT NULL,
    category    TEXT NOT NULL,                -- 大类：电力/热能/能源/新能源/调度
    metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 多对多成员：资产或测点 ←→ 专业系统，带角色
CREATE TABLE IF NOT EXISTS system_membership (
    id          TEXT PRIMARY KEY,
    system_id   TEXT NOT NULL REFERENCES systems(id) ON DELETE CASCADE,
    asset_code  TEXT REFERENCES assets(asset_code) ON DELETE CASCADE,   -- 设备级归属
    point_code  TEXT,                                                   -- 可精确到测点级
    role        TEXT NOT NULL,                -- 该对象在此系统中的角色, 见 §1.4
    weight      NUMERIC(18,6) DEFAULT 1,      -- 聚合/分摊权重(能源核算用)
    effective_from TIMESTAMPTZ,
    effective_to   TIMESTAMPTZ,
    metadata    JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_sysmem_system ON system_membership(system_id);
CREATE INDEX IF NOT EXISTS idx_sysmem_asset  ON system_membership(asset_code);
CREATE INDEX IF NOT EXISTS idx_sysmem_point  ON system_membership(point_code);
```

**关键性质**：将来加「虚拟电厂」模块 = 插一条 `systems` + 一批 `system_membership`，**零 schema 改动、不碰空间树、不碰其他模块**。一台变压器可同时是 `ELECTRICAL`(role=monitored)、`ENERGY_MGMT`(role=meter)、`VPP`(role=none) 的成员。

### 1.3 测点语义字典（垂直聚合的真正前提，必须现在定）

跨车间抓同专业数据，靠的不是位置，而是**统一的测点语义**。建立受控词表 `metric_name` / `point_role`，全厂同类设备同一语义上报，垂直模块即可**按语义跨空间聚合**。

```sql
CREATE TABLE IF NOT EXISTS point_semantics (
    semantic_code TEXT PRIMARY KEY,           -- 如 ELEC.ACTIVE_POWER
    discipline    TEXT NOT NULL,              -- ELECTRICAL / THERMAL / ENERGY ...
    name          TEXT NOT NULL,              -- 有功功率
    unit_default  TEXT,                       -- kW
    description   TEXT
);
-- telemetry_points 增加一列绑定语义(加法迁移)
ALTER TABLE telemetry_points ADD COLUMN IF NOT EXISTS semantic_code TEXT;
CREATE INDEX IF NOT EXISTS idx_points_semantic ON telemetry_points(semantic_code);
```

**起步受控词表**（可扩展，导入模板里以下拉/校验约束客户填写）：

| discipline | semantic_code | 名称 | 默认单位 |
|---|---|---|---|
| 电力监控 ELECTRICAL | ELEC.ACTIVE_POWER | 有功功率 | kW |
| | ELEC.REACTIVE_POWER | 无功功率 | kvar |
| | ELEC.CURRENT | 电流 | A |
| | ELEC.VOLTAGE | 电压 | V |
| | ELEC.POWER_FACTOR | 功率因数 | - |
| | ELEC.ENERGY_KWH | 有功电量 | kWh |
| 热能管网 THERMAL | THERM.FLOW | 流量 | m3/h |
| | THERM.SUPPLY_TEMP | 供温 | ℃ |
| | THERM.RETURN_TEMP | 回温 | ℃ |
| | THERM.PRESSURE | 压力 | MPa |
| | THERM.HEAT_QUANTITY | 热量 | GJ |
| 能源管理 ENERGY | ENERGY.ELECTRIC | 耗电 | kWh |
| | ENERGY.GAS | 耗气 | m3 |
| | ENERGY.WATER | 耗水 | t |
| | ENERGY.STEAM | 耗汽 | t |
| | ENERGY.COMPRESSED_AIR | 压缩空气 | m3 |
| 余热余压 WHP_RECOVERY | WHP.RECOVERED_POWER | 回收功率 | kW |
| | WHP.INLET_TEMP / WHP.OUTLET_TEMP | 进/出口温度 | ℃ |
| 新能源调峰 PEAK_SHAVING | ESS.SOC | 储能荷电 | % |
| | ESS.CHARGE_POWER / ESS.DISCHARGE_POWER | 充/放电功率 | kW |
| | PV.OUTPUT_POWER | 光伏出力 | kW |
| 虚拟电厂 VPP | VPP.DISPATCHABLE_LOAD | 可调负荷 | kW |
| | VPP.DISPATCHABLE_CAPACITY | 可调容量 | kWh |
| | VPP.BASELINE_LOAD | 基线负荷 | kW |

> 没有这个字典，垂直聚合无从谈起。**这是必须现在锁定的承重项。**

### 1.4 模块即"视图 + 逻辑"，不是数据孤岛

每个垂直专业模块（电力监控/能源管理/余热回收/调峰/VPP）= 在共享数据上的一个**透镜**，不另存数据：

```
VPP 模块运行 = 查 system_membership(VPP) → 拿可调资源及其实时测点(按语义)
            → 跑调度算法 → 回写调度指令(workorder/command) → 三维专题图层呈现
```

- 模块间因此解耦、数据单一来源、可独立增删。
- 旧参考库 `digital-twin-industrial-park` 里已有 VPP/EMS 模块设计，可作为这些垂直模块的业务逻辑参考（仅借鉴设计，不搬代码）。

### 1.5 三维专题图层由专业标签驱动

因为设备带专业标签，前端"电力专题/热网专题/能源专题"图层 = **按 `system_membership` 过滤场景并高亮**即可（对应 SPEC B2「动态图层 + Layers」，键控在专业标签上）。专题图随专业模块的挂载免费得到，无需重建场景。

---

## 2. 数据 / 边缘地基（五块承重墙）

### 2.1 Topic 层级规范（现在就要加深）

现行 `factory/+/+/telemetry` 太浅。统一为：

```
factory/<site>/<area>/<line>/<device>/telemetry        # 遥测上行
factory/<site>/<area>/<line>/<device>/cmd              # 指令下行(VPP/调度)
```
- 它同时决定 **ACL 边界、分片、按车间订阅、横向扩容**。
- 分车间部署 = 加新分支，不动旧分支。
- 后端订阅用通配 + **共享订阅**（见 2.3）。

### 2.2 时序分层（设计现在定，实施可推迟）

锂电化成/分容动辄每柜上千通道、亚秒采样，单表撑不到十亿行。目标三层：

```
热层(raw, 数天)  →  连续聚合(1min/1hour 滚动)  →  压缩冷存
```
- 演进路径：现行 `telemetry_data` 是普通表 → 量级上来后**就地转 TimescaleDB hypertable**（Postgres 扩展，不改表结构）+ continuous aggregates + 压缩策略 + 保留策略。
- 查询/看板**现在就要按"原始查近线、趋势查聚合"两类路径设计**，不要全部打到原始表。
- 不在 MVP 引入 Timescale，但 schema 与查询模型为其预留。

### 2.3 摄入：批量 + 可横向扩

- 单 Node 逐条 INSERT 扛不住 10万+ msg/s。地基：**缓冲批量写入**（攒 N 条/ T 毫秒，`COPY`/批插）。
- 横向扩：EMQX **共享订阅** `$share/ingest/factory/#`，多个摄入实例分担同一订阅、各自批写。
- 现在后端是单实例逐条写——**先把"批量写入"做成可配置(批大小/刷新间隔)，共享订阅留好 topic 与消费组**。

### 2.4 边缘自治 + store-and-forward

每个车间/系统上线 = 一个**自治边缘节点**：本地 Modbus→MQTT→**本地缓存**→上行汇聚。
- 网络断：车间本地照常采集、数据进本地缓存不丢；恢复后补传（按时间戳幂等入库）。
- 中心只做**汇聚 + 全局视图 + 跨基地协调**。
- 边缘自治是渐进部署与容灾的前提；**逻辑别都堆中心**。

### 2.5 三维槽位绑定 + 导入归一化（前端唯一的硬地基）

- 先用资产树**自动生成白模占位块**（零建模），立刻绑实时数据。
- 之后按车间进度**把白模替换为真实 CAD/BIM：几何换掉，但 `asset_code`/锚点不变**。
- 槽位 schema：占位体带 `asset_code / slot / anchor{pos,rot,scale,pivot}`。
- **导入强制归一化**：CAD 常为 mm / Z-up / 偏移原点 → 统一到 米 / Y-up / 居中 pivot，否则替换后错位错比例。

---

## 3. 渲染器藏在适配器后（可换，不是承重）

- 业务/场景层只调 `RenderAdapter` 接口；WebGL2 与 WebGPU 各为一种实现。
- 当前 WebGL(r128) 满足近期；将来要照片级 / 百万实例再切 WebGPU+TSL（SPEC 路线 A），**只换适配器，不动业务与数据**。
- 因此"WebGPU vs WebGL"不是难改地基；难改的是上面的数据/专业/槽位模型。

---

## 4. 标识与命名规范（统一约定）

| 对象 | 规则 | 示例 |
|---|---|---|
| 基地 site_code | 全局唯一、大写中划线 | `SITE-EAST-01` |
| 资产 asset_code | 全局唯一；设备级 = MQTT deviceId | `air_compressor_02` |
| 测点 point_code | 建议 `资产编码.指标` | `air_compressor_02.pressure` |
| 测点语义 semantic_code | `学科.指标` 受控词表 | `ELEC.ACTIVE_POWER` |
| 专业系统 system_code | 大写下划线 | `VPP` / `THERMAL_NET` |
| Topic | `factory/<site>/<area>/<line>/<device>/telemetry` | — |

---

## 5. "现在定死" vs "安全推迟" 清单

**现在定死（承重）**
- 标识体系 + Topic 层级（§2.1, §4）
- 空间树 + 专业系统多对多成员模型（§1.2）
- 测点语义字典（§1.3）— 受控词表先起步、可扩
- 时序分层的查询/聚合模型（§2.2）
- 批量写入 + 共享订阅消费组预留（§2.3）
- 边缘自治 store-and-forward 约定（§2.4）
- 槽位绑定 + 导入归一化（§2.5）

**安全推迟（加法/可换）**
- TimescaleDB 实际落地（就地升级）
- WebGPU/TSL（RenderAdapter 后切换）
- 各垂直模块业务逻辑（VPP/EMS… 作为视图渐进挂）
- 照片级 3DGS 皮肤、真实 CAD/BIM 模型（槽位替换渐进）

---

## 6. 渐进部署节奏

1. **试点单车间，打穿一条垂直链路**：边缘网关 → MQTT(新 topic) → 批量摄入 → 资产子树 → 白模 + 实时 + 告警闭环。小范围验证整条环。
2. **按车间复制**：每个车间 = 导子树 + 部署边缘节点 + 加 topic 分支，中心汇聚。
3. **按专业挂模块**：当某专业数据齐了（如全厂电表语义就位），挂电力监控/能源管理；储能/光伏就位后挂调峰/VPP。横向纵向各自渐进、互不阻塞。

---

## 7. 现状差距与不破坏性演进顺序

当前 `three D industrial park` 已有：空间资产树、测点台账、告警工单闭环、Excel/CSV 导入(含多余列归集)、RBAC、EMQX 认证。距本基线的差距与建议顺序（均为加法）：

1. `telemetry_points` 加 `semantic_code` + 建 `point_semantics` 字典；导入模板加"测点语义"列。
2. 建 `systems` + `system_membership`；导入支持"设备↔专业系统"归属。
3. Topic 加深为五段；后端订阅改通配 + 预留共享订阅消费组。
4. 摄入改批量写入（可配置批大小/间隔）。
5. 边缘 store-and-forward 约定 + 入库按 (asset_code, point_code, ts) 幂等。
6. 前端槽位绑定 schema + CAD 导入归一化。
7.（量级到了再做）Timescale 化、WebGPU 化。

---

## 8. 给 aider / codex 的对齐约束（DO / DON'T）

**DO**
- 一切按 `asset_code`/`point_code`/`semantic_code`/`system_code` 稳定标识对接。
- 专业归属一律写 `system_membership`（多对多），不要给资产加"所属专业"单值字段。
- 测点上报/录入必须带 `semantic_code`（取受控词表）。
- 前端专题图层按 `system_membership` 过滤实现，不重建场景。
- 三维占位与真实模型替换走"槽位绑定"，保持 anchor 与 asset_code 不变。

**DON'T**
- 不要把专业系统做成第二棵资产树。
- 不要让任一垂直模块自存一份遥测/资产数据（模块=视图）。
- 不要在前端写死单设备/单车间假设；一切由资产树 + 成员表驱动。
- 不要绕过语义字典直接用自由文本 metric 名做跨专业聚合。
- 不要让浏览器直连 EMQX 取实时（凭证暴露）；实时走后端。

---

*维护：本文件随承重决策更新；业务功能迭代不必改本文件。*
