// Host OD aggregation pure-core regression (F12). Run: node scripts/test-host-od.mjs
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const sandbox = { window: { CM: {} } };
vm.runInNewContext(readFileSync(new URL('../js/od-analytics.js', import.meta.url), 'utf8'), sandbox);
const O = sandbox.window.CM.ODAnalytics;
assert.ok(O && typeof O.aggregateStationFlows === 'function');
let pass = 0;
function test(name, fn) { fn(); pass++; console.log('ok - ' + name); }

// 4 个小区 → 3 个站：zone3 也归属 station0；包含同站被忽略、非法目的被忽略的样本。
const zoneStation = Int16Array.from([0, 1, 2, 0]);
const dest = Int16Array.from([1, 2, 3, 0, 0, 3, 2, -1, 1, 0, 2, 1]);
const start = Int32Array.from([0, 4, 8, 10, 12]);
const q = [0, 1, 2, 3, 4, 5].map(() => new Float32Array(dest.length));
const put = (k, vals) => { for (const [p, v] of Object.entries(vals)) q[+p][k] = v; };
put(0, { 0: 10, 1: 5 }); put(1, { 2: 7 }); put(2, { 0: 9 }); put(3, { 4: 8 });
put(4, { 0: 3 }); put(5, { 4: 4 }); put(6, { 5: 2, 3: 3 }); put(7, { 0: 5 });
put(8, { 1: 2, 2: 2 }); put(9, { 0: 1 }); put(10, { 4: 6 }); put(11, { 0: 4 });
const names = ['西站', '中站', '东站'];
const r = O.aggregateStationFlows(q, start, dest, zoneStation, names, 8);

test('六类目的：合计与逐项正确（同站/非法目的不计）', () => {
  assert.deepEqual([...r.purposes], [18, 7, 9, 3, 10, 2]);
  assert.equal(r.total, 49);
  assert.equal(O.PURPOSES.length, 6);
  assert.deepEqual(Array.from(O.PURPOSES.map((p) => p.key)), ['hw', 'sc', 'sh', 'md', 'lz', 'hb']);
});
test('站间有向聚合：小区→最近站合并且排序/占比正确', () => {
  assert.equal(r.pairCount, 6);
  assert.deepEqual(Array.from(r.pairs, (x) => [x.f, x.t, x.v]), [[0, 1, 19], [0, 2, 13], [1, 0, 7], [1, 2, 5], [2, 1, 4], [2, 0, 1]]);
  assert.equal(r.pairs[0].from, '西站'); assert.equal(r.pairs[0].to, '中站');
  assert.ok(Math.abs(r.pairs.reduce((s, x) => s + x.share, 0) - 1) < 1e-12);
});
test('弦图数据：双向合并、节点按关联流量排序', () => {
  assert.deepEqual(Array.from(r.chord.nodes, (n) => [n.idx, n.total]), [[0, 40], [1, 35], [2, 23]]);
  assert.deepEqual(Array.from(r.chord.edges, (e) => [e.a, e.b, e.v]), [[0, 1, 26], [0, 2, 14], [1, 2, 9]]);
});
test('弦图只保留前 N 站及其内部边', () => {
  const r2 = O.aggregateStationFlows(q, start, dest, zoneStation, names, 2);
  assert.deepEqual(Array.from(r2.chord.nodes, (n) => n.name), ['西站', '中站']);
  assert.deepEqual(Array.from(r2.chord.edges, (e) => [e.a, e.b, e.v]), [[0, 1, 26]]);
});
test('空/缺省输入安全返回空结果、不抛异常', () => {
  for (const bad of [O.aggregateStationFlows(null, start, dest, zoneStation, names, 8), O.aggregateStationFlows(q, null, dest, zoneStation, names, 8)]) {
    assert.equal(bad.total, 0); assert.equal(bad.pairs.length, 0); assert.equal(bad.chord.nodes.length, 0); assert.equal(bad.chord.edges.length, 0);
  }
});
console.log('\n' + pass + ' host OD tests passed');
