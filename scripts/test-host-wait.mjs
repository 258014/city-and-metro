// Station waiting soft-cap pure-core regression. Run: node scripts/test-host-wait.mjs
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const sandbox = { window: { CM: {} } };
vm.runInNewContext(readFileSync(new URL('../js/wait-core.js', import.meta.url), 'utf8'), sandbox);
const W = sandbox.window.CM.WaitCore;
assert.ok(W && typeof W.queuePenalty === 'function');
let pass = 0;
function test(name, fn) { fn(); pass++; console.log('ok - ' + name); }
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
test('默认策略与宿主 CFG.metro.queue 一致（free .8 / at1 2 / slope 20 / max 30）', () => {
  assert.deepEqual({ ...W.DEFAULTS }, { free: 0.8, at1: 2, slope: 20, max: 30 });
  assert.deepEqual(Array.from(W.ALLOWED_CAPS), [15, 30, 45, 60]);
  assert.deepEqual({ ...W.policyFor({}, undefined) }, { free: 0.8, at1: 2, slope: 20, max: 30 });
  assert.equal(W.policyFor({ free: 0.75, at1: 1.5, slope: 10, max: 30 }, 45).max, 45);
});
test('normalizeCap：只接受 15/30/45/60，其余回退默认 30', () => {
  assert.equal(W.normalizeCap(15), 15); assert.equal(W.normalizeCap('60'), 60); assert.equal(W.normalizeCap(30), 30); assert.equal(W.normalizeCap(45), 45);
  for (const bad of [undefined, null, 0, -1, 20, 'abc', NaN, Infinity]) assert.equal(W.normalizeCap(bad), 30);
});
test('利用率 ≤ free 无候车延误；free→1 线性到 at1', () => {
  for (const r of [-1, 0, 0.3, 0.8]) assert.equal(W.queuePenalty(r), 0);
  near(W.queuePenalty(0.9), 1); near(W.queuePenalty(1), 2); near(W.queuePenalty(0.8 + 0.2 * 0.25), 0.5);
});
test('r>1：原有 at1 + slope×(r−1) 曲线，到软上限封顶', () => {
  near(W.queuePenalty(1.5), 12); near(W.queuePenalty(2), 22); assert.equal(W.queuePenalty(2.5), 30); assert.equal(W.queuePenalty(9), 30);
});
test('软上限可设 15/30/45/60，只改封顶不改变 under-cap 曲线', () => {
  const p = (cap) => W.policyFor({ free: 0.8, at1: 2, slope: 20, max: 30 }, cap);
  near(W.queuePenalty(1.5, p(15)), 12); assert.equal(W.queuePenalty(1.7, p(15)), 15); assert.equal(W.queuePenalty(2, p(15)), 15);
  assert.equal(W.queuePenalty(2.5, p(30)), 30); assert.equal(W.queuePenalty(3, p(45)), 42); assert.equal(W.queuePenalty(3.5, p(45)), 45); assert.equal(W.queuePenalty(4, p(60)), 60);
});
test('自定义/缺失策略与非法利用率安全', () => {
  near(W.queuePenalty(1.5, { free: 0.5, at1: 1, slope: 4, max: 9 }), 3);
  assert.equal(W.queuePenalty(1.5, { free: 0.5, at1: 1, slope: 4, max: 2 }), 2);
  for (const bad of [undefined, null, NaN, 'abc', -Infinity]) assert.equal(W.queuePenalty(bad), 0);
  assert.equal(W.queuePenalty(Infinity), 0);
});
console.log('\n' + pass + ' host waiting tests passed');
