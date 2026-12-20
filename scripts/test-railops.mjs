// RailOps 纯函数单测：运行图/时刻表核心（Node，无浏览器依赖）
// 运行：node scripts/test-railops.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const TT = require('../mods/railops/board/timetable-core.js');
const FT = require('../mods/railops/board/fleet/fleet-core.js');
const EX = require('../mods/railops/board/export-core.js');
const PL = require('../mods/railops/board/platform/platform-core.js');
const FIN = require('../mods/railops/board/finance/finance-core.js');
const LV = require('../mods/railops/board/live/live-core.js');
const TPL = require('../mods/railops/board/template/template-core.js');
const TR = require('../mods/railops/board/traffic/traffic-core.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok - ' + name);
  } catch (err) {
    console.error('FAIL - ' + name);
    throw err;
  }
}
function close(actual, expected, eps = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${expected}, got ${actual}`);
}

const fixtureRoute = {
  label: 'P2 测试线',
  stIds: ['s1', 's2', 's3'],
  stationNames: ['桥接西', '桥接中', '桥接东'],
  legSec: [70.43, 75.85],
  dw: [30, 30, 30],
  dwell: 30,
  runSec: 146.28,
  cycleSec: 382.56,
  cars: 4,
  kmh: 80,
  loop: false,
  branch: false,
  main: true,
  skipped: 0
};
const fixtureState = {
  city: '青湾',
  mapId: 'tutorial',
  stations: { s1: { name: '桥接西' }, s2: { name: '桥接中' }, s3: { name: '桥接东' } },
  lines: [{ id: 'l1', num: 1, name: 'P2 测试线', color: '#2b649c', routes: [fixtureRoute] }]
};
// 带宿主 lineInfo 四时段频率的测试状态：全程交路 svcId = 终点站 s3；早 8.6 列/时、平峰停运、晚 4 列/时、夜间停运
const hostFleetState = {
  city: '青湾',
  mapId: 'tutorial',
  stations: fixtureState.stations,
  lines: fixtureState.lines,
  fleet: {
    lines: [{
      id: 'l1', num: 1, name: 'P2 测试线',
      info: [{ id: 's3', name: 'P2 测试线', dir: 0, per: [{ f: 8.6 }, { f: 0 }, { f: 4 }, { f: 0 }] }]
    }]
  }
};

test('normalizeOptions 默认值与边界钳制', () => {
  assert.deepEqual(TT.normalizeOptions(), { startMin: 360, endMin: 1380, headwayMin: 6, direction: 'both', periodIdx: 0, followHost: false });
  const o = TT.normalizeOptions({ startMin: -10, endMin: 2000, headwayMin: 0, direction: 'sideways' });
  assert.equal(o.startMin, 0);
  assert.equal(o.endMin, 1440);
  assert.equal(o.headwayMin, 1);
  assert.equal(o.direction, 'both');
  const o2 = TT.normalizeOptions({ startMin: 600, endMin: 500, headwayMin: 5 });
  assert.equal(o2.endMin, 660);
  // 间隔保留 1 位小数；时段 0..3；followHost 布尔化
  const o3 = TT.normalizeOptions({ headwayMin: 6.96, periodIdx: 9, followHost: 1 });
  assert.equal(o3.headwayMin, 7);
  assert.equal(o3.periodIdx, 3);
  assert.equal(o3.followHost, true);
  assert.equal(TT.normalizeOptions({ headwayMin: 7.25 }).headwayMin, 7.3);
  assert.equal(TT.normalizeOptions({ periodIdx: -2 }).periodIdx, 0);
});

test('legSeconds 优先 legSec，缺时序按 runSec 均分或按 kmh/stopDist 估算', () => {
  assert.deepEqual(TT.legSeconds(fixtureRoute), [70.43, 75.85]);
  const byRun = { stationNames: ['A', 'B', 'C'], runSec: 120, dwell: 20 };
  assert.deepEqual(TT.legSeconds(byRun), [60, 60]);
  const byKmh = { stationNames: ['A', 'B', 'C'], kmh: 36, stopDist: [0, 1000, 2500] };
  assert.deepEqual(TT.legSeconds(byKmh), [100, 150]);
});

test('computeStopTimes 上行：到发时刻、中间停站、首末站规则', () => {
  const t = TT.computeStopTimes(fixtureRoute, false);
  assert.equal(t.length, 3);
  assert.equal(t[0].name, '桥接西');
  assert.equal(t[0].arrSec, null);
  assert.equal(t[0].depSec, 0);
  close(t[1].arrSec, 70.43);
  close(t[1].depSec, 100.43);
  close(t[2].arrSec, 176.28);
  assert.equal(t[2].depSec, null);
  close(TT.tripRunSeconds(fixtureRoute), 176.28);
});

test('computeStopTimes 下行：站序、区间、停站反转，全程用时一致', () => {
  const t = TT.computeStopTimes(fixtureRoute, true);
  assert.equal(t[0].name, '桥接东');
  assert.equal(t[1].name, '桥接中');
  assert.equal(t[2].name, '桥接西');
  close(t[1].arrSec, 75.85);
  close(t[1].depSec, 105.85);
  close(t[2].arrSec, 176.28);
  close(TT.tripRunSeconds(fixtureRoute), 176.28);
});

test('generateTrips 班次间隔、车次编号与跨零点到点', () => {
  const opts = TT.normalizeOptions({ startMin: 360, endMin: 378, headwayMin: 6, direction: 'both' });
  const up = TT.generateTrips(fixtureRoute, 'up', opts);
  assert.equal(up.length, 4);
  assert.deepEqual(up.map((x) => x.code), ['U001', 'U002', 'U003', 'U004']);
  assert.equal(up[0].departSec, 360 * 60);
  assert.equal(up[1].departSec, 366 * 60);
  close(up[1].arriveSec, 366 * 60 + 176.28);
  assert.equal(up[3].departSec, 378 * 60);
  const down = TT.generateTrips(fixtureRoute, 'down', opts);
  assert.equal(down.length, 4);
  assert.equal(down[0].code, 'D001');
  assert.equal(down[0].origin, '桥接东');
  assert.equal(down[0].terminal, '桥接西');
});

test('buildBoard 双向 06:00–23:00 每 6 分钟：每向 171 班、共 342 班', () => {
  const b = TT.buildBoard(fixtureState, 'l1', 0, { startMin: 360, endMin: 1380, headwayMin: 6, direction: 'both' });
  assert.equal(b.ok, true);
  assert.equal(b.error, '');
  assert.deepEqual(b.stops, ['桥接西', '桥接中', '桥接东']);
  assert.equal(b.summary.upCount, 171);
  assert.equal(b.summary.downCount, 171);
  assert.equal(b.summary.tripCount, 342);
  assert.equal(b.trips.length, 342);
  assert.equal(b.summary.firstDepSec, 360 * 60);
  assert.equal(b.summary.lastDepSec, 1380 * 60);
  close(b.summary.lastArrSec, 1380 * 60 + 176.28);
  close(b.summary.singleRunSec, 176.28);
  assert.equal(b.summary.headwayMin, 6);
  assert.equal(b.summary.stopCount, 3);
  assert.equal(b.route.timingMissing, false);
});

test('buildBoard 单方向与自定义窗口/间隔', () => {
  const upOnly = TT.buildBoard(fixtureState, 'l1', 0, { startMin: 420, endMin: 480, headwayMin: 10, direction: 'up' });
  assert.equal(upOnly.summary.upCount, 7);
  assert.equal(upOnly.summary.downCount, 0);
  assert.equal(upOnly.trips.length, 7);
  assert.ok(upOnly.trips.every((t) => t.dir === 'up'));
  const downOnly = TT.buildBoard(fixtureState, 'l1', 0, { startMin: 420, endMin: 480, headwayMin: 10, direction: 'down' });
  assert.equal(downOnly.summary.upCount, 0);
  assert.equal(downOnly.summary.downCount, 7);
  assert.ok(downOnly.trips.every((t) => t.dir === 'down'));
});

test('buildBoard 空网 / 无交路 / 非法线路回退', () => {
  assert.equal(TT.buildBoard(null, 'x', 0, {}).ok, false);
  assert.equal(TT.buildBoard({ lines: [] }, 'x', 0, {}).error, '宿主当前线网为空');
  const noRoutes = TT.buildBoard({ stations: {}, lines: [{ id: 'l1', name: 'L', routes: [] }] }, 'l1', 0, {});
  assert.equal(noRoutes.ok, false);
  const fallback = TT.buildBoard(fixtureState, 'not-exist', 99, {});
  assert.equal(fallback.ok, true);
  assert.equal(fallback.line.id, 'l1');
  assert.equal(fallback.route.index, 0);
});

test('buildBoard 缺 legSec 时按回退估算并标记 timingMissing', () => {
  const noLeg = {
    stations: { a: { name: 'A' }, b: { name: 'B' }, c: { name: 'C' } },
    lines: [{ id: 'l2', num: 2, name: '回退线', routes: [{ label: '回退线', stIds: ['a', 'b', 'c'], runSec: 120, dwell: 20, cars: 2 }] }]
  };
  const b = TT.buildBoard(noLeg, 'l2', 0, { startMin: 360, endMin: 366, headwayMin: 6, direction: 'up' });
  assert.equal(b.ok, true);
  assert.equal(b.route.timingMissing, true);
  assert.equal(b.summary.timingMissing, true);
  close(b.summary.singleRunSec, 140);
  close(b.trips[0].arriveSec, 360 * 60 + 140);
});

test('hostHeadway 按宿主交路/方向/时段频率折算间隔，f=0 停运，缺数据 found=false', () => {
  const h = TT.hostHeadway(hostFleetState, 'l1', fixtureRoute, 'up', 0);
  assert.equal(h.found, true);
  assert.equal(h.f, 8.6);
  assert.equal(h.headwayMin, 7);
  assert.equal(h.stopped, false);
  const stop = TT.hostHeadway(hostFleetState, 'l1', fixtureRoute, 'up', 1);
  assert.equal(stop.found, true);
  assert.equal(stop.stopped, true);
  assert.equal(stop.headwayMin, null);
  assert.equal(TT.hostHeadway(fixtureState, 'l1', fixtureRoute, 'up', 0).found, false);
  assert.equal(TT.hostHeadway(hostFleetState, 'l1', fixtureRoute, 'up', 2).headwayMin, 15);
  assert.equal(TT.hostHeadway(hostFleetState, 'l1', fixtureRoute, 'up', 3).stopped, true);
});

test('buildBoard followHost：默认取宿主间隔、停运与缺频率回退', () => {
  // 早高峰 f=8.6 → 60÷8.6≈6.98→7.0 分钟；06:00–06:20 双向各 3 班（0/7/14 分）
  const b = TT.buildBoard(hostFleetState, 'l1', 0, { startMin: 360, endMin: 380, direction: 'both', periodIdx: 0, followHost: true });
  assert.equal(b.ok, true);
  assert.equal(b.summary.followHost, true);
  assert.equal(b.summary.periodName, '早高峰');
  assert.equal(b.summary.upSource, 'host');
  assert.equal(b.summary.upHeadwayMin, 7);
  assert.equal(b.summary.headwayMin, 7);
  assert.equal(b.summary.upCount, 3);
  assert.equal(b.summary.downCount, 3);
  assert.equal(b.trips[0].departSec, 360 * 60);
  // 平峰 f=0 → 停运：无班次、ok=true、来源 stopped
  const s = TT.buildBoard(hostFleetState, 'l1', 0, { startMin: 360, endMin: 380, direction: 'both', periodIdx: 1, followHost: true });
  assert.equal(s.ok, true);
  assert.equal(s.summary.upSource, 'stopped');
  assert.equal(s.summary.downSource, 'stopped');
  assert.equal(s.summary.upHeadwayMin, null);
  assert.equal(s.summary.tripCount, 0);
  // 缺宿主频率（fixtureState 无 fleet）→ 回退 6 分钟
  const f = TT.buildBoard(fixtureState, 'l1', 0, { startMin: 360, endMin: 372, direction: 'up', periodIdx: 0, followHost: true });
  assert.equal(f.summary.upSource, 'fallback');
  assert.equal(f.summary.upHeadwayMin, 6);
  assert.equal(f.summary.upCount, 3);
  // followHost=false 时完全按固定/手动间隔，不读宿主
  const fixed = TT.buildBoard(hostFleetState, 'l1', 0, { startMin: 360, endMin: 380, direction: 'both', headwayMin: 10, followHost: false });
  assert.equal(fixed.summary.upSource, 'fixed');
  assert.equal(fixed.summary.upHeadwayMin, 10);
  assert.equal(fixed.summary.upCount, 3);
  assert.equal(fixed.summary.headwayMin, 10);
});

test('buildBoard followHost 环线：顺行/逆行分别取宿主 cw / ccw 频率', () => {
  const loopRoute = { label: '环线', svc: '', stIds: ['a', 'b', 'c', 'a'], stationNames: ['A', 'B', 'C', 'A'], legSec: [60, 60, 60], dw: [20, 20, 20, 20], loop: true };
  const loopState = {
    stations: { a: { name: 'A' }, b: { name: 'B' }, c: { name: 'C' } },
    lines: [{ id: 'l3', num: 3, name: '环线', routes: [loopRoute] }],
    fleet: { lines: [{ id: 'l3', info: [
      { id: 'cw', dir: 0, per: [{ f: 10 }, { f: 5 }, { f: 5 }, { f: 0 }] },
      { id: 'ccw', dir: 1, per: [{ f: 0 }, { f: 5 }, { f: 5 }, { f: 0 }] }
    ] }] }
  };
  const b = TT.buildBoard(loopState, 'l3', 0, { startMin: 360, endMin: 380, direction: 'both', periodIdx: 0, followHost: true });
  assert.equal(b.summary.upSource, 'host');
  assert.equal(b.summary.upHeadwayMin, 6);
  assert.equal(b.summary.downSource, 'stopped');
  assert.equal(b.summary.downHeadwayMin, null);
  assert.equal(b.summary.upCount, 4); // 0/6/12/18 分
  assert.equal(b.summary.downCount, 0);
  const b2 = TT.buildBoard(loopState, 'l3', 0, { startMin: 360, endMin: 380, direction: 'both', periodIdx: 1, followHost: true });
  assert.equal(b2.summary.upHeadwayMin, 12);
  assert.equal(b2.summary.downHeadwayMin, 12);
  assert.deepEqual(TT.routeFleetKeys(loopRoute, 'down'), ['ccw']);
  assert.deepEqual(TT.routeFleetKeys(loopRoute, 'up'), ['cw']);
});

test('formatClock / formatShort 跨日与格式', () => {
  assert.equal(TT.formatClock(0), '00:00:00');
  assert.equal(TT.formatClock(3661), '01:01:01');
  assert.equal(TT.formatClock(86399), '23:59:59');
  assert.equal(TT.formatClock(86400), '次日 00:00:00');
  assert.equal(TT.formatClock(86400 + 59), '次日 00:00:59');
  assert.equal(TT.formatClock(2 * 86400 + 61), '+2d 00:01:01');
  assert.equal(TT.formatShort(360 * 60), '06:00');
  assert.equal(TT.formatShort(1440 * 60), '次日 00:00');
  assert.equal(TT.formatDuration(176.28), '2 分 56 秒');
  assert.equal(TT.formatDuration(45), '45 秒');
  assert.equal(TT.formatDuration(3600 + 5 * 60), '1 小时 05 分');
});

test('inputToMinutes / minutesToInput 往返', () => {
  assert.equal(TT.inputToMinutes('06:00'), 360);
  assert.equal(TT.inputToMinutes('23:59'), 1439);
  assert.equal(TT.inputToMinutes('24:00'), null);
  assert.equal(TT.inputToMinutes('bad'), null);
  assert.equal(TT.minutesToInput(360), '06:00');
});

test('resolveRoute 用 stIds 回退站名并保留支线/环线标记', () => {
  const r = TT.resolveRoute({ stations: { x: { name: '未知站名' } } }, { name: 'L' }, { stIds: ['x', 'y'], label: 'L 支线', branch: true, loop: true, legSec: [10, 20] });
  assert.deepEqual(r.stationNames, ['未知站名', 'y']);
  assert.equal(r.branch, true);
  assert.equal(r.loop, true);
});

// ---------------- 车辆段 / 维保（fleet-core） ----------------

const fleetFixture = {
  present: true, nowYm: 2026 * 12 + 0, autoAlloc: true, autoBuy: false, infoError: false,
  lines: [
    { id: 'l1', num: 1, name: '1 号线', color: '#2b649c', peakNeed: 3, short: 1, avail: 2, floor: 2, blocked: 0, slow: 0, svcCount: 1 },
    { id: 'l2', num: 2, name: '2 号线', color: '#c2711a', peakNeed: 1, short: 0, avail: 1, floor: 1, blocked: 0, slow: 0, svcCount: 1 }
  ],
  trains: [
    { id: 'T1', model: 'gen-a', modelName: '大运量 A 型车', modelShort: 'A 型车', cars: 4, capPerCar: 310, capTotal: 1240, kmh: 80, life: 30, opsBase: 0.96, opsF: 0.96, boughtYear: 2021, boughtMonth: 4, cost: 1680, residual: 900, ageYears: 5, line: 'l1', lineName: '1 号线', svc: 's1', svcName: '1 号线', idle: false },
    { id: 'T2', model: 'gen-a', modelName: '大运量 A 型车', modelShort: 'A 型车', cars: 4, capPerCar: 310, capTotal: 1240, kmh: 80, life: 30, opsBase: 0.96, opsF: 0.96, boughtYear: 2010, boughtMonth: 1, cost: 1680, residual: 500, ageYears: 16, line: 'l1', lineName: '1 号线', svc: 's1', svcName: '1 号线', idle: false },
    { id: 'T3', model: 'gen-a', modelName: '大运量 A 型车', modelShort: 'A 型车', cars: 3, capPerCar: 310, capTotal: 930, kmh: 80, life: 30, opsBase: 0.96, opsF: 0.96, boughtYear: 2002, boughtMonth: 1, cost: 1260, residual: 300, ageYears: 24, line: '', lineName: '', svc: '', svcName: '', idle: true },
    { id: 'T4', model: 'gen-eco', modelName: '节能变频车', modelShort: '节能车', cars: 4, capPerCar: 300, capTotal: 1200, kmh: 100, life: 30, opsBase: 0.85, boughtYear: 1994, boughtMonth: 12, cost: 1840, residual: 100, ageYears: 32, line: 'l2', lineName: '2 号线', svc: 's2', svcName: '2 号线', idle: false },
    { id: 'T5', model: 'gen-a', modelName: '大运量 A 型车', modelShort: 'A 型车', cars: 3, capPerCar: 310, capTotal: 930, kmh: 80, life: 30, opsBase: 0.96, opsF: 0.96, boughtYear: 2024, boughtMonth: 1, cost: 1260, residual: 800, ageYears: 2, line: '', lineName: '', svc: '', svcName: '', idle: true }
  ]
};

test('lifeStatus 四档边界：<50% 正常、≥50% 关注、≥80% 临近、>100% 超龄', () => {
  assert.equal(FT.lifeStatus(14.9, 30).key, 'normal');
  assert.equal(FT.lifeStatus(15, 30).key, 'attention');
  assert.equal(FT.lifeStatus(23.99, 30).key, 'attention');
  assert.equal(FT.lifeStatus(24, 30).key, 'near');
  assert.equal(FT.lifeStatus(30, 30).key, 'near');
  assert.equal(FT.lifeStatus(30.01, 30).key, 'overdue');
  const st = FT.lifeStatus(30.01, 30);
  assert.equal(st.label, '超龄');
  assert.equal(st.remainingYears, 0);
  assert.equal(FT.lifeStatus(5, 0).key, 'normal');
});

test('classifyTrain 超龄缺省成本系数 ×1.25、车辆段判定与购置年月', () => {
  const t4 = FT.classifyTrain(fleetFixture.trains[3]);
  assert.equal(t4.status, 'overdue');
  assert.equal(t4.overdue, true);
  assert.equal(t4.opsF, Math.round(0.85 * 1.25 * 1000) / 1000);
  assert.equal(t4.boughtText, '1994-12');
  assert.equal(t4.assignment, 'assigned');
  assert.equal(t4.svcName, '2 号线');
  const t3 = FT.classifyTrain(fleetFixture.trains[2]);
  assert.equal(t3.assignment, 'idle');
  assert.equal(t3.assignmentLabel, '车辆段闲置');
  assert.equal(t3.status, 'near');
  assert.equal(t3.line, '');
  assert.equal(FT.classifyTrain({ id: 'X' }).boughtText, '—');
});

test('buildFleetBoard 汇总计数、缺口/富余与线路车型构成', () => {
  const b = FT.buildFleetBoard(fleetFixture);
  assert.equal(b.present, true);
  assert.equal(b.empty, false);
  const s = b.summary;
  assert.equal(s.total, 5);
  assert.equal(s.assigned, 3);
  assert.equal(s.idle, 2);
  assert.equal(s.cars, 4 + 4 + 3 + 4 + 3);
  assert.equal(s.seats, 1240 + 1240 + 930 + 1200 + 930);
  assert.equal(s.residual, 900 + 500 + 300 + 100 + 800);
  assert.equal(s.normal, 2);
  assert.equal(s.attention, 1);
  assert.equal(s.near, 1);
  assert.equal(s.overdue, 1);
  assert.equal(s.assignedOverdue, 1);
  assert.equal(s.peakNeed, 4);
  assert.equal(s.peakShort, 1);
  const l1 = b.lines.find((x) => x.id === 'l1');
  assert.equal(l1.assigned, 2);
  assert.equal(l1.gap, 1);
  assert.equal(l1.surplus, 0);
  assert.equal(l1.attention, 1);
  assert.equal(l1.models, 'A 型车 4 节 × 2');
  const l2 = b.lines.find((x) => x.id === 'l2');
  assert.equal(l2.assigned, 1);
  assert.equal(l2.peakNeed, 1);
  assert.equal(l2.gap, 0);
  assert.equal(l2.surplus, 0);
  assert.equal(l2.overdue, 1);
  assert.equal(l2.models, '节能车 4 节 × 1');
  assert.deepEqual(b.models.map((m) => m.id), ['gen-a', 'gen-eco']);
});

test('line 富余：配属超过高峰需要时 gap=0 且 surplus>0', () => {
  const fleet = {
    present: true, nowYm: 0, lines: [{ id: 'l1', name: '1 号线', peakNeed: 2, short: 0, svcCount: 1 }],
    trains: [
      { id: 'A', model: 'm', cars: 4, life: 30, ageYears: 1, line: 'l1', lineName: '1 号线' },
      { id: 'B', model: 'm', cars: 4, life: 30, ageYears: 1, line: 'l1', lineName: '1 号线' },
      { id: 'C', model: 'm', cars: 4, life: 30, ageYears: 1, line: 'l1', lineName: '1 号线' }
    ]
  };
  const b = FT.buildFleetBoard(fleet);
  assert.equal(b.lines[0].assigned, 3);
  assert.equal(b.lines[0].gap, 0);
  assert.equal(b.lines[0].surplus, 1);
  assert.equal(b.lines[0].infoAvailable, true);
});

test('线路缺 lineInfo 时不虚报富余（infoAvailable=false）', () => {
  const fleet = {
    present: true, nowYm: 0, lines: [{ id: 'l9', name: '无交路线', peakNeed: 0, short: 0, svcCount: 0 }],
    trains: [{ id: 'Z1', model: 'm', cars: 4, life: 30, ageYears: 1, line: 'l9', lineName: '无交路线' }]
  };
  const b = FT.buildFleetBoard(fleet);
  assert.equal(b.lines[0].assigned, 1);
  assert.equal(b.lines[0].infoAvailable, false);
  assert.equal(b.lines[0].gap, 0);
  assert.equal(b.lines[0].surplus, 0);
});

test('filterTrains 按线路/车辆段/状态/车型/关键字过滤', () => {
  const b = FT.buildFleetBoard(fleetFixture);
  assert.equal(FT.filterTrains(b.trains, { line: 'l1' }).length, 2);
  assert.equal(FT.filterTrains(b.trains, { line: 'idle' }).length, 2);
  assert.equal(FT.filterTrains(b.trains, { status: 'assigned' }).length, 3);
  assert.equal(FT.filterTrains(b.trains, { status: 'idle' }).length, 2);
  assert.equal(FT.filterTrains(b.trains, { status: 'overdue' }).length, 1);
  assert.equal(FT.filterTrains(b.trains, { status: 'near' }).length, 1);
  assert.equal(FT.filterTrains(b.trains, { model: 'gen-eco' }).length, 1);
  assert.equal(FT.filterTrains(b.trains, { query: '节能' }).length, 1);
  assert.equal(FT.filterTrains(b.trains, { line: 'l1', status: 'normal' }).length, 1);
  assert.equal(FT.filterTrains(b.trains, { line: 'l1', status: 'overdue' }).length, 0);
});

test('sortTrains 各排序键', () => {
  const b = FT.buildFleetBoard(fleetFixture);
  assert.deepEqual(FT.sortTrains(b.trains, 'ageDesc').map((t) => t.id), ['T4', 'T3', 'T2', 'T1', 'T5']);
  assert.deepEqual(FT.sortTrains(b.trains, 'remaining').map((t) => t.id), ['T4', 'T3', 'T2', 'T1', 'T5']);
  assert.deepEqual(FT.sortTrains(b.trains, 'line').map((t) => t.id), ['T1', 'T2', 'T4', 'T3', 'T5']);
  assert.deepEqual(FT.sortTrains(b.trains, 'id').map((t) => t.id), ['T1', 'T2', 'T3', 'T4', 'T5']);
  assert.deepEqual(FT.sortTrains(b.trains, 'residualDesc').map((t) => t.id), ['T1', 'T5', 'T2', 'T3', 'T4']);
});

test('buildFleetBoard 空/缺失数据兜底', () => {
  const none = FT.buildFleetBoard(null);
  assert.equal(none.present, false);
  assert.equal(none.empty, true);
  assert.equal(none.summary.total, 0);
  const empty = FT.buildFleetBoard({ present: true, trails: [], trains: [], lines: [], nowYm: 202601 });
  assert.equal(empty.present, true);
  assert.equal(empty.empty, true);
  assert.equal(empty.summary.total, 0);
});

test('formatYM / formatAge / formatMoney', () => {
  assert.equal(FT.formatYM(2026 * 12), '2026-01');
  assert.equal(FT.formatYM(2026 * 12 + 9), '2026-10');
  assert.equal(FT.formatAge(5), '5.0 年');
  assert.equal(FT.formatAge(12.34), '12.3 年');
  assert.equal(FT.formatMoney(2600), '2,600 万元');
  assert.equal(FT.formatMoney(12345), '1.23 亿元');
  assert.equal(FT.formatMoney(10000), '1 亿元');
  assert.equal(FT.formatMoney(0), '0 万元');
});

// ---------------- ATS 越行待避（ats-core） ----------------

const AT = require('../mods/railops/board/ats/ats-core.js');

const atsBaseRoute = {
  id: 0, label: '1 号线', svc: '', loop: false, branch: false, main: true, skipped: 0,
  stIds: ['s1', 's2', 's3', 's4', 's5'],
  stationNames: ['西', '北', '中', '南', '东'],
  legSec: [120, 120, 120, 120],
  dw: [30, 30, 30, 30, 30],
  dwell: 30, runSec: 480, cycleSec: 1320,
  stopDist: [0, 1000, 2000, 3000, 4000],
  cars: 4, cap: 1200, kmh: 80
};
const atsExpRoute = {
  id: 1, label: '1 号线 大站快车', svc: 'v1', loop: false, branch: false, main: false, skipped: 2,
  stIds: ['s1', 's3', 's5'],
  stationNames: ['西', '中', '东'],
  legSec: [200, 200],
  dw: [30, 30, 30],
  dwell: 30, runSec: 400, cycleSec: 1160,
  cars: 4, cap: 1200, kmh: 80
};
const atsShortRoute = {
  id: 2, label: '1 号线 区间车', svc: 'v2', loop: false, branch: false, main: false, skipped: 1,
  stIds: ['s3', 's5'],
  stationNames: ['中', '东'],
  legSec: [200],
  dw: [30, 30],
  dwell: 30, runSec: 200, cycleSec: 760,
  cars: 4, cap: 1200, kmh: 80
};
const atsStations = { s1: { name: '西' }, s2: { name: '北' }, s3: { name: '中' }, s4: { name: '南' }, s5: { name: '东' } };
function atsState(withFleet = true) {
  const st = {
    city: '青湾', mapId: 'tutorial', stations: atsStations,
    lines: [{ id: 'l1', num: 1, name: '1 号线', color: '#2f6fa8', routes: [atsBaseRoute, atsExpRoute] }]
  };
  if (withFleet) {
    st.fleet = {
      present: true, nowYm: 202612,
      trains: [], lines: [{
        id: 'l1', num: 1, name: '1 号线', color: '#2f6fa8', svcCount: 2,
        info: [
          { id: 's5', name: '1 号线', svc: '', skipped: 0, per: [{ f: 30 }, { f: 12 }, { f: 20 }, { f: 0 }] },
          { id: 'v1', name: '1 号线 大站快车', svc: 'v1', skipped: 2, per: [{ f: 10 }, { f: 5 }, { f: 6 }, { f: 0 }] }
        ]
      }]
    };
  }
  return st;
}

test('ATS normalizeOptions 边界、环线强制顺行与间隔空值', () => {
  const o = AT.normalizeOptions({ periodIdx: 9, startMin: 600, endMin: 500, marginSec: 999, localHeadwayMin: 0, expressHeadwayMin: 'abc' });
  assert.equal(o.periodIdx, 3);
  assert.equal(o.startMin, 600);
  assert.equal(o.endMin, 660);
  assert.equal(o.marginSec, 120);
  assert.equal(o.localHeadwayMin, null);
  assert.equal(o.expressHeadwayMin, null);
  const loop = AT.normalizeOptions({ direction: 'down' }, { loop: true });
  assert.equal(loop.direction, 'up');
  const d = AT.normalizeOptions({ direction: 'down' }, { loop: false });
  assert.equal(d.direction, 'down');
  assert.equal(AT.normalizeOptions({}).marginSec, 15);
});

test('ATS routeFleetKeys 与 listCandidates 识别慢车+快车/区间车组合', () => {
  assert.deepEqual(AT.routeFleetKeys(atsBaseRoute, 0), ['s5']);
  assert.deepEqual(AT.routeFleetKeys({ loop: true, svc: '', stIds: ['a', 'b'] }, 0), ['cw']);
  assert.deepEqual(AT.routeFleetKeys({ loop: true, svc: '', stIds: ['a', 'b'] }, 1), ['ccw']);
  assert.deepEqual(AT.routeFleetKeys(atsExpRoute, 0), ['v1']);
  assert.deepEqual(AT.routeFleetKeys({ loop: true, svc: 'v1', stIds: ['a', 'b'] }, 1), ['v1:ccw']);

  const c = AT.listCandidates(atsState(), 'l1');
  assert.equal(c.ok, true);
  assert.equal(c.base.length, 1);
  assert.equal(c.base[0].idx, 0);
  assert.equal(c.base[0].express.length, 1);
  assert.equal(c.base[0].express[0].idx, 1);
  assert.equal(c.base[0].express[0].skipped, 2);

  const shortState = atsState();
  shortState.lines[0].routes.push(atsShortRoute);
  const c2 = AT.listCandidates(shortState, 'l1');
  assert.equal(c2.base[0].express.length, 2);

  const noExp = { lines: [{ id: 'l2', num: 2, name: '2 号线', routes: [atsBaseRoute] }] };
  const c3 = AT.listCandidates(noExp, 'l2');
  assert.equal(c3.ok, false);
  assert.ok(c3.error.includes('快车'));
});

test('ATS 交路级推演：2 分/6 分、15 秒余量 → 5 次待避、越行站北/南', () => {
  const b = AT.buildAtsBoard(atsState(), 'l1', 0, 1, { periodIdx: 0, startMin: 360, endMin: 390, direction: 'up' });
  assert.equal(b.ok, true);
  assert.deepEqual(b.stops, ['西', '北', '中', '南', '东']);
  assert.deepEqual(b.summary.candidateNames, ['北', '南']);
  assert.equal(b.summary.candidateCount, 2);
  assert.equal(b.summary.localHeadwaySource, 'host');
  assert.equal(b.summary.expressHeadwaySource, 'host');
  assert.equal(b.summary.localHeadwayMin, 2);
  assert.equal(b.summary.expressHeadwayMin, 6);
  assert.equal(b.summary.localCount, 16);
  assert.equal(b.summary.expressCount, 6);
  assert.equal(b.summary.localRunSec, 570);
  assert.equal(b.summary.expressRunSec, 430);
  assert.equal(b.summary.timeSavedSec, 140);
  assert.equal(b.summary.eventCount, 5);
  assert.equal(b.summary.waitEventCount, 5);
  assert.equal(b.summary.passEventCount, 0);
  assert.equal(b.summary.conflictCount, 0);
  assert.equal(b.summary.affectedLocals, 5);
  assert.equal(b.summary.totalWaitSec, 75);
  assert.equal(b.summary.maxWaitSec, 15);
  assert.equal(b.summary.crossDay, false);
  const ev = b.events[0];
  assert.equal(ev.kind, 'wait');
  assert.equal(ev.stationName, '南');
  assert.equal(ev.pos, 3);
  close(ev.expressSec, 360 * 60 + 360 + 330);
  close(ev.localArrSec, 360 * 60 + 240 + 420);
  close(ev.localNaturalDepSec, 360 * 60 + 240 + 450);
  close(ev.waitSec, 15);
  close(ev.slackSec, 15);
  close(ev.localDelaySec, 15);
  // 慢车在「南」待避后，后续站到点顺延
  const delayed = b.locals.find((l) => l.code === ev.localCode);
  close(delayed.times[4].arr, 360 * 60 + 240 + 570 + 15);
  assert.equal(delayed.waits, 1);
  close(delayed.waitTotalSec, 15);
});

test('ATS 余量边界：0 秒余量下同一对车无需额外待避（记为直接越行）', () => {
  const b = AT.buildAtsBoard(atsState(), 'l1', 0, 1, { periodIdx: 0, startMin: 360, endMin: 390, marginSec: 0 });
  assert.equal(b.summary.waitEventCount, 0);
  assert.equal(b.summary.passEventCount, 5);
  assert.equal(b.summary.totalWaitSec, 0);
  assert.ok(b.events.every((e) => e.kind === 'pass' && e.waitSec === 0 && e.slackSec === 0));
});

test('ATS 手动覆盖间隔：慢车 4 分 / 快车 6 分 → 3 次待避共 45 秒', () => {
  const b = AT.buildAtsBoard(atsState(), 'l1', 0, 1, {
    periodIdx: 0, startMin: 360, endMin: 390, localHeadwayMin: 4, expressHeadwayMin: 6
  });
  assert.equal(b.summary.localHeadwaySource, 'override');
  assert.equal(b.summary.expressHeadwaySource, 'override');
  assert.equal(b.summary.localCount, 8);
  assert.equal(b.summary.expressCount, 6);
  assert.equal(b.summary.waitEventCount, 3);
  assert.equal(b.summary.totalWaitSec, 45);
  assert.equal(b.summary.affectedLocals, 3);
});

test('ATS 下行方向镜像：慢车待避站为「北」', () => {
  const b = AT.buildAtsBoard(atsState(), 'l1', 0, 1, { periodIdx: 0, startMin: 360, endMin: 390, direction: 'down' });
  assert.equal(b.ok, true);
  assert.equal(b.summary.direction, 'down');
  assert.deepEqual(b.stops, ['东', '南', '中', '北', '西']);
  assert.equal(b.summary.waitEventCount, 5);
  assert.ok(b.events.every((e) => e.stationName === '北'));
});

test('ATS 时段频率：早高峰取宿主 2/6 分；夜间宿主停运 → 0 班次并提示', () => {
  const night = AT.buildAtsBoard(atsState(), 'l1', 0, 1, { periodIdx: 3, startMin: 360, endMin: 390 });
  assert.equal(night.ok, true);
  assert.equal(night.summary.localHeadwaySource, 'host-off');
  assert.equal(night.summary.expressHeadwaySource, 'host-off');
  assert.equal(night.summary.localCount, 0);
  assert.equal(night.summary.expressCount, 0);
  assert.equal(night.summary.waitEventCount, 0);
  assert.ok(night.summary.warnings.some((w) => w.includes('停运')));
  // 夜间手动覆盖间隔仍可预览
  const over = AT.buildAtsBoard(atsState(), 'l1', 0, 1, { periodIdx: 3, startMin: 360, endMin: 390, localHeadwayMin: 4, expressHeadwayMin: 12 });
  assert.ok(over.summary.localCount > 0);
});

test('ATS 缺宿主频率时回退预览间隔并给出警告', () => {
  const b = AT.buildAtsBoard(atsState(false), 'l1', 0, 1, { periodIdx: 0, startMin: 360, endMin: 390 });
  assert.equal(b.ok, true);
  assert.equal(b.summary.localHeadwaySource, 'fallback');
  assert.equal(b.summary.expressHeadwaySource, 'fallback');
  assert.equal(b.summary.localHeadwayMin, 6);
  assert.equal(b.summary.expressHeadwayMin, 12);
  assert.equal(b.summary.localCount, 6);
  assert.equal(b.summary.expressCount, 3);
  assert.ok(b.summary.warnings.some((w) => w.includes('预览间隔')));
});

test('ATS 跨日窗口：末班 23:56 快车待避跨零点，跨日标记覆盖调整后发车', () => {
  const b = AT.buildAtsBoard(atsState(), 'l1', 0, 1, { periodIdx: 0, startMin: 1430, endMin: 1439, direction: 'up' });
  assert.equal(b.summary.localCount, 5);
  assert.equal(b.summary.expressCount, 2);
  assert.equal(b.summary.waitEventCount, 1);
  assert.equal(b.summary.crossDay, true);
  // 表格展示的最晚时刻：调整后发车 86490 + 15 = 86505（快车通过本身为 86490）
  assert.equal(b.events[0].expressSec, 86490);
  assert.equal(b.events[0].localDepSec, 86505);
  assert.equal(b.summary.lastEventSec, 86505);
  assert.equal(AT.formatClock(b.summary.lastEventSec), '次日 00:01:45');
  assert.equal(AT.formatClock(b.events[0].expressSec), '次日 00:01:30');
  assert.equal(b.summary.maxWaitSec, 15);
});

test('ATS simulate：同一慢车被两次快车追上，延误顺延 10+10 秒', () => {
  const layout = {
    n: 4, names: ['A', 'B', 'C', 'D'],
    exp: { span: { first: 0, last: 3 }, isStop: [true, false, false, true] }
  };
  const local = {
    code: 'L001', delaySec: 0, waits: 0, waitTotalSec: 0,
    times: [{ arr: 0, dep: 0 }, { arr: 100, dep: 130 }, { arr: 200, dep: 230 }, { arr: 300, dep: 300 }]
  };
  const mkExp = (code, t0, t1, t2, t3) => ({
    code, isShort: false, departSec: t0, arriveSec: t3,
    absArr: [t0, t1, t2, t3], absDep: [t0, t1, t2, t3]
  });
  const e1 = mkExp('E001', 80, 125, 210, 260);
  const e2 = mkExp('E002', 85, 150, 235, 290);
  const sim = AT.simulate(layout, [local], [e1, e2], 15);
  assert.equal(sim.conflicts.length, 0);
  assert.equal(sim.events.length, 2);
  assert.equal(sim.events[0].pos, 1);
  close(sim.events[0].waitSec, 10);
  close(sim.events[0].localDelaySec, 10);
  assert.equal(sim.events[1].pos, 2);
  close(sim.events[1].waitSec, 10);
  close(sim.events[1].localDelaySec, 20);
  assert.equal(local.waits, 2);
  close(local.waitTotalSec, 20);
  close(local.times[1].dep, 140);
  close(local.times[2].arr, 210);
  close(local.times[2].dep, 250);
  close(local.times[3].arr, 320);
});

test('ATS simulate：快车在停靠站追上时回溯到更早越行站待避', () => {
  const localB = {
    code: 'L002', delaySec: 0, waits: 0, waitTotalSec: 0,
    times: [{ arr: 0, dep: 0 }, { arr: 100, dep: 130 }, { arr: 200, dep: 230 }, { arr: 300, dep: 300 }]
  };
  const layoutB = { n: 4, names: ['A', 'B', 'C', 'D'], exp: { span: { first: 0, last: 3 }, isStop: [true, false, true, true] } };
  const e4 = { code: 'E002', isShort: false, departSec: 90, arriveSec: 260, absArr: [90, 145, 215, 260], absDep: [90, 145, 215, 260] };
  const simB = AT.simulate(layoutB, [localB], [e4], 15);
  assert.equal(simB.conflicts.length, 0);
  assert.equal(simB.events.length, 1);
  const ev = simB.events[0];
  assert.equal(ev.kind, 'wait');
  assert.equal(ev.lookedBack, true);
  assert.equal(ev.pos, 1);
  assert.equal(ev.stationName, 'B');
  close(ev.expressSec, 145);
  close(ev.localArrSec, 100);
  close(ev.localNaturalDepSec, 130);
  close(ev.localDepSec, 160);
  close(ev.waitSec, 30);
  close(ev.slackSec, 15);
  assert.equal(localB.waits, 1);
  close(localB.waitTotalSec, 30);
  close(localB.times[1].dep, 160);
  close(localB.times[2].arr, 230);
  close(localB.times[2].dep, 260);
  close(localB.times[3].arr, 330);
});

test('ATS simulate：无更早越行站时仍记无法待避冲突', () => {
  const localA = {
    code: 'L001', delaySec: 0, waits: 0, waitTotalSec: 0,
    times: [{ arr: 0, dep: 0 }, { arr: 100, dep: 130 }, { arr: 200, dep: 230 }, { arr: 300, dep: 300 }]
  };
  const layoutA = { n: 4, names: ['A', 'B', 'C', 'D'], exp: { span: { first: 0, last: 3 }, isStop: [true, false, false, true] } };
  const e3 = { code: 'E001', isShort: false, departSec: 86, arriveSec: 250, absArr: [86, 95, 200, 250], absDep: [86, 95, 200, 250] };
  const simA = AT.simulate(layoutA, [localA], [e3], 15);
  assert.equal(simA.events.length, 0);
  assert.equal(simA.conflicts.length, 1);
  assert.equal(simA.conflicts[0].stationName, 'B');
  assert.equal(simA.conflicts[0].reason, '区间追上：快车通过时慢车尚未到达该站');

  // 快车停靠站追上、且它之前没有任何越行站（第一个区间站就是快车停靠站）
  const localC = {
    code: 'L003', delaySec: 0, waits: 0, waitTotalSec: 0,
    times: [{ arr: 0, dep: 0 }, { arr: 100, dep: 130 }, { arr: 200, dep: 230 }, { arr: 300, dep: 300 }]
  };
  const layoutC = { n: 4, names: ['A', 'B', 'C', 'D'], exp: { span: { first: 0, last: 3 }, isStop: [true, true, false, true] } };
  const e5 = { code: 'E003', isShort: false, departSec: 90, arriveSec: 260, absArr: [90, 120, 215, 260], absDep: [90, 150, 215, 260] };
  const simC = AT.simulate(layoutC, [localC], [e5], 15);
  assert.equal(simC.events.length, 0);
  assert.equal(simC.conflicts.length, 1);
  assert.equal(simC.conflicts[0].stationName, 'B');
  assert.equal(simC.conflicts[0].reason, '快车停靠站无法越行（慢车尚未离去）');
});

test('ATS 区间车（中途始发）：候选越行站与回溯待避', () => {
  const st = atsState();
  st.lines[0].routes.push(atsShortRoute);
  st.fleet.lines[0].info.push({ id: 'v2', name: '1 号线 区间车', svc: 'v2', skipped: 1, per: [{ f: 10 }, { f: 5 }, { f: 6 }, { f: 0 }] });
  const b = AT.buildAtsBoard(st, 'l1', 0, 2, { periodIdx: 0, startMin: 360, endMin: 390 });
  assert.equal(b.ok, true);
  assert.equal(b.express.isShort, true);
  assert.deepEqual(b.summary.candidateNames, ['南']);
  // 原先在「南」通过、区间车终到「东」追上慢车 → 回溯到「南」待避 25 秒，不再误报冲突
  assert.equal(b.summary.conflictCount, 0);
  assert.equal(b.summary.waitEventCount, 5);
  assert.equal(b.summary.totalWaitSec, 125);
  assert.ok(b.events.every((e) => e.kind === 'wait' && e.stationName === '南' && Math.abs(e.waitSec - 25) < 1e-6 && e.lookedBack === true));
});

test('ATS 跨日标记：快车时刻在 23:59 前、慢车发车跨零点时仍提示跨日', () => {
  const st = atsState();
  const b = AT.buildAtsBoard(st, 'l1', 0, 1, { startMin: 1403, endMin: 1439, localHeadwayMin: 1.5, expressHeadwayMin: 5, marginSec: 15 });
  assert.equal(b.summary.crossDay, true);
  const crossEv = b.events.find((e) => e.expressSec < 86400 && e.localDepSec >= 86400);
  assert.ok(crossEv, '应存在快车时刻在零点前、慢车发车在次日的行');
  assert.equal(AT.formatClock(crossEv.expressSec), '23:59:40');
  assert.equal(AT.formatClock(crossEv.localDepSec), '次日 00:00:00');
  assert.ok(b.summary.lastEventSec >= crossEv.localDepSec);
  assert.equal(AT.formatClock(b.summary.lastEventSec), '次日 00:03:45');
});

test('ATS format 函数', () => {
  assert.equal(AT.formatClock(86490), '次日 00:01:30');
  assert.equal(AT.formatShort(360 * 60), '06:00');
  assert.equal(AT.formatSeconds(15), '15 秒');
  assert.equal(AT.formatSeconds(15.46), '15.5 秒');
  assert.equal(AT.formatHeadway(4.8), '4.8 分钟');
  assert.equal(AT.formatHeadway(null), '—');
  assert.equal(AT.formatDuration(75), '1 分 15 秒');
});

test('导出核心：CSV 转义 / BOM / 时间戳 / 文件名安全化', () => {
  assert.equal(EX.csvCell('普通'), '普通');
  assert.equal(EX.csvCell('a,b'), '"a,b"');
  assert.equal(EX.csvCell('he said "hi"'), '"he said ""hi"""');
  assert.equal(EX.csvCell('line1\nline2'), '"line1\nline2"');
  assert.equal(EX.csvCell(null), '');
  const csv = EX.toCsv([['车次', '站名'], ['U001', '桥接,西'], ['D001', '带"引号"']]);
  assert.equal(csv.charCodeAt(0), 0xFEFF);
  assert.equal(csv, '\ufeff车次,站名\r\nU001,"桥接,西"\r\nD001,"带""引号"""\r\n');
  assert.equal(EX.toCsv([]), '\ufeff');
  assert.equal(EX.toCsv(null), '\ufeff');
  const d = new Date(2026, 11, 20, 9, 5, 0);
  assert.equal(EX.stamp(d), '20261220-0905');
  assert.equal(EX.safeName('railops-运行图/1 号线:测试'), 'railops-运行图_1_号线_测试');
  assert.equal(EX.safeName(''), 'railops');
  assert.equal(EX.fileName('railops-时刻表-测试线', 'csv', d), 'railops-时刻表-测试线-20261220-0905.csv');
});

function platState() {
  return {
    present: true,
    stations: [
      { id: 's1', name: '西', lines: ['l1'], lineNames: ['1 号线'], type: 'underground', typeName: '地下', size: 'M', sizeName: '中型', pl: 'M', carsMax: 6, pf: 'island', pfName: '岛式', levels: ['underground'], levelsText: '地下', levelByLine: [], shared: false, sharedNames: [], sharedLines: [], capG: 35000, capX: 35000, tod: 0, todName: '未开发' },
      { id: 's2', name: '中', lines: ['l1', 'l2'], lineNames: ['1 号线', '2 号线'], type: 'underground', typeName: '地下', size: 'L', sizeName: '大型', pl: 'L', carsMax: 8, pf: 'spanish', pfName: '一岛两侧', levels: ['underground', 'elevated'], levelsText: '地下 + 高架', levelByLine: [{ line: '2 号线', type: 'elevated', typeName: '高架' }], shared: true, sharedNames: ['1 号线', '2 号线'], sharedLines: ['l1', 'l2'], capG: 70000, capX: 84000, tod: 2, todName: '站内商业街' },
      { id: 's3', name: '东', lines: ['l2'], lineNames: ['2 号线'], type: 'elevated', typeName: '高架', size: 'XL', sizeName: '超大型', pl: 'S', carsMax: 4, pf: 'side', pfName: '侧式', levels: ['elevated'], levelsText: '高架', levelByLine: [], shared: false, sharedNames: [], sharedLines: [], capG: 140000, capX: 140000, tod: 0, todName: '未开发' }
    ],
    lines: [
      { id: 'l2', num: 2, name: '2 号线', color: '#c2711a', stationCount: 2, carsLimit: 4, assigned: 5, blocked: 1 },
      { id: 'l1', num: 1, name: '1 号线', color: '#2f6fa8', stationCount: 2, carsLimit: 6, assigned: 4, blocked: 0 }
    ]
  };
}

test('站台/配线核心：规范化、线路排序、汇总、筛选与排序', () => {
  const b = PL.buildPlatformBoard(platState());
  assert.equal(b.present, true);
  assert.deepEqual(b.lines.map((l) => l.id), ['l1', 'l2']);
  assert.deepEqual(b.stations.map((s) => s.id), ['s1', 's2', 's3']);
  assert.equal(b.summary.total, 3);
  assert.equal(b.summary.served, 3);
  assert.equal(b.summary.xfer, 1);
  assert.equal(b.summary.shared, 1);
  assert.equal(b.summary.blocked, 1);
  assert.equal(b.summary.assigned, 9);
  assert.deepEqual(b.summary.pl, { S: 1, M: 1, L: 1 });
  assert.deepEqual(b.summary.pf, { island: 1, side: 1, spanish: 1 });
  assert.deepEqual(b.summary.size, { S: 0, M: 1, L: 1, XL: 1 });
  const mid = b.stations.find((s) => s.id === 's2');
  assert.equal(mid.isXfer, true);
  assert.equal(mid.shared, true);
  assert.deepEqual(mid.sharedNames, ['1 号线', '2 号线']);
  assert.equal(mid.capGText, '70,000 人次/时');
  assert.equal(mid.capXText, '84,000 人次/时');
  assert.equal(mid.levelByLine[0].typeName, '高架');
  assert.equal(PL.filterStations(b.stations, { line: 'l2' }).map((s) => s.id).join(','), 's2,s3');
  assert.equal(PL.filterStations(b.stations, { pl: 'L', pf: 'spanish' }).map((s) => s.id).join(','), 's2');
  assert.equal(PL.filterStations(b.stations, { size: 'M' }).map((s) => s.id).join(','), 's1');
  assert.equal(PL.filterStations(b.stations, {}).length, 3);
  assert.deepEqual(PL.sortStations(b.stations, 'carsDesc', b.lines).map((s) => s.id), ['s2', 's1', 's3']);
  assert.deepEqual(PL.sortStations(b.stations, 'sizeDesc', b.lines).map((s) => s.id), ['s3', 's2', 's1']);
  assert.deepEqual(PL.sortStations(b.stations, 'capDesc', b.lines).map((s) => s.id), ['s3', 's2', 's1']);
  const empty = PL.buildPlatformBoard(null);
  assert.equal(empty.present, false);
  assert.equal(empty.summary.total, 0);
  const d = PL.normalizeStation({ name: 'X', pl: 'XL', pf: 'weird', size: 'H' });
  assert.equal(d.pl, 'M');
  assert.equal(d.pf, 'island');
  assert.equal(d.size, 'M');
  assert.equal(d.carsMax, 0);
});

function finState() {
  return {
    present: true, free: false, mode: 'normal', funds: 1234.6, capex: 500,
    fare: { flat: 3, mode: 'flat' }, sat: 72, ledgerCount: 3,
    ledger: [
      { y: 2026, m: 1, start: 600, end: 610, fare: 100, grant: 50, commerce: 10, reward: 5, ppp: 2, fleetSale: 3, ops: 60, todCost: 4, build: 0, days: 31, closed: true },
      { y: 2026, m: 2, start: 610, end: 590, fare: 90, grant: 40, commerce: 8, reward: 0, ppp: 0, fleetSale: 0, ops: 70, todCost: 5, build: 20, days: 28, closed: true },
      { y: 2026, m: 3, start: 590, end: 600, fare: 120, grant: 40, commerce: 12, reward: 1, ppp: 1, fleetSale: 0, ops: 65, todCost: 4, build: 0, days: 31, closed: true }
    ],
    cur: { y: 2026, m: 4, start: 600, end: 606, fare: 30, grant: 0, commerce: 3, reward: 0, ppp: 0, fleetSale: 0, ops: 15, todCost: 1, build: 0, days: 10, closed: false }
  };
}

test('收支核心：月账口径（收入 / 运营成本 / 经营净额）、汇总与构成', () => {
  const r1 = FIN.normalizeMonth(finState().ledger[0]);
  assert.equal(r1.label, '2026-01');
  assert.equal(r1.other, 10);
  assert.equal(r1.income, 170);
  assert.equal(r1.opsCost, 64);
  assert.equal(r1.net, 106);
  const b = FIN.buildFinanceBoard(finState());
  assert.equal(b.present, true);
  assert.equal(b.free, false);
  assert.equal(b.rows.length, 3);
  assert.equal(b.fareFlat, 3);
  assert.equal(b.fareModeText, '一票制');
  assert.equal(b.curActive, true);
  assert.equal(b.cur.label, '2026-04');
  assert.equal(b.cur.net, 17);
  assert.equal(b.summary.monthsCount, 3);
  assert.equal(b.summary.sum12.fare, 310);
  assert.equal(b.summary.sum12.opsCost, 208);
  assert.equal(b.summary.sum12.net, 274);
  assert.equal(b.summary.sum12.build, 20);
  const comp = b.composition;
  assert.equal(comp.total.income, 482);
  const farePart = comp.income.find((p) => p.key === 'fare');
  assert.equal(farePart.value, 310);
  close(farePart.pct, 310 / 482 * 100);
  assert.equal(comp.cost.find((p) => p.key === 'ops').value, 195);
  assert.equal(comp.cost.find((p) => p.key === 'todCost').value, 13);
  const many = Array.from({ length: 15 }, (_, i) => ({ label: i }));
  assert.equal(FIN.sliceMonths(many, '12').length, 12);
  assert.equal(FIN.sliceMonths(many, '12')[0].label, 3);
  assert.equal(FIN.sliceMonths(many, 'all').length, 15);
  const free = FIN.buildFinanceBoard({ present: true, free: true });
  assert.equal(free.free, true);
  assert.equal(free.present, true);
  assert.equal(FIN.buildFinanceBoard(null).present, false);
  const noCur = finState();
  noCur.cur = { y: 2026, m: 4, start: 600, end: 600, fare: 0, ops: 0, todCost: 0, days: 0 };
  assert.equal(FIN.buildFinanceBoard(noCur).curActive, false);
  assert.equal(FIN.buildFinanceBoard(noCur).cur, null);
});

test('收支格式化函数', () => {
  assert.equal(FIN.formatMoney(2600), '2,600 万元');
  assert.equal(FIN.formatMoney(12345), '1.23 亿元');
  assert.equal(FIN.formatMoney(10000), '1 亿元');
  assert.equal(FIN.formatMoney(0), '0 万元');
  assert.equal(FIN.formatMoney(-1500), '-1,500 万元');
  assert.equal(FIN.formatSignedMoney(274), '+274 万元');
  assert.equal(FIN.formatSignedMoney(-20), '-20 万元');
  assert.equal(FIN.formatSignedMoney(0), '0 万元');
  assert.equal(FIN.formatCompact(1234.6), '1,235');
  assert.equal(FIN.formatCompact(-1500), '-1,500');
  assert.equal(FIN.formatPercent(64.3), '64.3%');
  assert.equal(FIN.formatPercent(50), '50%');
});

test('实时列车核心：满载分档、状态文案与时长格式化', () => {
  assert.equal(LV.loadLevel(0), 'good');
  assert.equal(LV.loadLevel(0.499), 'good');
  assert.equal(LV.loadLevel(0.5), 'fair');
  assert.equal(LV.loadLevel(0.799), 'fair');
  assert.equal(LV.loadLevel(0.8), 'crowded');
  assert.equal(LV.loadLevel(1), 'crowded');
  assert.equal(LV.loadLevel(1.001), 'over');
  assert.equal(LV.loadLevel(1.6), 'over');
  assert.equal(LV.loadText('over'), '超员');
  assert.equal(LV.stateText('run'), '区间运行');
  assert.equal(LV.stateText('dwell'), '停靠站台');
  assert.equal(LV.stateText('hold'), '等候发车');
  assert.equal(LV.formatLoad(0.734), '73%');
  assert.equal(LV.formatSpeed(42.4), '42 km/h');
  assert.equal(LV.formatInt(12345), '12,345');
  assert.equal(LV.formatDuration(45), '45 秒');
  assert.equal(LV.formatDuration(60), '1 分');
  assert.equal(LV.formatDuration(200), '3 分 20 秒');
  assert.equal(LV.formatDuration(3600), '1 时 00 分');
  assert.equal(LV.formatDuration(3900), '1 时 05 分');
  assert.equal(LV.formatHeadway(0), '—');
  assert.equal(LV.formatHeadway(150), '2 分 30 秒');
});

function liveFixture() {
  return {
    present: true, paused: false, vt: 5000,
    trains: [
      { id: 11, code: '#11', lineId: 'l1', lineNum: 1, lineName: '1 号线', routeIdx: 0, routeLabel: '1 号线', dir: 'up', dirText: '上行', state: 'run', pax: 120, cap: 300, load: 0.4, speedKmh: 40, modelShort: 'A 型', cars: 4 },
      { id: 12, code: '#12', lineId: 'l1', lineNum: 1, lineName: '1 号线', routeIdx: 0, routeLabel: '1 号线', dir: 'down', dirText: '下行', state: 'dwell', pax: 270, cap: 300, load: 0.9, speedKmh: 0, modelShort: 'A 型', cars: 4 },
      { id: 13, code: '#13', lineId: 'l1', lineNum: 1, lineName: '1 号线', routeIdx: 1, routeLabel: '快车', dir: 'down', dirText: '下行', state: 'hold', pax: 0, cap: 300, load: 0, speedKmh: 0, modelShort: 'B 型', cars: 6 },
      { id: 20, code: '#20', lineId: 'l2', lineNum: 2, lineName: '2 号线', routeIdx: 0, routeLabel: '2 号线', dir: 'up', dirText: '上行', state: 'run', pax: 360, cap: 300, load: 1.2, speedKmh: 60, modelShort: 'A 型', cars: 4 }
    ],
    groups: [
      { key: 'g1', lineId: 'l1', lineNum: 1, lineName: '1 号线', routeIdx: 0, label: '1 号线', loop: false, dir: 0, dirName: '双向', online: 2, need: 3, headwaySec: 150, cycleSec: 900, lastDepAgeSec: 30 },
      { key: 'g2', lineId: 'l1', lineNum: 1, lineName: '1 号线', routeIdx: 1, label: '快车', loop: false, dir: 0, dirName: '双向', online: 1, need: 1, headwaySec: 600, cycleSec: 1200, lastDepAgeSec: 400 },
      { key: 'g3', lineId: 'l2', lineNum: 2, lineName: '2 号线', routeIdx: 0, label: '2 号线', loop: true, dir: 0, dirName: '顺行', online: 1, need: 0, headwaySec: 0, cycleSec: 600, lastDepAgeSec: null }
    ]
  };
}

test('实时列车核心：汇总（在线/需要、缺口/富余、状态、载客、满载、车型）', () => {
  const s = LV.summarize(liveFixture());
  assert.equal(s.online, 4);
  assert.equal(s.need, 4);
  assert.equal(s.gap, 1);
  assert.equal(s.surplus, 0); // 停运分组（need=0, 无间隔）不计入富余
  assert.equal(s.run, 2);
  assert.equal(s.dwell, 1);
  assert.equal(s.hold, 1);
  assert.equal(s.pax, 750);
  assert.equal(s.cap, 1200);
  close(s.avgLoad, 750 / 1200);
  close(s.maxLoad, 1.2);
  assert.equal(s.maxLoadCode, '#20');
  assert.equal(s.crowded, 2);
  assert.equal(s.over, 1);
  assert.equal(s.lines, 2);
  assert.equal(s.groups, 3);
  assert.deepEqual(s.models.sort(), ['A 型', 'B 型']);
  assert.equal(s.paused, false);
  close(s.avgSpeed, 50);
  const empty = LV.summarize({ trains: [], groups: [] });
  assert.equal(empty.online, 0);
  assert.equal(empty.need, 0);
  assert.equal(empty.avgLoad, 0);
  assert.equal(empty.maxLoad, 0);
  assert.equal(empty.avgSpeed, 0);
  const paused = LV.summarize({ paused: true, trains: [], groups: [] });
  assert.equal(paused.paused, true);
});

test('实时列车核心：交路分组差距（缺/余/匹配）', () => {
  const fx = liveFixture();
  const g1 = LV.groupGap(fx.groups[0]);
  assert.equal(g1.kind, 'gap');
  assert.equal(g1.diff, 1);
  assert.equal(g1.text, '缺 1 列');
  const g2 = LV.groupGap(fx.groups[1]);
  assert.equal(g2.kind, 'ok');
  assert.equal(g2.text, '匹配');
  const g3 = LV.groupGap(fx.groups[2]);
  assert.equal(g3.kind, 'stopped');
  assert.equal(g3.text, '收车中');
  assert.equal(LV.groupGap({ online: 0, need: 0, headwaySec: 0 }).text, '停运');
  const gs = LV.groupGap({ online: 2, need: 1, headwaySec: 300 });
  assert.equal(gs.kind, 'surplus');
  assert.equal(gs.text, '余 1 列');
});

test('实时列车核心：筛选（线路/状态/满载）与排序', () => {
  const fx = liveFixture();
  assert.equal(LV.filterTrains(fx.trains, {}).length, 4);
  assert.equal(LV.filterTrains(fx.trains, { line: 'l1' }).length, 3);
  assert.equal(LV.filterTrains(fx.trains, { state: 'run' }).length, 2);
  assert.equal(LV.filterTrains(fx.trains, { state: 'hold' }).length, 1);
  assert.equal(LV.filterTrains(fx.trains, { load: 'over' }).length, 1);
  assert.equal(LV.filterTrains(fx.trains, { load: 'crowded' }).length, 1); // 0.9 拥挤（超员另有 1.2）
  assert.equal(LV.filterTrains(fx.trains, { load: 'good' }).length, 2); // #11 40% 与 #13 0%
  assert.equal(LV.filterTrains(fx.trains, { line: 'l2', state: 'run', load: 'over' }).length, 1);
  assert.equal(LV.filterTrains(fx.trains, { line: 'nope' }).length, 0);
  assert.deepEqual(LV.filterTrains(fx.trains, { state: 'bad', load: 'bad', line: 'l1' }).length, 3);
  assert.deepEqual(LV.sortTrains(fx.trains, 'loadDesc').map((t) => t.code), ['#20', '#12', '#11', '#13']);
  assert.deepEqual(LV.sortTrains(fx.trains, 'loadAsc').map((t) => t.code), ['#13', '#11', '#12', '#20']);
  assert.deepEqual(LV.sortTrains(fx.trains, 'speedDesc').map((t) => t.code), ['#20', '#11', '#12', '#13']);
  assert.deepEqual(LV.sortTrains(fx.trains, 'code').map((t) => t.code), ['#11', '#12', '#13', '#20']);
  assert.deepEqual(LV.sortTrains(fx.trains, 'line').map((t) => t.code), ['#11', '#12', '#13', '#20']);
  const lines = LV.collectLines(fx.trains);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].id, 'l1');
  assert.equal(lines[0].count, 3);
  assert.equal(lines[1].count, 1);
});


// ================= 时刻模板 / 客流断面 / ATS 待避线（第七批） =================

const templateOpsFixture = () => ({
  present: true,
  lines: [
    {
      id: 'l1', num: 1, name: '1 号线', color: '#2f6fa8', mode: 'manual', hasOps: true,
      routes: [
        {
          id: 's5', name: '1 号线', svc: '', skipped: 0, stops: 5, dir: 0, loop: false, cycleMin: 17, avail: 5, peakNeed: 4, short: 0, maxCars: 6,
          n: [4, 2, 3, 1],
          per: [
            { f: 8, run: 3, needN: 4, capH: 9600, load: 7000, lf: 0.73 },
            { f: 4, run: 2, needN: 2, capH: 4800, load: 2000, lf: 0.42 },
            { f: 6, run: 3, needN: 3, capH: 7200, load: 5000, lf: 0.69 },
            { f: 0, run: 0, needN: 0, capH: 0, load: 0, lf: 0 }
          ]
        },
        {
          id: 'v1', name: '1 号线 大站快车', svc: 'v1', skipped: 2, stops: 3, dir: 0, loop: false, cycleMin: 19, avail: 2, peakNeed: 2, short: 0, maxCars: 6,
          n: [2, null, 1, null],
          per: [
            { f: 6, run: 2, needN: 2, capH: 7200, load: 5000, lf: 0.69 },
            { f: 3, run: 1, needN: 1, capH: 3600, load: 1000, lf: 0.28 },
            { f: 4, run: 2, needN: 2, capH: 4800, load: 3000, lf: 0.63 },
            { f: 0, run: 0, needN: 0, capH: 0, load: 0, lf: 0 }
          ]
        }
      ]
    },
    {
      id: 'l2', num: 2, name: '2 号线', color: '#c2711a', mode: 'auto', hasOps: false,
      routes: [
        {
          id: 'x9', name: '2 号线', svc: '', skipped: 0, stops: 4, dir: 0, loop: false, cycleMin: 14, avail: 3, peakNeed: 3, short: 0, maxCars: 6,
          n: null,
          per: [
            { f: 12, run: 3, needN: 3, capH: 14400, load: 9000, lf: 0.63 },
            { f: 6, run: 2, needN: 2, capH: 7200, load: 3000, lf: 0.42 },
            { f: 10, run: 3, needN: 3, capH: 12000, load: 8000, lf: 0.67 },
            { f: 0, run: 0, needN: 0, capH: 0, load: 0, lf: 0 }
          ]
        }
      ]
    }
  ]
});

test('时刻模板核心：智能 / 手动模式与四时段投入（手动模板优先、缺省回退宿主）', () => {
  const b = TPL.buildTemplateBoard(templateOpsFixture(), { periodIdx: 0 });
  assert.equal(b.present, true);
  assert.equal(b.periodLabel, '早高峰');
  assert.equal(b.lines.length, 2);
  assert.equal(b.summary.lineCount, 2);
  assert.equal(b.summary.manualCount, 1);
  assert.equal(b.summary.autoCount, 1);
  assert.equal(b.summary.routeCount, 3);
  const l1 = b.lines[0];
  assert.equal(l1.mode, 'manual');
  assert.equal(l1.modeText, '手动时刻');
  assert.equal(l1.planned, 6); // 4 + 2（手动 n）
  assert.equal(l1.need, 6); // 4 + 2 needN
  assert.equal(l1.delta, 0);
  assert.deepEqual(l1.trainsByPeriod, [6, 3, 4, 1]);
  assert.equal(l1.routes[0].current.source, 'manual');
  assert.equal(l1.routes[0].current.seats, 1200); // 9600 / 8
  close(l1.routes[0].current.intervalMin, 7.5);
  // 手动模板第二时段为 null → 回退宿主实际开行 run
  assert.equal(l1.routes[1].rows[1].source, 'host');
  assert.equal(l1.routes[1].rows[1].planned, 1);
  assert.equal(l1.routes[1].rows[1].manualN, null);
  const l2 = b.lines[1];
  assert.equal(l2.mode, 'auto');
  assert.equal(l2.modeText, '智能调度');
  assert.equal(l2.planned, 3); // 自动：取宿主 run
  assert.equal(l2.routes[0].current.seats, 1200); // 14400 / 12
  close(l2.routes[0].current.intervalMin, 5);
  assert.equal(b.summary.plannedTotal, 9);
  assert.equal(b.summary.needTotal, 9);
  assert.equal(b.summary.shortTotal, 0);
  assert.equal(b.summary.capHTotal, 9600 + 7200 + 14400);
  assert.equal(TPL.filterLines(b.lines, 'all').length, 2);
  assert.equal(TPL.filterLines(b.lines, 'l2').length, 1);
  assert.equal(TPL.filterLines(b.lines, 'none').length, 0);
});

test('时刻模板核心：缺频率 / 空数据 / 格式化', () => {
  const ops = { present: true, lines: [{ id: 'l3', num: 3, name: '3 号线', mode: 'manual', routes: [{ id: 'a', name: '3 号线', n: [2, null, null, null], per: [null, null, null, null] }] }] };
  const b = TPL.buildTemplateBoard(ops, { periodIdx: 0 });
  assert.equal(b.present, true);
  assert.equal(b.summary.routesMissingPer, 1);
  assert.equal(b.lines[0].routes[0].current.planned, 2);
  assert.equal(b.lines[0].routes[0].current.needN, null);
  assert.equal(b.lines[0].routes[0].current.seats, 0);
  const empty = TPL.buildTemplateBoard({ present: false }, {});
  assert.equal(empty.present, false);
  assert.equal(empty.lines.length, 0);
  assert.equal(TPL.formatHeadwayMin(7.5), '7.5 分');
  assert.equal(TPL.formatHeadwayMin(null), '—');
  assert.equal(TPL.formatFreq(8), '8 列/时');
  assert.equal(TPL.formatFreq(8.6), '8.6 列/时');
  assert.equal(TPL.formatFreq(0), '—');
  assert.equal(TPL.formatInt(12345), '12,345');
  assert.equal(TPL.modeText('manual'), '手动时刻');
  assert.equal(TPL.periodLabel(99), '夜间');
  assert.equal(TPL.templateRow({ per: [{ f: 10, run: 2, needN: 3, capH: 10000 }], n: null }, 'manual', 0).source, 'host');
});

const trafficFixture = () => ({
  present: true, ready: true, stale: false, dayType: 'wd',
  daily: { trips: 500000, metro: 200000, metroShare: 0.4, carKm: 12000 },
  sections: [{
    lineId: 'l1', lineName: '1 号线', lineNum: 1, routeLabel: '1 号线', stationCount: 3, trainCap: 1200,
    dirs: [
      {
        key: 'up', text: '上行', names: ['西', '北', '东'],
        segments: [
          [{ from: '西', to: '北', load: 6000, freq: 6, capH: 7200, lf: 0.833 }, { from: '北', to: '东', load: 9000, freq: 6, capH: 7200, lf: 1.25 }],
          [{ from: '西', to: '北', load: 3000, freq: 4, capH: 4800, lf: 0.625 }, { from: '北', to: '东', load: 4000, freq: 4, capH: 4800, lf: 0.833 }],
          [{ from: '西', to: '北', load: 2400, freq: 2, capH: 2400, lf: 1 }, { from: '北', to: '东', load: 1000, freq: 2, capH: 2400, lf: 0.417 }],
          [{ from: '西', to: '北', load: 0, freq: 0, capH: 0, lf: 0 }, { from: '北', to: '东', load: 0, freq: 0, capH: 0, lf: 0 }]
        ]
      },
      { key: 'down', text: '下行', names: ['东', '北', '西'], segments: [[{ from: '东', to: '北', load: 4000, freq: 6, capH: 7200, lf: 0.556 }], [], [], []] }
    ]
  }],
  stations: [
    { name: '西', lineNames: ['1 号线'], dailyIn: 600, dailyOut: 400, dailyXfer: 0, dailyTotal: 1000, peak: 300, gate: { peak: 150, cap: 300, r: 0.5 }, xfer: { peak: 0, cap: 100, r: 0 }, plat: { peak: 200, cap: 1000, r: 0.2 }, ratio: 0.5, worst: 'gate' },
    { name: '中', lineNames: ['1 号线', '2 号线'], dailyIn: 2000, dailyOut: 1500, dailyXfer: 1500, dailyTotal: 5000, peak: 900, gate: { peak: 400, cap: 800, r: 0.5 }, xfer: { peak: 300, cap: 600, r: 0.5 }, plat: { peak: 1100, cap: 1000, r: 1.1 }, ratio: 1.1, worst: 'plat' }
  ],
  stationCount: 2,
  odAvailable: true, odTotal: 1000, odPairCount: 2,
  od: [
    { from: '北', to: '东', trips: 400, share: 0.4 },
    { from: '西', to: '东', trips: 600, share: 0.6 },
    { from: '甲', to: '乙', trips: 0, share: 0 }
  ]
});

test('客流 / 断面核心：摘要、峰值与站厅瓶颈统计', () => {
  const s = TR.summarizeTraffic(trafficFixture());
  assert.equal(s.present, true);
  assert.equal(s.ready, true);
  assert.equal(s.dayTypeText, '工作日');
  assert.equal(s.metroShare, 0.4);
  assert.equal(s.lineCount, 1);
  assert.equal(s.stationCount, 2);
  assert.equal(s.odPairCount, 2);
  assert.equal(s.overStations, 1);
  assert.equal(s.maxStation.name, '中');
  close(s.maxStation.ratio, 1.1);
  assert.equal(s.peakLf.lineName, '1 号线');
  close(s.peakLf.lf, 1.25);
  assert.equal(s.peakLf.periodLabel, '早高峰');
  assert.equal(s.peakLf.dirText, '上行');
  const empty = TR.summarizeTraffic({ present: false });
  assert.equal(empty.present, false);
  assert.equal(empty.peakLf, null);
  assert.equal(empty.overStations, 0);
});

test('客流 / 断面核心：区间读取、满载分档与格式化', () => {
  const fx = trafficFixture();
  const sec = TR.getSection(fx.sections, 'l1');
  assert.equal(sec.lineName, '1 号线');
  assert.equal(TR.getSection(fx.sections, 'nope').lineId, 'l1');
  assert.equal(TR.getSection([], 'l1'), null);
  const dir = TR.getDir(sec, 'down');
  assert.equal(dir.text, '下行');
  assert.equal(TR.getDir(sec, 'bad').key, 'up');
  const segs = TR.getSegments(dir, 0);
  assert.equal(segs.length, 1);
  const peak = TR.segmentPeak(TR.getSegments(TR.getDir(sec, 'up'), 0));
  assert.equal(peak.from, '北');
  close(peak.lf, 1.25);
  assert.equal(TR.levelOf(0.59), 'low');
  assert.equal(TR.levelOf(0.6), 'mid');
  assert.equal(TR.levelOf(0.849), 'mid');
  assert.equal(TR.levelOf(0.85), 'high');
  assert.equal(TR.levelOf(0.999), 'high');
  assert.equal(TR.levelOf(1), 'over');
  assert.equal(TR.levelText('high'), '拥挤');
  assert.equal(TR.levelText('over'), '超载');
  assert.equal(TR.segmentBadge({ lf: 1.25 }).level, 'over');
  assert.equal(TR.segmentBadge({ lf: 1.25 }).lfText, '125%');
  assert.equal(TR.formatLf(0.75), '75%');
  assert.equal(TR.formatLf(9), '无运力');
  assert.equal(TR.formatPct(0.4), '40%');
  assert.equal(TR.formatPct(0.425, 1), '42.5%');
  assert.equal(TR.formatTrips(12000), '1.2 万');
  assert.equal(TR.formatTrips(1234), '1,234');
  assert.equal(TR.formatInt(12345), '12,345');
  assert.equal(TR.formatFreq(8.6), '8.6 列/时');
  assert.equal(TR.formatHeadwayFromFreq(8.6), '7 分');
  assert.equal(TR.worstText('xfer'), '换乘通道');
  assert.equal(TR.worstText('plat'), '站台');
  assert.equal(TR.worstText('gate'), '进出站闸机');
  assert.equal(TR.dayTypeText('we'), '周末');
});

test('客流 / 断面核心：站点筛选排序与 OD 流向榜', () => {
  const fx = trafficFixture();
  assert.equal(TR.filterStations(fx.stations, { onlyOver: true }).length, 1);
  assert.equal(TR.filterStations(fx.stations, { onlyOver: true })[0].name, '中');
  assert.equal(TR.filterStations(fx.stations, { onlyOver: false, sort: 'total' })[0].name, '中');
  assert.equal(TR.filterStations(fx.stations, { onlyOver: false, sort: 'name' }).length, 2);
  assert.equal(TR.filterStations(fx.stations, { onlyOver: false, sort: 'name' })[0].name, '西'); // zh-CN 拼音 xi < zhong
  const peakSort = TR.sortStations([fx.stations[0], fx.stations[1]], 'peak');
  assert.equal(peakSort[0].name, '中');
  assert.equal(TR.stationLevel(1.1), 'over');
  assert.equal(TR.stationLevel(0.5), 'low');
  const top = TR.topOdFlows(fx.od, 5);
  assert.equal(top.length, 2);
  assert.equal(top[0].from, '西');
  assert.equal(top[0].trips, 600);
  assert.equal(TR.topOdFlows(fx.od, 1).length, 1);
  assert.equal(TR.topOdFlows([], 5).length, 0);
});

test('ATS 待避线模式：normalizeOptions / 默认值与可用方向限制', () => {
  assert.equal(AT.normalizeOptions({}).holdMode, 'both');
  assert.equal(AT.normalizeOptions({ holdMode: 'weird' }).holdMode, 'both');
  assert.equal(AT.normalizeOptions({ holdMode: 'separate' }).holdMode, 'separate');
  assert.equal(AT.normalizeHoldMode('none'), 'none');
  assert.equal(AT.holdModeLabel('both'), '双向共用');
  assert.equal(AT.holdModeLabel('up'), '仅上行');
  const base = { periodIdx: 0, startMin: 360, endMin: 390, localHeadwayMin: 1.5, expressHeadwayMin: 6, marginSec: 15 };

  const both = AT.buildAtsBoard(atsState(), 'l1', 0, 1, Object.assign({}, base, { holdMode: 'both' }));
  assert.equal(both.ok, true);
  assert.equal(both.summary.holdMode, 'both');
  assert.equal(both.summary.holdModeLabel, '双向共用');
  assert.equal(both.candidates.length, 2);
  assert.equal(both.summary.waitEventCount, 5);
  assert.equal(both.summary.crossConflictCount, 0);
  assert.equal(both.crossConflicts.length, 0);
  assert.equal(both.holdModes.length, 5);

  const sep = AT.buildAtsBoard(atsState(), 'l1', 0, 1, Object.assign({}, base, { holdMode: 'separate' }));
  assert.equal(sep.candidates.length, 2);
  assert.equal(sep.summary.waitEventCount, 5);
  assert.equal(sep.summary.crossConflictCount, 0);

  const none = AT.buildAtsBoard(atsState(), 'l1', 0, 1, Object.assign({}, base, { holdMode: 'none' }));
  assert.equal(none.candidates.length, 0);
  assert.equal(none.summary.waitEventCount, 0);
  assert.equal(none.summary.passEventCount, 0);
  assert.equal(none.summary.conflictCount, 5);
  assert.equal(none.summary.holdBlockedReason, '未配置待避线');
  assert.ok(none.conflicts[0].reason.includes('未配置待避线'));
  assert.ok(none.summary.warnings.some((w) => w.includes('无待避线')));

  const upMode = AT.buildAtsBoard(atsState(), 'l1', 0, 1, Object.assign({}, base, { direction: 'up', holdMode: 'up' }));
  assert.equal(upMode.candidates.length, 2);
  assert.equal(upMode.summary.waitEventCount, 5);

  const downBlocked = AT.buildAtsBoard(atsState(), 'l1', 0, 1, Object.assign({}, base, { direction: 'down', holdMode: 'up' }));
  assert.equal(downBlocked.candidates.length, 0);
  assert.equal(downBlocked.summary.waitEventCount, 0);
  assert.ok(downBlocked.summary.conflictCount > 0);
  assert.ok(downBlocked.conflicts[0].reason.includes('仅上行'));
  assert.equal(downBlocked.summary.holdBlockedReason, '待避线仅上行，下行不可待避');

  const upBlocked = AT.buildAtsBoard(atsState(), 'l1', 0, 1, Object.assign({}, base, { direction: 'up', holdMode: 'down' }));
  assert.equal(upBlocked.candidates.length, 0);
  assert.equal(upBlocked.summary.holdBlockedReason, '待避线仅下行，上行不可待避');
  assert.ok(upBlocked.conflicts.every((c) => c.reason.includes('仅下行')));

  const downBoth = AT.buildAtsBoard(atsState(), 'l1', 0, 1, Object.assign({}, base, { direction: 'down', holdMode: 'both' }));
  assert.equal(downBoth.candidates.length, 2);
  assert.equal(downBoth.summary.waitEventCount, 5);
});

console.log(`\n${passed} RailOps tests passed`);
