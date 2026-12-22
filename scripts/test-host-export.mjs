// Host export-util pure-function tests (F11：把 CM.Export 的纯函数抽出来 Node 断言回归)
// 运行：node scripts/test-host-export.mjs
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const src = readFileSync(new URL('../js/export-util.js', import.meta.url), 'utf8');
const sandbox = { window: { CM: {} } };
vm.runInNewContext(src, sandbox);
const E = sandbox.window.CM.Export;
assert.ok(E, 'CM.Export 应挂到 window.CM 上');

let pass = 0;
function test(name, fn) { fn(); pass++; console.log('ok - ' + name); }

test('csvCell：普通/空值', () => {
  assert.equal(E.csvCell(null), '');
  assert.equal(E.csvCell(undefined), '');
  assert.equal(E.csvCell(0), '0');
  assert.equal(E.csvCell('abc'), 'abc');
});
test('csvCell：逗号 / 引号 / 换行 转义', () => {
  assert.equal(E.csvCell('a,b'), '"a,b"');
  assert.equal(E.csvCell('a"b'), '"a""b"');
  assert.equal(E.csvCell('line1\nline2'), '"line1\nline2"');
  assert.equal(E.csvCell('a,b"c\nd'), '"a,b""c\nd"');
});
test('toCsv：UTF-8 BOM + CRLF + 每格转义', () => {
  const csv = E.toCsv([['a', 'b,c'], ['d', 'e"f'], ['g', null]]);
  assert.equal(csv, '\uFEFFa,"b,c"\r\nd,"e""f"\r\ng,\r\n');
});
test('safeName：非法字符与空白替换', () => {
  assert.equal(E.safeName('a/b c?d:e*f'), 'a_b_c_d_e_f');
  assert.equal(E.safeName('  城市与地铁  '), '城市与地铁');
  assert.equal(E.safeName(''), 'export');
});
test('stamp / fileName：格式与安全化', () => {
  const d = new Date(2026, 11, 21, 9, 5, 7);
  assert.equal(E.stamp(d), '20261221-090507');
  assert.equal(E.fileName('城市与地铁-测试', 'csv', d), '城市与地铁-测试-20261221-090507.csv');
  assert.equal(E.fileName('a/b', 'xml', new Date(2026, 0, 2, 3, 4, 5)), 'a_b-20260102-030405.xml');
});
console.log('\n' + pass + ' host export tests passed');
