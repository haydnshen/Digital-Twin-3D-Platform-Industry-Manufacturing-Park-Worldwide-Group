// ==========================================================================
// 资产树同步：把园区模型写进 sites / assets / telemetry_points (DEMO_PLANT_SYNC=1)
//   - 幂等：按 site_code / asset_code / point_code 做 ON CONFLICT，内容无变化时不产生写入
//   - 只新增与更新，不删除任何行；旧的 B01-F01-D01… 行原地改名、归属到正确父节点
//   - 批量 SQL (jsonb_to_recordset)，往返次数与设备数量无关
// ==========================================================================
const crypto = require('node:crypto');
const { SITE_META } = require('./plant');

const METER_KEY_NAMES = {
    power_factor: ['功率因数', ''], voltage_kv: ['母线电压', 'kV'], frequency_hz: ['频率', 'Hz'],
    steam_t_h: ['蒸汽流量', 't/h'], steam_mpa: ['供汽压力', 'MPa'], steam_degc: ['供汽温度', '°C'],
    gas_nm3_h: ['燃气流量', 'Nm³/h'], water_t_h: ['用水流量', 't/h'], cold_mw: ['供冷功率', 'MW'],
};

const pointId = (code, metric) => 'point:' + crypto.createHash('sha1').update(`${code}:${metric}`).digest('hex').slice(0, 20);

function buildRows(M) {
    const sites = [];
    const levels = [[], [], []]; // 车间 → 产线 → 设备与电表 (父节点先写)
    const points = [];

    const asset = (level, row) => levels[level].push({ parent_code: null, location: null, parameters: { source: 'plant-model' }, ...row });
    const point = (code, key, name, unit, limit) => points.push({
        id: pointId(code, key), asset_code: code, point_code: `${code}.${key}`,
        name, metric_name: key, unit: unit || null,
        warn_high: limit?.warn ?? null, alarm_high: limit?.alarm ?? null,
        attributes: { label: name, source: 'plant-model' },
    });
    const meter = (site, code, name, parent, location) => {
        asset(2, { site_code: site.code, code, name, parent_code: parent, type: 'ENERGY_METER', level: 'COMPONENT', location });
    };

    for (const site of M.SITES) {
        const meta = SITE_META[site.code] || {};
        sites.push({
            id: meta.id || site.code.toLowerCase(), site_code: site.code, name: site.name, region: site.region,
            address: meta.address || null, lat: meta.lat ?? null, lon: meta.lon ?? null,
            metadata: { sceneKey: site.code, overviewRef: meta.overviewRef, tag: site.tag, keywords: (meta.keywords || []).join(',') },
        });
        for (const w of site.workshops) {
            asset(0, { site_code: site.code, code: w.code, name: w.name, type: 'WORKSHOP', level: 'WORKSHOP' });
            for (const l of w.lines) {
                asset(1, { site_code: site.code, code: l.code, name: l.name, parent_code: w.code, type: 'LINE', level: 'LINE', location: w.name });
                const where = `${w.name} / ${l.name}`;
                for (const d of l.devices) {
                    asset(2, {
                        site_code: site.code, code: d.code, name: d.name, parent_code: l.code, type: d.type,
                        level: 'DEVICE', location: where,
                        parameters: { ratedKW: d.ratedKW, voltageKV: d.voltageKV, source: 'plant-model' },
                    });
                    for (const m of M.METRICS) point(d.code, m.key, m.name, m.unit, M.LIMITS[m.key]);
                }
                const oth = `${l.code}-OTH`;
                meter(site, oth, `${l.name}其余设备汇总表`, l.code, where);
                point(oth, 'active_power', '有功功率', 'kW');
            }
        }
        for (const [code, name] of [[site.puCode, '公辅汇总电表'], [site.otherCode, '其他单体汇总电表']]) {
            meter(site, code, name, null, site.name);
            point(code, 'active_power', '有功功率', 'kW');
        }
        meter(site, site.meterCode, '园区总表', null, site.name);
        for (const key of M.SITE_METER_KEYS) {
            const [name, unit] = METER_KEY_NAMES[key] || [key, ''];
            point(site.meterCode, key, name, unit);
        }
    }
    return { sites, levels, points };
}

const SITE_SQL = `
    INSERT INTO sites (id, site_code, name, region, address, lat, lon, status, metadata)
    SELECT x.id, x.site_code, x.name, x.region, x.address, x.lat, x.lon, 'active', x.metadata
    FROM jsonb_to_recordset($1::jsonb) AS x(id text, site_code text, name text, region text,
                                           address text, lat numeric, lon numeric, metadata jsonb)
    ON CONFLICT (site_code) DO UPDATE SET
        name = EXCLUDED.name, region = EXCLUDED.region,
        address = COALESCE(sites.address, EXCLUDED.address),
        lat = COALESCE(sites.lat, EXCLUDED.lat), lon = COALESCE(sites.lon, EXCLUDED.lon),
        metadata = EXCLUDED.metadata || sites.metadata, updated_at = NOW()
    WHERE (sites.name, sites.region, sites.metadata) IS DISTINCT FROM
          (EXCLUDED.name, EXCLUDED.region, EXCLUDED.metadata || sites.metadata)`;

const ASSET_SQL = `
    INSERT INTO assets (id, site_id, parent_id, asset_code, name, asset_type, level_code, location, parameters)
    SELECT 'asset-' || lower(x.code), s.id, p.id, x.code, x.name, x.type, x.level, x.location, x.parameters
    FROM jsonb_to_recordset($1::jsonb) AS x(code text, site_code text, parent_code text, name text,
                                           type text, level text, location text, parameters jsonb)
    JOIN sites s ON s.site_code = x.site_code
    LEFT JOIN assets p ON p.asset_code = x.parent_code
    ON CONFLICT (asset_code) DO UPDATE SET
        site_id = EXCLUDED.site_id, parent_id = EXCLUDED.parent_id, name = EXCLUDED.name,
        asset_type = EXCLUDED.asset_type, level_code = EXCLUDED.level_code, location = EXCLUDED.location,
        parameters = assets.parameters || EXCLUDED.parameters, updated_at = NOW()
    WHERE (assets.site_id, assets.parent_id, assets.name, assets.asset_type, assets.level_code, assets.location, assets.parameters)
          IS DISTINCT FROM
          (EXCLUDED.site_id, EXCLUDED.parent_id, EXCLUDED.name, EXCLUDED.asset_type, EXCLUDED.level_code, EXCLUDED.location,
           assets.parameters || EXCLUDED.parameters)`;

const POINT_SQL = `
    INSERT INTO telemetry_points (id, asset_id, point_code, name, metric_name, unit, data_type, protocol,
                                  address_ref, warn_high, alarm_high, attributes)
    SELECT x.id, a.id, x.point_code, x.name, x.metric_name, x.unit, 'AI', 'MQTT',
           x.metric_name, x.warn_high, x.alarm_high, x.attributes
    FROM jsonb_to_recordset($1::jsonb) AS x(id text, asset_code text, point_code text, name text,
                                           metric_name text, unit text, warn_high numeric,
                                           alarm_high numeric, attributes jsonb)
    JOIN assets a ON a.asset_code = x.asset_code
    ON CONFLICT (point_code) DO UPDATE SET
        asset_id = EXCLUDED.asset_id, name = EXCLUDED.name, metric_name = EXCLUDED.metric_name,
        unit = EXCLUDED.unit, warn_high = EXCLUDED.warn_high, alarm_high = EXCLUDED.alarm_high,
        attributes = telemetry_points.attributes || EXCLUDED.attributes, updated_at = NOW()
    WHERE (telemetry_points.asset_id, telemetry_points.name, telemetry_points.unit,
           telemetry_points.warn_high, telemetry_points.alarm_high)
          IS DISTINCT FROM
          (EXCLUDED.asset_id, EXCLUDED.name, EXCLUDED.unit, EXCLUDED.warn_high, EXCLUDED.alarm_high)`;

// 旧随机数据/种子遗留的阈值告警：指向的测点已不在模型阈值测点内，永远不会再被判定恢复 → 同步时关闭。
// 模型测点上的告警不动：由实时判定按当前读数保留或关闭。
const STALE_ALARM_SQL = `
    UPDATE alarm_events SET status = 'CLOSED', closed_at = NOW(), updated_at = NOW()
    WHERE status <> 'CLOSED' AND source = 'threshold'
      AND NOT EXISTS (SELECT 1 FROM jsonb_to_recordset($1::jsonb) AS x(asset_code text, point_code text)
                      WHERE x.asset_code = alarm_events.asset_code AND x.point_code = alarm_events.point_code)`;

async function syncPlantAssets(pool, M, log = console) {
    const started = Date.now();
    const { sites, levels, points } = buildRows(M);
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query("SELECT pg_advisory_xact_lock(hashtext('plant-asset-sync'))");
        const s = await client.query(SITE_SQL, [JSON.stringify(sites)]);
        let assets = 0;
        for (const rows of levels) assets += (await client.query(ASSET_SQL, [JSON.stringify(rows)])).rowCount;
        const p = await client.query(POINT_SQL, [JSON.stringify(points)]);
        const limited = points.filter((x) => x.warn_high !== null)
            .map(({ asset_code, point_code }) => ({ asset_code, point_code }));
        const a = await client.query(STALE_ALARM_SQL, [JSON.stringify(limited)]);
        await client.query('COMMIT');
        const summary = { sites: s.rowCount, assets, points: p.rowCount, closedAlarms: a.rowCount };
        log.log(`[PLANT] 资产同步完成: 写入/更新 site=${summary.sites} asset=${summary.assets} point=${summary.points} `
            + `关闭遗留告警=${summary.closedAlarms} `
            + `(模型共 asset=${sum(levels)} point=${points.length}, ${Date.now() - started}ms)`);
        return summary;
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

const sum = (levels) => levels.reduce((n, l) => n + l.length, 0);

module.exports = { syncPlantAssets, buildRows };
