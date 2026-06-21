# 边缘 Store-and-Forward

用于边缘网关断网时的本地缓存与恢复后补传。

## 原理

```
Modbus 设备 → Node-RED 清洗 → 同时写入本地 SQLite + 发布 MQTT
                                          ↓
                                      网络断开
                                          ↓
                                     数据缓存本地
                                          ↓
                                      网络恢复
                                          ↓
                              Python replay.py / Node-RED 补传
                                          ↓
                              后端按 (asset_code, metric_name, ts) 幂等入库
```

## 本地缓存表

```sql
CREATE TABLE IF NOT EXISTS telemetry_cache (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id TEXT NOT NULL,
    metric_name TEXT NOT NULL,
    metric_value REAL NOT NULL,
    raw_value REAL,
    ts TEXT NOT NULL,
    uploaded INTEGER DEFAULT 0
);
CREATE INDEX idx_cache_unuploaded ON telemetry_cache(uploaded, ts);
```

## 使用方式

### 方式一：Node-RED（推荐）

1. 安装节点：`node-red-node-sqlite`、`node-red-contrib-modbus`、`node-red-contrib-mqtt-broker`。
2. 导入 `node-red-flow.json`。
3. 配置 MQTT broker 指向 EMQX。
4. 配置 SQLite 数据库路径。

### 方式二：Python 脚本

```bash
pip install paho-mqtt
python3 replay.py --broker emqx.example.com --username air_compressor_02 --password <DEVICE_DEMO_PASSWORD> --db /opt/edge/edge_cache.db
```

## 幂等保证

后端 `telemetry_data` 表存在唯一索引：

```sql
CREATE UNIQUE INDEX uq_telemetry_asset_metric_ts ON telemetry_data(asset_code, metric_name, ts);
```

批量摄入使用 `ON CONFLICT DO NOTHING`，因此重复补传不会产生脏数据。
