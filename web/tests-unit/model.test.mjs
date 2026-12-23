import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../src/model/plant-model.mjs';
import * as P from '../src/model/page-manifest.mjs';

const T0 = Date.UTC(2026, 11, 23, 2, 30);
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);
for (const s of M.SITES) {
  test(`${s.short} 逐级求和一致且数量级稳定`, () => {
    for (let h = 0; h < 24; h += 1) {
      const t = T0 + h * 3600e3; const n = M.localSnapshot(s.code, t);
      for (const l of Object.values(n.lines)) {
        const sum = Object.values(n.devices).filter((d) => d.line === l.code).reduce((a, d) => a + d.p, 0);
        near(l.kw, sum + l.otherKW, 0.2, l.code); assert.ok(l.otherKW > 0); assert.ok(l.oee > 60 && l.oee < 95, `oee ${l.oee}`);
      }
      const ws = Object.values(n.workshops).reduce((a, w) => a + w.kw, 0) / 1000;
      near(n.power.mw, ws + n.power.puMW + n.power.otherMW, 0.03, '园区=Σ');
      near(n.power.transformers.reduce((a, x) => a + x.mw, 0), n.power.mw, 0.02, '主变');
      near(n.heat.steamUse.reduce((a, x) => a + x.value, 0), n.heat.steamTH, 0.05, '蒸汽');
      const ratio = n.power.mw / s.base.powerMW; assert.ok(ratio > 0.55 && ratio < 1.2, `${h}h ratio ${ratio}`);
      near(M.siteMWAt(s, n.t), n.power.mw, 0.05, '曲线末点=实时值');
      assert.ok(n.power.transformers.every((x) => x.load < 100 && x.load > 0));
      assert.equal(n.counts.RUN + n.counts.IDLE + n.counts.WARN + n.counts.ALARM, 300);
      assert.equal(n.alarms.length, n.counts.WARN + n.counts.ALARM);
    }
  });
}
test('确定性：同一拍内多次计算完全相同', () => assert.deepEqual(M.rawReadings('SITE-EAST-01', T0), M.rawReadings('SITE-EAST-01', T0 + 9000)));
test('相邻两拍数值会变化', () => assert.notEqual(M.localSnapshot('SITE-EAST-01', T0).power.mw, M.localSnapshot('SITE-EAST-01', T0 + 10000).power.mw));
test('告警数量每日固定 2 告警 5 预警 8 待机', () => { const c = M.localSnapshot('SITE-EAST-01', T0).counts; assert.deepEqual(c, { RUN: 285, IDLE: 8, WARN: 5, ALARM: 2 }); });
test('今日累计 = 对瞬时负荷积分', () => {
  const s = M.SITES[0]; const start = M.localDayStart(s, T0); let mwh = 0;
  for (let t = start; t < T0; t += 60e3) mwh += M.siteMWAt(s, t) / 60;
  const e = M.energyTotals(s, T0).today.elecMWh; near(mwh / e, 1, 0.02, '积分比');
});
test('页面清单：页码连续、父子完整、可前后翻到底、路由可还原', () => {
  assert.equal(P.LEAF_COUNT, 600);
  P.PAGES.forEach((p, i) => { assert.equal(p.no, i + 1); assert.equal(P.resolveRoute(P.hrefOf(p)), p); assert.ok(p.title && p.desc && p.type); });
  let n = 1; for (let p = P.PAGES[0]; P.neighbors(p).next; p = P.neighbors(p).next) n += 1; assert.equal(n, P.PAGE_COUNT);
  for (const s of M.SITES) for (const d of s.devices) assert.equal(P.resolveRoute(P.hrefOf(P.leafPage(d))).code, d.code);
  assert.equal(P.resolveRoute('#/nope'), null);
});
