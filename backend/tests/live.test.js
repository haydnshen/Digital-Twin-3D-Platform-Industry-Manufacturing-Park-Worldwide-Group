// ==========================================================================
// 实时快照 / 访客安全 / 静态回退 集成测试
//   BASE_URL=http://127.0.0.1:3000 node --test tests/live.test.js
// 公开演示模式下全部以访客身份访问；PUBLIC_DEMO_GETS=0 时用第二个种子账号 (admin) 登录读取。
// ==========================================================================
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const { pathToFileURL } = require('node:url');

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const LIVE_USER = process.env.LIVE_USER || 'admin';
const LIVE_PASS = process.env.ADMIN_PASS || 'Twin@Demo2026!';
const NEW_LIVE_PASS = process.env.NEW_ADMIN_PASS || 'Twin@Prod2026!';
const MODEL = process.env.PLANT_MODEL || path.resolve(__dirname, '../../web/src/model/plant-model.mjs');
const SITES = ['SITE-EAST-01', 'SITE-DE-01'];

let M;
let auth = {};

async function request(url, opts = {}) {
    const started = performance.now();
    const res = await fetch(`${BASE_URL}${url}`, opts);
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* 非 JSON */ }
    return { status: res.status, headers: res.headers, text, body, ms: performance.now() - started };
}
const read = (url) => request(url, { headers: auth });
const postJson = (url, data, headers = {}) => request(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data),
});

async function loginForReads() {
    let res = await postJson('/api/auth/login', { username: LIVE_USER, password: NEW_LIVE_PASS });
    if (res.status !== 200) res = await postJson('/api/auth/login', { username: LIVE_USER, password: LIVE_PASS });
    assert.equal(res.status, 200, `登录失败: ${res.text}`);
    if (res.body.user.mustChangePassword) {
        const changed = await postJson('/api/auth/change-password',
            { oldPassword: LIVE_PASS, newPassword: NEW_LIVE_PASS }, { Authorization: `Bearer ${res.body.token}` });
        assert.equal(changed.status, 200, changed.text);
        res = await postJson('/api/auth/login', { username: LIVE_USER, password: NEW_LIVE_PASS });
    }
    return { Authorization: `Bearer ${res.body.token}` };
}

before(async () => {
    M = await import(pathToFileURL(MODEL).href);
    const probe = await request(`/api/live/snapshot?site=${SITES[0]}`);
    if (probe.status === 401) auth = await loginForReads();
});

const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);

describe('实时快照', () => {
    for (const site of SITES) {
        test(`${site} 结构、顺序与逐级求和`, async () => {
            const { status, body, headers } = await read(`/api/live/snapshot?site=${site}`);
            assert.equal(status, 200);
            assert.equal(headers.get('cache-control'), 'no-store');
            assert.equal(body.site, site);
            assert.ok(['mqtt', 'model'].includes(body.source), body.source);
            assert.equal(body.t, M.quantize(body.t), 't 应对齐到节拍');
            assert.ok(body.ageSec >= 0 && body.ageSec <= 46, `ageSec=${body.ageSec}`);
            const expected = M.rawReadings(site, body.t);
            assert.deepEqual(Object.keys(body.raw), Object.keys(expected), '编码及顺序应与模型一致');
            const codes = Object.keys(expected);
            const same = codes.filter((c) => JSON.stringify(body.raw[c]) === JSON.stringify(expected[c])).length;
            assert.ok(same >= codes.length * 0.99, `与模型一致的编码 ${same}/${codes.length}`);

            const snap = M.buildSnapshot(site, body.raw, body.t);
            for (const l of Object.values(snap.lines)) {
                const devices = Object.values(snap.devices).filter((d) => d.line === l.code);
                near(l.kw, devices.reduce((n, d) => n + d.p, 0) + body.raw[`${l.code}-OTH`][0], 0.2, l.code);
            }
            const workshopsMW = Object.values(snap.workshops).reduce((n, w) => n + w.kw, 0) / 1000;
            near(snap.power.mw, workshopsMW + snap.power.puMW + snap.power.otherMW, 0.03, '园区=Σ');
            assert.equal(Object.values(snap.counts).reduce((a, b) => a + b, 0), 300);
        });
    }

    test('缺少或未知 site → 400', async () => {
        for (const url of ['/api/live/snapshot', '/api/live/snapshot?site=SITE-NOPE']) {
            assert.equal((await read(url)).status, 400, url);
        }
    });
});

describe('各接口与快照口径一致', () => {
    for (const site of SITES) {
        test(`${site} 概览 / 能源 / 专题`, async () => {
            const live = (await read(`/api/live/snapshot?site=${site}`)).body;
            const snap = M.buildSnapshot(site, live.raw, live.t);
            const overview = await read(`/api/site-overview/${site}`);
            assert.equal(overview.status, 200);
            assert.equal(overview.body.name, snap.site.name);
            assert.equal(overview.body.alarms, snap.counts.ALARM + snap.counts.WARN);
            assert.equal(overview.body.criticalAlarms, snap.counts.ALARM);
            assert.equal(overview.body.deviceCount, 300);
            near(overview.body.yearlyEnergy.electricMWh, snap.totals.year.elecMWh, snap.totals.year.elecMWh * 0.001, '年电量');

            const energy = await read(`/api/energy/summary?siteCode=${site}`);
            assert.equal(energy.status, 200);
            near(energy.body.kpis[0].value, snap.totals.today.elecMWh, 25, '今日电量');
            near(energy.body.kpis[2].value, snap.power.mw, 10, '实时负荷');
            assert.equal(energy.body.load.length, 24);
            assert.equal(energy.body.systems.reduce((n, [, pct]) => n + pct, 0), 100);

            const topic = await read(`/api/topic-layers/ELECTRICAL?siteCode=${site}`);
            assert.equal(topic.status, 200);
            near(Number(topic.body.metrics[0].match(/[\d.]+/)[0]), snap.power.mw, 10, '专题总负荷');
            for (const r of [overview, energy, topic]) assert.ok(r.ms < 1000, `耗时 ${r.ms.toFixed(0)}ms`);
        });
    }

    test('站点搜索只含两个模型园区', async () => {
        const codes = [];
        for (const term of ['园区', '深圳', '成都', '曼谷']) {
            const res = await request(`/api/site-search?q=${encodeURIComponent(term)}`);
            assert.equal(res.status, 200);
            codes.push(...res.body.items.map((i) => i.siteCode));
        }
        assert.deepEqual([...new Set(codes)].sort(), [...SITES].sort());
    });

    test('readiness', async () => {
        const { status, body } = await request('/api/readiness');
        assert.ok(status === 200 || status === 503, String(status));
        assert.equal(body.checks.database, true);
        assert.ok(body.checks.sites > 0);
        assert.ok(body.checks.assets > 0);
        assert.equal(typeof body.checks.telemetry24h, 'number');
    });
});

describe('访客安全与静态回退', () => {
    test('未带令牌的写操作一律 401', async () => {
        const writes = [
            ['POST', '/api/assets'], ['DELETE', '/api/assets/B01-F01-D01'], ['PATCH', '/api/assets/B01-F01-D01/slot-binding'],
            ['POST', '/api/assets/import'], ['POST', '/api/points'], ['PATCH', '/api/alarms/x'], ['POST', '/api/alarms/x/workorder'],
            ['POST', '/api/workorders'], ['POST', '/api/users'], ['PATCH', '/api/users/x'], ['POST', '/api/model-uploads'],
            ['POST', '/api/models/bind'], ['POST', '/api/models/activate'],
            ['POST', '/api/spare-parts'], ['PUT', '/api/live/snapshot'], ['DELETE', '/api/safety-fences/x'],
            ['POST', '/api/scada-adapters'], ['POST', '/api/auth/change-password'], ['DELETE', '/api/auth/login'],
            ['POST', '/api/does-not-exist'],
        ];
        for (const [method, url] of writes) {
            const res = await request(url, { method });
            assert.equal(res.status, 401, `${method} ${url} → ${res.status}`);
        }
    });

    test('私有 GET 未登录 401', async () => {
        for (const url of ['/api/users', '/api/points', '/api/audit-logs', '/api/devices', '/api/sites',
            '/api/edge-gateways', '/api/history?assetCode=x', '/api/latest?assetCode=x', '/api/workorders', '/api/auth/me', '/api/models/stations']) {
            const res = await request(url);
            assert.equal(res.status, 401, `${url} → ${res.status}`);
        }
    });

    test('未知 /api 路径返回 JSON 404', async () => {
        for (const url of ['/api/does-not-exist', '/api/live/nope', '/api/energy/nope']) {
            const res = await request(url);
            assert.equal(res.status, 404, url);
            assert.equal(res.body?.error, 'not_found', url);
        }
    });

    test('缺失的静态资源 404，不回退到首页', async () => {
        for (const url of ['/assets/index-deadbeef.js', '/twin/assets/nope.css',
            '/posters/nope.webp', '/models/stations/nope.glb', '/uploaded-models/nope/model.glb']) {
            const res = await request(url);
            assert.equal(res.status, 404, url);
            assert.ok(!res.headers.get('content-type').includes('text/html'), url);
        }
    });

    test('两个园区的海报随包发布', async () => {
        for (const slug of ['sz', 'de']) {
            const res = await request(`/posters/${slug}.webp`);
            assert.equal(res.status, 200, slug);
            assert.equal(res.headers.get('content-type'), 'image/webp', slug);
        }
    });

    test('SPA 回退保留；首页不缓存，/assets 永久缓存', async () => {
        const page = await request('/some/spa/route');
        assert.equal(page.status, 200);
        assert.ok(page.headers.get('content-type').includes('text/html'));
        const home = await request('/');
        assert.match(home.headers.get('cache-control'), /no-store/);
        const asset = home.text.match(/(?:src|href)="\.?\/?(assets\/[^"]+)"/);
        assert.ok(asset, '首页应引用 assets/ 下的文件');
        const res = await request(`/${asset[1]}`);
        assert.equal(res.status, 200);
        assert.match(res.headers.get('cache-control'), /max-age=31536000.*immutable/);
    });

    test('畸形 WebSocket 帧只断开该连接，进程不退出', async () => {
        const { hostname, port } = new URL(BASE_URL);
        await new Promise((resolve, reject) => {
            const req = http.request({
                hostname, port, path: '/ws/telemetry',
                headers: {
                    Connection: 'Upgrade', Upgrade: 'websocket',
                    'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
                },
            });
            req.on('upgrade', (_res, socket) => {
                socket.on('close', resolve);
                socket.on('error', () => {});
                socket.resume();
                socket.write(Buffer.from([0x81, 0x02, 0x68, 0x69])); // 客户端帧未加掩码，违反协议
                setTimeout(() => socket.end(), 500);
            });
            req.on('error', reject);
            req.end();
        });
        await new Promise((resolve) => setTimeout(resolve, 300));
        assert.equal((await read(`/api/live/snapshot?site=${SITES[0]}`)).status, 200);
    });

    test('生产环境经代理访问 /metrics 返回 404', async () => {
        const { body } = await request('/api/readiness');
        const res = await request('/metrics', { headers: { 'X-Forwarded-For': '203.0.113.7' } });
        assert.equal(res.status, body.checks.productionNodeEnv ? 404 : 200);
    });
});
