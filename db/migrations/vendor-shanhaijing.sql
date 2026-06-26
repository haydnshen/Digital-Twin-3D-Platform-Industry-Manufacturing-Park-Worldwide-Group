-- ==========================================================================
-- 山海鲸供应商集成 · 表结构迁移 (Phase B/C/D)
-- --------------------------------------------------------------------------
-- 独立迁移文件：幂等 (全部 IF NOT EXISTS)，不修改任何已有表。
-- 由 backend/vendor-shanhaijing.js 的 ensureVendorSchema() 在启动时读取并执行
-- (与 db/init.sql 同样走 pool.query 多语句简单协议)。
--
-- 设计：
--   vendor_projects        供应商项目登记 (本地映射，不调用真实供应商 API)
--   vendor_asset_bindings  本项目 asset_code ↔ 供应商 vendor_element_id 映射
--   vendor_message_audit   iframe 关键消息审计 (Phase A 起即按此结构写入/回退日志)
--
-- 安全：本表只存映射与审计元数据，绝不存供应商账号/密码/token/SAML 证书
--       (凭证只走环境变量，服务端内存)。
-- ==========================================================================

-- --- 供应商项目登记 ------------------------------------------------------
CREATE TABLE IF NOT EXISTS vendor_projects (
    id                TEXT PRIMARY KEY,
    vendor            TEXT NOT NULL DEFAULT 'shanhaijing',
    vendor_project_id TEXT,
    site_code         TEXT,
    runtime_url       TEXT,
    editor_url        TEXT,
    status            TEXT NOT NULL DEFAULT 'active',
    metadata_json     JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_vendor_projects_vendor_site ON vendor_projects (vendor, site_code);
CREATE INDEX IF NOT EXISTS idx_vendor_projects_vendor_pid ON vendor_projects (vendor, vendor_project_id);

-- --- 资产元素映射 --------------------------------------------------------
CREATE TABLE IF NOT EXISTS vendor_asset_bindings (
    id                TEXT PRIMARY KEY,
    vendor            TEXT NOT NULL DEFAULT 'shanhaijing',
    site_code         TEXT NOT NULL,
    asset_code        TEXT NOT NULL,
    vendor_project_id TEXT,
    vendor_element_id TEXT,
    binding_type      TEXT NOT NULL DEFAULT 'asset',
    metadata_json     JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- 同一供应商下 (site_code, asset_code) 唯一映射，避免重复绑定
CREATE UNIQUE INDEX IF NOT EXISTS uq_vendor_binding_site_asset
    ON vendor_asset_bindings (vendor, site_code, asset_code);
CREATE INDEX IF NOT EXISTS idx_vendor_bindings_lookup
    ON vendor_asset_bindings (vendor, site_code, asset_code);
CREATE INDEX IF NOT EXISTS idx_vendor_bindings_element
    ON vendor_asset_bindings (vendor, vendor_element_id);

-- --- 消息审计 ------------------------------------------------------------
-- 审计日志会持续增长，使用 BIGSERIAL 自增主键；Phase A 的 INSERT 不指定 id 即可。
CREATE TABLE IF NOT EXISTS vendor_message_audit (
    id           BIGSERIAL PRIMARY KEY,
    vendor       TEXT NOT NULL DEFAULT 'shanhaijing',
    direction    TEXT,
    action       TEXT,
    site_code    TEXT,
    asset_code   TEXT,
    payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_vendor_audit_created ON vendor_message_audit (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vendor_audit_action ON vendor_message_audit (vendor, action);
CREATE INDEX IF NOT EXISTS idx_vendor_audit_asset ON vendor_message_audit (vendor, site_code, asset_code);
