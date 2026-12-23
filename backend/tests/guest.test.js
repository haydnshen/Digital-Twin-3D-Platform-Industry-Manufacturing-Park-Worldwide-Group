// ==========================================================================
// 访客视角验收：后端以 PUBLIC_DEMO_GETS=1 重启之后运行，且此前跑过 models.test.js
//   —— 证明上传的站房模型 重启不丢、免登录可见、不泄露上传者信息
// ==========================================================================
const { test } = require('node:test');
const assert = require('node:assert/strict');

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';

test('重启后访客仍能看到上传的站房模型', async () => {
    const res = await fetch(`${BASE_URL}/api/stations/SUBSTATION-01`);
    assert.equal(res.status, 200, '需要 PUBLIC_DEMO_GETS=1');
    const { model } = await res.json();
    assert.equal(model.available, true);
    assert.match(model.ref, /^\/uploaded-models\//);
    const file = await fetch(`${BASE_URL}${model.ref}`);
    assert.equal(file.status, 200);
    assert.equal(Buffer.from(await file.arrayBuffer()).subarray(0, 4).toString(), 'glTF');
});

test('没有模型的站房明确返回 available=false', async () => {
    const { model } = await (await fetch(`${BASE_URL}/api/stations/HEAT-EX-01`)).json();
    assert.equal(model.available, false);
});

test('访客看不到上传者账号与原始文件名，也不能查询管理接口', async () => {
    const res = await fetch(`${BASE_URL}/api/model-versions?assetCode=SUBSTATION-01`);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.ok(JSON.parse(text).items.length > 0);
    assert.doesNotMatch(text, /originalName|uploadedBy|versionNote/);
    assert.equal((await fetch(`${BASE_URL}/api/models/stations`)).status, 401);
});
