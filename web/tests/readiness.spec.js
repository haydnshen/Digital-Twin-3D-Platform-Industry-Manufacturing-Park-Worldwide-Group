import { test, expect } from '@playwright/test';

// 部署就绪冒烟：保证后端 /api/readiness 真的能跑通并返回结构化检查结果。
// 注意：readiness 在未就绪时合法返回 503，故这里只校验"可达 + 结构正确"，
// 不强求 ready=true（是否 ready 由人工对照 DEPLOYMENT_READINESS.md 验收）。

test.describe('部署就绪 / 接口冒烟', () => {
  test('GET /api/readiness 返回就绪检查结构', async ({ request }) => {
    const res = await request.get('/api/readiness');
    expect([200, 503]).toContain(res.status());

    const body = await res.json();
    expect(typeof body.ready).toBe('boolean');

    // 形状兼容 checks 包裹或扁平：至少要能看到 database 这项基础检查。
    const checks = body.checks ?? body;
    expect(checks).toHaveProperty('database');

    // 打印出来便于人工对照验收清单（不参与断言）。
    console.log('readiness.ready =', body.ready);
  });

  test('GET /healthz 健康探针可达', async ({ request }) => {
    const res = await request.get('/healthz');
    expect([200, 503]).toContain(res.status());
  });
});
