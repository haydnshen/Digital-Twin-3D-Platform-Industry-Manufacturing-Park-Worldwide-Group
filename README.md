# 工业物联网数字孪生 · 容器化全栈 MVP

面向工业现场的端到端数字孪生底盘：**EMQX 消息中枢 + PostgreSQL 存储 + Express 后端 + Three.js Web3D 前端**，一条命令容器化启动。

在单设备 Demo（2号空压机）的基础上，已扩展为**多基地资产树 / 多设备 / 测点台账 / 阈值告警闭环 / 工单 / 批量资产导入**的可演进主干，面向「多生产基地 + 海量设备 + 云边协同」的现场部署场景。

## 架构

```
Modbus 设备 ─▶ Node-RED(边缘清洗) ─MQTT▶ EMQX ─▶ 后端采集入库 ─▶ PostgreSQL
                                                      │
                                          Express REST API + 静态托管
                                                      │
                          浏览器 Three.js 前端 (MQTT over WebSocket 实时联动)
```

## 目录

```
.
├── docker-compose.yml      # emqx + postgres + backend 编排
├── .env / .env.example     # 环境变量 (生产请改默认密码)
├── db/init.sql             # 资产树/时序/告警/工单 schema + 种子 (幂等)
├── backend/                # Express API + MQTT 采集入库
├── frontend/index.html     # Three.js + LERP 实时三维看板
└── edge/                   # 边缘网关 Modbus 采集说明与 Node-RED 函数
```

## 快速启动

```bash
cp .env.example .env        # 按现场修改，生产务必更换密码
docker compose up -d --build
docker compose ps
```

服务端口：

| 服务 | 地址 | 说明 |
|---|---|---|
| 前端 + API | http://localhost:3000 | 三维看板与 REST API |
| 健康检查 | http://localhost:3000/healthz | db / mqtt 状态 |
| EMQX Dashboard | http://localhost:18083 | 仅本地调试，生产须限制访问 |
| PostgreSQL | localhost:5432 | 生产不要暴露公网 |

## 验证

发布一条测试遥测（任选其一）：

```bash
# A. 宿主机已装 mosquitto_pub
mosquitto_pub -h localhost -p 1883 -t factory/zoneB/compressor2/telemetry \
  -m '{"deviceId":"air_compressor_02","metrics":{"pressure":9.2},"raw":{"pressure":920}}'

# B. 或用 EMQX Dashboard / MQTTX 客户端发布同样的 payload
```

查询入库结果：

```bash
curl "http://localhost:3000/api/history?assetCode=air_compressor_02&metricName=pressure&limit=10"
curl "http://localhost:3000/api/alarms?assetCode=air_compressor_02"   # pressure>8.5 应产生预警
```

打开 http://localhost:3000 ，前端三维模型随压力平滑联动（LERP），超过 8.5 bar 变橙红并 WARN 闪烁。

## API 一览

### 基础设施 / 资产树
| Method | Path | 说明 |
|---|---|---|
| GET | `/healthz` | 健康检查 |
| GET | `/api/sites` | 生产基地列表 |
| GET | `/api/assets` | 资产列表（`siteId/parentId/level/type/q/limit` 过滤） |
| GET | `/api/assets/tree?siteId=` | 嵌套资产树 |
| GET | `/api/assets/:assetCode` | 资产详情（含测点、最新值、未关闭告警） |
| POST | `/api/assets` | 新建/更新单个资产 |
| GET | `/api/points?assetCode=` | 测点台账 |
| GET | `/api/devices` | 设备级资产（兼容旧前端） |

### 批量资产导入（现场部署关键）
`POST /api/assets/import` —— 事务化导入资产树与测点，自引用 `parentCode` 自动解析，幂等可重入：

```json
{
  "sites":    [{ "siteCode": "SITE-EAST-01", "name": "华东生产基地" }],
  "gateways": [{ "siteCode": "SITE-EAST-01", "gatewayCode": "GW-ZONEB-01", "name": "B区网关" }],
  "assets": [
    { "assetCode": "ZONE-B", "name": "B区·压缩机房", "levelCode": "AREA", "siteCode": "SITE-EAST-01" },
    { "assetCode": "air_compressor_02", "name": "2号空压机", "levelCode": "DEVICE",
      "assetType": "COMPRESSOR", "parentCode": "ZONE-B", "siteCode": "SITE-EAST-01" }
  ],
  "points": [
    { "assetCode": "air_compressor_02", "pointCode": "air_compressor_02.pressure",
      "name": "排气压力", "metricName": "pressure", "unit": "bar", "scale": 0.01, "warnHigh": 8.5, "alarmHigh": 10 }
  ]
}
```

### 时序 / 告警 / 工单
| Method | Path | 说明 |
|---|---|---|
| GET | `/api/history?assetCode=&metricName=&limit=` | 历史曲线（倒序） |
| GET | `/api/latest?assetCode=` | 各测点最新值 |
| GET | `/api/alarms?assetCode=&status=&level=` | 告警列表 |
| PATCH | `/api/alarms/:id` | 确认/关闭告警（`{status:"ACK"|"CLOSED"}`） |
| POST | `/api/alarms/:id/workorder` | 告警一键转工单 |
| GET / POST | `/api/workorders` | 工单列表 / 新建 |
| PATCH | `/api/workorders/:id` | 更新工单状态/负责人 |

> 告警闭环：MQTT 入库时按测点阈值自动判定，越限开告警（同资产+测点+级别去重），恢复正常自动关闭。

## 数据模型要点（面向规模化）

- 资产 `assets` 为自引用树（基地→区域→产线→设备→部件），业务键 `asset_code` = 设备 `deviceId`。
- 时序 `telemetry_data` 采用复合索引 + `BRIN(ts)`；单基地数据达亿级时建议改为按 `ts` 月度 RANGE 原生分区。
- 云边协同：每基地登记 `edge_gateways`，设备资产可绑定网关；未知设备 MQTT 接入时自动在「默认基地/未分配」建档，后续用导入接口归位。
- `db/init.sql` 为单一数据源，后端启动时执行（幂等），等价于一次轻量 schema 迁移。

## 生产部署注意

- **务必修改** `.env` 中 PostgreSQL 默认密码，并将 `CORS_ORIGIN` 收紧为具体域名。
- 不要把 PostgreSQL `5432` 与 EMQX Dashboard `18083` 暴露到公网。
- EMQX 默认账号密码随镜像版本变化，以官方说明为准并及时修改。

## 常见问题

- **浏览器连不上 MQTT**：检查 EMQX `8083` 是否暴露、WebSocket 路径是否为 `/mqtt`。
- **API 没数据**：先发布一条 MQTT 测试消息，再查 `/api/history`。
- **Schema 未生效**：删除 `pgdata` 卷后重启；后端启动也会执行 `init.sql` 兜底。
