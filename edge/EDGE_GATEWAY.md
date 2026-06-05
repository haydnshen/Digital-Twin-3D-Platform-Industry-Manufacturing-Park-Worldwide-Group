# 边缘采集网关说明 (Edge Gateway)

本文件说明现场如何用 Node-RED + Modbus 采集设备数据，并发布到 EMQX，最终由后端入库 PostgreSQL。

```
Modbus 设备 ──RTU──▶ Node-RED (modbus-read ─▶ function 清洗) ──MQTT──▶ EMQX ──▶ 后端入库
```

## 1. Modbus RTU 采集方案 (样例：2号空压机)

| 项 | 值 |
|---|---|
| Slave ID / 站号 | 1 |
| Function Code | 03 (读保持寄存器 Holding Register) |
| Register Address | 0x0010 |
| Quantity | 1 |
| Data Type | uint16 |
| Scale | 0.01 |
| Unit | bar |
| Poll Interval | 1000 ms |
| 业务字段 | pressure |
| 预警阈值 | pressure > 8.5 bar |

换算：原始值 `1000` → `pressure = 1000 * 0.01 = 10.00 bar`。

> ⚠️ 地址基准差异：不同 Modbus 工具存在 0-based / 1-based 差异。若设备手册标注 `40017`，
> 对应的 PDU offset 往往是 `0x0010`，**现场必须用读数核对**，以实际设备手册为准。

## 2. Node-RED 推荐流程

1. `inject` 或 `timer` 节点：每 1000ms 触发一次。
2. `modbus-read` / `modbus-flex-getter`：按上表读取寄存器。
3. `function` 节点：粘贴 [`node-red-function.js`](./node-red-function.js)，做清洗与报文组装。
4. `mqtt out`：发布到 `factory/zoneB/compressor2/telemetry`。

## 3. MQTT 发布配置

| 项 | 值 |
|---|---|
| Broker | EMQX 地址 (现场边缘网关或服务器 IP) |
| Port | 1883 |
| Topic | `factory/zoneB/compressor2/telemetry` |
| QoS | 1 |
| Retain | false |

后端订阅通配符为 `factory/+/+/telemetry`，可同时承接同一规范下的多设备。

## 4. 统一报文格式 (新格式，推荐)

```json
{
  "deviceId": "air_compressor_02",
  "timestamp": "2026-06-05T12:00:00.000Z",
  "metrics": { "pressure": 6.8 },
  "raw": { "pressure": 680 },
  "status": { "alarm": false }
}
```

后端同时兼容旧的平铺格式：`{ "deviceId": "air_compressor_02", "pressure": 6.8 }`。

## 5. 多设备 / 多基地扩展

- 每台设备使用唯一 `deviceId`，与平台资产树中设备级资产的 `asset_code` 对齐。
- 后端收到未知 `deviceId` 时会在「默认基地 / 未分配设备」下自动建档，之后可通过
  `POST /api/assets/import` 批量导入资产树，把设备归位到正确的基地/区域/产线，并配置测点阈值。
- 大型多基地场景下，每个基地部署独立边缘网关 (平台 `edge_gateways` 表登记)，
  本地 EMQX 汇聚后再桥接到中心 EMQX，实现云边协同。
