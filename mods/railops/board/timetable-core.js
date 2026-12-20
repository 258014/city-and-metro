/*
 * RailOps · 运行图/时刻表纯函数核心
 * 无 DOM、无宿主依赖：浏览器页（window.RailOpsTimetable）与 Node 单测（module.exports）共用。
 * 只读推演：按宿主线路交路的区间走行秒数 / 停站秒数生成双向到发时刻，不写回宿主。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.RailOpsTimetable = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DAY_SEC = 86400;
  var DAY_MIN = 1440;
  var DEFAULT_OPTIONS = { startMin: 360, endMin: 1380, headwayMin: 6, direction: 'both' };
  // 与宿主 CM.Fleet.lineInfo 的工作日四时段一致：早高峰 / 平峰 / 晚高峰 / 夜间
  var PERIOD_NAMES = ['早高峰', '平峰', '晚高峰', '夜间'];

  function num(v, dflt) {
    var n = Number(v);
    return isFinite(n) ? n : dflt;
  }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function round1(v) { return Math.round(v * 10) / 10; }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function pad3(n) { return n < 100 ? (n < 10 ? '00' + n : '0' + n) : '' + n; }

  /**
   * 规范化只读推演参数：服务窗口（0..1440 分钟）、间隔（1..120 分钟，保留 1 位小数）、方向（up/down/both）、
   * 宿主时段（0..3）、是否跟随宿主该时段频率（followHost）。
   */
  function normalizeOptions(opts) {
    opts = opts || {};
    var startMin = Math.round(clamp(num(opts.startMin, DEFAULT_OPTIONS.startMin), 0, DAY_MIN - 1));
    var endMin = Math.round(clamp(num(opts.endMin, DEFAULT_OPTIONS.endMin), 0, DAY_MIN));
    if (endMin <= startMin) endMin = Math.min(DAY_MIN, startMin + 60);
    var headwayMin = round1(clamp(num(opts.headwayMin, DEFAULT_OPTIONS.headwayMin), 1, 120));
    var direction = opts.direction === 'up' || opts.direction === 'down' ? opts.direction : 'both';
    var periodIdx = Math.round(clamp(num(opts.periodIdx, 0), 0, 3));
    var followHost = !!opts.followHost;
    return { startMin: startMin, endMin: endMin, headwayMin: headwayMin, direction: direction, periodIdx: periodIdx, followHost: followHost };
  }

  /**
   * 给定交路 + 方向，返回宿主 CM.Fleet.lineInfo 中对应的交路标识候选（与宿主 CM.Fleet.svcId 规则一致）：
   * 加开交路（快车/区间车）取 svc；环线取 cw / ccw（或 svc:cw / svc:ccw）；全程交路取终点站 id。
   */
  function routeFleetKeys(route, dirKey) {
    if (!route) return [];
    var d = dirKey === 'down' ? 1 : 0;
    if (route.loop) {
      var suf = d ? ':ccw' : ':cw';
      return [route.svc ? route.svc + suf : (d ? 'ccw' : 'cw')];
    }
    if (route.svc) return [route.svc];
    var st = Array.isArray(route.stIds) ? route.stIds : [];
    return st.length ? [st[st.length - 1]] : [];
  }

  /** 在状态快照 fleet.lines[].info 中查找与交路/方向对应的宿主条目；找不到返回 null。 */
  function findFleetInfo(state, lineId, route, dirKey) {
    var fl = state && state.fleet;
    var lines = fl && Array.isArray(fl.lines) ? fl.lines : [];
    var line = null;
    for (var i = 0; i < lines.length; i++) if (lines[i] && lines[i].id === lineId) { line = lines[i]; break; }
    if (!line) return null;
    var info = Array.isArray(line.info) ? line.info : [];
    var keys = routeFleetKeys(route, dirKey);
    var d = dirKey === 'down' ? 1 : 0;
    // 先按交路标识 + 方向匹配，再退回只按标识匹配（兼容宿主仅输出单方向条目）
    for (var pass = 0; pass < 2; pass++) {
      for (var k = 0; k < keys.length; k++) {
        for (var j = 0; j < info.length; j++) {
          var it = info[j];
          if (!it || it.id !== keys[k]) continue;
          if (pass === 0 && Number(it.dir) !== d) continue;
          return it;
        }
      }
    }
    return null;
  }

  /**
   * 读取宿主某交路某方向某时段的频率与折算间隔（只读）。
   * 返回 { found, f, headwayMin, stopped, info }：
   * - found=false：宿主未提供该交路/时段频率（需回退预览间隔）；
   * - stopped=true：宿主频率 f=0（该时段停运）；
   * - 其他：headwayMin = 60 ÷ f（保留 1 位小数，钳制 1..120 分钟），f 单位「列/时」。
   */
  function hostHeadway(state, lineId, route, dirKey, periodIdx) {
    var info = findFleetInfo(state, lineId, route, dirKey);
    if (!info || !Array.isArray(info.per)) return { found: false, f: null, headwayMin: null, stopped: false, info: info };
    var pIdx = Math.round(clamp(num(periodIdx, 0), 0, 3));
    var p = info.per[pIdx];
    if (!p) return { found: false, f: null, headwayMin: null, stopped: false, info: info };
    var f = Math.max(0, num(p.f, 0));
    if (f <= 0) return { found: true, f: 0, headwayMin: null, stopped: true, info: info };
    return { found: true, f: f, headwayMin: round1(clamp(60 / f, 1, 120)), stopped: false, info: info };
  }

  /** 取交路停靠站名数组（优先 stationNames，其次 stIds）。 */
  function routeStops(route) {
    if (!route) return [];
    if (Array.isArray(route.stationNames) && route.stationNames.length) return route.stationNames.slice();
    if (Array.isArray(route.stIds)) return route.stIds.slice();
    return [];
  }

  /** 区间走行秒数：优先 legSec；缺时序时按 runSec 均分，再退回 stopDist / kmh 估算。 */
  function legSeconds(route) {
    route = route || {};
    var stops = routeStops(route);
    var n = stops.length;
    var legs = Array.isArray(route.legSec)
      ? route.legSec.map(function (v) { return Math.max(0, num(v, 0)); })
      : [];
    if (legs.length) return legs;
    if (n >= 2) {
      if (num(route.runSec, 0) > 0) {
        var each = num(route.runSec, 0) / (n - 1);
        for (var i = 0; i < n - 1; i++) legs.push(each);
      } else if (num(route.kmh, 0) > 0 && Array.isArray(route.stopDist) && route.stopDist.length === n) {
        var v = num(route.kmh, 0) / 3.6;
        for (var k = 0; k < n - 1; k++) {
          legs.push(Math.max(0, num(route.stopDist[k + 1], 0) - num(route.stopDist[k], 0)) / v);
        }
      }
    }
    return legs;
  }

  /** 各站停站秒数：优先 dw 数组，其次统一 dwell。 */
  function dwellSeconds(route, count) {
    route = route || {};
    var base = Math.max(0, num(route.dwell, 30));
    var src = Array.isArray(route.dw) ? route.dw : null;
    var out = [];
    for (var i = 0; i < count; i++) out.push(Math.max(0, src && i < src.length ? num(src[i], base) : base));
    return out;
  }

  /**
   * 计算单方向相对到发时刻（首站发车记 0 秒，终到站无发车）。
   * reverse=true 时站序、区间、停站数组均反转，用于下行。
   */
  function computeStopTimes(route, reverse) {
    var stops = routeStops(route);
    var n = stops.length;
    if (!n) return [];
    var legs = legSeconds(route);
    var dw = dwellSeconds(route, n);
    if (reverse) { stops = stops.slice().reverse(); legs = legs.slice().reverse(); dw = dw.slice().reverse(); }
    var times = [];
    var t = 0;
    for (var i = 0; i < n; i++) {
      if (i === 0) {
        times.push({ name: stops[i], arrSec: null, depSec: 0, dwellSec: 0 });
        if (n > 1) t = (legs[0] || 0);
      } else if (i === n - 1) {
        times.push({ name: stops[i], arrSec: t, depSec: null, dwellSec: 0 });
      } else {
        var dep = t + (dw[i] || 0);
        times.push({ name: stops[i], arrSec: t, depSec: dep, dwellSec: dw[i] || 0 });
        if (i < n - 1) t = dep + (legs[i] || 0);
      }
    }
    return times;
  }

  /** 单程全程用时（秒）：发车至终到，含中间站停站、不含两端折返。 */
  function tripRunSeconds(route) {
    var times = computeStopTimes(route, false);
    if (!times.length) return 0;
    var last = times[times.length - 1];
    return last.arrSec == null ? 0 : last.arrSec;
  }

  function generateTrips(route, dirKey, options) {
    var times = computeStopTimes(route, dirKey === 'down');
    var n = times.length;
    if (!n) return [];
    var dur = times[n - 1].arrSec == null ? 0 : times[n - 1].arrSec;
    var startSec = options.startMin * 60;
    var endSec = options.endMin * 60;
    var stepSec = options.headwayMin * 60;
    var trips = [];
    var k = 0;
    for (var dep = startSec; dep <= endSec + 1e-6; dep += stepSec) {
      k++;
      var stopsAt = times.map(function (s) {
        return {
          name: s.name,
          arrSec: s.arrSec == null ? null : s.arrSec + dep,
          depSec: s.depSec == null ? null : s.depSec + dep,
          dwellSec: s.dwellSec
        };
      });
      trips.push({
        code: (dirKey === 'up' ? 'U' : 'D') + pad3(k),
        dir: dirKey,
        dirText: dirKey === 'up' ? '上行' : '下行',
        origin: times[0].name,
        terminal: times[n - 1].name,
        departSec: dep,
        arriveSec: dep + dur,
        stops: stopsAt
      });
    }
    return trips;
  }

  function resolveRoute(state, line, route) {
    var stations = (state && state.stations) || {};
    var stIds = Array.isArray(route && route.stIds) ? route.stIds : [];
    var names = Array.isArray(route && route.stationNames) && route.stationNames.length
      ? route.stationNames.slice()
      : stIds.map(function (sid) { return (stations[sid] && stations[sid].name) || stations[sid] || sid; });
    return {
      label: (route && route.label) || (line && line.name) || '',
      svc: route && route.svc || '',
      branch: !!(route && route.branch),
      main: !!(route && route.main),
      loop: !!(route && route.loop),
      skipped: num(route && route.skipped, 0),
      cars: num(route && route.cars, 0),
      cap: num(route && route.cap, 0),
      kmh: num(route && route.kmh, 0),
      dwell: num(route && route.dwell, 30),
      runSec: num(route && route.runSec, 0),
      cycleSec: num(route && route.cycleSec, 0),
      stIds: stIds.slice(),
      stationNames: names,
      legSec: Array.isArray(route && route.legSec) ? route.legSec.slice() : [],
      legSecProvided: Array.isArray(route && route.legSec) && route.legSec.length > 0,
      dw: Array.isArray(route && route.dw) ? route.dw.slice() : null,
      stopDist: Array.isArray(route && route.stopDist) ? route.stopDist.slice() : null
    };
  }

  /**
   * 构建一条线路单个交路的只读运行图/时刻表数据。
   * @param {object} state 宿主状态快照（mod.js 输出）
   * @param {string} lineId
   * @param {number} routeIndex
   * @param {object} opts { startMin, endMin, headwayMin, direction }
   */
  function buildBoard(state, lineId, routeIndex, opts) {
    var options = normalizeOptions(opts);
    var empty = {
      ok: false, error: '', options: options, line: null, route: null, stops: [],
      trips: [], up: [], down: [],
      summary: null
    };
    var lines = state && Array.isArray(state.lines) ? state.lines : [];
    if (!lines.length) { empty.error = '宿主当前线网为空'; return empty; }
    var line = null;
    for (var i = 0; i < lines.length; i++) if (lines[i] && lines[i].id === lineId) { line = lines[i]; break; }
    if (!line) line = lines[0];
    var routes = Array.isArray(line.routes) ? line.routes : [];
    if (!routes.length) { empty.error = '该线路暂无已编译交路'; empty.line = { id: line.id, num: line.num, name: line.name, color: line.color || '' }; return empty; }
    var idx = Math.round(num(routeIndex, 0));
    if (idx < 0 || idx >= routes.length) idx = 0;
    var route = resolveRoute(state, line, routes[idx]);
    var upTimes = computeStopTimes(route, false);
    var stops = upTimes.map(function (s) { return s.name; });
    // 间隔来源：固定/手动（followHost=false）或跟随宿主该交路该方向该时段频率（60 ÷ f）
    var resolveDir = function (dirKey) {
      if (!options.followHost) return { source: 'fixed', headwayMin: options.headwayMin, f: null, stopped: false };
      var h = hostHeadway(state, line.id, route, dirKey, options.periodIdx);
      if (!h.found) return { source: 'fallback', headwayMin: DEFAULT_OPTIONS.headwayMin, f: null, stopped: false };
      if (h.stopped) return { source: 'stopped', headwayMin: null, f: 0, stopped: true };
      return { source: 'host', headwayMin: h.headwayMin, f: h.f, stopped: false };
    };
    var upRes = resolveDir('up');
    var downRes = resolveDir('down');
    var dirOpts = function (h) { return { startMin: options.startMin, endMin: options.endMin, headwayMin: h, direction: options.direction }; };
    var up = options.direction === 'down' || upRes.headwayMin == null ? [] : generateTrips(route, 'up', dirOpts(upRes.headwayMin));
    var down = options.direction === 'up' || downRes.headwayMin == null ? [] : generateTrips(route, 'down', dirOpts(downRes.headwayMin));
    var trips = up.concat(down).sort(function (a, b) {
      return a.departSec - b.departSec || (a.dir === 'up' ? -1 : 1);
    });
    var runSec = tripRunSeconds(route);
    var timingMissing = route.stationNames.length >= 2 && !route.legSecProvided;
    var lastArr = 0, firstDep = 0;
    if (trips.length) {
      firstDep = trips[0].departSec;
      lastArr = trips[0].arriveSec;
      for (var t = 1; t < trips.length; t++) {
        if (trips[t].departSec < firstDep) firstDep = trips[t].departSec;
        if (trips[t].arriveSec > lastArr) lastArr = trips[t].arriveSec;
      }
    }
    var effHeadway = upRes.headwayMin != null ? upRes.headwayMin
      : (downRes.headwayMin != null ? downRes.headwayMin : options.headwayMin);
    return {
      ok: true,
      error: '',
      options: options,
      line: { id: line.id, num: line.num, name: line.name || '', color: line.color || '' },
      route: {
        index: idx,
        label: route.label,
        svc: route.svc,
        branch: route.branch,
        main: route.main,
        loop: route.loop,
        skipped: route.skipped,
        cars: route.cars,
        cap: route.cap,
        kmh: route.kmh,
        dwell: route.dwell,
        runSec: route.runSec,
        cycleSec: route.cycleSec,
        timingMissing: timingMissing
      },
      stops: stops,
      trips: trips,
      up: up,
      down: down,
      summary: {
        lineName: line.name || '',
        routeLabel: route.label,
        stopCount: stops.length,
        singleRunSec: runSec,
        cycleSec: route.cycleSec,
        headwayMin: effHeadway,
        startMin: options.startMin,
        endMin: options.endMin,
        upCount: up.length,
        downCount: down.length,
        tripCount: trips.length,
        firstDepSec: trips.length ? firstDep : null,
        lastDepSec: trips.length ? trips[trips.length - 1].departSec : null,
        lastArrSec: trips.length ? lastArr : null,
        cars: route.cars,
        kmh: route.kmh,
        dwell: route.dwell,
        loop: route.loop,
        timingMissing: timingMissing,
        // 间隔来源（只读）：followHost 时 up/down 分别来自宿主频率、停运或回退 6 分钟
        periodIdx: options.periodIdx,
        periodName: PERIOD_NAMES[options.periodIdx] || PERIOD_NAMES[0],
        followHost: options.followHost,
        upHeadwayMin: upRes.headwayMin,
        downHeadwayMin: downRes.headwayMin,
        upSource: upRes.source,
        downSource: downRes.source,
        upFreq: upRes.f,
        downFreq: downRes.f
      }
    };
  }

  /** 秒 → "HH:MM:SS"（跨日加「次日 」前缀；更多天加 "+Nd "）。 */
  function formatClock(sec) {
    var s = Math.round(num(sec, 0));
    var day = Math.floor(s / DAY_SEC);
    var r = s - day * DAY_SEC;
    var h = Math.floor(r / 3600), m = Math.floor((r % 3600) / 60), ss = r % 60;
    var text = pad2(h) + ':' + pad2(m) + ':' + pad2(ss);
    if (day > 0) return (day === 1 ? '次日 ' : '+' + day + 'd ') + text;
    return text;
  }

  /** 秒 → "HH:MM"（用于坐标轴刻度与时刻输入；跨日加「次日 」）。 */
  function formatShort(sec) {
    var s = Math.max(0, Math.round(num(sec, 0)));
    var day = Math.floor(s / DAY_SEC);
    var r = s - day * DAY_SEC;
    var h = Math.floor(r / 3600), m = Math.floor((r % 3600) / 60);
    var text = pad2(h) + ':' + pad2(m);
    if (day > 0) return (day === 1 ? '次日 ' : '+' + day + 'd ') + text;
    return text;
  }

  /** 分钟 → "HH:MM"（输入框值用，>=1440 折回当日，仅用于显示校验）。 */
  function minutesToInput(min) {
    var m = Math.round(clamp(num(min, 0), 0, DAY_MIN));
    if (m === DAY_MIN) return '23:59';
    return pad2(Math.floor(m / 60)) + ':' + pad2(m % 60);
  }
  /** "HH:MM" → 分钟；非法返回 null。 */
  function inputToMinutes(text) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(text || '').trim());
    if (!m) return null;
    var h = Number(m[1]), mm = Number(m[2]);
    if (h > 23 || mm > 59) return null;
    return h * 60 + mm;
  }

  /** 秒 → 可读时长："2 分 55 秒" / "1 小时 05 分"。 */
  function formatDuration(sec) {
    var s = Math.max(0, Math.round(num(sec, 0)));
    if (s < 60) return s + ' 秒';
    var m = Math.floor(s / 60), r = s % 60;
    if (m < 60) return r ? m + ' 分 ' + r + ' 秒' : m + ' 分';
    var h = Math.floor(m / 60);
    m = m % 60;
    return h + ' 小时 ' + pad2(m) + ' 分';
  }

  return {
    DAY_SEC: DAY_SEC,
    DAY_MIN: DAY_MIN,
    DEFAULT_OPTIONS: DEFAULT_OPTIONS,
    PERIOD_NAMES: PERIOD_NAMES,
    normalizeOptions: normalizeOptions,
    routeFleetKeys: routeFleetKeys,
    findFleetInfo: findFleetInfo,
    hostHeadway: hostHeadway,
    routeStops: routeStops,
    legSeconds: legSeconds,
    dwellSeconds: dwellSeconds,
    computeStopTimes: computeStopTimes,
    tripRunSeconds: tripRunSeconds,
    generateTrips: generateTrips,
    resolveRoute: resolveRoute,
    buildBoard: buildBoard,
    formatClock: formatClock,
    formatShort: formatShort,
    formatDuration: formatDuration,
    minutesToInput: minutesToInput,
    inputToMinutes: inputToMinutes
  };
});
