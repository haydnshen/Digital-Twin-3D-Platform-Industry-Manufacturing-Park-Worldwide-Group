# 资产与测点导入 · 字段填写说明

本说明定义现场资产台账的标准上传格式。

**推荐方式（最省事）**：下载 Excel 模板 `GET /api/asset-import/templates/xlsx`（含 sites/assets/points/device-type-catalog 四个工作表），
用 Excel 直接填写，**保存为默认 .xlsx 后整本上传**（接口 `POST /api/assets/import/xlsx`，无需另存为 CSV）。
系统按工作表名 `sites / assets / points`（兼容中文"基地/资产/测点"）自动识别。

**备选方式**：分张填写 3 个 CSV 后上传（接口 `POST /api/assets/import/csv`，body：`{ sitesCsv, assetsCsv, pointsCsv }`）；
若用 Excel「另存为 CSV」，UTF-8(含 BOM) 编码均可自动识别。

无论 Excel 还是 CSV，**列名与下方一致即可**。

> 适用规模参考：中小型企业约 **100 种设备类型 × 每种 10 台 ≈ 1000 台设备**。
> 规模再大（多基地、数十万设备）格式不变，按基地分批上传即可。

> **多填的列不会丢**：除下方标准列外，您额外增加的任意列（如 额定功率、厂商、型号、序列号、额定电流…）
> 会被系统**按原列名自动归集**保存——资产的额外列进 `parameters`，测点的额外列进 `attributes`，基地的进 `metadata`，
> 均可在平台查询，后续也可再标准化。所以您可以放心保留企业自有台账字段。

CSV 通用规则：
- 文件编码 **UTF-8**，首行必须是表头（列名固定，顺序可不同，多余列忽略）。
- 含逗号/换行的内容用英文双引号包裹，内部双引号写成两个 `""`。
- 留空表示"无/不设置"；阈值列留空表示该方向不告警。

---

## 1. sites.csv —— 生产基地（多基地必填，单基地可省略）

| 列 | 必填 | 说明 |
|---|---|---|
| site_code | ✔ | 基地编码，全局唯一，如 `SITE-EAST-01` |
| name | ✔ | 基地名称 |
| region | | 区域，如"华东" |
| address | | 真实地址，建议写到园区/厂区门牌级 |
| lat | ✔ | 纬度，十进制度数；用于地图精确定位 |
| lon | ✔ | 经度，十进制度数；用于地图精确定位 |
| scene_key | | 鸟瞰图/三维场景绑定键；默认建议等于 `site_code` |
| overview_ref | | 鸟瞰图资源或场景引用，如 `overview/site-east-01`、`models/site-a.glb` |
| keywords | | 搜索别名，用分号分隔，如 `华东;江苏;苏州;客户A一期` |
| address | | 详细地址 |

## 2. assets.csv —— 资产树（核心）

资产树通过 **parent_code 自引用**表达层级：基地 → 区域(AREA) → 产线(LINE) → 设备(DEVICE) → 部件(COMPONENT)。

| 列 | 必填 | 说明 |
|---|---|---|
| site_code | ✔ | 所属基地编码，对应 sites.csv |
| parent_code | | 上级资产的 asset_code；顶层(区域)留空 |
| asset_code | ✔ | 资产编码，全局唯一；**设备级资产的 asset_code 必须等于该设备上报的 MQTT deviceId** |
| name | ✔ | 资产名称 |
| asset_type | ✔ | 设备类型编码，**取值见 device-type-catalog.csv（100 类）** |
| level_code | ✔ | 层级：`AREA` / `LINE` / `DEVICE` / `COMPONENT` |
| industry_tags | | 业务标签，便于过滤，如"压缩空气" |
| location | | 物理位置描述 |
| model_ref | | 3D 模型/图元引用键（留给三维可视化绑定，可空） |

**「每种类型 10 台」填法**：同类型设备用相同 `asset_type`，`asset_code` 用序号区分，例如
`air_compressor_01 … air_compressor_10`，全部 `parent_code` 指向同一条产线。

## 3. points.csv —— 测点台账

每台设备挂若干测点；`metric_name` 必须与边缘/设备上报 `metrics` 里的字段名一致，平台据此匹配实时值并判定告警。

| 列 | 必填 | 说明 |
|---|---|---|
| asset_code | ✔ | 所属设备的 asset_code，对应 assets.csv |
| point_code | ✔ | 测点编码，全局唯一，建议 `资产编码.指标`，如 `air_compressor_02.pressure` |
| name | ✔ | 测点名称，如"排气压力" |
| metric_name | ✔ | 指标键，与上报 `metrics.<key>` 对齐，如 `pressure` |
| unit | | 单位，如 `bar` / `℃` / `%` |
| data_type | | 数据类型：`AI`(模拟量) / `DI`(开关量) 等，默认 AI |
| protocol | | 采集协议，如 `Modbus-RTU` / `Modbus-TCP` |
| address_ref | | 寄存器/地址引用，如 `FC03@0x0010` 或 `40001` |
| scale | | 原始值→工程值缩放系数，默认 1（如原始 1000=10.00bar 则填 0.01） |
| frequency | | 采集频率，如 `1s` / `5s` |
| warn_low / warn_high | | 预警下限/上限（WARN），留空不判 |
| alarm_low / alarm_high | | 告警下限/上限（ALARM），留空不判 |

> 告警闭环：实时值越过 warn/alarm 阈值即自动生成对应级别告警（同资产+测点+级别去重），
> 恢复正常自动关闭；告警可一键转工单。

---

## 上传后会发生什么

1. 平台在单事务内幂等写入：基地 → 资产（父子两遍解析）→ 测点，并记录一条导入作业(可回溯)。
2. 重复上传同一 `asset_code` / `point_code` 为**更新**，不会重复建档。
3. 导入完成后阈值即时生效，设备一上报数据即进入"实时联动 + 告警闭环"。
