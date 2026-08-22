// ==========================================================================
// 后端冒烟测试
// 默认针对 http://localhost:3000 运行；可通过 BASE_URL 覆盖。
// 生产模式首次登录会强制改密，测试会完成改密后再验证受保护接口。
// ==========================================================================
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const ADMIN_USER = process.env.ADMIN_USER || 'super';
const ADMIN_PASS = process.env.ADMIN_PASS || 'Twin@Demo2026!';
const NEW_ADMIN_PASS = process.env.NEW_ADMIN_PASS || 'Twin@Prod2026!';

let cachedToken = null;

async function fetchJson(path, opts = {}) {
    const res = await fetch(`${BASE_URL}${path}`, opts);
    const text = await res.text();
    let body = {};
    if (text) {
        try { body = JSON.parse(text); } catch { body = { raw: text }; }
    }
    return { status: res.status, body };
}

async function login(username, password) {
    return fetchJson('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
    });
}

async function changePassword(token, oldPassword, newPassword) {
    return fetchJson('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ oldPassword, newPassword }),
    });
}

async function getAccessToken() {
    if (cachedToken) return cachedToken;
    const first = await login(ADMIN_USER, ADMIN_PASS);
    assert.equal(first.status, 200, `首次登录失败: ${JSON.stringify(first.body)}`);
    assert.ok(first.body.token, '首次登录未返回 token');

    if (first.body.user.mustChangePassword) {
        const changed = await changePassword(first.body.token, ADMIN_PASS, NEW_ADMIN_PASS);
        assert.equal(changed.status, 200, `修改密码失败: ${JSON.stringify(changed.body)}`);
        assert.equal(changed.body.ok, true);

        const again = await login(ADMIN_USER, NEW_ADMIN_PASS);
        assert.equal(again.status, 200, `二次登录失败: ${JSON.stringify(again.body)}`);
        assert.equal(again.body.user.mustChangePassword, false);
        cachedToken = again.body.token;
    } else {
        cachedToken = first.body.token;
    }
    return cachedToken;
}

describe('公共服务', async () => {
    test('GET /healthz 返回 healthy', async () => {
        const { status, body } = await fetchJson('/healthz');
        assert.equal(status, 200);
        assert.equal(body.status, 'healthy');
        assert.equal(body.db, 'ok');
        assert.equal(body.mqtt, 'ok');
    });

    test('GET /api/readiness 返回 ready=true（demo 模式仅校验数据面）', async () => {
        const { status, body } = await fetchJson('/api/readiness');
        const demoMode = process.env.EXPECT_DEMO_MODE === '1';
        if (demoMode) {
            // CI 以 development 模式起服（productionNodeEnv=false / publicDemoGets=true），
            // ready 必为 false；这里只断言「数据面就绪」，即离线种子与前端产物到位。
            assert.equal(status, 503, `demo 模式 readiness 应返回 503: ${JSON.stringify(body)}`);
            assert.equal(body.ready, false);
        } else {
            assert.equal(status, 200, `readiness 返回异常: ${JSON.stringify(body)}`);
            assert.equal(body.ready, true);
        }
        assert.equal(body.checks.database, true);
        assert.ok(body.checks.sites > 0);
        assert.ok(body.checks.assets > 0);
        assert.ok(body.checks.telemetry24h > 0);
        assert.ok(body.checks.frontendDist, 'frontendDist 应为 true');
    });
});

describe('资产与测点', async () => {
    test('GET /api/assets 登录后返回资产列表', async () => {
        const token = await getAccessToken();
        const { status, body } = await fetchJson('/api/assets?limit=5', {
            headers: { Authorization: `Bearer ${token}` },
        });
        assert.equal(status, 200, `assets 返回异常: ${JSON.stringify(body)}`);
        assert.ok(Array.isArray(body.items));
        assert.ok(body.items.length > 0);
    });

    test('GET /api/model-versions 登录后返回模型版本', async () => {
        const token = await getAccessToken();
        const { status, body } = await fetchJson('/api/model-versions?limit=5', {
            headers: { Authorization: `Bearer ${token}` },
        });
        assert.equal(status, 200, `model-versions 返回异常: ${JSON.stringify(body)}`);
        assert.ok(Array.isArray(body.items));
        assert.ok(body.items.length > 0);
    });
});

describe('遥测', async () => {
    test('GET /api/latest 未登录返回 401', async () => {
        const { status, body } = await fetchJson('/api/latest?assetCode=B01-F1-D01');
        assert.equal(status, 401);
        assert.equal(body.error, 'unauthorized');
    });

    test('GET /api/latest 登录后可访问', async () => {
        const token = await getAccessToken();
        const { status, body } = await fetchJson('/api/latest?assetCode=B01-F1-D01', {
            headers: { Authorization: `Bearer ${token}` },
        });
        assert.equal(status, 200, `/api/latest 返回异常: ${JSON.stringify(body)}`);
        assert.ok(body.assetCode === 'B01-F1-D01');
        assert.ok(typeof body.data === 'object');
    });
});
