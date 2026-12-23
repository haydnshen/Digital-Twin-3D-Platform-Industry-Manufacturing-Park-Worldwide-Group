// ==========================================================================
// 站房模型上传 / 替换 / 恢复 集成测试 (会改动被测库，请勿对现网运行)
// 结束时 SUBSTATION-01 保持绑定上传的模型，供 guest.test.js 在后端重启后验证。
// ==========================================================================
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const USER = process.env.LIVE_USER || 'admin';
const PASS = process.env.ADMIN_PASS || 'Twin@Demo2026!';
const NEW_PASS = process.env.NEW_ADMIN_PASS || 'Twin@Prod2026!';
const CODE = 'SUBSTATION-01';

let auth = {};

async function request(url, opts = {}) {
    const res = await fetch(`${BASE_URL}${url}`, opts);
    const buf = Buffer.from(await res.arrayBuffer());
    let body = null;
    try { body = JSON.parse(buf.toString('utf8')); } catch { /* 非 JSON */ }
    return { status: res.status, type: res.headers.get('content-type') || '', buf, body };
}
const post = (url, data, headers = {}) => request(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data),
});

// 最小可用的 GLB：一个三角形
function glb({ size = 1, patch = {} } = {}) {
    const bin = Buffer.from(new Float32Array([0, 0, 0, size, 0, 0, 0, size, 0]).buffer);
    const json = {
        asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [size, size, 0] }],
        bufferViews: [{ buffer: 0, byteLength: bin.length }], buffers: [{ byteLength: bin.length }], ...patch,
    };
    let text = Buffer.from(JSON.stringify(json));
    text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
    const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32LE(x, i * 4)); return b; };
    return Buffer.concat([u32(0x46546C67, 2, 28 + text.length + bin.length), u32(text.length, 0x4E4F534A), text, u32(bin.length, 0x004E4942), bin]);
}

function upload(data, name, assetCode = CODE, headers = auth) {
    const form = new FormData();
    form.append('assetCode', assetCode);
    form.append('file', new Blob([data]), name);
    return request('/api/model-uploads', { method: 'POST', headers, body: form });
}
async function station(code = CODE) {
    const res = await request('/api/models/stations?siteCode=SITE-EAST-01', { headers: auth });
    assert.equal(res.status, 200, res.buf.toString());
    return res.body.items.find((s) => s.assetCode === code);
}

before(async () => {
    let res = await post('/api/auth/login', { username: USER, password: NEW_PASS });
    if (res.status !== 200) res = await post('/api/auth/login', { username: USER, password: PASS });
    assert.equal(res.status, 200, res.buf.toString());
    if (res.body.user.mustChangePassword) {
        const headers = { Authorization: `Bearer ${res.body.token}` };
        assert.equal((await request('/api/models/stations', { headers })).status, 403, '改密前不能管理模型');
        assert.equal((await post('/api/auth/change-password', { oldPassword: PASS, newPassword: NEW_PASS }, headers)).status, 200);
        res = await post('/api/auth/login', { username: USER, password: NEW_PASS });
    }
    assert.equal(res.body.user.role, 'ADMIN', '客户管理员 (ADMIN) 即可管理模型，不需要 SUPER_ADMIN');
    auth = { Authorization: `Bearer ${res.body.token}` };
});

describe('站房模型上传', () => {
    test('四个能源站房都在列表里', async () => {
        const { body } = await request('/api/models/stations?siteCode=SITE-EAST-01', { headers: auth });
        assert.deepEqual(body.items.map((s) => s.assetCode).sort(), ['AIR-STATION-01', 'CHILLER-01', 'HEAT-EX-01', 'SUBSTATION-01']);
    });

    test('上传即绑定；中文文件名不进公开地址', async () => {
        const data = glb();
        const res = await upload(data, '某项目-总变电站.glb');
        assert.equal(res.status, 201, res.buf.toString());
        assert.equal(res.body.modelVersion.file_available, true);
        const s = await station();
        assert.equal(s.available, true);
        assert.match(s.modelRef, /^\/uploaded-models\/SITE-EAST-01\/SUBSTATION-01\/upload-[\w-]+\/model\.glb$/);
        assert.equal(s.versions.find((v) => v.current).fileName, '某项目-总变电站.glb');
        const file = await request(s.modelRef);
        assert.equal(file.status, 200);
        assert.ok(file.buf.equals(data), '下载内容应与上传一致');
    });

    test('坏文件被拒绝，且线上模型不变', async () => {
        const before = (await station()).modelRef;
        const good = glb();
        const cases = [
            [Buffer.from('not a model at all, just text'), 'a.glb', 'invalid_gltf_payload'],
            [good.subarray(0, good.length - 8), 'b.glb', 'truncated_file'],
            [glb({ patch: { images: [{ uri: 'textures/wall.png' }] } }), 'c.glb', 'external_resources'],
            [glb({ patch: { meshes: [] } }), 'd.glb', 'empty_model'],
            [good, 'e.ifc', 'unsupported_model_format'],
        ];
        for (const [data, name, code] of cases) {
            const res = await upload(data, name);
            assert.equal(res.status, 415, name);
            assert.equal(res.body.error, code, name);
            assert.match(res.body.message, /[\u4e00-\u9fa5]/, '应有中文说明');
        }
        const unknown = await upload(good, 'f.glb', 'NO-SUCH-STATION');
        assert.equal(unknown.status, 404);
        assert.equal((await station()).modelRef, before);
    });

    test('替换 → 恢复旧版本 → 撤下 → 再恢复', async () => {
        const first = (await station()).versions.find((v) => v.current);
        assert.equal((await upload(glb({ size: 2 }), 'v2.glb')).status, 201);
        let s = await station();
        assert.notEqual(s.modelRef, first.ref);
        assert.equal(s.versions.filter((v) => v.current).length, 1);

        assert.equal((await post('/api/models/activate', { assetCode: CODE, versionId: first.id }, auth)).status, 200);
        assert.equal((await station()).modelRef, first.ref);

        assert.equal((await post('/api/models/activate', { assetCode: CODE, versionId: null }, auth)).status, 200);
        s = await station();
        assert.equal(s.available, false);
        assert.ok(s.versions.length >= 2, '撤下后历史版本仍可恢复');

        assert.equal((await post('/api/models/activate', { assetCode: 'CHILLER-01', versionId: first.id }, auth)).status, 404, '不能把别的站房的版本绑过来');
        assert.equal((await post('/api/models/activate', { assetCode: CODE, versionId: first.id }, auth)).status, 200);
        assert.equal((await station()).modelRef, first.ref);
    });

    test('未登录与只读账号都不能改模型', async () => {
        assert.equal((await upload(glb(), 'x.glb', CODE, {})).status, 401);
        assert.equal((await post('/api/models/activate', { assetCode: CODE })).status, 401);
        const username = `viewer_${Date.now()}`;
        const created = await post('/api/auth/register', { username, password: 'Viewer-pass-1' });
        if (created.status === 403) return; // 正式/演示部署关闭了自助注册
        const { body } = await post('/api/auth/login', { username, password: 'Viewer-pass-1' });
        const viewer = { Authorization: `Bearer ${body.token}` };
        assert.equal((await upload(glb(), 'x.glb', CODE, viewer)).status, 403);
        assert.equal((await post('/api/models/activate', { assetCode: CODE }, viewer)).status, 403);
        assert.equal((await request('/api/models/stations', { headers: viewer })).status, 403);
    });
});
