/*
 * RailOps · 时刻模板只读核心（UMD）
 * 无 DOM、无宿主依赖：运行图页「时刻模板」子标签与 Node 单测共用。
 *
 * 口径（只读整理，不改写宿主）：
 * - 数据来自宿主状态快照 state.ops：g.fleet.ops[线路] 的智能 / 手动模式与各交路四时段投入列车数 n（手动模板），
 *   以及 CM.Fleet.lineInfo 的每时段实际频率 f、开行列车 run、需要列车 needN、单列运能 capH（= 频率 × 单列定员）。
 * - 智能调度（auto）：投入列车数取宿主实际开行 run；手动时刻（manual）：优先取 ops.n[交路][时段]，未设置时回退 run。
 * - 单列定员 = capH ÷ f（人/列）；高峰运能 = capH（人/时）。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.RailOpsTemplate = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var PERIODS = [
    { id: 'am', label: '早高峰', idx: 0 },
    { id: 'off', label: '平峰', idx: 1 },
    { id: 'pm', label: '晚高峰', idx: 2 },
    { id: 'night', label: '夜间', idx: 3 }
  ];

  function num(v, dflt) { var n = Number(v); return isFinite(n) ? n : dflt; }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  function modeText(mode) { return mode === 'manual' ? '手动时刻' : '智能调度'; }
  function periodLabel(periodIdx) {
    var p = PERIODS[Math.round(clamp(num(periodIdx, 0), 0, PERIODS.length - 1))];
    return p ? p.label : PERIODS[0].label;
  }
  function formatInt(n) {
    return String(Math.round(num(n, 0))).replace(/\B(?=(?:\d{3})+(?!\d))/g, ',');
  }
  function formatHeadwayMin(min) {
    if (min == null || !isFinite(min)) return '—';
    var r = Math.round(min * 10) / 10;
    return (r === Math.round(r) ? String(Math.round(r)) : r.toFixed(1)) + ' 分';
  }
  function formatFreq(f) {
    var v = Math.round(num(f, 0) * 100) / 100;
    if (!(v > 0)) return '—';
    return (v === Math.round(v) ? String(Math.round(v)) : v.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')) + ' 列/时';
  }
  function intervalMinFromFreq(f) {
    var v = num(f, 0);
    return v > 0 ? 60 / v : null;
  }

  function routePer(route, p) {
    if (!route || !Array.isArray(route.per)) return null;
    return route.per[p] || null;
  }
  function routeManualN(route, p) {
    if (!route || !Array.isArray(route.n)) return null;
    var v = route.n[p];
    return v == null || !isFinite(Number(v)) ? null : Math.max(0, Math.round(Number(v)));
  }
  function routeSeats(route, p) {
    var pp = routePer(route, p);
    if (!pp) return 0;
    if (pp.f > 0 && pp.capH > 0) return Math.round(pp.capH / pp.f);
    return 0;
  }

  /** 单个交路在某时段的模板 / 运行对照行。 */
  function templateRow(route, mode, p) {
    var pp = routePer(route, p);
    var manualN = routeManualN(route, p);
    var run = pp ? Math.max(0, Math.round(num(pp.run, 0))) : null;
    var planned, source;
    if (mode === 'manual' && manualN != null) { planned = manualN; source = 'manual'; }
    else { planned = run; source = 'host'; }
    return {
      periodIdx: p,
      planned: planned,
      source: source,
      manualN: manualN,
      run: run,
      needN: pp ? Math.max(0, Math.round(num(pp.needN, 0))) : null,
      f: pp ? num(pp.f, 0) : 0,
      intervalMin: pp ? intervalMinFromFreq(pp.f) : null,
      seats: routeSeats(route, p),
      capH: pp ? Math.round(num(pp.capH, 0)) : 0,
      load: pp ? Math.round(num(pp.load, 0)) : 0,
      lf: pp ? num(pp.lf, 0) : 0,
      deltaNeed: (planned != null && pp) ? planned - Math.max(0, Math.round(num(pp.needN, 0))) : null
    };
  }

  /** 构建时刻模板看板数据：逐线路逐交路四时段投入 / 需要 / 频率 / 间隔 / 运能。 */
  function buildTemplateBoard(ops, opts) {
    opts = opts || {};
    var periodIdx = Math.round(clamp(num(opts.periodIdx, 0), 0, PERIODS.length - 1));
    var out = {
      present: !!(ops && ops.present),
      presentFlag: !!(ops && ops.present),
      periodIdx: periodIdx,
      periodLabel: periodLabel(periodIdx),
      lines: [],
      summary: {
        periodIdx: periodIdx, periodLabel: periodLabel(periodIdx),
        lineCount: 0, manualCount: 0, autoCount: 0, routeCount: 0,
        plannedTotal: 0, needTotal: 0, shortTotal: 0, capHTotal: 0,
        routesMissingPer: 0
      }
    };
    if (!ops || !Array.isArray(ops.lines)) return out;
    out.present = true;
    var summary = out.summary;
    for (var i = 0; i < ops.lines.length; i++) {
      var line = ops.lines[i] || {};
      var mode = line.mode === 'manual' ? 'manual' : 'auto';
      var rawRoutes = Array.isArray(line.routes) ? line.routes : [];
      var routes = [];
      var trainsByPeriod = [0, 0, 0, 0], needByPeriod = [0, 0, 0, 0], capByPeriod = [0, 0, 0, 0];
      var missing = 0;
      for (var r = 0; r < rawRoutes.length; r++) {
        var rt = rawRoutes[r] || {};
        var rows = [];
        for (var p = 0; p < PERIODS.length; p++) {
          var row = templateRow(rt, mode, p);
          rows.push(row);
          if (row.planned != null) trainsByPeriod[p] += row.planned;
          if (row.needN != null) needByPeriod[p] += row.needN;
          capByPeriod[p] += row.capH;
          if ((mode === 'manual' && row.source === 'manual') || row.f > 0) { /* 有数据 */ } else if (mode === 'manual' && rt.n && rt.n[p] != null) { /* 手动 0 列 */ }
        }
        var cur = rows[periodIdx];
        if (!rt.per || !rt.per[periodIdx]) missing++;
        routes.push({
          id: rt.id || '', name: rt.name || rt.id || '', svc: rt.svc || '',
          skipped: num(rt.skipped, 0), stops: num(rt.stops, 0), dir: num(rt.dir, 0), loop: !!rt.loop,
          cycleMin: num(rt.cycleMin, 0), avail: num(rt.avail, 0), peakNeed: num(rt.peakNeed, 0),
          short: num(rt.short, 0), maxCars: num(rt.maxCars, 0),
          manualN: rt.n || null, per: rt.per || null, rows: rows,
          current: cur
        });
      }
      var totalPlanned = trainsByPeriod[periodIdx], totalNeed = needByPeriod[periodIdx];
      var lineOut = {
        id: line.id || '', num: num(line.num, 0), name: line.name || line.id || '未命名线路', color: line.color || '',
        mode: mode, modeText: modeText(mode), hasOps: !!line.hasOps,
        routeCount: routes.length, routes: routes,
        trainsByPeriod: trainsByPeriod, needByPeriod: needByPeriod, capByPeriod: capByPeriod,
        planned: totalPlanned, need: totalNeed, delta: totalPlanned - totalNeed,
        missingPer: missing
      };
      out.lines.push(lineOut);
      summary.lineCount++;
      if (mode === 'manual') summary.manualCount++; else summary.autoCount++;
      summary.routeCount += routes.length;
      summary.plannedTotal += totalPlanned;
      summary.needTotal += totalNeed;
      summary.capHTotal += capByPeriod[periodIdx];
      summary.routesMissingPer += missing;
    }
    summary.shortTotal = Math.max(0, summary.needTotal - summary.plannedTotal);
    return out;
  }

  /** 线路筛选（'all' 或 lineId）。 */
  function filterLines(lines, lineId) {
    var arr = Array.isArray(lines) ? lines : [];
    if (!lineId || lineId === 'all') return arr.slice();
    return arr.filter(function (l) { return l && l.id === lineId; });
  }

  return {
    PERIODS: PERIODS,
    modeText: modeText,
    periodLabel: periodLabel,
    formatInt: formatInt,
    formatHeadwayMin: formatHeadwayMin,
    formatFreq: formatFreq,
    intervalMinFromFreq: intervalMinFromFreq,
    routePer: routePer,
    routeManualN: routeManualN,
    routeSeats: routeSeats,
    templateRow: templateRow,
    buildTemplateBoard: buildTemplateBoard,
    filterLines: filterLines
  };
});
