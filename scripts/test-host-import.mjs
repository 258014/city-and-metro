// Local network CSV/JSON importer pure parsing regression. Run: node scripts/test-host-import.mjs
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const sandbox = { window: { CM: {}, addEventListener() {} } };
vm.runInNewContext(readFileSync(new URL('../js/network-import.js', import.meta.url), 'utf8'), sandbox);
const N = sandbox.window.CM.NetworkImport;
assert.ok(N && typeof N.parseText === 'function');
let pass = 0;
function test(name, fn) { fn(); pass++; console.log('ok - ' + name); }
test('CSV：两线共站去重、站序保持、可选 size/type 规范化', () => {
  const text = '\uFEFFline,station,x,y,size,type\r\n1号线,新西,15,15,l,underground\r\n1号线,新中,18,15,M,underground\r\n1号线,新东,21,16,M,elevated\r\n2号线,新中,18,15,M,underground\r\n2号线,新南,18,19,XL,surface\r\n';
  const p = N.parseText(text);
  assert.equal(p.lines.length, 2); assert.equal(p.stations.length, 4);
  assert.deepEqual(Array.from(p.lines[0].stops, (s) => s.name), ['新西', '新中', '新东']);
  assert.deepEqual(Array.from(p.lines[1].stops, (s) => s.name), ['新中', '新南']);
  const z = p.stations.find((s) => s.name === '新中'); assert.deepEqual({ ...z }, { name: '新中', x: 18, y: 15, size: 'M', type: 'underground' });
  assert.equal(p.stations.find((s) => s.name === '新西').size, 'L'); assert.equal(p.stations.find((s) => s.name === '新南').type, 'surface');
  assert.ok(N.summary(p).includes('2 条线路') && N.summary(p).includes('4 座站'));
});
test('CSV：引号字段、注释、空行、连续同名站去重、非法 size/type 回退', () => {
  const text = '# 本地样例\nline,station,x,y\n"测试,环线","甲站",10,10,unknown,bad\n\n"测试,环线","甲站",10,10\n"测试,环线","乙站",12.5,10\n"测试,环线","乙站",12.5,10\n"测试,环线","丙站",14,12\n';
  const p = N.parseText(text);
  assert.equal(p.lines[0].name, '测试,环线'); assert.deepEqual(Array.from(p.lines[0].stops, (s) => s.name), ['甲站', '乙站', '丙站']);
  assert.equal(p.stations[0].size, 'M'); assert.equal(p.stations[0].type, 'underground'); assert.equal(p.stations[1].x, 12.5);
});
test('JSON：{lines:[...]} 与纯数组两种输入、别名 stations/line 可用', () => {
  const j = JSON.stringify({ lines: [{ name: 'A线', stations: [{ name: '甲', x: 1, y: 2, size: 'S' }, { name: '乙', x: 3, y: 4 }] }] });
  const p = N.parseText(j); assert.equal(p.lines[0].name, 'A线'); assert.equal(p.lines[0].stops.length, 2); assert.equal(p.stations[0].size, 'S');
  const arr = '[{"line":"B线","stops":[{"name":"丙","x":5,"y":6},{"name":"丁","x":7,"y":8}]}]';
  const p2 = N.parseText(arr); assert.equal(p2.lines[0].name, 'B线'); assert.equal(p2.stations.length, 2);
});
test('拒绝：空文件、缺表头、缺坐标、非数值坐标、每条线少于2站', () => {
  for (const [text, keyword] of [['', '文件为空'], ['line,station,x\nA,甲,1', '表头'], ['line,station,x,y\nA,甲,1,abc\nA,乙,2,2', '有效数值坐标'], ['line,station,x,y\nA,甲,1,2', 'CSV 至少'], ['{bad', ''], ['{"lines":[]}', 'JSON']]) {
    assert.throws(() => N.parseText(text), (e) => keyword ? String(e.message).includes(keyword) : true);
  }
  const one = N.parseText('line,station,x,y\nA,甲,1,2\nA,甲,1,2\nA,乙,2,2\nB,丙,3,3\nB,丙,3,3\n'); assert.equal(one.lines.length, 1); assert.equal(one.lines[0].name, 'A');
});
console.log('\n' + pass + ' host import tests passed');
