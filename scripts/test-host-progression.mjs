// Local achievements / medals / proficiency pure-core regression (F11-style engineering; MetroPlus 9.5 inspired).
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const sandbox = { window: { CM: {} } };
for (const f of ['../js/analytics-core.js', '../js/progression-core.js']) vm.runInNewContext(readFileSync(new URL(f, import.meta.url), 'utf8'), sandbox);
const P = sandbox.window.CM.ProgressionCore;
assert.ok(P && typeof P.evaluate === 'function');
let pass = 0;
function test(name, fn) { fn(); pass++; console.log('ok - ' + name); }

test('定义：7 枚奖章 × 3 档 + 4 项熟练度，指标口径明确', () => {
  assert.equal(P.MEDALS.length, 7);
  assert.ok(P.MEDALS.every((m) => m.tiers.length === 3 && P.METRICS.includes(m.metric)));
  assert.deepEqual(Array.from(P.PROFICIENCIES, (p) => p.id), ['plan', 'ops', 'finance', 'service']);
  assert.equal(P.KEY, 'citymetro.local.achievements.v1');
});
test('snapshotFromGame：从宿主字段提取计数/峰值/满意度/盈利月/分担率', () => {
  const g = {
    compiled: { stations: [1, 2, 3, 4] }, net: { lines: { a: {}, b: {} } }, fleet: { trains: [1, 2, 3, 4, 5] },
    model: { daily: { metro: 1200, metroShare: 0.18 }, dailyWk: { metro: 15000, metroShare: 0.22 }, dailyWe: { metro: 8000, metroShare: 0.12 } },
    history: [{ riders: 30000, share: 0.28 }, { riders: 25000, share: 0.3 }], econ: { sat: 82.5, ledger: [{ fare: 100, ops: 90 }, { fare: 50, grant: 20, commerce: 5, reward: 3, ops: 60, todCost: 5 }, { fare: 10, grant: 30, ops: 20 }] },
  };
  const s = P.snapshotFromGame(g);
  assert.equal(s.stations, 4); assert.equal(s.lines, 2); assert.equal(s.trains, 5);
  assert.equal(s.peakRiders, 30000); assert.equal(s.satisfaction, 82.5); assert.equal(s.bestShare, 30);
  assert.equal(s.profitMonths, 3); // 100-90=10；50+20+5+3-60-5=13；10+30-20=20，三个月均为正
});
test('snapshotFromGame：空状态安全零值', () => {
  const s = P.snapshotFromGame(null); assert.ok(P.METRICS.every((k) => s[k] === 0));
});
test('evaluate：奖章档位边界与下一档进度', () => {
  const ev = P.evaluate({ stations: 20, lines: 1, peakRiders: 100000, satisfaction: 59.9, profitMonths: 1, trains: 0, bestShare: 20 });
  const by = Object.fromEntries(Array.from(ev.medals, (m) => [m.id, m]));
  assert.equal(by.builder.highest, 2); assert.equal(by.builder.nextTarget, 50); assert.ok(by.builder.progress === 0);
  assert.equal(by.planner.highest, 1); assert.equal(by.planner.tiers[1].on, false);
  assert.equal(by.rider.highest, 2); assert.equal(by.service.highest, 0);
  assert.equal(by.finance.highest, 1); assert.equal(by.fleet.highest, 0);
  assert.equal(by.green.highest, 1); assert.equal(by.green.display, '20.0%');
  assert.equal(ev.totalUnlocked, 2 + 1 + 2 + 0 + 1 + 0 + 1);
  assert.equal(ev.totalBadges, 21);
});
test('evaluate：全金后进度 1 且不知下一步', () => {
  const ev = P.evaluate({ stations: 999, lines: 999, peakRiders: 9e9, satisfaction: 100, profitMonths: 99, trains: 99, bestShare: 100 });
  assert.equal(ev.totalUnlocked, 21);
  assert.ok(Array.from(ev.medals).every((m) => m.highest === 3 && m.nextTarget === null && m.progress === 1));
});
test('熟练度：XP 公式与等级边界 (100*(L-1)^2)', () => {
  assert.equal(P.xpForLevel(1), 0); assert.equal(P.xpForLevel(2), 100); assert.equal(P.xpForLevel(3), 400); assert.equal(P.xpForLevel(4), 900);
  assert.equal(P.levelInfo(0).level, 1); assert.equal(P.levelInfo(99).level, 1); assert.equal(P.levelInfo(100).level, 2);
  assert.equal(P.levelInfo(399).level, 2); assert.equal(P.levelInfo(400).level, 3); assert.equal(P.levelInfo(900).level, 4);
  assert.ok(Math.abs(P.levelInfo(250).progress - 0.5) < 1e-9);
  const xp = P.computeXp({ stations: 20, lines: 5, trains: 10, peakRiders: 100000, profitMonths: 6, satisfaction: 80, bestShare: 30 });
  assert.equal(xp.plan, 20 * 3 + 5 * 15); assert.equal(xp.ops, 10 * 8 + 100000 / 500); assert.equal(xp.finance, 6 * 60); assert.equal(xp.service, 80 * 4 + 30 * 2);
  const ev = P.evaluate({ stations: 20, lines: 5, trains: 10, peakRiders: 100000, profitMonths: 6, satisfaction: 80, bestShare: 30 });
  assert.equal(ev.proficiencies.find((x) => x.id === 'plan').level, P.levelInfo(xp.plan).level);
});
test('updateState：最佳指标单调、首次解锁时间不变、不修改输入', () => {
  const s0 = P.fresh();
  const s1 = P.updateState(s0, { stations: 5, lines: 1, peakRiders: 10000 }, 1000);
  assert.equal(s0.best.stations, undefined, 'input state must stay untouched');
  assert.equal(s1.best.stations, 5); assert.equal(s1.unlocked['builder:1'], 1000); assert.equal(s1.unlocked['builder:2'], undefined);
  assert.equal(s1.unlocked['rider:1'], 1000); assert.equal(s1.createdAt, 1000);
  const s2 = P.updateState(s1, { stations: 2, lines: 0, peakRiders: 1000 }, 2000);
  assert.equal(s2.best.stations, 5); assert.equal(s2.best.peakRiders, 10000); assert.equal(s2.unlocked['builder:1'], 1000); assert.equal(s2.updatedAt, 2000);
  const s3 = P.updateState(s2, { stations: 20, lines: 1, peakRiders: 10000 }, 3000);
  assert.equal(s3.unlocked['builder:1'], 1000); assert.equal(s3.unlocked['builder:2'], 3000);
});
test('本地持久化：load/save/reset 与坏 JSON 容错', () => {
  const mem = new Map();
  const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const fresh = P.loadState(storage); assert.deepEqual({ ...fresh }, { ...P.fresh() });
  const st = P.updateState(fresh, { stations: 5, trains: 1, satisfaction: 60 }, 123);
  assert.equal(P.saveState(storage, st), true); assert.ok(mem.has(P.KEY));
  const back = P.loadState(storage); assert.equal(back.best.stations, 5); assert.equal(back.unlocked['builder:1'], 123);
  mem.set(P.KEY, '{bad'); assert.equal(P.loadState(storage).best.stations, undefined);
  const reset = P.resetState(storage); assert.equal(mem.has(P.KEY), false); assert.deepEqual({ ...reset }, { ...P.fresh() });
});
test('formatMetric：整数千分位 / 百分比 / 一位小数', () => {
  const by = Object.fromEntries(Array.from(P.MEDALS, (m) => [m.id, m]));
  assert.equal(P.formatMetric(by.rider, 1234567), '1,234,567 人次/日');
  assert.equal(P.formatMetric(by.green, 35), '35.0%');
  assert.equal(P.formatMetric(by.service, 82.56), '82.6 分');
});
console.log('\n' + pass + ' host progression tests passed');
