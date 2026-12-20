/*
 * RailOps · 站台 / 配线只读看板纯函数核心
 * 无 DOM、无宿主依赖：浏览器页（window.RailOpsPlatform）与 Node 单测（module.exports）共用。
 * 只读整理 mod.js 采到的宿主站点站台字段（size / pl / pf / lv / xp / capG / capX / tod）与线路编组上限，不写回宿主。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.RailOpsPlatform = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var PL_LIST = ['S', 'M', 'L'];
  var PF_LIST = ['island', 'side', 'spanish'];
  var PF_LABEL = { island: '岛式', side: '侧式', spanish: '一岛两侧' };
  var SIZE_LIST = ['S', 'M', 'L', 'XL'];
  var SIZE_LABEL = { S: '小型', M: '中型', L: '大型', XL: '超大型' };

  function num(v, dflt) {
    var n = Number(v);
    return isFinite(n) ? n : dflt;
  }
  function formatInt(n) {
    return String(Math.round(num(n, 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function formatPeople(n) {
    return formatInt(n) + ' 人次/时';
  }
  function strList(v) {
    return Array.isArray(v) ? v.filter(function (x) { return x != null && x !== ''; }).map(String) : [];
  }

  /** 规范化单个站点的只读展示字段。 */
  function normalizeStation(s) {
    s = s || {};
    var lines = strList(s.lines);
    var lineNames = strList(s.lineNames);
    if (lineNames.length !== lines.length) lineNames = lines.map(function (id, i) { return lineNames[i] || id; });
    var pl = PL_LIST.indexOf(s.pl) >= 0 ? s.pl : 'M';
    var pf = PF_LIST.indexOf(s.pf) >= 0 ? s.pf : 'island';
    var size = SIZE_LIST.indexOf(s.size) >= 0 ? s.size : 'M';
    var sharedNames = strList(s.sharedNames);
    var shared = !!s.shared && sharedNames.length === 2;
    return {
      id: s.id || '',
      name: s.name || s.id || '未命名车站',
      lines: lines,
      lineNames: lineNames,
      type: s.type || '',
      typeName: s.typeName || s.type || '',
      size: size,
      sizeName: s.sizeName || SIZE_LABEL[size],
      pl: pl,
      carsMax: Math.max(0, Math.round(num(s.carsMax, 0))),
      pf: pf,
      pfName: s.pfName || PF_LABEL[pf],
      levels: strList(s.levels),
      levelsText: s.levelsText || '',
      levelByLine: Array.isArray(s.levelByLine) ? s.levelByLine : [],
      shared: shared,
      sharedNames: shared ? sharedNames : [],
      sharedLines: shared ? strList(s.sharedLines) : [],
      capG: Math.max(0, num(s.capG, 0)),
      capX: Math.max(0, num(s.capX, 0)),
      capGText: formatPeople(s.capG),
      capXText: formatPeople(s.capX),
      tod: Math.max(0, Math.round(num(s.tod, 0))),
      todName: s.todName || '未开发',
      isXfer: lines.length >= 2
    };
  }

  /** 规范化单条线路的编组上限行。 */
  function normalizeLine(l) {
    l = l || {};
    return {
      id: l.id || '',
      num: num(l.num, 0),
      name: l.name || l.id || '未命名线路',
      color: l.color || '',
      stationCount: Math.max(0, Math.round(num(l.stationCount, 0))),
      carsLimit: Math.max(0, Math.round(num(l.carsLimit, 0))),
      assigned: Math.max(0, Math.round(num(l.assigned, 0))),
      blocked: Math.max(0, Math.round(num(l.blocked, 0)))
    };
  }

  /** 从 mod.js 的 platform 快照构建看板数据（含汇总统计）。 */
  function buildPlatformBoard(platform) {
    var src = platform || {};
    var stations = (Array.isArray(src.stations) ? src.stations : []).map(normalizeStation);
    var lines = (Array.isArray(src.lines) ? src.lines : []).map(normalizeLine);
    lines.sort(function (a, b) { return a.num - b.num || a.name.localeCompare(b.name, 'zh'); });
    var lineNo = {};
    lines.forEach(function (l) { lineNo[l.id] = l.num; });
    stations.sort(function (a, b) {
      var la = a.lines.length ? num(lineNo[a.lines[0]], 999) : 999;
      var lb = b.lines.length ? num(lineNo[b.lines[0]], 999) : 999;
      return la - lb || a.name.localeCompare(b.name, 'zh');
    });
    var sum = {
      total: stations.length, served: 0, xfer: 0, shared: 0, blocked: 0, assigned: 0,
      pl: { S: 0, M: 0, L: 0 }, pf: { island: 0, side: 0, spanish: 0 }, size: { S: 0, M: 0, L: 0, XL: 0 }
    };
    stations.forEach(function (s) {
      if (s.lines.length) sum.served++;
      if (s.isXfer) sum.xfer++;
      if (s.shared) sum.shared++;
      sum.pl[s.pl]++;
      sum.pf[s.pf]++;
      sum.size[s.size]++;
    });
    lines.forEach(function (l) { sum.blocked += l.blocked; sum.assigned += l.assigned; });
    return { present: !!src.present, error: src.error || '', stations: stations, lines: lines, summary: sum };
  }

  /** 站点筛选：线路（全部 / 线路 id）、站台长度、站台形式、站厅规模（'all' 表示不限）。 */
  function filterStations(stations, filters) {
    filters = filters || {};
    var line = filters.line || 'all';
    var pl = filters.pl || 'all';
    var pf = filters.pf || 'all';
    var size = filters.size || 'all';
    return (stations || []).filter(function (s) {
      if (line !== 'all' && s.lines.indexOf(line) < 0) return false;
      if (pl !== 'all' && s.pl !== pl) return false;
      if (pf !== 'all' && s.pf !== pf) return false;
      if (size !== 'all' && s.size !== size) return false;
      return true;
    });
  }

  /** 站点排序：line（按首条线路编号+站名，默认）/ name / carsDesc / capDesc / sizeDesc。 */
  function sortStations(stations, sortKey, lines) {
    var list = (stations || []).slice();
    var lineNo = {};
    (lines || []).forEach(function (l) { lineNo[l.id] = l.num; });
    var rank = { S: 1, M: 2, L: 3, XL: 4 };
    function firstLineNo(s) { return s.lines.length ? num(lineNo[s.lines[0]], 999) : 999; }
    if (sortKey === 'name') list.sort(function (a, b) { return a.name.localeCompare(b.name, 'zh'); });
    else if (sortKey === 'carsDesc') list.sort(function (a, b) { return b.carsMax - a.carsMax || b.capG - a.capG || a.name.localeCompare(b.name, 'zh'); });
    else if (sortKey === 'capDesc') list.sort(function (a, b) { return b.capG - a.capG || a.name.localeCompare(b.name, 'zh'); });
    else if (sortKey === 'sizeDesc') list.sort(function (a, b) { return rank[b.size] - rank[a.size] || a.name.localeCompare(b.name, 'zh'); });
    else list.sort(function (a, b) { return firstLineNo(a) - firstLineNo(b) || a.name.localeCompare(b.name, 'zh'); });
    return list;
  }

  return {
    PL_LIST: PL_LIST,
    PF_LIST: PF_LIST,
    PF_LABEL: PF_LABEL,
    SIZE_LIST: SIZE_LIST,
    SIZE_LABEL: SIZE_LABEL,
    normalizeStation: normalizeStation,
    normalizeLine: normalizeLine,
    buildPlatformBoard: buildPlatformBoard,
    filterStations: filterStations,
    sortStations: sortStations,
    formatInt: formatInt,
    formatPeople: formatPeople
  };
});
