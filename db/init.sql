-- ==========================================================================
-- IIoT 数字孪生 · 多基地资产树 / 时序 / 告警 / 工单 数据模型 (PostgreSQL)
-- --------------------------------------------------------------------------
-- 设计目标：支撑「多生产基地 + 海量设备 + 云边协同」的可演进主干。
--   sites(生产基地) -> assets(自引用资产树: 区域/产线/设备/部件) -> telemetry_points(测点台账)
--   telemetry_data(时序遥测) / alarm_events(告警) / workorders(工单) / asset_import_jobs(导入审计)
--
-- 幂等性：全部使用 IF NOT EXISTS / ON CONFLICT，可在每次部署时安全重复执行
--         (后端启动时也会执行本文件，等价于一次轻量 schema 迁移)。
-- 主键策略：业务键 TEXT 主键，便于多基地分布式发码与跨系统对接。
-- ==========================================================================

-- 1) 生产基地 ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sites (
    id          TEXT PRIMARY KEY,
    site_code   TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    region      TEXT,
    address     TEXT,
    lat         NUMERIC(9,6),
    lon         NUMERIC(9,6),
    status      TEXT NOT NULL DEFAULT 'active',
    metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- 加法迁移：已存在的旧表补经纬度列 (地图定位用)
ALTER TABLE sites ADD COLUMN IF NOT EXISTS lat NUMERIC(9,6);
ALTER TABLE sites ADD COLUMN IF NOT EXISTS lon NUMERIC(9,6);

-- 2) 边缘网关 (云边协同：每个基地可部署多台边缘网关) -------------------------
CREATE TABLE IF NOT EXISTS edge_gateways (
    id            TEXT PRIMARY KEY,
    site_id       TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    gateway_code  TEXT NOT NULL UNIQUE,
    name          TEXT NOT NULL,
    location      TEXT,
    status        TEXT NOT NULL DEFAULT 'unknown',
    last_seen_at  TIMESTAMPTZ,
    metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_edge_gateways_site ON edge_gateways(site_id);

-- 3) 资产树 (自引用层级：AREA / LINE / DEVICE / COMPONENT) ------------------
CREATE TABLE IF NOT EXISTS assets (
    id            TEXT PRIMARY KEY,
    site_id       TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    parent_id     TEXT REFERENCES assets(id) ON DELETE CASCADE,
    asset_code    TEXT NOT NULL UNIQUE,          -- 业务键 = MQTT deviceId (设备级资产)
    name          TEXT NOT NULL,
    asset_type    TEXT NOT NULL DEFAULT 'GENERIC',
    level_code    TEXT NOT NULL DEFAULT 'DEVICE', -- AREA / LINE / DEVICE / COMPONENT
    industry_tags TEXT,
    gateway_id    TEXT REFERENCES edge_gateways(id) ON DELETE SET NULL,
    model_ref     TEXT,                           -- 3D 模型/图元绑定引用 (留给前端 aider+qwen)
    location      TEXT,
    status        TEXT NOT NULL DEFAULT 'NORMAL',
    health_score  NUMERIC(5,2) DEFAULT 100,
    parameters    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_assets_site        ON assets(site_id);
CREATE INDEX IF NOT EXISTS idx_assets_parent      ON assets(parent_id);
CREATE INDEX IF NOT EXISTS idx_assets_type_status ON assets(asset_type, status);
CREATE INDEX IF NOT EXISTS idx_assets_level       ON assets(level_code);

-- 3.1) Topic layer semantic bindings ---------------------------------------
-- Binds physical assets to electrical / thermal / energy topic views.
-- Vendors can import these rows after assets are created; the 3D topic layer
-- then reads semantic roles, station links, and route segment metadata from DB.
CREATE TABLE IF NOT EXISTS topic_layer_bindings (
    id              TEXT PRIMARY KEY,
    site_id         TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    system_code     TEXT NOT NULL,
    asset_code      TEXT NOT NULL REFERENCES assets(asset_code) ON DELETE CASCADE,
    semantic_role   TEXT NOT NULL DEFAULT 'asset',
    station_kind    TEXT,
    segment_code    TEXT,
    route_order     INTEGER,
    from_asset_code TEXT,
    to_asset_code   TEXT,
    flow_direction  TEXT,
    phase           TEXT,
    properties      JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_topic_layer_binding
    ON topic_layer_bindings(site_id, system_code, asset_code, COALESCE(segment_code, ''));
CREATE INDEX IF NOT EXISTS idx_topic_layer_site_system ON topic_layer_bindings(site_id, system_code);
CREATE INDEX IF NOT EXISTS idx_topic_layer_asset       ON topic_layer_bindings(asset_code);

-- 4) 测点台账 (每个设备资产挂多个测点；含工程换算与告警阈值) ------------------
CREATE TABLE IF NOT EXISTS telemetry_points (
    id            TEXT PRIMARY KEY,
    asset_id      TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    point_code    TEXT NOT NULL UNIQUE,
    name          TEXT NOT NULL,
    metric_name   TEXT NOT NULL,                  -- 与上报 metrics key 对齐, 如 pressure
    unit          TEXT,
    data_type     TEXT NOT NULL DEFAULT 'AI',
    protocol      TEXT,
    address_ref   TEXT,
    scale         NUMERIC(21,9) DEFAULT 1,        -- 原始值 -> 工程值 缩放
    frequency     TEXT,
    warn_low      NUMERIC(21,6),
    warn_high     NUMERIC(21,6),
    alarm_low     NUMERIC(21,6),
    alarm_high    NUMERIC(21,6),
    quality_rule  TEXT,
    attributes    JSONB NOT NULL DEFAULT '{}'::jsonb,  -- 客户多填的额外测点参数 (自动归集)
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_points_asset  ON telemetry_points(asset_id);
CREATE INDEX IF NOT EXISTS idx_points_metric ON telemetry_points(asset_id, metric_name);
-- 加法迁移：已存在的旧表也补齐该列 (幂等)
ALTER TABLE telemetry_points ADD COLUMN IF NOT EXISTS attributes JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 5) 时序遥测 ---------------------------------------------------------------
-- 海量写入表：当前为单表 + 复合索引 + BRIN(ts)；当单基地数据量达到亿级时，
-- 建议改为按 ts 月度 RANGE 原生分区 (PARTITION BY RANGE (ts)) 以保持查询与归档性能。
CREATE TABLE IF NOT EXISTS telemetry_data (
    id           BIGSERIAL PRIMARY KEY,
    asset_code   TEXT NOT NULL REFERENCES assets(asset_code) ON DELETE CASCADE,
    point_code   TEXT,
    metric_name  TEXT NOT NULL,
    metric_value DOUBLE PRECISION NOT NULL,
    raw_value    DOUBLE PRECISION,
    quality      TEXT NOT NULL DEFAULT 'GOOD',
    topic        TEXT,
    ts           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_telemetry_asset_ts        ON telemetry_data(asset_code, ts DESC);
CREATE INDEX IF NOT EXISTS idx_telemetry_asset_metric_ts ON telemetry_data(asset_code, metric_name, ts DESC);
CREATE INDEX IF NOT EXISTS idx_telemetry_ts_brin         ON telemetry_data USING BRIN (ts);
-- 边缘断网补传幂等：同一设备同一测点同一时间戳只保留一条
CREATE UNIQUE INDEX IF NOT EXISTS uq_telemetry_asset_metric_ts
    ON telemetry_data(asset_code, metric_name, ts);

-- TimescaleDB 可选加速（若镜像为 timescale/timescaledb 则自动生效；纯 PG 镜像会静默跳过）
DO $$
BEGIN
    -- 扩展不存在时尝试创建；无权限/无扩展则忽略
    CREATE EXTENSION IF NOT EXISTS timescaledb;
    -- 若 telemetry_data 尚未 hypertable，则转换（仅空表/新表可原地转换）
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb')
       AND NOT EXISTS (SELECT 1 FROM timescaledb_information.hypertables WHERE hypertable_name = 'telemetry_data')
    THEN
        PERFORM create_hypertable('telemetry_data', 'ts', if_not_exists => TRUE, chunk_time_interval => INTERVAL '1 day');
    END IF;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'TimescaleDB hypertable setup skipped: %', SQLERRM;
END $$;

-- 连续聚合小时表（趋势查询 >24h 时使用）
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb')
       AND NOT EXISTS (SELECT 1 FROM timescaledb_information.continuous_aggregates WHERE view_name = 'telemetry_hourly')
    THEN
        CREATE MATERIALIZED VIEW telemetry_hourly WITH (timescaledb.continuous) AS
        SELECT
            asset_code,
            metric_name,
            time_bucket('1 hour', ts) AS bucket,
            AVG(metric_value) AS avg_value,
            MIN(metric_value) AS min_value,
            MAX(metric_value) AS max_value,
            COUNT(*) AS sample_count
        FROM telemetry_data
        GROUP BY asset_code, metric_name, bucket
        WITH NO DATA;
        -- 默认策略：每小时刷新前 3 小时窗口
        PERFORM add_continuous_aggregate_policy('telemetry_hourly',
            start_offset => INTERVAL '3 days',
            end_offset => INTERVAL '1 hour',
            schedule_interval => INTERVAL '1 hour',
            if_not_exists => TRUE);
    END IF;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'TimescaleDB continuous aggregate setup skipped: %', SQLERRM;
END $$;

-- 压缩策略（可选加速，安全）：7 天前的 chunk 自动列式压缩，不删数据。
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb')
       AND EXISTS (SELECT 1 FROM timescaledb_information.hypertables WHERE hypertable_name = 'telemetry_data')
       AND NOT EXISTS (SELECT 1 FROM timescaledb_information.jobs WHERE proc_name = 'policy_compression' AND hypertable_name = 'telemetry_data')
    THEN
        ALTER TABLE telemetry_data SET (
            timescaledb.compress,
            timescaledb.compress_segmentby = 'asset_code'
        );
        PERFORM add_compression_policy('telemetry_data', INTERVAL '7 days', if_not_exists => TRUE);
    END IF;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'TimescaleDB compression setup skipped: %', SQLERRM;
END $$;

-- 时序保留策略（按需启用，会删除过期数据）：确认数据生命周期后手动执行，示例保留 1 年：
--   SELECT add_retention_policy('telemetry_data', INTERVAL '365 days');

-- 6) 告警事件 ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS alarm_events (
    id             TEXT PRIMARY KEY,
    asset_code     TEXT NOT NULL REFERENCES assets(asset_code) ON DELETE CASCADE,
    point_code     TEXT,
    metric_name    TEXT,
    title          TEXT NOT NULL,
    level          TEXT NOT NULL DEFAULT 'WARN',   -- WARN / ALARM / CRITICAL
    status         TEXT NOT NULL DEFAULT 'OPEN',    -- OPEN / ACK / CLOSED
    source         TEXT NOT NULL DEFAULT 'threshold',
    value_text     TEXT,
    threshold_text TEXT,
    occurred_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    acked_by       TEXT,
    closed_at      TIMESTAMPTZ,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_alarms_asset_status ON alarm_events(asset_code, status);
CREATE INDEX IF NOT EXISTS idx_alarms_occurred     ON alarm_events(occurred_at DESC);
-- 同一资产+测点+级别 同时只允许一条未关闭告警 (入库去重防刷)
CREATE UNIQUE INDEX IF NOT EXISTS uq_alarm_open
    ON alarm_events(asset_code, point_code, level)
    WHERE status <> 'CLOSED';

-- 7) 工单 -------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS workorders (
    id          TEXT PRIMARY KEY,
    alarm_id    TEXT REFERENCES alarm_events(id) ON DELETE SET NULL,
    asset_code  TEXT NOT NULL REFERENCES assets(asset_code) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'OPEN',     -- OPEN / IN_PROGRESS / DONE / CANCELLED
    assignee    TEXT,
    priority    TEXT NOT NULL DEFAULT 'MEDIUM',
    source      TEXT NOT NULL DEFAULT 'manual',
    description TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_workorders_asset_status ON workorders(asset_code, status);
CREATE INDEX IF NOT EXISTS idx_workorders_alarm        ON workorders(alarm_id);

-- 8) 资产导入作业 (现场批量导入资产树/测点的审计与回溯) ----------------------
CREATE TABLE IF NOT EXISTS asset_import_jobs (
    id            TEXT PRIMARY KEY,
    project_id    TEXT,
    profile_id    TEXT,
    status        TEXT NOT NULL DEFAULT 'committed',
    counts        JSONB NOT NULL DEFAULT '{}'::jsonb,
    committed_by  TEXT,
    committed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_import_jobs_committed ON asset_import_jobs(committed_at DESC);

-- 8.1) Supplier integration packages ---------------------------------------
-- Entry point for vendor-provided upper systems, signal maps, and model refs.
CREATE TABLE IF NOT EXISTS supplier_packages (
    id            TEXT PRIMARY KEY,
    site_code     TEXT,
    vendor_name   TEXT NOT NULL,
    system_type   TEXT NOT NULL,
    reference     TEXT NOT NULL,
    scope         TEXT,
    status        TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
    submitted_by  TEXT,
    review_note   TEXT,
    metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_supplier_packages_status ON supplier_packages(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_supplier_packages_site   ON supplier_packages(site_code);

-- 8.2) Model versions approved from supplier packages ----------------------
CREATE TABLE IF NOT EXISTS model_versions (
    id                  TEXT PRIMARY KEY,
    supplier_package_id TEXT REFERENCES supplier_packages(id) ON DELETE SET NULL,
    asset_code          TEXT REFERENCES assets(asset_code) ON DELETE SET NULL,
    slot_ref            TEXT,
    model_ref           TEXT NOT NULL,
    file_uri            TEXT,
    file_format         TEXT,
    file_size_bytes     BIGINT,
    checksum_sha256     TEXT,
    version_label       TEXT,
    status              TEXT NOT NULL DEFAULT 'APPROVED',
    metadata            JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE model_versions ADD COLUMN IF NOT EXISTS file_uri TEXT;
ALTER TABLE model_versions ADD COLUMN IF NOT EXISTS file_format TEXT;
ALTER TABLE model_versions ADD COLUMN IF NOT EXISTS file_size_bytes BIGINT;
ALTER TABLE model_versions ADD COLUMN IF NOT EXISTS checksum_sha256 TEXT;
CREATE INDEX IF NOT EXISTS idx_model_versions_asset  ON model_versions(asset_code, status);
CREATE INDEX IF NOT EXISTS idx_model_versions_pkg    ON model_versions(supplier_package_id);
COMMENT ON COLUMN model_versions.status IS
    'Model lifecycle: UPLOADED / CONVERTED (GLB 直传即就绪) / BOUND / APPROVED. 运行时转换已移除(见 MODEL_UPLOAD_SOP.md)，IFC/STEP/FBX 须离线转 GLB 后上传。';
COMMENT ON COLUMN model_versions.file_uri IS
    'Public or object-storage URI. Local upload API exposes files as /uploaded-models/{siteCode}/{assetCode}/{uploadId}/{filename}.';

-- 9) 用户与角色 (RBAC，单租户) ----------------------------------------------
-- 角色：SUPER_ADMIN(开发方) / ADMIN(客户高层) / OPERATOR(基层) / VIEWER(只读)
-- 账号统一由 SUPER_ADMIN 后台开通；初始 super/admin 由后端启动时种子。
CREATE TABLE IF NOT EXISTS users (
    id                   TEXT PRIMARY KEY,
    username             TEXT NOT NULL UNIQUE,
    password_hash        TEXT NOT NULL,
    role                 TEXT NOT NULL DEFAULT 'VIEWER',
    display_name         TEXT,
    status               TEXT NOT NULL DEFAULT 'active',  -- active / disabled
    must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
    last_login_at        TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10) 审计日志 --------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_log (
    id          BIGSERIAL PRIMARY KEY,
    entity_type TEXT NOT NULL,
    entity_id   TEXT NOT NULL,
    action      TEXT NOT NULL,
    actor       TEXT,
    detail      JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(entity_type, entity_id);

-- ==========================================================================
-- 种子数据 (保持 2号空压机 Demo 可用，并示范一棵最小资产树)
-- 默认基地 SITE-DEFAULT / 未分配区域 用于承接 MQTT 自动发现的未知设备。
-- ==========================================================================
INSERT INTO sites (id, site_code, name, region, address, status) VALUES
    ('site-default', 'SITE-DEFAULT', '默认基地', '-', '-', 'active'),
    ('site-east-01', 'SITE-EAST-01', '华东生产基地', '华东', '江苏省·示范园区', 'active')
ON CONFLICT (id) DO NOTHING;

-- ==========================================================================
-- Offline EMS production-like seed
-- --------------------------------------------------------------------------
-- Purpose: let a clean local deployment show telemetry-driven energy dashboard,
-- semantic electrical/thermal topology, station drilldown, and approved model
-- version metadata before customer gateways and real model files are connected.
-- ==========================================================================

INSERT INTO edge_gateways (id, site_id, gateway_code, name, location, status) VALUES
    ('gw-zoneb-01', 'site-east-01', 'GW-ZONEB-01', 'Zone B Edge Gateway', 'Zone B / Utility Room', 'online')
ON CONFLICT (id) DO NOTHING;

INSERT INTO assets (id, site_id, parent_id, asset_code, name, asset_type, level_code, gateway_id, model_ref, location, status) VALUES
    ('asset-zone-b', 'site-east-01', NULL, 'ZONE-B', 'B区公辅动力区', 'AREA', 'AREA', 'gw-zoneb-01', NULL, 'Zone B', 'NORMAL')
ON CONFLICT (id) DO NOTHING;

-- 若历史数据（如 MQTT 自动建档）已用随机 id 占用该 asset_code，先把 id 对齐到脚本固定 id，
-- 并同步其子节点 parent_id，避免下面的 parent_id 外键因硬编码 id 找不到而失败。
DO $$
DECLARE old_id TEXT;
BEGIN
    SELECT id INTO old_id FROM assets WHERE asset_code = 'LINE-POWER' AND id != 'asset-line-power';
    IF old_id IS NOT NULL THEN
        CREATE TEMP TABLE _line_power_children ON COMMIT DROP AS
            SELECT id FROM assets WHERE parent_id = old_id;
        UPDATE assets SET parent_id = NULL WHERE parent_id = old_id;
        UPDATE assets SET id = 'asset-line-power' WHERE id = old_id;
        UPDATE assets SET parent_id = 'asset-line-power'
        WHERE id IN (SELECT id FROM _line_power_children);
    END IF;
END $$;

INSERT INTO assets
    (id, site_id, parent_id, asset_code, name, asset_type, level_code, gateway_id, model_ref, location, status, parameters) VALUES
    ('asset-line-power', 'site-east-01', 'asset-zone-b', 'LINE-POWER', '配电室', 'LINE', 'LINE', 'gw-zoneb-01', NULL, 'Zone B / Power Room', 'NORMAL', '{}'::jsonb),
    ('asset-substation', 'site-east-01', 'asset-line-power', 'SUBSTATION-01', '总变电站', 'ELECTRICAL_STATION', 'DEVICE', 'gw-zoneb-01', 'models/stations/substation-demo.gltf', 'B区/总变电站', 'NORMAL', '{"slotBinding":{"slotRef":"SZ-09","modelRef":"models/stations/substation-demo.gltf"}}'::jsonb),
    ('asset-elec-seg-01', 'site-east-01', 'asset-line-power', 'ELEC-SEG-01', '总变至一号厂房主干电缆', 'CABLE_SEGMENT', 'COMPONENT', 'gw-zoneb-01', 'cable_segment', 'B区/电力主干', 'NORMAL', '{}'::jsonb),
    ('asset-heat-ex-01', 'site-east-01', 'asset-zone-b', 'HEAT-EX-01', '换热站', 'THERMAL_STATION', 'DEVICE', 'gw-zoneb-01', 'models/stations/thermal-demo.gltf', 'B区/换热站', 'NORMAL', '{"slotBinding":{"slotRef":"SZ-08","modelRef":"models/stations/thermal-demo.gltf"}}'::jsonb),
    ('asset-therm-seg-01', 'site-east-01', 'asset-zone-b', 'THERM-SEG-01', '热源至生产区供水主管', 'PIPE_SEGMENT', 'COMPONENT', 'gw-zoneb-01', 'pipe_segment', 'B区/热网主管', 'NORMAL', '{}'::jsonb),
    ('asset-air-station', 'site-east-01', 'asset-zone-b', 'AIR-STATION-01', '空压机站', 'ENERGY_STATION', 'DEVICE', 'gw-zoneb-01', 'models/stations/air-compressor-demo.gltf', 'B区/空压机站', 'NORMAL', '{"slotBinding":{"slotRef":"air_compressor_02","modelRef":"models/stations/air-compressor-demo.gltf"}}'::jsonb),
    ('asset-chiller-01', 'site-east-01', 'asset-zone-b', 'CHILLER-01', '制冷机站', 'ENERGY_STATION', 'DEVICE', 'gw-zoneb-01', 'models/stations/chiller-demo.gltf', 'B区/制冷机站', 'NORMAL', '{"slotBinding":{"slotRef":"SZ-10","modelRef":"models/stations/chiller-demo.gltf"}}'::jsonb)
ON CONFLICT (asset_code) DO UPDATE SET
    name=EXCLUDED.name,
    asset_type=EXCLUDED.asset_type,
    level_code=EXCLUDED.level_code,
    location=EXCLUDED.location,
    -- 本文件每次启动都会重跑：不碰 model_ref，且已有 parameters 优先，否则重启会冲掉管理员上传的站房模型
    parameters=EXCLUDED.parameters || assets.parameters,
    updated_at=NOW();

INSERT INTO topic_layer_bindings
    (id, site_id, system_code, asset_code, semantic_role, station_kind, segment_code, route_order, from_asset_code, to_asset_code, flow_direction, phase, properties) VALUES
    ('tl-elec-station-01', 'site-east-01', 'ELECTRICAL', 'SUBSTATION-01', 'station', 'substation', NULL, 1, NULL, NULL, 'outbound', NULL, '{"voltage":"10kV","capacity":"12MVA"}'::jsonb),
    ('tl-elec-seg-01', 'site-east-01', 'ELECTRICAL', 'ELEC-SEG-01', 'trunk', NULL, 'ELEC-SEG-01', 2, 'SUBSTATION-01', 'BUILDING-01', 'outbound', 'A/B/C', '{"cableType":"YJV22-8.7/15kV-3x240","route_points":[[-86,1.8,-38],[-42,1.8,-30],[12,1.8,-18],[58,1.8,-8]]}'::jsonb),
    ('tl-thermal-station-01', 'site-east-01', 'THERMAL', 'HEAT-EX-01', 'station', 'thermal-station', NULL, 1, NULL, NULL, 'outbound', NULL, '{"heatSource":"district"}'::jsonb),
    ('tl-thermal-seg-01', 'site-east-01', 'THERMAL', 'THERM-SEG-01', 'supply', NULL, 'THERM-SEG-01', 2, 'HEAT-EX-01', 'BUILDING-02', 'supply', 'supply-water', '{"pipeSize":"DN200","insulation":"50mm rock wool","route_points":[[-76,1.2,34],[-30,1.2,22],[18,1.2,14],[62,1.2,20]]}'::jsonb),
    ('tl-energy-air-01', 'site-east-01', 'ENERGY', 'AIR-STATION-01', 'station', 'air-compressor-station', NULL, 1, NULL, NULL, NULL, NULL, '{"medium":"compressed-air"}'::jsonb),
    ('tl-energy-chiller-01', 'site-east-01', 'ENERGY', 'CHILLER-01', 'station', 'chiller-station', NULL, 2, NULL, NULL, NULL, NULL, '{"medium":"chilled-water"}'::jsonb)
ON CONFLICT (site_id, system_code, asset_code, COALESCE(segment_code, '')) DO UPDATE SET
    semantic_role=EXCLUDED.semantic_role,
    station_kind=EXCLUDED.station_kind,
    route_order=EXCLUDED.route_order,
    from_asset_code=EXCLUDED.from_asset_code,
    to_asset_code=EXCLUDED.to_asset_code,
    flow_direction=EXCLUDED.flow_direction,
    phase=EXCLUDED.phase,
    properties=EXCLUDED.properties,
    updated_at=NOW();

INSERT INTO telemetry_points
    (id, asset_id, point_code, name, metric_name, unit, data_type, protocol, address_ref, scale, frequency, warn_high, alarm_high) VALUES
    ('point-substation-power', 'asset-substation', 'SUBSTATION-01.active_power', '总有功功率', 'active_power', 'kW', 'AI', 'Modbus-TCP', 'MTR-01/P', 1, '1m', 9800, 11000),
    ('point-substation-energy', 'asset-substation', 'SUBSTATION-01.energy_kwh', '总电量', 'energy_kwh', 'kWh', 'AI', 'Modbus-TCP', 'MTR-01/E', 1, '15m', NULL, NULL),
    ('point-air-energy', 'asset-air-station', 'AIR-STATION-01.energy_kwh', '空压站电耗', 'air_energy_kwh', 'kWh', 'AI', 'OPC-UA', 'AIR/E', 1, '15m', NULL, NULL),
    ('point-air-pressure', 'asset-air-station', 'AIR-STATION-01.pressure', '供气压力', 'air_pressure', 'MPa', 'AI', 'OPC-UA', 'AIR/P', 1, '1m', 0.82, 0.9),
    ('point-chiller-energy', 'asset-chiller-01', 'CHILLER-01.energy_kwh', '制冷站电耗', 'chiller_energy_kwh', 'kWh', 'AI', 'OPC-UA', 'CH/E', 1, '15m', NULL, NULL),
    ('point-chiller-cop', 'asset-chiller-01', 'CHILLER-01.cop', '制冷站COP', 'chiller_cop', '', 'AI', 'OPC-UA', 'CH/COP', 1, '5m', NULL, NULL),
    ('point-thermal-energy', 'asset-heat-ex-01', 'HEAT-EX-01.heat_gj', '供热量', 'thermal_energy_gj', 'GJ', 'AI', 'OPC-UA', 'HT/E', 1, '15m', NULL, NULL),
    ('point-thermal-supply-temp', 'asset-heat-ex-01', 'HEAT-EX-01.supply_temp', '供水温度', 'supply_temp', 'C', 'AI', 'OPC-UA', 'HT/T1', 1, '1m', 95, 105)
ON CONFLICT (id) DO NOTHING;

INSERT INTO telemetry_data (asset_code, point_code, metric_name, metric_value, raw_value, quality, topic, ts)
SELECT asset_code, point_code, metric_name, metric_value, metric_value, 'GOOD', topic, NOW() - (idx || ' hours')::interval
FROM (
    SELECT gs AS idx, 'SUBSTATION-01' AS asset_code, 'SUBSTATION-01.active_power' AS point_code, 'active_power' AS metric_name,
           6200 + 1800 * sin(gs / 3.2) + CASE WHEN gs BETWEEN 8 AND 17 THEN 950 ELSE 0 END AS metric_value, 'demo/energy' AS topic
    FROM generate_series(0, 23) AS gs
    UNION ALL
    SELECT gs, 'SUBSTATION-01', 'SUBSTATION-01.energy_kwh', 'energy_kwh',
           4800 + 620 * sin(gs / 4.0) + CASE WHEN gs BETWEEN 8 AND 17 THEN 900 ELSE 260 END, 'demo/energy'
    FROM generate_series(0, 23) AS gs
    UNION ALL
    SELECT gs, 'AIR-STATION-01', 'AIR-STATION-01.energy_kwh', 'air_energy_kwh',
           760 + 140 * sin(gs / 2.8) + CASE WHEN gs BETWEEN 7 AND 18 THEN 180 ELSE 60 END, 'demo/air'
    FROM generate_series(0, 23) AS gs
    UNION ALL
    SELECT gs, 'CHILLER-01', 'CHILLER-01.energy_kwh', 'chiller_energy_kwh',
           640 + 120 * sin(gs / 3.0) + CASE WHEN gs BETWEEN 10 AND 17 THEN 220 ELSE 50 END, 'demo/chiller'
    FROM generate_series(0, 23) AS gs
    UNION ALL
    SELECT gs, 'HEAT-EX-01', 'HEAT-EX-01.heat_gj', 'thermal_energy_gj',
           18 + 4 * sin(gs / 4.5), 'demo/thermal'
    FROM generate_series(0, 23) AS gs
) seed
WHERE NOT EXISTS (
    SELECT 1 FROM telemetry_data td
    WHERE td.asset_code = seed.asset_code
      AND td.metric_name = seed.metric_name
      AND td.topic = seed.topic
      AND td.ts >= NOW() - INTERVAL '25 hours'
);

INSERT INTO model_versions
    (id, supplier_package_id, asset_code, slot_ref, model_ref, file_uri, file_format, file_size_bytes, checksum_sha256, version_label, status, metadata) VALUES
    ('model-substation-demo-v1', NULL, 'SUBSTATION-01', 'SZ-09', 'models/stations/substation-demo.gltf', 'models/stations/substation-demo.gltf', 'gltf', 2600, 'demo-substation-sha256-placeholder', 'demo-v1', 'APPROVED', '{"source":"offline-seed","stationKind":"substation"}'::jsonb),
    ('model-air-station-demo-v1', NULL, 'AIR-STATION-01', 'air_compressor_02', 'models/stations/air-compressor-demo.gltf', 'models/stations/air-compressor-demo.gltf', 'gltf', 2600, 'demo-air-sha256-placeholder', 'demo-v1', 'APPROVED', '{"source":"offline-seed","stationKind":"air-compressor-station"}'::jsonb),
    ('model-chiller-demo-v1', NULL, 'CHILLER-01', 'SZ-10', 'models/stations/chiller-demo.gltf', 'models/stations/chiller-demo.gltf', 'gltf', 2600, 'demo-chiller-sha256-placeholder', 'demo-v1', 'APPROVED', '{"source":"offline-seed","stationKind":"chiller-station"}'::jsonb)
ON CONFLICT (id) DO UPDATE SET
    model_ref=EXCLUDED.model_ref,
    file_uri=EXCLUDED.file_uri,
    file_format=EXCLUDED.file_format,
    file_size_bytes=EXCLUDED.file_size_bytes,
    checksum_sha256=EXCLUDED.checksum_sha256,
    metadata=EXCLUDED.metadata,
    updated_at=NOW();

-- 基地经纬度 (地图定位)；仅当为空时回填，不覆盖现场已填值
UPDATE sites SET lat=31.298, lon=120.585 WHERE id='site-east-01' AND lat IS NULL;
UPDATE sites SET lat=23.129, lon=113.264 WHERE site_code='SITE-SOUTH-02' AND lat IS NULL;

INSERT INTO edge_gateways (id, site_id, gateway_code, name, location, status) VALUES
    ('gw-zoneb-01', 'site-east-01', 'GW-ZONEB-01', 'B区边缘网关', 'Zone B / Compressor Room', 'online')
ON CONFLICT (id) DO NOTHING;

-- 区域资产 (父节点先插入以满足自引用外键)
INSERT INTO assets (id, site_id, parent_id, asset_code, name, asset_type, level_code, gateway_id, model_ref, location, status) VALUES
    ('asset-unassigned', 'site-default', NULL, 'UNASSIGNED', '未分配设备', 'AREA', 'AREA', NULL, NULL, '-', 'NORMAL'),
    ('asset-zone-b',     'site-east-01', NULL, 'ZONE-B',     'B区·压缩机房', 'AREA', 'AREA', 'gw-zoneb-01', NULL, 'Zone B', 'NORMAL')
ON CONFLICT (id) DO NOTHING;

-- 设备资产 (挂在区域之下)
INSERT INTO assets (id, site_id, parent_id, asset_code, name, asset_type, level_code, gateway_id, model_ref, location, status) VALUES
    ('asset-ac-02', 'site-east-01', 'asset-zone-b', 'air_compressor_02', '2号空压机', 'COMPRESSOR', 'DEVICE', 'gw-zoneb-01', 'compressor_box_4x2x2', 'Factory / Zone B / Compressor Room', 'NORMAL')
ON CONFLICT (id) DO NOTHING;

-- 2号空压机 压力测点 (与前端/边缘 metrics.pressure 对齐；阈值对齐 SPEC 8.5 bar)
INSERT INTO telemetry_points
    (id, asset_id, point_code, name, metric_name, unit, data_type, protocol, address_ref, scale, frequency, warn_high, alarm_high) VALUES
    ('point-ac02-pressure', 'asset-ac-02', 'air_compressor_02.pressure', '排气压力', 'pressure', 'bar', 'AI', 'Modbus-RTU', 'FC03@0x0010', 0.01, '1s', 8.5, 10.0)
ON CONFLICT (id) DO NOTHING;

-- ==========================================================================
-- Claude Review 扩展：巡检、安全、视频、SCADA、3D 预设/标注
-- 注：真实精模/摄像头/AI 模型/SCADA 连接在现场部署时替换默认配置
-- ==========================================================================

-- 维修工单增强：备件
CREATE TABLE IF NOT EXISTS workorder_spare_parts (
    id          TEXT PRIMARY KEY,
    workorder_id TEXT NOT NULL REFERENCES workorders(id) ON DELETE CASCADE,
    part_code   TEXT NOT NULL,
    name        TEXT NOT NULL,
    quantity    NUMERIC(10,2) DEFAULT 1,
    unit        TEXT,
    status      TEXT NOT NULL DEFAULT 'PLANNED',
    metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_workorder_parts ON workorder_spare_parts(workorder_id);

-- 维修工单审计日志（状态流转/派工/验收）
CREATE TABLE IF NOT EXISTS workorder_audit_logs (
    id          TEXT PRIMARY KEY,
    workorder_id TEXT NOT NULL REFERENCES workorders(id) ON DELETE CASCADE,
    action      TEXT NOT NULL,
    actor       TEXT,
    detail      JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_workorder_audit ON workorder_audit_logs(workorder_id, created_at DESC);

-- 巡检路线
CREATE TABLE IF NOT EXISTS inspection_routes (
    id          TEXT PRIMARY KEY,
    site_id     TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    route_code  TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    frequency   TEXT,
    status      TEXT NOT NULL DEFAULT 'active',
    points      JSONB NOT NULL DEFAULT '[]'::jsonb, -- [{asset_code, item_code, standard}]
    metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_inspection_routes_site ON inspection_routes(site_id);

-- 巡检记录
CREATE TABLE IF NOT EXISTS inspection_records (
    id          TEXT PRIMARY KEY,
    route_id    TEXT NOT NULL REFERENCES inspection_routes(id) ON DELETE CASCADE,
    asset_code  TEXT NOT NULL REFERENCES assets(asset_code) ON DELETE CASCADE,
    item_code   TEXT NOT NULL,
    result      TEXT NOT NULL DEFAULT 'normal', -- normal / abnormal / missed
    value       TEXT,
    note        TEXT,
    photo_url   TEXT,
    inspected_by TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_inspection_records_route ON inspection_records(route_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inspection_records_asset ON inspection_records(asset_code);

-- 安全：电子围栏/受限空间
CREATE TABLE IF NOT EXISTS safety_fences (
    id          TEXT PRIMARY KEY,
    site_id     TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    fence_code  TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    fence_type  TEXT NOT NULL DEFAULT 'electronic', -- electronic / restricted / danger
    geometry    JSONB NOT NULL DEFAULT '{}'::jsonb, -- {type:'polygon', coordinates:[[x,z],...]}
    status      TEXT NOT NULL DEFAULT 'active',
    metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_safety_fences_site ON safety_fences(site_id);

-- 安全：作业票/人员定位/应急预案
CREATE TABLE IF NOT EXISTS safety_permits (
    id          TEXT PRIMARY KEY,
    permit_code TEXT NOT NULL UNIQUE,
    site_id     TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    permit_type TEXT NOT NULL, -- hot_work / confined_space / height / electrical
    asset_code  TEXT REFERENCES assets(asset_code) ON DELETE SET NULL,
    worker_name TEXT NOT NULL,
    supervisor  TEXT,
    status      TEXT NOT NULL DEFAULT 'OPEN', -- OPEN / APPROVED / IN_PROGRESS / CLOSED
    valid_from  TIMESTAMPTZ,
    valid_to    TIMESTAMPTZ,
    metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_safety_permits_site ON safety_permits(site_id);
CREATE INDEX IF NOT EXISTS idx_safety_permits_status ON safety_permits(status);

-- 视频：摄像头资产
CREATE TABLE IF NOT EXISTS camera_assets (
    id          TEXT PRIMARY KEY,
    site_id     TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    asset_code  TEXT NOT NULL UNIQUE REFERENCES assets(asset_code) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    stream_url  TEXT,
    ai_enabled  BOOLEAN NOT NULL DEFAULT FALSE,
    ai_models   JSONB NOT NULL DEFAULT '[]'::jsonb, -- ['helmet','smoke','intrusion']
    status      TEXT NOT NULL DEFAULT 'online',
    location    JSONB NOT NULL DEFAULT '{}'::jsonb, -- {x,y,z}
    metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_camera_assets_site ON camera_assets(site_id);

-- 视频：AI 事件
CREATE TABLE IF NOT EXISTS ai_events (
    id          TEXT PRIMARY KEY,
    camera_asset_code TEXT NOT NULL REFERENCES assets(asset_code) ON DELETE CASCADE,
    event_type  TEXT NOT NULL,
    confidence  NUMERIC(5,2),
    snapshot_url TEXT,
    status      TEXT NOT NULL DEFAULT 'OPEN',
    processed_by TEXT,
    processed_at TIMESTAMPTZ,
    metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_events_camera ON ai_events(camera_asset_code, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_events_status ON ai_events(status);

-- SCADA/上位机适配登记
CREATE TABLE IF NOT EXISTS scada_adapters (
    id          TEXT PRIMARY KEY,
    site_id     TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    protocol    TEXT NOT NULL, -- modbus-tcp / opc-ua / scada-rest / mqtt-bridge
    endpoint    TEXT,
    config      JSONB NOT NULL DEFAULT '{}'::jsonb,
    status      TEXT NOT NULL DEFAULT 'unknown',
    last_seen_at TIMESTAMPTZ,
    metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_scada_adapters_site ON scada_adapters(site_id);

-- 3D 视角预设
CREATE TABLE IF NOT EXISTS view_presets (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    role        TEXT, -- SUPER_ADMIN/ADMIN/OPERATOR/VIEWER/null=public
    site_code   TEXT,
    camera_position JSONB NOT NULL, -- {x,y,z}
    target      JSONB NOT NULL,     -- {x,y,z}
    fov         NUMERIC(5,2) DEFAULT 60,
    metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_view_presets_role ON view_presets(role);

-- 3D 标注批注
CREATE TABLE IF NOT EXISTS scene_annotations (
    id          TEXT PRIMARY KEY,
    asset_code  TEXT REFERENCES assets(asset_code) ON DELETE CASCADE,
    author      TEXT,
    text        TEXT NOT NULL,
    position    JSONB NOT NULL, -- {x,y,z}
    color       TEXT DEFAULT '#f2c66d',
    resolved    BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_scene_annotations_asset ON scene_annotations(asset_code);

-- 数据大屏轮播配置
CREATE TABLE IF NOT EXISTS big_screen_playlists (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    site_code   TEXT,
    pages       JSONB NOT NULL DEFAULT '[]'::jsonb, -- [{pageId, durationSec}]
    is_default  BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 安全专题图层绑定（复用 topic_layer_bindings 结构，system_code='SAFETY'）
-- 默认演示：在 B 区增加一个安全围栏与一处受限空间作业票
INSERT INTO assets (id, site_id, parent_id, asset_code, name, asset_type, level_code, gateway_id, model_ref, location, status) VALUES
    ('asset-safety-fence-01', 'site-east-01', 'asset-zone-b', 'SAFETY-FENCE-01', 'B区电子围栏', 'SAFETY_FENCE', 'COMPONENT', 'gw-zoneb-01', 'safety_fence', 'Zone B', 'NORMAL'),
    ('asset-confined-space-01', 'site-east-01', 'asset-zone-b', 'CONFINED-SPACE-01', '受限空间 A1', 'CONFINED_SPACE', 'COMPONENT', 'gw-zoneb-01', 'confined_space', 'Zone B / Tank A1', 'NORMAL')
ON CONFLICT (asset_code) DO NOTHING;

INSERT INTO topic_layer_bindings
    (id, site_id, system_code, asset_code, semantic_role, station_kind, segment_code, route_order, from_asset_code, to_asset_code, flow_direction, phase, properties) VALUES
    ('tl-safety-fence-01', 'site-east-01', 'SAFETY', 'SAFETY-FENCE-01', 'fence', NULL, NULL, 1, NULL, NULL, NULL, NULL, '{"fenceType":"electronic","alertOnBreach":true}'::jsonb),
    ('tl-safety-confined-01', 'site-east-01', 'SAFETY', 'CONFINED-SPACE-01', 'confined_space', NULL, NULL, 2, NULL, NULL, NULL, NULL, '{"permitRequired":true,"maxOccupancy":2}'::jsonb)
ON CONFLICT (site_id, system_code, asset_code, COALESCE(segment_code, '')) DO UPDATE SET
    semantic_role=EXCLUDED.semantic_role,
    properties=EXCLUDED.properties,
    updated_at=NOW();

-- 默认巡检路线：B 区空压机房日常点检
INSERT INTO inspection_routes (id, site_id, route_code, name, frequency, status, points, metadata) VALUES
    ('route-zoneb-daily', 'site-east-01', 'ROUTE-ZONEB-DAILY', 'B区空压机房日常巡检', 'daily', 'active',
     '[{"asset_code":"air_compressor_02","item_code":"pressure","standard":"6.0-8.5 bar"},
       {"asset_code":"air_compressor_02","item_code":"temperature","standard":"< 85 C"},
       {"asset_code":"SUBSTATION-01","item_code":"active_power","standard":"< 11000 kW"}]'::jsonb,
     '{"source":"default-seed"}'::jsonb)
ON CONFLICT (route_code) DO NOTHING;

-- 默认摄像头：南门入口（演示用 AI 事件）
INSERT INTO assets (id, site_id, parent_id, asset_code, name, asset_type, level_code, gateway_id, model_ref, location, status) VALUES
    ('asset-camera-south', 'site-east-01', 'asset-zone-b', 'CAMERA-SOUTH-01', '南门 AI 摄像头', 'CAMERA', 'DEVICE', 'gw-zoneb-01', 'camera_pole', 'Zone B / South Gate', 'NORMAL')
ON CONFLICT (asset_code) DO NOTHING;

INSERT INTO camera_assets (id, site_id, asset_code, name, stream_url, ai_enabled, ai_models, status, location, metadata) VALUES
    ('camera-south-01', 'site-east-01', 'CAMERA-SOUTH-01', '南门 AI 摄像头', 'https://demo.example.com/stream/camera-south-01.m3u8', TRUE,
     '["helmet","smoke","intrusion"]'::jsonb, 'online',
     '{"x":-60,"y":3,"z":-60}'::jsonb,
     '{"source":"default-seed","note":"stream_url 为占位，现场部署时替换真实流地址"}'::jsonb)
ON CONFLICT (asset_code) DO NOTHING;

-- 默认 SCADA 适配器登记
INSERT INTO scada_adapters (id, site_id, name, protocol, endpoint, config, status, metadata) VALUES
    ('scada-zoneb-modbus', 'site-east-01', 'B区 Modbus-TCP 网关', 'modbus-tcp', '192.168.1.100:502',
     '{"slaveId":1,"pollIntervalMs":1000}'::jsonb, 'unknown',
     '{"source":"default-seed","note":"endpoint 为占位"}'::jsonb)
ON CONFLICT (id) DO NOTHING;

-- 默认 3D 视角预设（领导观/工艺/夜间）
INSERT INTO view_presets (id, name, role, site_code, camera_position, target, fov, metadata) VALUES
    ('preset-leader', '领导观', NULL, 'SITE-EAST-01', '{"x":180,"y":120,"z":180}'::jsonb, '{"x":0,"y":0,"z":0}'::jsonb, 60, '{"source":"default-seed"}'::jsonb),
    ('preset-process', '工艺视角', NULL, 'SITE-EAST-01', '{"x":0,"y":80,"z":220}'::jsonb, '{"x":0,"y":0,"z":0}'::jsonb, 50, '{"source":"default-seed"}'::jsonb),
    ('preset-night', '夜间模式', NULL, 'SITE-EAST-01', '{"x":-150,"y":100,"z":-150}'::jsonb, '{"x":0,"y":0,"z":0}'::jsonb, 60, '{"source":"default-seed"}'::jsonb)
ON CONFLICT (id) DO NOTHING;

-- 大屏轮播默认配置
INSERT INTO big_screen_playlists (id, name, site_code, pages, is_default) VALUES
    ('playlist-default', '默认轮播', 'SITE-EAST-01',
     '[{"pageId":"cockpit","durationSec":30},{"pageId":"energy","durationSec":20},{"pageId":"alarms","durationSec":20}]'::jsonb,
     TRUE)
ON CONFLICT (id) DO NOTHING;

-- ==========================================================================
-- 备件库存 (spare-parts) —— 原 mock 子系统 DB 化样板 (真实 CRUD + 出入库流水)
-- 对应 server.js /api/spare-parts；前端卡片契约不变 (camelCase 由端点映射)。
-- ==========================================================================
CREATE TABLE IF NOT EXISTS spare_parts (
    id            TEXT PRIMARY KEY,
    part_code     TEXT NOT NULL,
    name          TEXT NOT NULL,
    category      TEXT,
    quantity      INTEGER NOT NULL DEFAULT 0,
    unit          TEXT,
    reorder_level INTEGER NOT NULL DEFAULT 0,
    location      TEXT,
    status        TEXT NOT NULL DEFAULT 'normal',
    site_code     TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_spare_parts_site ON spare_parts(site_code);
CREATE INDEX IF NOT EXISTS idx_spare_parts_code ON spare_parts(part_code);

CREATE TABLE IF NOT EXISTS spare_part_transactions (
    id          TEXT PRIMARY KEY,
    part_id     TEXT NOT NULL REFERENCES spare_parts(id) ON DELETE CASCADE,
    type        TEXT NOT NULL,        -- IN / OUT / ADJUST
    quantity    INTEGER NOT NULL DEFAULT 0,
    operator    TEXT,
    note        TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_spt_part ON spare_part_transactions(part_id);

-- 示例库存 (可删；客户经 /api/spare-parts 录入真实库存)
INSERT INTO spare_parts (id, part_code, name, category, quantity, unit, reorder_level, location, status, site_code) VALUES
    ('sp-sample-001', 'PART-0001', '轴承 6205',     'mechanical', 24, 'pc', 6,  'Warehouse-1-Shelf-1', 'normal',    'SITE-EAST-01'),
    ('sp-sample-002', 'PART-0002', '接触器 LC1D32', 'electrical',  8, 'pc', 4,  'Warehouse-1-Shelf-2', 'low-stock', 'SITE-EAST-01'),
    ('sp-sample-003', 'PART-0003', '密封圈 NBR50',  'consumable', 60, 'pc', 20, 'Warehouse-2-Shelf-1', 'normal',    'SITE-EAST-01')
ON CONFLICT (id) DO NOTHING;

INSERT INTO spare_part_transactions (id, part_id, type, quantity, operator, note) VALUES
    ('spt-sample-001', 'sp-sample-001', 'IN',  10, 'system', '初始入库(示例)'),
    ('spt-sample-002', 'sp-sample-001', 'OUT', 1, 'system', '领用(示例)')
ON CONFLICT (id) DO NOTHING;

-- ==========================================================================
-- 巡检执行 (inspection) —— 原 mock 子系统 DB 化 (任务/轨迹/报告)
-- 巡检路线 inspection_routes 与记录 inspection_records 此前已真实；此处补齐执行层。
-- ==========================================================================
CREATE TABLE IF NOT EXISTS inspection_tasks (
    id           TEXT PRIMARY KEY,
    task_code    TEXT NOT NULL,
    title        TEXT NOT NULL,
    asset_code   TEXT,
    status       TEXT NOT NULL DEFAULT 'PLANNED',   -- PLANNED/IN_PROGRESS/DONE/OVERDUE
    assigned_to  TEXT,
    due_at       TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_inspection_tasks_status ON inspection_tasks(status);
CREATE INDEX IF NOT EXISTS idx_inspection_tasks_asset ON inspection_tasks(asset_code);

CREATE TABLE IF NOT EXISTS inspector_tracks (
    id             TEXT PRIMARY KEY,
    inspector_name TEXT,
    route_code     TEXT,
    started_at     TIMESTAMPTZ,
    finished_at    TIMESTAMPTZ,
    points_count   INTEGER NOT NULL DEFAULT 0,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_inspector_tracks_route ON inspector_tracks(route_code);

CREATE TABLE IF NOT EXISTS inspection_reports (
    id           TEXT PRIMARY KEY,
    task_id      TEXT REFERENCES inspection_tasks(id) ON DELETE SET NULL,
    report_code  TEXT NOT NULL,
    summary      TEXT,
    score        INTEGER,
    generated_at TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_inspection_reports_task ON inspection_reports(task_id);

-- 示例 (可删；客户经 /api/inspection-tasks 等录入真实数据)
INSERT INTO inspection_tasks (id, task_code, title, asset_code, status, assigned_to, due_at) VALUES
    ('it-sample-001', 'IT-0001', 'B区空压机房日常巡检', 'air_compressor_02', 'PLANNED',    'operator', NOW() + INTERVAL '1 day'),
    ('it-sample-002', 'IT-0002', '总变电站周检',        'substation_01',    'IN_PROGRESS', 'operator', NOW())
ON CONFLICT (id) DO NOTHING;

INSERT INTO inspection_reports (id, task_id, report_code, summary, score, generated_at) VALUES
    ('irpt-sample-001', 'it-sample-001', 'IRPT-0001', '示例：完成情况良好', 92, NOW())
ON CONFLICT (id) DO NOTHING;

-- ==========================================================================
-- 通用 JSONB 实体 (app_entities) —— mock 长尾 O&M 子系统批量 DB 化
-- 原 mock-api 的 ~40 个 CRUD 子系统(告警规则/能耗优化/化学库存/...+资产子资源)迁此统一表，
-- 由 server.js registerJsonCrud / registerJsonAssetSub 工厂提供真实 CRUD。
-- 核心域(资产/遥测/告警事件/工单/备件/巡检)仍为各自关系表；此处只承接长尾 O&M 实体。
-- ==========================================================================
CREATE TABLE IF NOT EXISTS app_entities (
    id                TEXT PRIMARY KEY,
    resource_type     TEXT NOT NULL,
    parent_asset_code TEXT,
    data              JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_app_entities_type ON app_entities(resource_type);
CREATE INDEX IF NOT EXISTS idx_app_entities_type_created ON app_entities(resource_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_entities_parent ON app_entities(resource_type, parent_asset_code);
CREATE INDEX IF NOT EXISTS idx_app_entities_data_gin ON app_entities USING GIN (data);
