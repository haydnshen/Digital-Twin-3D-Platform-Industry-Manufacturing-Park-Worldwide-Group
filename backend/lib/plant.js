// ==========================================================================
// 园区模型 (web/src/model/plant-model.mjs) 在后端的唯一接入点
//   - 启动时动态 import 模型
//   - 实时缓存：每个编码保存最新一拍原始读数，按园区输出快照 (每拍只序列化一次)
//   - 概览 / 能源 / 专题指标全部从同一份快照推导，保证各接口数字互不矛盾
// ==========================================================================
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const STALE_MS = 45_000; // 任一编码的数据超过该时长 → 整个园区回退到模型推算
const ASSEMBLY_GRACE_MS = 3_000; // 新一拍消息仍在陆续到达时，继续返回上一帧完整数据
const HOUR_MS = 3_600_000;

// 模型里没有的地理信息 (台账/搜索用)
const SITE_META = Object.freeze({
    'SITE-EAST-01': {
        id: 'site-east-01', address: '江苏省苏州市示范园区', lat: 31.298, lon: 120.585,
        overviewRef: 'demo/site-suzhou-hq',
        keywords: ['华东', '江苏', '江苏省', '苏州', '苏州市', 'east', 'jiangsu', 'suzhou'],
    },
    'SITE-DE-01': {
        id: 'site-de-01', address: '德国示范园区', lat: 51.1657, lon: 10.4515,
        overviewRef: 'demo/site-germany-flat',
        keywords: ['欧洲', '德国', '海外', 'germany', 'deutschland'],
    },
});

async function loadModel() {
    const candidates = process.env.PLANT_MODEL
        ? [process.env.PLANT_MODEL]
        : [
            path.join(__dirname, '..', 'plant-model.mjs'), // 镜像内 /app/plant-model.mjs
            path.join(__dirname, '..', '..', 'web', 'src', 'model', 'plant-model.mjs'), // 仓库内开发
        ];
    const file = candidates.find((f) => fs.existsSync(f));
    if (!file) throw new Error(`plant model not found (tried ${candidates.join(', ')})`);
    return import(pathToFileURL(path.resolve(file)).href);
}

const r1 = (v) => Number(v.toFixed(1));
const sum = (list) => list.reduce((a, b) => a + b, 0);

// 百分比取整且合计恒为 100 (最大余数法)
function percentages(entries) {
    const total = sum(entries.map(([, v]) => v)) || 1;
    const exact = entries.map(([, v]) => (v / total) * 100);
    const out = exact.map(Math.floor);
    let rest = 100 - sum(out);
    exact.map((v, i) => [v - out[i], i]).sort((a, b) => b[0] - a[0])
        .forEach(([, i]) => { if (rest > 0) { out[i] += 1; rest -= 1; } });
    return entries.map(([name], i) => [name, out[i]]);
}

class Plant {
    constructor(model) {
        this.M = model;
        this.codes = new Map(); // code -> { keys, state }
        this.states = new Map(); // siteCode -> state
        this.peaks = new Map();
        const deviceKeys = model.METRICS.map((m) => m.key);
        for (const site of model.SITES) {
            const codes = Object.keys(model.rawReadings(site.code, 0)); // 顺序即模型顺序
            const state = {
                siteCode: site.code, codes, latest: new Map(),
                newestT: 0, newestCount: 0, newestAt: 0,
                version: 0, builtVersion: -1, frame: null, modelFrame: null,
            };
            this.states.set(site.code, state);
            const devices = new Set(site.devices.map((d) => d.code));
            for (const code of codes) {
                let keys = ['active_power'];
                if (devices.has(code)) keys = deviceKeys;
                else if (code === site.meterCode) keys = model.SITE_METER_KEYS;
                this.codes.set(code, { keys, state });
            }
        }
    }

    has(code) { return this.codes.has(code); }

    isSite(siteCode) { return this.states.has(siteCode); }

    siteCodes() { return this.M.SITES.map((s) => s.code); }

    // ── 实时缓存 ────────────────────────────────────────────────────────────
    ingest(code, metrics, ts, now = Date.now()) {
        const info = this.codes.get(code);
        if (!info) return false;
        const parsed = Date.parse(ts);
        const t = this.M.quantize(Number.isFinite(parsed) ? parsed : now);
        if (t > now + 60_000) return false; // 时钟明显超前的数据丢弃
        const v = info.keys.map((k) => metrics[k]);
        if (!v.every(Number.isFinite)) return false; // 指标不全不覆盖缓存
        const s = info.state;
        const prev = s.latest.get(code);
        if (prev && prev.t > t) return false; // 乱序旧数据
        const newForTick = !prev || prev.t !== t;
        if (!newForTick && v.every((x, i) => x === prev.v[i])) return true;
        if (t > s.newestT) { s.newestT = t; s.newestCount = 0; }
        s.latest.set(code, { t, v });
        s.version += 1;
        if (t === s.newestT) {
            s.newestAt = now;
            if (newForTick) {
                s.newestCount += 1;
                if (s.newestCount === s.codes.length) this.buildLiveFrame(s); // 整拍到齐，立即序列化
            }
        }
        return true;
    }

    makeFrame(siteCode, source, t, oldestT, raw) {
        return {
            source, t, oldestT, raw, snap: null, hourly: null,
            head: Buffer.from(`{"site":${JSON.stringify(siteCode)},"t":${t},"source":"${source}","ageSec":`),
            tail: Buffer.from(`,"raw":${JSON.stringify(raw)}}`),
        };
    }

    buildLiveFrame(s) {
        const raw = {};
        let oldest = Infinity;
        for (const code of s.codes) {
            const item = s.latest.get(code);
            if (!item) return null;
            raw[code] = item.v;
            if (item.t < oldest) oldest = item.t;
        }
        s.frame = this.makeFrame(s.siteCode, 'mqtt', s.newestT, oldest, raw);
        s.builtVersion = s.version;
        return s.frame;
    }

    frame(siteCode, now = Date.now()) {
        const s = this.states.get(siteCode);
        if (s.latest.size === s.codes.length) {
            let f = s.frame;
            const assembling = s.newestCount < s.codes.length && f
                && now - s.newestAt < ASSEMBLY_GRACE_MS && now - f.oldestT <= STALE_MS;
            if (!assembling && (!f || s.builtVersion !== s.version)) f = this.buildLiveFrame(s);
            if (f && now - f.oldestT <= STALE_MS) return f;
        }
        const t = this.M.quantize(now);
        if (!s.modelFrame || s.modelFrame.t !== t) {
            s.modelFrame = this.makeFrame(siteCode, 'model', t, t, this.M.rawReadings(siteCode, now));
        }
        return s.modelFrame;
    }

    // /api/live/snapshot 响应体：除 ageSec 外每拍只序列化一次
    snapshotBody(siteCode, now = Date.now()) {
        const f = this.frame(siteCode, now);
        const ageSec = Math.max(0, Math.round((now - f.t) / 100) / 10);
        return Buffer.concat([f.head, Buffer.from(String(ageSec)), f.tail]);
    }

    snapshot(siteCode, now = Date.now()) {
        const frame = this.frame(siteCode, now);
        if (!frame.snap) frame.snap = this.M.buildSnapshot(siteCode, frame.raw, frame.t);
        return { snap: frame.snap, frame };
    }

    // ── 派生指标 ────────────────────────────────────────────────────────────
    hourlyLoad(siteCode, now) {
        const { snap, frame } = this.snapshot(siteCode, now);
        if (!frame.hourly) {
            frame.hourly = this.M.series(snap.site, frame.t, 24 * HOUR_MS, 24, this.M.siteMWAt).map((p) => p.v);
        }
        return frame.hourly;
    }

    todayPeakMW(siteCode, now) {
        const { snap, frame } = this.snapshot(siteCode, now);
        const bucket = Math.floor(frame.t / 600_000);
        let cached = this.peaks.get(siteCode);
        if (!cached || cached.bucket !== bucket) {
            let max = 0;
            for (let t = this.M.localDayStart(snap.site, frame.t); t <= frame.t; t += 900_000) {
                max = Math.max(max, this.M.siteMWAt(snap.site, t));
            }
            cached = { bucket, max };
            this.peaks.set(siteCode, cached);
        }
        cached.max = Math.max(cached.max, snap.power.mw);
        return cached.max;
    }

    overview(siteCode, now = Date.now()) {
        const { snap, frame } = this.snapshot(siteCode, now);
        const { site, counts } = snap;
        const year = snap.totals.year;
        const lines = Object.values(snap.lines);
        const state = counts.ALARM > 0 ? 'warn' : 'normal';
        return {
            siteCode,
            name: site.name,
            region: site.region,
            address: SITE_META[siteCode]?.address || '',
            state,
            stateText: state === 'warn' ? '预警' : '正常',
            alarms: counts.ALARM + counts.WARN,
            criticalAlarms: counts.ALARM,
            utilization: Math.round(sum(lines.map((l) => l.oee)) / lines.length),
            tag: site.tag,
            buildings: site.buildings,
            deviceCount: site.devices.length,
            // 车间 + 产线 + 设备 + 产线其余汇总表 + 公辅/其他/总表
            assetCount: site.workshops.length + site.lines.length * 2 + site.devices.length + 3,
            yearlyEnergy: {
                electricMWh: Math.round(year.elecMWh),
                gasKm3: Math.round(year.gasNm3 / 1000),
                heatGJ: Math.round(year.heatGJ),
                coldGJ: Math.round(year.coldGJ),
                carbonTCO2e: Math.round(year.carbonT),
                updatedAt: new Date(frame.t).toISOString(),
                source: 'plant-model',
            },
        };
    }

    // siteCode 为空 → 两园区合计
    energy(siteCode, now = Date.now()) {
        const codes = siteCode ? [siteCode] : this.siteCodes();
        const parts = codes.map((c) => this.snapshot(c, now));
        const series = codes.map((c) => this.hourlyLoad(c, now));
        const load = series[0].map((_, i) => r1(sum(series.map((s) => s[i]))));
        const mw = sum(parts.map((p) => p.snap.power.mw));
        const peak = siteCode ? this.todayPeakMW(siteCode, now) : Math.max(mw, ...load);
        const today = (key) => sum(parts.map((p) => p.snap.totals.today[key]));

        let systems;
        if (siteCode) {
            const { snap } = parts[0];
            systems = [
                ...Object.values(snap.workshops).map((w) => [w.name, w.kw / 1000]),
                ['公辅及其他', snap.power.puMW + snap.power.otherMW],
            ];
        } else {
            systems = [
                ['生产车间', sum(parts.map((p) => sum(Object.values(p.snap.workshops).map((w) => w.kw)) / 1000))],
                ['公辅动力', sum(parts.map((p) => p.snap.power.puMW))],
                ['其他单体', sum(parts.map((p) => p.snap.power.otherMW))],
            ];
        }
        return {
            mode: 'telemetry',
            siteCode: siteCode || null,
            simulated: true,
            kpis: [
                { label: '今日用电量', value: r1(today('elecMWh')), unit: 'MWh', trend: '模拟数据' },
                { label: '最大需量', value: r1(peak), unit: 'MW', trend: siteCode ? '今日峰值' : '24h峰值' },
                { label: '实时负荷', value: r1(mw), unit: 'MW', trend: '实时' },
                { label: '今日碳排放', value: r1(today('carbonT')), unit: 'tCO2', trend: '模拟数据' },
            ],
            load,
            compare: this.compare(now),
            systems: percentages(systems),
        };
    }

    compare(now = Date.now()) {
        return this.siteCodes().map((c) => {
            const { snap } = this.snapshot(c, now);
            return [snap.site.name, r1(snap.totals.today.elecMWh), 'MWh'];
        });
    }

    // 专题图层顶部指标条；返回 null 表示沿用静态文字
    topicMetrics(systemCode, siteCode, now = Date.now()) {
        const { snap } = this.snapshot(siteCode, now);
        if (systemCode === 'ELECTRICAL') {
            return [`总负荷 ${r1(snap.power.mw)}MW`, `功率因数 ${snap.power.pf}`,
                `告警 ${snap.counts.ALARM + snap.counts.WARN}`, `主变 ${snap.power.transformers.length} 台`];
        }
        if (systemCode === 'THERMAL') {
            const hs = snap.heat.heatStations[0];
            return [`供温 ${hs.supplyC}C`, `回温 ${hs.returnC}C`, `压差 ${hs.dpMPa}MPa`, `蒸汽 ${snap.heat.steamTH}t/h`];
        }
        if (systemCode === 'ENERGY') {
            return [`今日 ${r1(snap.totals.today.elecMWh)}MWh`, `峰值 ${r1(this.todayPeakMW(siteCode, now))}MW`,
                `燃气 ${snap.energy.gasNm3h}Nm³/h`, `碳排 ${r1(snap.totals.today.carbonT)}t`];
        }
        return null;
    }

    // 站点搜索候选 (只有模型里的两个园区)
    siteCandidates() {
        return this.M.SITES.map((s) => {
            const meta = SITE_META[s.code] || {};
            return {
                site_code: s.code, name: s.name, region: s.region, address: meta.address,
                lat: meta.lat, lon: meta.lon, sceneKey: s.code, overviewRef: meta.overviewRef,
                keywords: meta.keywords,
            };
        });
    }
}

async function createPlant() {
    return new Plant(await loadModel());
}

module.exports = { createPlant, Plant, SITE_META, STALE_MS };
