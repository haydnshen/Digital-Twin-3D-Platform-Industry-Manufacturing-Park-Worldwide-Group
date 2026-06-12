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
