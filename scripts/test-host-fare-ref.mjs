// MetroPlus reference-only fare/crowding pure functions + host fare audit regression. Run: node scripts/test-host-fare-ref.mjs
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const sandbox = { window: { CM: {} } };
for (const f of ['../js/metroplus-reference.js', '../js/analytics-guide.js']) vm.runInNewContext(readFileSync(new URL(f, import.meta.url), 'utf8'), sandbox);
const R = sandbox.window.CM.MetroPlusRef, G = sandbox.window.CM.AnalyticsGuide;
let pass = 0;
function test(name, fn) { fn(); pass++; console.log('ok - ' + name); }
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
test('MetroPlus 8.1 参考票价：原式 Math.round((base+perKm×超出里程)/10)×10；3km=180、6km=260、10km=360 円', () => {
  // 规格正文表写 6km=255，但同节公式与原版 game.pretty.js L24002 的数学结果都是 260；以可执行原式为准。
  assert.equal(R.fareFor(0), 180); assert.equal(R.fareFor(3), 180); assert.equal(R.fareFor(6), 260); assert.equal(R.fareFor(10), 360);
  assert.equal(R.fareLevel(), 330); assert.equal(R.fareLevel(200, 30), 380);
});
test('MetroPlus fareFactor：默认 1、涨价下降、降价上升、.4..1.4 夹紧', () => {
  assert.equal(R.fareFactor(330), 1);
  near(R.fareFactor(380, 330), 1 + (330 - 380) / 330 * 0.6); near(R.fareFactor(380, 330), 0.9090909090909091, 1e-12);
  near(R.fareFactor(255, 330), 1 + 75 / 330 * 0.6);
  assert.equal(R.fareFactor(9999, 330), 0.4); assert.equal(R.fareFactor(0, 330), 1.4);
});
test('MetroPlus 6.6 拥挤惩罚分段边界：1→0,1.25→.05,1.5→.1,1.6→.14,1.8→.22,2→.35,3→.35', () => {
  const exp = [[1, 0], [1.25, .05], [1.5, .1], [1.6, .14], [1.8, .22], [2, .35], [3, .35]];
  for (const [f, v] of exp) near(R.crowdPenalty(f), v);
  assert.equal(R.crowdPenalty(0.5), 0); near(R.crowdPenalty(1.4), .08); near(R.crowdPenalty(1.9), .285);
});
test('MetroPlus 4.2 站台容量与 lineVeff：TPT/8=880、TPTTPTTPT/8=2640、80km/h→13.7778m/s', () => {
  assert.equal(R.platformCap('TPT', 8), 880); assert.equal(R.platformCap('PTTP', 8), 1760); assert.equal(R.platformCap('TPTTPTTPT', 8), 3 * 880); assert.equal(R.platformCap('TPT', 10), 1100);
  near(R.lineVeff(80), 80 / 3.6 * 0.62); near(R.lineVeff(80), 13.777777777777779, 1e-12);
});
test('口径说明：宿主唯一票制（阶梯/封顶/弹性锚点）与 MetroPlus 参考隔离已写明', () => {
  const fare = Array.from(G.sections).find((s) => s.id === 'fare');
  assert.ok(fare, 'missing fare guide section');
  const text = [fare.title, fare.sub, ...fare.items].join('\n');
  for (const kw of ['统一票价', '按里程', '封顶', 'fareMinutes', '价格参考', 'fareFactor', 'MetroPlus', '不参与宿主结算']) assert.ok(text.includes(kw), 'missing ' + kw);
});
console.log('\n' + pass + ' host fare/reference tests passed');
