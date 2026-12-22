// Maintenance tiers pure-core regression (MetroPlus spec 9.4 inspired). Run: node scripts/test-host-maintenance.mjs
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const sandbox = { window: { CM: {} } };
vm.runInNewContext(readFileSync(new URL('../js/maintenance-core.js', import.meta.url), 'utf8'), sandbox);
const M = sandbox.window.CM.MaintenanceCore;
assert.ok(M && typeof M.mtDay === 'function');
let pass = 0;
function test(name, fn) { fn(); pass++; console.log('ok - ' + name); }
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
test('规格常量：MT_TARGET [.3,.82,1]、MT_F [−1,0,1.2]，默认档为标准', () => {
  assert.deepEqual(Array.from(M.MT_TARGET), [0.3, 0.82, 1]);
  assert.deepEqual(Array.from(M.MT_F), [-1, 0, 1.2]);
  assert.equal(M.normalizeLevel(undefined), 1); assert.equal(M.normalizeLevel(0), 0); assert.equal(M.normalizeLevel(2), 2); assert.equal(M.normalizeLevel(9), 1); assert.equal(M.normalizeLevel('2'), 2);
});
test('mtCurve：.82=1，满状态 .75，低状态单调上升', () => {
  near(M.mtCurve(0.82), 1); near(M.mtCurve(1), 0.75);
  assert.ok(M.mtCurve(0.5) > 1.5); assert.ok(M.mtCurve(0.3) > M.mtCurve(0.5)); assert.ok(M.mtCurve(0.05) > M.mtCurve(0.3));
  near(M.mtCurve(0.82) - 0.25 * ((0.9 - 0.82) / 0.18), M.mtCurve(0.9));
  near(M.mtCurve(0.5), 1 + 3 * Math.pow((0.82 - 0.5) / 0.82, 1.3));
});
test('mtDay：三档目标、恢复 .16 / 回落 .055、夹在 .05..1', () => {
  near(M.mtDay(0.82, 1), 0.82);
  near(M.mtDay(0.82, 2), 0.82 + (1 - 0.82) * 0.16);
  near(M.mtDay(0.82, 0), 0.82 - (0.82 - 0.3) * 0.055);
  near(M.mtDay(0.5, 1), 0.5 + (0.82 - 0.5) * 0.16);
  near(M.mtDay(0.95, 1), 0.95 - (0.95 - 0.82) * 0.055);
  near(M.mtDay(0.05, 0), 0.05 + (0.3 - 0.05) * 0.16); assert.ok(M.mtDay(0.05, 0) >= 0.05 && M.mtDay(1, 2) <= 1);
});
test('日费用：在配车厢数 × 0.04 × MT_F，标准档为 0', () => {
  near(M.dailyAdjustment(12, 0), -0.48); assert.equal(M.dailyAdjustment(12, 1), 0); near(M.dailyAdjustment(12, 2), 0.576);
  assert.equal(M.dailyAdjustment(0, 2), 0); assert.equal(M.dailyAdjustment(-5, 2), 0); assert.equal(M.dailyAdjustment(12, undefined), 0);
});
const g = { net: { lines: { a: { maintLevel: 0 }, b: { maintLevel: 1 }, c: { maintLevel: 2, maintCond: 0.3 } } }, fleet: { trains: [{ line: 'a', cars: 4 }, { line: 'a', cars: 6 }, { line: 'b', cars: 4 }, { line: 'c', cars: 2 }, { line: 'c', cars: 2 }, { line: null, cars: 8 }] } };
test('宿主汇总：只计各线在配车厢，不把车辆段闲置或他线算入', () => {
  assert.equal(M.lineCars(g, 'a'), 10); assert.equal(M.lineCars(g, 'c'), 4); assert.equal(M.lineCars(g, 'z'), 0);
  near(M.dailyAdjustment(10, 0), -0.4); near(M.dailyAdjustment(4, 2), 0.192);
  near(M.totalDailyAdjustment(g), -0.4 + 0 + 0.192);
  const st = M.status(g, 'c'); assert.equal(st.level, 2); near(st.risk, M.mtCurve(0.3)); near(st.adjust, 0.192); assert.equal(st.cars, 4);
});
test('advanceDay：仅结算成功后推进状态，档位/条件写回线路且保持范围', () => {
  const gg = { net: { lines: { a: { maintLevel: 0, maintCond: 0.82 }, b: {}, c: { maintLevel: 2, maintCond: 0.3 } } }, fleet: { trains: [] } };
  M.advanceDay(gg);
  near(gg.net.lines.a.maintCond, 0.82 - 0.52 * 0.055);
  assert.equal(gg.net.lines.b.maintLevel, 1); near(gg.net.lines.b.maintCond, 0.82);
  near(gg.net.lines.c.maintCond, 0.3 + 0.7 * 0.16);
  assert.ok(gg.net.lines.c.maintCond >= 0.05 && gg.net.lines.c.maintCond <= 1);
  M.advanceDay(null); // safe
});
test('setLevel：默认条件 .82、非法档位归标准、无效线路安全返回', () => {
  const gg = { net: { lines: { x: {} } } };
  assert.equal(M.setLevel(gg, 'x', 0), true); assert.equal(gg.net.lines.x.maintLevel, 0); assert.equal(gg.net.lines.x.maintCond, 0.82);
  M.setLevel(gg, 'x', 99); assert.equal(gg.net.lines.x.maintLevel, 1);
  assert.equal(M.setLevel(gg, 'missing', 2), false); assert.equal(M.setLevel(null, 'x', 2), false);
});
console.log('\n' + pass + ' host maintenance tests passed');
