// Host analytics pure-core + help content regression (F11).
// Run: node scripts/test-host-analytics.mjs
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const sandbox = { window: { CM: {} } };
for (const file of ['../js/analytics-core.js', '../js/analytics-guide.js']) {
  vm.runInNewContext(readFileSync(new URL(file, import.meta.url), 'utf8'), sandbox);
}
const { AnalyticsCore: C, AnalyticsGuide: G } = sandbox.window.CM;
assert.ok(C, 'CM.AnalyticsCore should be registered');
assert.ok(G, 'CM.AnalyticsGuide should be registered');

let pass = 0;
function test(name, fn) { fn(); pass++; console.log('ok - ' + name); }

test('ageBand: 四档阈值（F6 口径）', () => {
  assert.equal(C.ageBand(0, 30), 'normal');
  assert.equal(C.ageBand(14.9, 30), 'normal');
  assert.equal(C.ageBand(15, 30), 'attention');
  assert.equal(C.ageBand(23.9, 30), 'attention');
  assert.equal(C.ageBand(24, 30), 'near');
  assert.equal(C.ageBand(30, 30), 'near');
  assert.equal(C.ageBand(30.1, 30), 'overdue');
  assert.equal(C.ageBand(-1, 30), 'normal');
});
test('ageBand: 寿命缺失/非法回退为 1，NaN 不误报', () => {
  assert.equal(C.ageBand(0.8, 0), 'near');
  assert.equal(C.ageBand(2, null), 'overdue');
  assert.equal(C.ageBand('abc', 30), 'normal');
});
test('ledgerIncome: 四项收入与 other 构成（F8）', () => {
  const r = { fare: 100, grant: 20, commerce: 5, reward: 3, ppp: 2, fleetSale: 1, ops: 50, todCost: 5, build: 80 };
  assert.deepEqual({ ...C.ledgerIncome(r) }, { fare: 100, grant: 20, commerce: 5, other: 6, total: 131 });
  assert.deepEqual({ ...C.ledgerIncome(null) }, { fare: 0, grant: 0, commerce: 0, other: 0, total: 0 });
});
test('ledgerNet: 收入 − 运营 − 商业维护，不扣建设/偿债', () => {
  const r = { fare: 100, grant: 20, commerce: 5, reward: 3, ppp: 2, fleetSale: 1, ops: 50, todCost: 5, build: 80, interest: 9, principal: 7 };
  assert.equal(C.ledgerNet(r), 76);
  assert.equal(C.ledgerNet({ fare: 10, ops: 15 }), -5);
  assert.equal(C.ledgerNet(null), 0);
});
test('summarizeLedger: 多月合计、占比、空集与零合计', () => {
  const a = { fare: 100, grant: 20, commerce: 5, reward: 3, ppp: 2, fleetSale: 1, ops: 50, todCost: 5 };
  const b = { fare: 50, commerce: 10, ppp: 5, ops: 30 };
  const before = JSON.stringify([a, b]);
  const s = C.summarizeLedger([a, b]);
  assert.equal(s.count, 2);
  assert.deepEqual({ ...s.sums }, { fare: 150, grant: 20, commerce: 15, other: 11 });
  assert.equal(s.total, 196);
  assert.ok(Math.abs(s.shares.fare - 150 / 196) < 1e-12);
  assert.ok(Math.abs(s.shares.fare + s.shares.grant + s.shares.commerce + s.shares.other - 1) < 1e-12);
  assert.equal(JSON.stringify([a, b]), before, 'must not mutate input rows');
  const empty = C.summarizeLedger([]);
  assert.equal(empty.count, 0); assert.equal(empty.total, 0);
  assert.deepEqual({ ...empty.shares }, { fare: 0, grant: 0, commerce: 0, other: 0 });
  const zero = C.summarizeLedger([{ ops: 5 }]);
  assert.equal(zero.total, 0); assert.deepEqual({ ...zero.shares }, { fare: 0, grant: 0, commerce: 0, other: 0 });
});
test('AnalyticsGuide: 六看板、实测/推演、待避线、OD、月账与导出关键口径齐全', () => {
  assert.ok(G.title && G.intro);
  assert.ok(Array.isArray(G.sections) && G.sections.length >= 7);
  const ids = G.sections.map((s) => s.id);
  for (const id of ['boards', 'actual', 'traffic', 'capacity', 'hold', 'finance', 'export']) assert.ok(ids.includes(id), 'missing section ' + id);
  for (const s of G.sections) {
    assert.ok(s.title && s.sub && s.icon, 'section metadata incomplete');
    assert.ok(Array.isArray(s.items) && s.items.length >= 2 && s.items.every((x) => typeof x === 'string' && x.length > 10));
  }
  const all = [G.title, G.intro, ...G.sections.flatMap((s) => [s.title, s.sub, ...s.items])].join('\n');
  for (const kw of ['六看板', '运行图', '车辆段', '站台', '运营 / 收支', '客流 / 断面', '实测', '推演', '待避线', 'holdMode', 'OD', '最近车站', '满载率', '单列定员', '经营净额', '进行中', 'CSV', 'PNG']) {
    assert.ok(all.includes(kw), 'guide missing keyword: ' + kw);
  }
});
console.log('\n' + pass + ' host analytics tests passed');
