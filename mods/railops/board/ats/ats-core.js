/*
 * RailOps · ATS 越行待避纯函数核心
 * 无 DOM、无宿主依赖：浏览器页（window.RailOpsAts）与 Node 单测（module.exports）共用。
 *
 * 口径（只读推演，不改写宿主）：
 * - 宿主游戏本身不模拟越行；本模块按宿主真实交路（慢车全程站站停 + 快车/区间车交路）的
 *   legSec / dw / 站序，推演同一方向、同一轨道上快车追上慢车前，慢车应在哪些「越行站」
 *   （慢车停靠、快车通过的站）待避、待避多久、余量是否够。
 * - 快车不受慢车影响（快车时刻固定）；慢车待避后整条后续时刻顺延，可被后续快车再次追上。
 * - 余量：慢车须在快车通过后至少 marginSec 秒再发车（默认 15 秒）。
 * - 快车在停靠站（快车也停的站）、区间或终到站追上慢车时，回溯到冲突点之前最近的可用越行站
 *   （慢车已到达且已先于快车通过前离开）安排慢车待避并顺延后续时刻；只有连更早的越行站也没有
 *   可用条件（例如刚出快车始发站就被追上）时，才记为「无法待避」冲突，不强行编造待避。
 * - 余量只校验越行站发车，不校验随后跟随间隔 / 进路闭塞。
 * - 待避线模式（holdMode，mod 侧预览参数）：both 双向共用 / separate 上下行独立 / up 仅上行 / down 仅下行 / none 无待避线；
 *   仅允许的方向可在越行站待避，其余方向追上慢车时记为「无法待避」冲突；双向共用时另按双向待避占用窗口校验余量（12-19 的 15 秒释放余量口径）。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.RailOpsAts = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DAY_SEC = 86400;
  var DAY_MIN = 1440;
  var PERIODS = [
    { id: 'am', label: '早高峰', idx: 0 },
    { id: 'off', label: '平峰', idx: 1 },
    { id: 'pm', label: '晚高峰', idx: 2 },
    { id: 'night', label: '夜间', idx: 3 }
  ];
  var DEFAULTS = {
    direction: 'up',
    periodIdx: 0,
    startMin: 360,
    endMin: 1380,
    localHeadwayMin: null,
    expressHeadwayMin: null,
    marginSec: 15,
    holdMode: 'both'
  };
  var HOLD_MODES = [
    { id: 'both', label: '双向共用' },
    { id: 'separate', label: '上下行独立' },
    { id: 'up', label: '仅上行' },
    { id: 'down', label: '仅下行' },
    { id: 'none', label: '无待避线' }
  ];
  function normalizeHoldMode(v) {
    for (var i = 0; i < HOLD_MODES.length; i++) if (HOLD_MODES[i].id === v) return v;
    return 'both';
  }
  function holdModeLabel(mode) {
    var m = normalizeHoldMode(mode);
    for (var i = 0; i < HOLD_MODES.length; i++) if (HOLD_MODES[i].id === m) return HOLD_MODES[i].label;
    return HOLD_MODES[0].label;
  }
  var FALLBACK_HEADWAY_MIN = { local: 6, express: 12 };
  var MAX_TRIPS = 2000;

  function num(v, dflt) { var n = Number(v); return isFinite(n) ? n : dflt; }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function pad3(n) { return n < 100 ? (n < 10 ? '00' + n : '0' + n) : '' + n; }

  function normalizeOptions(opts, baseRoute) {
    opts = opts || {};
    var loop = !!(baseRoute && baseRoute.loop);
    var direction = opts.direction === 'down' && !loop ? 'down' : 'up';
    var periodIdx = Math.round(clamp(num(opts.periodIdx, DEFAULTS.periodIdx), 0, PERIODS.length - 1));
    var startMin = Math.round(clamp(num(opts.startMin, DEFAULTS.startMin), 0, DAY_MIN - 1));
    var endMin = Math.round(clamp(num(opts.endMin, DEFAULTS.endMin), 0, DAY_MIN));
    if (endMin <= startMin) endMin = Math.min(DAY_MIN, startMin + 60);

    function optHeadway(v) {
      if (v == null || v === '') return null;
      var n = Number(v);
      if (!isFinite(n) || n <= 0) return null;
      return Math.round(clamp(n, 1, 120) * 10) / 10;
    }
    var marginRaw = Number(opts.marginSec);
    var marginSec = isFinite(marginRaw) && opts.marginSec !== '' && opts.marginSec != null
      ? Math.round(clamp(marginRaw, 0, 120)) : DEFAULTS.marginSec;
    return {
      direction: direction,
      periodIdx: periodIdx,
      startMin: startMin,
      endMin: endMin,
      localHeadwayMin: optHeadway(opts.localHeadwayMin),
      expressHeadwayMin: optHeadway(opts.expressHeadwayMin),
      marginSec: marginSec,
      holdMode: normalizeHoldMode(opts.holdMode)
    };
  }

  /** 给定交路 + 方向，返回宿主 CM.Fleet.lineInfo 中对应的交路标识候选。 */
  function routeFleetKeys(route, dir) {
    if (!route) return [];
    var d = dir ? 1 : 0;
    if (route.loop) {
      var suf = d ? ':ccw' : ':cw';
      return [route.svc ? route.svc + suf : (d ? 'ccw' : 'cw')];
    }
    if (route.svc) return [route.svc];
    var st = Array.isArray(route.stIds) ? route.stIds : [];
    return st.length ? [st[st.length - 1]] : [];
  }

  function findFleetLine(state, lineId) {
    var fl = state && state.fleet;
    var ls = fl && Array.isArray(fl.lines) ? fl.lines : [];
    for (var i = 0; i < ls.length; i++) if (ls[i] && ls[i].id === lineId) return ls[i];
    return null;
  }

  function findFleetInfo(state, lineId, route, dir) {
    var fl = findFleetLine(state, lineId);
    var info = fl && Array.isArray(fl.info) ? fl.info : [];
    var keys = routeFleetKeys(route, dir);
    for (var k = 0; k < keys.length; k++) {
      for (var i = 0; i < info.length; i++) {
        if (info[i] && info[i].id === keys[k]) return info[i];
      }
    }
    return null;
  }

  /** 读取宿主某交路某时段频率；found=false 表示宿主未提供该数据。 */
  function hostPeriodFreq(state, lineId, route, dir, periodIdx) {
    var info = findFleetInfo(state, lineId, route, dir);
    if (!info || !Array.isArray(info.per)) return { found: false, f: 0, info: info };
    var p = info.per[periodIdx];
    if (!p) return { found: true, f: 0, info: info };
    return { found: true, f: Math.max(0, num(p.f, 0)), info: info };
  }

  function routeStops(route) {
    if (!route) return [];
    if (Array.isArray(route.stationNames) && route.stationNames.length) return route.stationNames.slice();
    if (Array.isArray(route.stIds)) return route.stIds.slice();
    return [];
  }

  function routeDwell(route, count) {
    var base = Math.max(0, num(route && route.dwell, 30));
    var src = route && Array.isArray(route.dw) ? route.dw : null;
    var out = [];
    for (var i = 0; i < count; i++) out.push(Math.max(0, src && i < src.length ? num(src[i], base) : base));
    return out;
  }

  function routeLegs(route, count) {
    var legs = Array.isArray(route && route.legSec) ? route.legSec.map(function (v) { return Math.max(0, num(v, 0)); }) : [];
    if (legs.length === count - 1) return legs;
    // 回退：缺 legSec 时按 runSec 均分（仅预览）
    if (legs.length === 0 && num(route && route.runSec, 0) > 0 && count > 1) {
      var each = num(route.runSec, 0) / (count - 1);
      for (var i = 0; i < count - 1; i++) legs.push(each);
      return legs;
    }
    return legs;
  }

  function isSubsequence(sub, full) {
    var j = 0;
    var idx = [];
    for (var i = 0; i < full.length; i++) {
      if (j < sub.length && full[i] === sub[j]) { idx.push(i); j++; }
    }
    return j === sub.length && idx.length === sub.length ? idx : null;
  }

  function expressFitsBase(base, exp) {
    if (!base || !exp || base === exp) return null;
    var bIds = Array.isArray(base.stIds) ? base.stIds : [];
    var eIds = Array.isArray(exp.stIds) ? exp.stIds : [];
    if (bIds.length < 2 || eIds.length < 2 || eIds.length > bIds.length) return null;
    var idx = isSubsequence(eIds, bIds);
    if (!idx) return null;
    var skipped = num(exp.skipped, 0);
    if (!skipped && eIds.length === bIds.length) return null; // 与全程完全相同的交路没有越行可言
    return idx;
  }

  /** 列出某线路可推演「慢车（全程站站停）→ 快车/区间车」的组合。 */
  function listCandidates(state, lineId) {
    var out = { ok: false, line: null, base: [], error: '' };
    var lines = state && Array.isArray(state.lines) ? state.lines : [];
    var line = null;
    for (var i = 0; i < lines.length; i++) if (lines[i] && lines[i].id === lineId) { line = lines[i]; break; }
    if (!line) { out.error = '线路不存在'; return out; }
    out.line = { id: line.id, num: line.num, name: line.name || '', color: line.color || '' };
    var routes = Array.isArray(line.routes) ? line.routes : [];
    var bases = [];
    for (var r = 0; r < routes.length; r++) if (routes[r] && !routes[r].svc) bases.push({ idx: r, route: routes[r] });
    for (var b = 0; b < bases.length; b++) {
      var br = bases[b].route;
      if (!Array.isArray(br.stIds) || br.stIds.length < 2) continue;
      var exps = [];
      for (var e = 0; e < routes.length; e++) {
        var er = routes[e];
        if (!er || !er.svc) continue;
        var idx = expressFitsBase(br, er);
        if (!idx) continue;
        exps.push({
          idx: e,
          label: er.label || er.svc,
          svc: er.svc,
          skipped: Math.max(0, num(er.skipped, 0)),
          stops: Array.isArray(er.stIds) ? er.stIds.length : 0
        });
      }
      if (!exps.length) continue;
      out.base.push({
        idx: bases[b].idx,
        label: br.label || line.name || ('交路 ' + (bases[b].idx + 1)),
        stops: br.stIds.length,
        loop: !!br.loop,
        branch: !!br.branch,
        express: exps
      });
    }
    if (!out.base.length) {
      out.error = '该线路暂无快车/区间车交路：请先在游戏「线路运营 → 新增交路」里加开快车（跳站）或区间车，再回到本页。';
      return out;
    }
    out.ok = true;
    return out;
  }

  function findLineRoute(state, lineId, routeIdx) {
    var lines = state && Array.isArray(state.lines) ? state.lines : [];
    var line = null;
    for (var i = 0; i < lines.length; i++) if (lines[i] && lines[i].id === lineId) { line = lines[i]; break; }
    if (!line) return null;
    var rs = Array.isArray(line.routes) ? line.routes : [];
    var r = rs[routeIdx];
    if (!r) return null;
    return { line: line, route: r };
  }

  /**
   * 构建方向空间下的线路/交路时序基础数据。
   * 方向空间位置 p=0..n-1：上行 = 原站序；下行 = 反向站序；环线仅按原站序顺行。
   */
  function buildLayout(state, lineId, baseIdx, expIdx, direction, holdMode) {
    var b = findLineRoute(state, lineId, baseIdx);
    var e = findLineRoute(state, lineId, expIdx);
    if (!b || !e) return { error: '所选交路不存在' };
    var base = b.route, exp = e.route;
    if (!Array.isArray(base.stIds) || base.stIds.length < 2) return { error: '慢车交路站数不足' };
    if (base.loop && direction === 'down') direction = 'up';
    var n = base.stIds.length;
    var fwdIdx = expressFitsBase(base, exp);
    if (!fwdIdx) return { error: '所选快车交路不是该慢车交路的子集，无法推演越行' };

    var stations = (state && state.stations) || {};
    function nameOf(sid, fallback) {
      return (stations[sid] && stations[sid].name) || fallback || sid;
    }
    var baseNamesFwd = Array.isArray(base.stationNames) && base.stationNames.length === n
      ? base.stationNames.slice()
      : base.stIds.map(function (sid) { return nameOf(sid, sid); });
    var baseLegsFwd = routeLegs(base, n);
    var baseDwFwd = routeDwell(base, n);
    var baseDistFwd = Array.isArray(base.stopDist) && base.stopDist.length === n ? base.stopDist.slice() : null;

    // 方向空间：位置 p → 原站序 fwd(p)
    var fwdOf = function (p) { return direction === 'down' ? n - 1 - p : p; };
    var names = [];
    for (var p = 0; p < n; p++) names.push(baseNamesFwd[fwdOf(p)]);
    var legs = [];
    for (var k = 0; k < n - 1; k++) {
      legs.push(direction === 'down' ? baseLegsFwd[n - 2 - k] : baseLegsFwd[k]);
    }
    var dw = [];
    for (var q = 0; q < n; q++) dw.push(baseDwFwd[fwdOf(q)]);
    var dist = [];
    for (var d = 0; d < n; d++) dist.push(baseDistFwd ? baseDistFwd[fwdOf(d)] : d);

    // 慢车相对到发时刻（首站发车 = 0）
    var localArr = [0], localDep = [0];
    for (var i = 1; i < n; i++) {
      var arr = localDep[i - 1] + (legs[i - 1] || 0);
      localArr.push(arr);
      localDep.push(i === n - 1 ? arr : arr + (dw[i] || 0));
    }

    // 快车/区间车：方向空间下的停靠位置（升序）
    var eCount = fwdIdx.length;
    var expPos, expLegs, expDw, expNames;
    if (direction === 'down') {
      expPos = fwdIdx.map(function (fi) { return n - 1 - fi; }).reverse();
      var eLegsFwd = routeLegs(exp, eCount);
      expLegs = eLegsFwd.slice().reverse();
      var eDwFwd = routeDwell(exp, eCount);
      expDw = eDwFwd.slice().reverse();
      var eNamesFwd = Array.isArray(exp.stationNames) && exp.stationNames.length === eCount
        ? exp.stationNames.slice()
        : exp.stIds.map(function (sid) { return nameOf(sid, sid); });
      expNames = eNamesFwd.slice().reverse();
    } else {
      expPos = fwdIdx.slice();
      expLegs = routeLegs(exp, eCount);
      expDw = routeDwell(exp, eCount);
      expNames = Array.isArray(exp.stationNames) && exp.stationNames.length === eCount
        ? exp.stationNames.slice()
        : exp.stIds.map(function (sid) { return nameOf(sid, sid); });
    }
    // 区间站序校验（方向空间升序）
    for (var m = 1; m < expPos.length; m++) {
      if (!(expPos[m] > expPos[m - 1])) return { error: '快车交路站序与慢车不一致，无法推演越行' };
    }

    // 快车相对时刻（到/发）与通过站时刻
    var stopArr = [0], stopDep = [0];
    for (var j = 1; j < eCount; j++) {
      var a = stopDep[j - 1] + (expLegs[j - 1] || 0);
      stopArr.push(a);
      stopDep.push(j === eCount - 1 ? a : a + (expDw[j] || 0));
    }
    var expArrAt = new Array(n), expDepAt = new Array(n), expIsStop = new Array(n);
    for (var z = 0; z < n; z++) { expArrAt[z] = NaN; expDepAt[z] = NaN; expIsStop[z] = false; }
    for (var s = 0; s < eCount; s++) {
      var ps = expPos[s];
      expIsStop[ps] = true;
      expArrAt[ps] = stopArr[s];
      expDepAt[ps] = stopDep[s];
    }
    var passNote = [];
    for (var seg = 0; seg + 1 < eCount; seg++) {
      var p0 = expPos[seg], p1 = expPos[seg + 1];
      var t0 = stopDep[seg], legT = expLegs[seg] || 0;
      var d0 = dist[p0], d1 = dist[p1];
      var span = Math.abs(d1 - d0);
      for (var pm = p0 + 1; pm < p1; pm++) {
        var frac = span > 1e-9 ? Math.abs(dist[pm] - d0) / span : (pm - p0) / (p1 - p0);
        frac = clamp(frac, 0, 1);
        var tp = t0 + frac * legT;
        expArrAt[pm] = tp;
        expDepAt[pm] = tp;
        passNote.push(pm);
      }
    }
    var expSpan = { first: expPos[0], last: expPos[eCount - 1] };
    var expStopsMap = {};
    for (var sx = 0; sx < eCount; sx++) expStopsMap[expPos[sx]] = true;

    // 候选越行站：快车区间内部、慢车停靠、快车通过（被跳过）的站；再按待避线模式过滤可用方向
    var allCandidates = [];
    for (var pc = expSpan.first + 1; pc < expSpan.last; pc++) {
      if (!expStopsMap[pc]) allCandidates.push({ pos: pc, name: names[pc] });
    }
    var hmode = normalizeHoldMode(holdMode);
    var holdBlockedReason = '';
    if (hmode === 'none') holdBlockedReason = '未配置待避线';
    else if (hmode === 'up' && direction === 'down') holdBlockedReason = '待避线仅上行，下行不可待避';
    else if (hmode === 'down' && direction === 'up') holdBlockedReason = (base && base.loop) ? '环线仅顺行，待避线仅逆行不可用' : '待避线仅下行，上行不可待避';
    var holdAllowed = {}, candidates = [];
    for (var hc = 0; hc < allCandidates.length; hc++) {
      if (!holdBlockedReason) { holdAllowed[allCandidates[hc].pos] = true; candidates.push(allCandidates[hc]); }
    }

    return {
      direction: direction,
      holdMode: hmode,
      holdModeLabel: holdModeLabel(hmode),
      holdAllowed: holdAllowed,
      holdBlockedReason: holdBlockedReason,
      allCandidates: allCandidates,
      n: n,
      names: names,
      legs: legs,
      dw: dw,
      dist: dist,
      localRel: { arr: localArr, dep: localDep },
      localRunSec: localArr[n - 1],
      exp: {
        pos: expPos,
        names: expNames,
        relArr: expArrAt,
        relDep: expDepAt,
        isStop: expIsStop,
        span: expSpan,
        runSec: stopArr[eCount - 1],
        skipped: eCount < n ? n - eCount : 0
      },
      candidates: candidates
    };
  }

  /**
   * 推演慢车 vs 快车的待避/越行事件。
   * locals / expresses 会被就地更新（locals 的 times 顺延）。返回事件与冲突。
   */
  function simulate(layout, locals, expresses, marginSec) {
    var events = [], conflicts = [];
    var n = layout.n;
    var spanFirst = layout.exp.span.first, spanLast = layout.exp.span.last;
    var expIsStop = layout.exp.isStop;
    var EPS = 1e-6;
    function canHold(p) { return layout.holdAllowed ? !!layout.holdAllowed[p] : true; }
    function reason(baseR) { return layout.holdBlockedReason ? (baseR + ' · ' + layout.holdBlockedReason) : baseR; }

    function shiftLocalFrom(loc, pos, w) {
      loc.times[pos].dep += w;
      for (var q = pos + 1; q < n; q++) {
        loc.times[q].arr += w;
        loc.times[q].dep += w;
      }
      loc.delaySec += w;
    }

    function pushHold(loc, ex, q, peQ, marginSec, events, lookedBack) {
      var A = loc.times[q].arr;
      var D = loc.times[q].dep;
      var target = peQ + marginSec;
      var wait = Math.max(0, target - D);
      var newDep = D + wait;
      if (wait > EPS) shiftLocalFrom(loc, q, wait);
      else loc.times[q].dep = newDep;
      events.push({
        expressCode: ex.code, localCode: loc.code, kind: wait > EPS ? 'wait' : 'pass',
        pos: q, stationName: layout.names[q],
        expressSec: peQ, localArrSec: A, localNaturalDepSec: D, localDepSec: newDep,
        waitSec: wait, slackSec: newDep - peQ, marginSec: marginSec,
        localDelaySec: loc.delaySec, localWaits: loc.waits + (wait > EPS ? 1 : 0),
        lookedBack: !!lookedBack
      });
      if (wait > EPS) { loc.waits++; loc.waitTotalSec += wait; }
    }

    // 回溯：冲突点之前最近一个可用越行站（慢车停靠、快车通过；慢车已到达且已先于快车离去）
    function findHoldStation(loc, ex, fromPos) {
      for (var q = fromPos - 1; q > spanFirst; q--) {
        if (expIsStop[q]) continue;
        if (!canHold(q)) continue;
        var peQ = ex.absArr[q];
        if (!(loc.times[q].arr < peQ - EPS)) continue;
        if (!(loc.times[q].dep < peQ - EPS)) continue;
        return q;
      }
      return -1;
    }

    for (var ei = 0; ei < expresses.length; ei++) {
      var ex = expresses[ei];
      var exArr = ex.absArr, exDep = ex.absDep;
      var departAtOrigin = exDep[spanFirst];
      for (var li = 0; li < locals.length; li++) {
        var loc = locals[li];
        // 慢车须在快车始发前已离开快车始发站，才可能被从后方追上
        if (!(loc.times[spanFirst].dep < departAtOrigin - EPS)) continue;
        for (var p = spanFirst + 1; p <= spanLast; p++) {
          var pe = exArr[p];
          var A = loc.times[p].arr;
          var D = loc.times[p].dep;
          if (!(pe <= D + EPS)) continue; // 慢车已先离开该站，快车尚未追上，继续看下一站
          var peDep = exDep[p];
          if (p === spanLast) {
            var holdQ = findHoldStation(loc, ex, p);
            if (holdQ >= 0) {
              pushHold(loc, ex, holdQ, exArr[holdQ], marginSec, events, true);
            } else {
              conflicts.push({
                expressCode: ex.code, localCode: loc.code, pos: p, stationName: layout.names[p],
                expressSec: pe, localArrSec: A, localDepSec: D, localDelaySec: loc.delaySec,
                reason: reason(ex.isShort ? '区间车终到站无法越行' : '快车终到站无法越行')
              });
            }
            break;
          }
          if (!expIsStop[p]) {
            if (!canHold(p)) {
              var holdX = findHoldStation(loc, ex, p);
              if (holdX >= 0) {
                pushHold(loc, ex, holdX, exArr[holdX], marginSec, events, true);
              } else {
                conflicts.push({
                  expressCode: ex.code, localCode: loc.code, pos: p, stationName: layout.names[p],
                  expressSec: pe, localArrSec: A, localDepSec: D, localDelaySec: loc.delaySec,
                  reason: layout.holdBlockedReason || '前方无可用待避线'
                });
              }
              break;
            }
            if (pe <= A + EPS) {
              var holdS = findHoldStation(loc, ex, p);
              if (holdS >= 0) {
                pushHold(loc, ex, holdS, exArr[holdS], marginSec, events, true);
              } else {
                conflicts.push({
                  expressCode: ex.code, localCode: loc.code, pos: p, stationName: layout.names[p],
                  expressSec: pe, localArrSec: A, localDepSec: D, localDelaySec: loc.delaySec,
                  reason: reason('区间追上：快车通过时慢车尚未到达该站')
                });
              }
              break;
            }
            pushHold(loc, ex, p, pe, marginSec, events, false);
            break;
          }
          // 快车也停靠的站：不能在此越行；优先回溯到更早的越行站待避
          var holdE = findHoldStation(loc, ex, p);
          if (holdE >= 0) {
            pushHold(loc, ex, holdE, exArr[holdE], marginSec, events, true);
          } else {
            conflicts.push({
              expressCode: ex.code, localCode: loc.code, pos: p, stationName: layout.names[p],
              expressSec: pe, localArrSec: A, localDepSec: D, localDelaySec: loc.delaySec,
              reason: reason(pe <= A + EPS ? '区间追上：前方无越行站' : '快车停靠站无法越行（慢车尚未离去）')
            });
          }
          break;
        }
      }
    }
    return { events: events, conflicts: conflicts };
  }

  /** 按方向空间布局生成慢车 / 快车班次（时刻为绝对秒；locals 在 simulate 中会被就地顺延）。 */
  function generateTripsFor(layout, hlMin, heMin, startSec, endSec) {
    var locals = [];
    if (hlMin) {
      var stepL = hlMin * 60;
      var k = 0;
      for (var dep = startSec; dep <= endSec + 1e-6 && k < MAX_TRIPS; dep += stepL) {
        k++;
        var times = [];
        for (var p = 0; p < layout.n; p++) {
          times.push({ arr: layout.localRel.arr[p] + dep, dep: layout.localRel.dep[p] + dep });
        }
        locals.push({
          code: 'L' + pad3(k), departSec: dep,
          arriveSec: layout.localRunSec + dep,
          delaySec: 0, waits: 0, waitTotalSec: 0,
          times: times
        });
      }
    }
    var expresses = [];
    var exp = layout.exp;
    if (heMin) {
      var stepE = heMin * 60;
      var ke = 0;
      for (var depE = startSec; depE <= endSec + 1e-6 && ke < MAX_TRIPS; depE += stepE) {
        ke++;
        var absArr = new Array(layout.n), absDep = new Array(layout.n);
        for (var z = 0; z < layout.n; z++) { absArr[z] = NaN; absDep[z] = NaN; }
        for (var q = exp.span.first; q <= exp.span.last; q++) {
          absArr[q] = exp.relArr[q] + depE;
          absDep[q] = exp.relDep[q] + depE;
        }
        expresses.push({
          code: 'E' + pad3(ke), departSec: depE,
          arriveSec: exp.runSec + depE,
          isShort: exp.span.first > 0 || exp.span.last < layout.n - 1,
          absArr: absArr, absDep: absDep
        });
      }
    }
    return { locals: locals, expresses: expresses };
  }

  /**
   * 构建 ATS 越行待避看板数据。
   * @param {object} state 宿主状态快照
   * @param {string} lineId
   * @param {number} baseRouteIdx 慢车（全程站站停）交路索引
   * @param {number} expRouteIdx 快车/区间车交路索引
   * @param {object} opts { direction, periodIdx, startMin, endMin, localHeadwayMin, expressHeadwayMin, marginSec }
   */
  function buildAtsBoard(state, lineId, baseRouteIdx, expRouteIdx, opts) {
    var empty = {
      ok: false, error: '', options: normalizeOptions(opts || {}, null),
      line: null, base: null, express: null, stops: [], candidates: [],
      locals: [], expresses: [], events: [], conflicts: [], summary: null
    };
    if (!state || !Array.isArray(state.lines)) { empty.error = '等待宿主状态…'; return empty; }
    var bInfo = findLineRoute(state, lineId, baseRouteIdx);
    var eInfo = findLineRoute(state, lineId, expRouteIdx);
    if (!bInfo || !eInfo) { empty.error = '所选线路或交路不存在'; return empty; }
    var baseRoute = bInfo.route, expRoute = eInfo.route;
    if (baseRoute.svc) { empty.error = '慢车交路必须是全程站站停交路'; return empty; }
    if (!expRoute.svc) { empty.error = '快车交路必须是快车/区间车交路'; return empty; }
    var options = normalizeOptions(opts || {}, baseRoute);
    var layout = buildLayout(state, lineId, baseRouteIdx, expRouteIdx, options.direction, options.holdMode);
    if (layout.error) { empty.error = layout.error; return empty; }

    var line = bInfo.line;
    var period = PERIODS[options.periodIdx];
    var warnings = [];
    var marginSec = options.marginSec;

    // 频率：用户覆盖 > 宿主该时段频率 > 回退预览间隔
    var hLocal = hostPeriodFreq(state, lineId, baseRoute, options.direction === 'down' ? 1 : 0, options.periodIdx);
    var hExp = hostPeriodFreq(state, lineId, expRoute, options.direction === 'down' ? 1 : 0, options.periodIdx);
    function resolveHeadway(override, host, key) {
      if (override != null) return { min: override, source: 'override', note: '' };
      if (host.found) {
        if (host.f > 0) return { min: 60 / host.f, source: 'host', note: '' };
        return { min: null, source: 'host-off', note: '宿主该时段频率为 0（停运）' };
      }
      return { min: FALLBACK_HEADWAY_MIN[key], source: 'fallback', note: '宿主未提供该时段频率，按预览间隔 ' + FALLBACK_HEADWAY_MIN[key] + ' 分钟' };
    }
    var hl = resolveHeadway(options.localHeadwayMin, hLocal, 'local');
    var he = resolveHeadway(options.expressHeadwayMin, hExp, 'express');
    if (hl.source === 'fallback') warnings.push('慢车：' + hl.note);
    if (he.source === 'fallback') warnings.push('快车：' + he.note);

    var startSec = options.startMin * 60;
    var endSec = options.endMin * 60;

    // 生成慢车 / 快车班次（快车固定时刻，不受慢车影响）
    var tripsMain = generateTripsFor(layout, hl.min, he.min, startSec, endSec);
    var locals = tripsMain.locals;
    var expresses = tripsMain.expresses;
    var exp = layout.exp;

    // 推演（express 按始发时刻升序；已经是）
    var sim = simulate(layout, locals, expresses, marginSec);
    var events = sim.events.sort(function (a, b) {
      return a.expressSec - b.expressSec || a.localArrSec - b.localArrSec || a.pos - b.pos;
    });
    var conflicts = sim.conflicts.sort(function (a, b) {
      return a.expressSec - b.expressSec || a.localArrSec - b.localArrSec;
    });
    for (var ev = 0; ev < events.length; ev++) events[ev].id = ev + 1;
    for (var cf = 0; cf < conflicts.length; cf++) conflicts[cf].id = cf + 1;

    // 双向共用待避线：对同一组交路补推反方向，按「待避占用窗口 + 余量」校验跨方向释放间隔（仅双向共用时）
    var crossConflicts = [];
    if (options.holdMode === 'both' && !baseRoute.loop && hl.min && he.min) {
      var oppDir = options.direction === 'down' ? 'up' : 'down';
      var oppLayout = buildLayout(state, lineId, baseRouteIdx, expRouteIdx, oppDir, 'both');
      if (!oppLayout.error) {
        var oppTrips = generateTripsFor(oppLayout, hl.min, he.min, startSec, endSec);
        var oppSim = simulate(oppLayout, oppTrips.locals, oppTrips.expresses, marginSec);
        var occA = [], occB = [];
        function occList(lay, evs, outList) {
          for (var oi = 0; oi < evs.length; oi++) {
            var evv = evs[oi];
            if (evv.kind !== 'wait') continue;
            var origIdx = lay.direction === 'down' ? (lay.n - 1 - evv.pos) : evv.pos;
            outList.push({
              origIdx: origIdx, stationName: evv.stationName, localCode: evv.localCode, expressCode: evv.expressCode,
              start: evv.localArrSec, end: evv.localDepSec + marginSec
            });
          }
        }
        occList(layout, events, occA);
        occList(oppLayout, oppSim.events, occB);
        for (var oa = 0; oa < occA.length; oa++) {
          for (var ob = 0; ob < occB.length; ob++) {
            if (occA[oa].origIdx !== occB[ob].origIdx) continue;
            var gapSec = Math.max(occB[ob].start - occA[oa].end, occA[oa].start - occB[ob].end);
            if (gapSec < marginSec - 1e-6) {
              crossConflicts.push({
                stationName: occA[oa].stationName,
                localCodeA: occA[oa].localCode, localCodeB: occB[ob].localCode,
                expressCodeA: occA[oa].expressCode, expressCodeB: occB[ob].expressCode,
                startA: occA[oa].start, endA: occA[oa].end,
                startB: occB[ob].start, endB: occB[ob].end,
                gapSec: Math.round(gapSec * 10) / 10,
                reason: '双向共用待避线占用间隔不足 ' + marginSec + ' 秒'
              });
            }
          }
        }
      }
    }

    var waitEvents = events.filter(function (ev) { return ev.kind === 'wait'; });
    var passEvents = events.filter(function (ev) { return ev.kind === 'pass'; });
    var totalWait = 0, maxWait = 0, maxWaitEvent = null;
    var affected = {};
    for (var w = 0; w < waitEvents.length; w++) {
      totalWait += waitEvents[w].waitSec;
      if (waitEvents[w].waitSec > maxWait) { maxWait = waitEvents[w].waitSec; maxWaitEvent = waitEvents[w]; }
      affected[waitEvents[w].localCode] = true;
    }
    var affectedLocals = Object.keys(affected).length;
    // 跨日标记覆盖事件表 / 冲突表中所有展示时刻（快车时刻、慢车到达、原定 / 调整后发车等）
    var lastEventSec = 0;
    function bump(t) { if (isFinite(t) && t > lastEventSec) lastEventSec = t; }
    for (var a = 0; a < events.length; a++) {
      bump(events[a].expressSec);
      bump(events[a].localArrSec);
      bump(events[a].localNaturalDepSec);
      bump(events[a].localDepSec);
    }
    for (var cc = 0; cc < conflicts.length; cc++) {
      bump(conflicts[cc].expressSec);
      bump(conflicts[cc].localArrSec);
      bump(conflicts[cc].localDepSec);
    }

    if (!hl.min) warnings.push('所选时段慢车' + (hLocal.found ? '停运（宿主频率 0）' : '无班次，请检查间隔设置') + '，不会产生越行。');
    if (!he.min) warnings.push('所选时段快车' + (hExp.found ? '停运（宿主频率 0）' : '无班次，请检查间隔设置') + '，不会产生越行。');
    if (layout.holdBlockedReason) warnings.push('待避线「' + layout.holdModeLabel + '」：' + layout.holdBlockedReason + '；越行站不可用。');
    if (crossConflicts.length) warnings.push('双向共用待避线：与对向待避占用间隔不足 ' + marginSec + ' 秒共 ' + crossConflicts.length + ' 处。');

    var directionText = layout.direction === 'down' ? '下行' : (baseRoute.loop ? '顺行（环线）' : '上行');

    var summary = {
      lineName: line.name || ('线路 ' + line.num),
      lineColor: line.color || '',
      baseLabel: baseRoute.label || line.name || '慢车交路',
      expressLabel: expRoute.label || expRoute.svc || '快车交路',
      direction: layout.direction,
      directionText: directionText,
      periodIdx: options.periodIdx,
      periodLabel: period.label,
      marginSec: marginSec,
      startMin: options.startMin,
      endMin: options.endMin,
      localHeadwayMin: hl.min,
      expressHeadwayMin: he.min,
      localHeadwaySource: hl.source,
      expressHeadwaySource: he.source,
      hostFreqLocal: hLocal.found ? hLocal.f : null,
      hostFreqExpress: hExp.found ? hExp.f : null,
      localCount: locals.length,
      expressCount: expresses.length,
      localRunSec: layout.localRunSec,
      expressRunSec: exp.runSec,
      timeSavedSec: Math.max(0, layout.localRunSec - exp.runSec),
      baseStops: layout.n,
      expressStops: exp.pos.length,
      skippedCount: exp.skipped,
      holdMode: layout.holdMode,
      holdModeLabel: layout.holdModeLabel,
      holdBlockedReason: layout.holdBlockedReason || '',
      crossConflictCount: crossConflicts.length,
      allCandidateCount: layout.allCandidates ? layout.allCandidates.length : layout.candidates.length,
      candidateCount: layout.candidates.length,
      candidateNames: layout.candidates.map(function (c) { return c.name; }),
      eventCount: events.length,
      waitEventCount: waitEvents.length,
      passEventCount: passEvents.length,
      conflictCount: conflicts.length,
      totalWaitSec: totalWait,
      maxWaitSec: maxWait,
      maxWaitEvent: maxWaitEvent ? {
        expressCode: maxWaitEvent.expressCode, localCode: maxWaitEvent.localCode,
        stationName: maxWaitEvent.stationName, waitSec: maxWaitEvent.waitSec, expressSec: maxWaitEvent.expressSec
      } : null,
      affectedLocals: affectedLocals,
      lastEventSec: lastEventSec,
      crossDay: lastEventSec >= DAY_SEC,
      warnings: warnings
    };

    return {
      ok: true,
      error: '',
      options: options,
      line: { id: line.id, num: line.num, name: line.name || '', color: line.color || '' },
      base: { idx: baseRouteIdx, label: baseRoute.label || '', svc: '', stops: layout.n, loop: !!baseRoute.loop },
      express: {
        idx: expRouteIdx, label: expRoute.label || '', svc: expRoute.svc || '',
        stops: exp.pos.length, skipped: exp.skipped, isShort: exp.span.first > 0 || exp.span.last < layout.n - 1
      },
      layout: layout,
      stops: layout.names,
      candidates: layout.candidates,
      locals: locals,
      expresses: expresses,
      events: events,
      conflicts: conflicts,
      crossConflicts: crossConflicts,
      holdModes: HOLD_MODES,
      summary: summary
    };
  }

  function formatClock(sec) {
    var s = Math.round(num(sec, 0));
    var day = Math.floor(s / DAY_SEC);
    var r = s - day * DAY_SEC;
    var h = Math.floor(r / 3600), m = Math.floor((r % 3600) / 60), ss = r % 60;
    var text = pad2(h) + ':' + pad2(m) + ':' + pad2(ss);
    if (day > 0) return (day === 1 ? '次日 ' : '+' + day + 'd ') + text;
    return text;
  }
  function formatShort(sec) {
    var s = Math.max(0, Math.round(num(sec, 0)));
    var day = Math.floor(s / DAY_SEC);
    var r = s - day * DAY_SEC;
    var h = Math.floor(r / 3600), m = Math.floor((r % 3600) / 60);
    var text = pad2(h) + ':' + pad2(m);
    if (day > 0) return (day === 1 ? '次日 ' : '+' + day + 'd ') + text;
    return text;
  }
  function formatDuration(sec) {
    var s = Math.max(0, Math.round(num(sec, 0)));
    if (s < 60) return s + ' 秒';
    var m = Math.floor(s / 60), r = s % 60;
    if (m < 60) return r ? m + ' 分 ' + r + ' 秒' : m + ' 分';
    var h = Math.floor(m / 60);
    m = m % 60;
    return h + ' 小时 ' + pad2(m) + ' 分';
  }
  function formatSeconds(sec) {
    var s = Math.round(num(sec, 0) * 10) / 10;
    return (s === Math.round(s) ? String(Math.round(s)) : s.toFixed(1)) + ' 秒';
  }
  function minutesToInput(min) {
    var m = Math.round(clamp(num(min, 0), 0, DAY_MIN));
    if (m === DAY_MIN) return '23:59';
    return pad2(Math.floor(m / 60)) + ':' + pad2(m % 60);
  }
  function inputToMinutes(text) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(text || '').trim());
    if (!m) return null;
    var h = Number(m[1]), mm = Number(m[2]);
    if (h > 23 || mm > 59) return null;
    return h * 60 + mm;
  }
  function formatHeadway(min) {
    if (min == null) return '—';
    var r = Math.round(min * 10) / 10;
    return (r === Math.round(r) ? String(Math.round(r)) : r.toFixed(1)) + ' 分钟';
  }

  return {
    DAY_SEC: DAY_SEC,
    DAY_MIN: DAY_MIN,
    PERIODS: PERIODS,
    DEFAULTS: DEFAULTS,
    HOLD_MODES: HOLD_MODES,
    FALLBACK_HEADWAY_MIN: FALLBACK_HEADWAY_MIN,
    normalizeHoldMode: normalizeHoldMode,
    holdModeLabel: holdModeLabel,
    normalizeOptions: normalizeOptions,
    routeFleetKeys: routeFleetKeys,
    findFleetLine: findFleetLine,
    findFleetInfo: findFleetInfo,
    hostPeriodFreq: hostPeriodFreq,
    expressFitsBase: expressFitsBase,
    listCandidates: listCandidates,
    buildLayout: buildLayout,
    simulate: simulate,
    generateTripsFor: generateTripsFor,
    buildAtsBoard: buildAtsBoard,
    formatClock: formatClock,
    formatShort: formatShort,
    formatDuration: formatDuration,
    formatSeconds: formatSeconds,
    formatHeadway: formatHeadway,
    minutesToInput: minutesToInput,
    inputToMinutes: inputToMinutes
  };
});
