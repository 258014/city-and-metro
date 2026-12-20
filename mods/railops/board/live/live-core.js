/*
 * RailOps · 实时列车只读页核心（UMD 纯函数，供页面与 Node 单测共用）
 * - 输入为 mod.js 采集的只读 live 快照：{ present, paused, vt, trains:[...], groups:[...] }
 * - 只做状态文案、满载率分档、汇总、筛选、排序、格式化；不依赖 DOM / 宿主。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RailOpsLiveCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var STATE_TEXT = { run: '区间运行', dwell: '停靠站台', hold: '等候发车' };
  var STATE_ORDER = { run: 0, dwell: 1, hold: 2 };
  var LOAD_TEXT = { good: '舒适', fair: '一般', crowded: '拥挤', over: '超员' };
  var LOAD_LEVELS = ['good', 'fair', 'crowded', 'over'];
  var STATE_CODES = ['run', 'dwell', 'hold'];

  function num(v, dflt) {
    var n = Number(v);
    return isFinite(n) ? n : dflt;
  }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  /** 满载率分档：<50% 舒适；50%–80% 一般；80%–100% 拥挤；>100% 超员。 */
  function loadLevel(load) {
    var lf = num(load, 0);
    if (lf > 1) return 'over';
    if (lf >= 0.8) return 'crowded';
    if (lf >= 0.5) return 'fair';
    return 'good';
  }
  function loadText(level) { return LOAD_TEXT[level] || String(level || ''); }
  function stateText(code) { return STATE_TEXT[code] || String(code || ''); }
  function isStateCode(code) { return STATE_CODES.indexOf(code) >= 0; }
  function isLoadLevel(code) { return LOAD_LEVELS.indexOf(code) >= 0; }

  function trainLoad(tr) {
    if (!tr) return 0;
    var cap = num(tr.cap, 0);
    if (cap > 0) return Math.max(0, num(tr.pax, 0) / cap);
    return Math.max(0, num(tr.load, 0));
  }

  function formatInt(v) {
    return String(Math.round(num(v, 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function formatLoad(load) { return Math.round(num(load, 0) * 100) + '%'; }
  function formatSpeed(kmh) { return Math.round(num(kmh, 0)) + ' km/h'; }

  /** 间隔 / 周期 / 时长：<60 秒 →「45 秒」；否则「3 分 20 秒」；≥1 小时 →「1 时 05 分」。 */
  function formatDuration(sec) {
    var s = Math.max(0, Math.round(num(sec, 0)));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    if (h > 0) return h + ' 时 ' + (m < 10 ? '0' + m : m) + ' 分';
    if (m > 0) return r > 0 ? (m + ' 分 ' + r + ' 秒') : (m + ' 分');
    return r + ' 秒';
  }
  function formatHeadway(sec) {
    var v = num(sec, 0);
    if (!(v > 0)) return '—';
    return formatDuration(v);
  }

  /** 汇总：在线 / 需要 / 缺口 / 富余、状态计数、载客与满载、车型等。 */
  function summarize(live) {
    live = live || {};
    var trains = Array.isArray(live.trains) ? live.trains : [];
    var groups = Array.isArray(live.groups) ? live.groups : [];
    var run = 0, dwell = 0, hold = 0, pax = 0, cap = 0, over = 0, crowded = 0;
    var maxLoad = 0, maxLoadCode = '';
    var lineSeen = {}, lineCount = 0, modelSeen = {}, models = [];
    var speedSum = 0, moving = 0;
    for (var i = 0; i < trains.length; i++) {
      var tr = trains[i] || {};
      if (tr.state === 'hold') hold++;
      else if (tr.state === 'dwell') dwell++;
      else run++;
      var p = Math.max(0, num(tr.pax, 0));
      var c = Math.max(0, num(tr.cap, 0));
      pax += p;
      cap += c;
      var lf = trainLoad(tr);
      if (lf > 1) over++;
      if (lf >= 0.8) crowded++;
      if (lf > maxLoad) { maxLoad = lf; maxLoadCode = tr.code || ''; }
      if (tr.lineId && !lineSeen[tr.lineId]) { lineSeen[tr.lineId] = 1; lineCount++; }
      var ms = tr.modelShort || '';
      if (ms && !modelSeen[ms]) { modelSeen[ms] = 1; models.push(ms); }
      if (tr.state === 'run') { moving++; speedSum += Math.max(0, num(tr.speedKmh, 0)); }
    }
    var needTotal = 0, gapTotal = 0, surplusTotal = 0;
    for (var j = 0; j < groups.length; j++) {
      var g = groups[j] || {};
      var on = Math.max(0, Math.round(num(g.online, 0)));
      var nd = Math.max(0, Math.round(num(g.need, 0)));
      needTotal += nd;
      if (nd > on) gapTotal += nd - on;
      else if (nd > 0) surplusTotal += on - nd;
    }
    return {
      online: trains.length,
      need: needTotal,
      gap: gapTotal,
      surplus: surplusTotal,
      run: run,
      dwell: dwell,
      hold: hold,
      pax: Math.round(pax),
      cap: Math.round(cap),
      avgLoad: cap > 0 ? pax / cap : 0,
      maxLoad: clamp(maxLoad, 0, 9),
      maxLoadCode: maxLoadCode,
      crowded: crowded,
      over: over,
      avgSpeed: moving > 0 ? speedSum / moving : 0,
      lines: lineCount,
      groups: groups.length,
      models: models,
      paused: !!live.paused
    };
  }

  /** 交路分组差距：缺 / 余 / 匹配；无发车间隔（停运）且不需要列车时标为停运 / 收车中。 */
  function groupGap(group) {
    var on = Math.max(0, Math.round(num(group && group.online, 0)));
    var nd = Math.max(0, Math.round(num(group && group.need, 0)));
    var hw = num(group && group.headwaySec, 0);
    if (!(hw > 0) && nd === 0) return { kind: 'stopped', diff: 0, level: 'normal', text: on > 0 ? '收车中' : '停运' };
    if (nd > on) return { kind: 'gap', diff: nd - on, level: 'bad', text: '缺 ' + (nd - on) + ' 列' };
    if (on > nd) return { kind: 'surplus', diff: on - nd, level: 'good', text: '余 ' + (on - nd) + ' 列' };
    return { kind: 'ok', diff: 0, level: 'normal', text: '匹配' };
  }

  function normalizeFilters(filters) {
    filters = filters || {};
    return {
      line: filters.line ? String(filters.line) : 'all',
      state: isStateCode(filters.state) ? filters.state : 'all',
      load: isLoadLevel(filters.load) ? filters.load : 'all'
    };
  }

  function filterTrains(trains, filters) {
    var f = normalizeFilters(filters);
    var list = Array.isArray(trains) ? trains : [];
    return list.filter(function (tr) {
      if (!tr) return false;
      if (f.line !== 'all' && tr.lineId !== f.line) return false;
      if (f.state !== 'all' && tr.state !== f.state) return false;
      if (f.load !== 'all' && loadLevel(trainLoad(tr)) !== f.load) return false;
      return true;
    });
  }

  function cmpCode(a, b) {
    return (num(a && a.id, 0) - num(b && b.id, 0)) || String((a && a.code) || '').localeCompare(String((b && b.code) || ''));
  }
  function dirRank(d) {
    if (d === 'down' || d === 'ccw') return 1;
    return 0;
  }

  function sortTrains(trains, key) {
    var arr = (Array.isArray(trains) ? trains : []).slice();
    var sorter;
    if (key === 'loadDesc') {
      sorter = function (a, b) { return (trainLoad(b) - trainLoad(a)) || cmpCode(a, b); };
    } else if (key === 'loadAsc') {
      sorter = function (a, b) { return (trainLoad(a) - trainLoad(b)) || cmpCode(a, b); };
    } else if (key === 'speedDesc') {
      sorter = function (a, b) { return (num(b && b.speedKmh, 0) - num(a && a.speedKmh, 0)) || cmpCode(a, b); };
    } else if (key === 'code') {
      sorter = cmpCode;
    } else if (key === 'state') {
      sorter = function (a, b) {
        var oa = STATE_ORDER[a && a.state], ob = STATE_ORDER[b && b.state];
        return ((oa == null ? 9 : oa) - (ob == null ? 9 : ob)) || cmpCode(a, b);
      };
    } else {
      sorter = function (a, b) {
        return (num(a && a.lineNum, 0) - num(b && b.lineNum, 0)) ||
          (num(a && a.routeIdx, 0) - num(b && b.routeIdx, 0)) ||
          (dirRank(a && a.dir) - dirRank(b && b.dir)) ||
          cmpCode(a, b);
      };
    }
    arr.sort(sorter);
    return arr;
  }

  /** 从实时列车收集线路（去重，按线号排序）。 */
  function collectLines(trains) {
    var seen = {}, out = [];
    var list = Array.isArray(trains) ? trains : [];
    for (var i = 0; i < list.length; i++) {
      var tr = list[i] || {};
      if (!tr.lineId || seen[tr.lineId]) continue;
      seen[tr.lineId] = 1;
      out.push({ id: tr.lineId, name: tr.lineName || tr.lineId, num: num(tr.lineNum, 0), count: 0 });
    }
    for (var k = 0; k < list.length; k++) {
      var t2 = list[k] || {};
      for (var j = 0; j < out.length; j++) if (out[j].id === t2.lineId) { out[j].count++; break; }
    }
    out.sort(function (a, b) { return (a.num - b.num) || a.id.localeCompare(b.id); });
    return out;
  }

  return {
    STATE_TEXT: STATE_TEXT,
    LOAD_TEXT: LOAD_TEXT,
    LOAD_LEVELS: LOAD_LEVELS,
    STATE_CODES: STATE_CODES,
    loadLevel: loadLevel,
    loadText: loadText,
    stateText: stateText,
    trainLoad: trainLoad,
    formatInt: formatInt,
    formatLoad: formatLoad,
    formatSpeed: formatSpeed,
    formatDuration: formatDuration,
    formatHeadway: formatHeadway,
    summarize: summarize,
    groupGap: groupGap,
    normalizeFilters: normalizeFilters,
    filterTrains: filterTrains,
    sortTrains: sortTrains,
    collectLines: collectLines
  };
});
