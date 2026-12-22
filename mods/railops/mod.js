'use strict';
/*
 * RailOps · 《城市与地铁》社区修改版入口（运行图/时刻表 + 实时列车 + 时刻模板 + 车辆段/维保 + ATS 越行待避 + 站台/配线 + 运营/收支 + 客流/断面 只读看板）
 * - 只新增 window.RailOps 命名空间与 ro- 前缀的独立浮层元素，不改宿主既有 UI / 地图 / 渲染 / 引擎 / 存档。
 * - 只读读取 CM.game（城市、时钟、线路、站点、交路时序、车队 trains 与各线 lineInfo 含各时段频率、时刻模板 g.fleet.ops、站点站台/配线字段、经营账本 g.econ、模型客流/OD/断面 g.model），经 postMessage 交给只读页。
 */
(function (CM, window, document) {
  if (!CM || window.RailOps) return;

  var VERSION = '0.6.0';
  var VIEWS = [
    { id: 'board', label: '运行图 / 时刻表', src: 'mods/railops/board/index.html' },
    { id: 'fleet', label: '车辆段 / 维保', src: 'mods/railops/board/fleet/index.html' },
    { id: 'ats', label: 'ATS 越行待避', src: 'mods/railops/board/ats/index.html' },
    { id: 'platform', label: '站台 / 配线', src: 'mods/railops/board/platform/index.html' },
    { id: 'finance', label: '运营 / 收支', src: 'mods/railops/board/finance/index.html' },
    { id: 'traffic', label: '客流 / 断面', src: 'mods/railops/board/traffic/index.html' }
  ];
  var state = null;
  var stateSig = '';
  var subscribers = [];
  var fab = null;
  var overlay = null;
  var frame = null;
  var statusEl = null;
  var frameReady = false;
  var activeView = 'board';
  var open = false;
  var started = false;
  var timer = 0;
  var fleetCacheKey = '';
  var fleetCacheData = null;
  var trafficCacheKey = '';
  var trafficCacheData = null;
  var liveActive = false;      // 「实时列车」子页激活时为 true：提高轮询频率并采集 CM.agents 实时快照
  var modalGuard = null;       // F11：浮层打开时的背景隔离快照（原生 inert；旧 WebView 回退 aria-hidden + tabindex）
  var returnFocusEl = null;    // F11：打开浮层前的焦点，关闭时优先恢复到这里（找不到再回退到胶囊按钮）
  var FOCUSABLE_SEL = 'a[href],button,input,select,textarea,iframe,[tabindex],[contenteditable="true"]';
  var POLL_MS = 800;
  var LIVE_POLL_MS = 500;
  var IDLE_POLL_MS = 1500;     // 面板关闭：只做轻量存在性检查，不再每 800ms 重建整份快照
  var forceFullPoll = false;   // refresh() 在面板关闭时也要求立即全量重读
  function nextPollDelay() {
    if (!open) return IDLE_POLL_MS;
    return (activeView === 'board' && liveActive) ? LIVE_POLL_MS : POLL_MS;
  }

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  function emptyFleetState() {
    return { present: false, nowYm: 0, autoAlloc: false, autoBuy: false, trains: [], lines: [], sourceNote: '宿主未提供车队数据' };
  }

  function readFleetState(g) {
    var fl = g && g.fleet;
    if (!fl || !Array.isArray(fl.trains)) return emptyFleetState();
    var F = CM.Fleet || {};
    var clock = g.clock || {};
    var nowYm = 0;
    try {
      nowYm = typeof g.ym === 'function' ? Number(g.ym()) || 0 : ((Number(clock.y) || 0) * 12 + ((Number(clock.m) || 1) - 1));
    } catch (e) {
      nowYm = (Number(clock.y) || 0) * 12 + ((Number(clock.m) || 1) - 1);
    }
    var rawLines = (g.net && g.net.lines) || {};
    var lineIds = Object.keys(rawLines);
    var routesCount = g.compiled && Array.isArray(g.compiled.routes) ? g.compiled.routes.length : 0;
    var cacheKey = [nowYm, fl.ver || 0, fl.trains.length, lineIds.join(','), routesCount, g.model && g.model.net ? (g.model.net.R || 0) : 0].join('|');
    if (cacheKey === fleetCacheKey && fleetCacheData) return fleetCacheData;

    var modelCache = {};
    function modelInfo(id) {
      if (modelCache[id]) return modelCache[id];
      var m = null;
      try { if (typeof F.model === 'function') m = F.model(id); } catch (e) { m = null; }
      m = m || {};
      var out = {
        id: m.id || id || '',
        name: m.name || id || '未知车型',
        short: m.short || m.name || id || '未知车型',
        cap: Number(m.cap) || 0,
        life: Number(m.life) > 0 ? Number(m.life) : 30,
        maxCars: Number(m.max) || 0,
        kmh: Number(m.kmh) || 0,
        ops: Number(m.ops) > 0 ? Number(m.ops) : 1,
        price: Number(m.price) || 0
      };
      modelCache[id] = out;
      return out;
    }

    // 各线路 / 交路配属与高峰需要汇总（全部来自宿主 CM.Fleet.lineInfo，异常时静默回退为空）
    var infoError = false;
    var svcNames = {};
    var fleetLines = [];
    for (var li = 0; li < lineIds.length; li++) {
      var lid = lineIds[li];
      var line = rawLines[lid] || {};
      var info = [];
      try {
        if (typeof F.lineInfo === 'function') {
          var raw = F.lineInfo(g, lid) || [];
          for (var ri = 0; ri < raw.length; ri++) {
            var s = raw[ri] || {};
            var entry = {
              id: s.id || '',
              name: s.name || s.id || '',
              avail: Number(s.avail) || 0,
              peakNeed: Number(s.peakNeed) || 0,
              floor: Number(s.floor) || 0,
              short: Number(s.short) || 0,
              blocked: Number(s.blocked) || 0,
              slow: Number(s.slow) || 0,
              cycleMin: Number(s.cycleMin) || 0,
              maxCars: Number(s.maxCars) || 0,
              stops: Number(s.stops) || 0,
              dir: Number(s.d) || 0,
              loop: !!(s.rt && s.rt.loop),
              svc: s.svc || '',
              skipped: Number(s.skipped) || 0,
              // 工作日四个时段的只读频率（早高峰 / 平峰 / 晚高峰 / 夜间），来自宿主 lineInfo(s.per)
              per: Array.isArray(s.per) ? s.per.map(function (p) {
                if (!p) return null;
                return {
                  f: Number(p.f) || 0,
                  run: Number(p.run) || 0,
                  needN: Number(p.needN) || 0,
                  capH: Number(p.capH) || 0,
                  load: Number(p.load) || 0,
                  lf: Number(p.lf) || 0
                };
              }) : null
            };
            info.push(entry);
            if (entry.id) svcNames[lid + '|' + entry.id] = entry.name;
          }
        }
      } catch (e) { infoError = true; info = []; }
      var avail = 0, peakNeed = 0, floor = 0, short = 0, blocked = 0, slow = 0;
      for (var k = 0; k < info.length; k++) {
        avail += info[k].avail;
        peakNeed += info[k].peakNeed;
        floor += info[k].floor;
        short += info[k].short;
        blocked += info[k].blocked;
        slow += info[k].slow;
      }
      fleetLines.push({
        id: lid,
        num: Number(line.num) || 0,
        name: line.name || lid,
        color: line.color || '',
        svcCount: info.length,
        avail: avail,
        peakNeed: peakNeed,
        floor: floor,
        short: short,
        blocked: blocked,
        slow: slow,
        info: info.slice(0, 48)
      });
    }

    var trains = [];
    for (var ti = 0; ti < fl.trains.length; ti++) {
      var t = fl.trains[ti] || {};
      var m = modelInfo(t.model);
      var age = 0, residual = 0;
      try {
        if (typeof F.age === 'function') age = Number(F.age(g, t));
        if (!isFinite(age)) age = 0;
      } catch (e) { age = Math.max(0, (nowYm - (Number(t.bought) || nowYm)) / 12); }
      if (!(age >= 0)) age = Math.max(0, (nowYm - (Number(t.bought) || nowYm)) / 12);
      try {
        if (typeof F.residual === 'function') residual = Number(F.residual(g, t));
      } catch (e) { residual = NaN; }
      if (!isFinite(residual)) residual = (Number(t.cost) || 0) * Math.max(0.08, 0.75 * (1 - age / m.life));
      var cars = Number(t.cars) || 0;
      var opsF = m.ops * (age > m.life ? 1.25 : 1);
      var lineId = t.line && rawLines[t.line] ? t.line : '';
      var lineObj = lineId ? rawLines[lineId] : null;
      var bought = Number(t.bought);
      var hasBought = isFinite(bought) && bought > 0;
      trains.push({
        id: t.id || '',
        model: t.model || '',
        modelName: m.name,
        modelShort: m.short,
        cars: cars,
        capPerCar: m.cap,
        capTotal: m.cap * cars,
        maxCars: m.maxCars,
        kmh: m.kmh,
        life: m.life,
        opsBase: m.ops,
        opsF: Math.round(opsF * 1000) / 1000,
        bought: hasBought ? bought : 0,
        boughtYear: hasBought ? Math.floor(bought / 12) : 0,
        boughtMonth: hasBought ? (bought % 12) + 1 : 0,
        cost: Math.round(Number(t.cost) || 0),
        residual: Math.round(residual),
        ageYears: Math.round(age * 100) / 100,
        line: lineId,
        lineName: lineObj ? (lineObj.name || lineId) : '',
        svc: t.svc || '',
        svcName: t.svc ? (svcNames[lineId + '|' + t.svc] || '') : '',
        idle: !lineId
      });
    }

    var data = {
      present: true,
      nowYm: nowYm,
      autoAlloc: !!fl.autoAlloc,
      autoBuy: !!fl.autoBuy,
      infoError: infoError,
      trains: trains,
      lines: fleetLines
    };
    fleetCacheKey = cacheKey;
    fleetCacheData = data;
    return data;
  }

  // 站台 / 配线只读快照：站点建设形式、站厅规模、站台长度（可停编组）、站台形式、站台层、共享站台、能力与商业开发，以及各线编组上限与受阻列车
  function readPlatformState(g) {
    var out = { present: false, stations: [], lines: [], error: '' };
    try {
      var net = g && g.net, rawStations = net && net.stations, rawLines = net && net.lines;
      if (!net || !rawStations) return out;
      var M = CM.Metro || {};
      var mc = (CM.CFG && CM.CFG.metro) || {};
      var typeName = mc.typeName || { underground: '地下', surface: '地面', elevated: '高架' };
      var sizeName = mc.sizeName || { S: '小型', M: '中型', L: '大型', XL: '超大型' };
      var pfName = M.pfName || { island: '岛式', side: '侧式', spanish: '一岛两侧' };
      var carsBySize = mc.carsBySize || { S: 4, M: 6, L: 8 };
      var todLevels = (CM.TOD && CM.TOD.LEVELS) || [];
      var compiled = g.compiled || {};
      var stIdxList = Array.isArray(compiled.stations) ? compiled.stations : null;
      var sIndex = compiled.sIndex || null;
      function cIndex(sid) {
        if (sIndex && typeof sIndex.get === 'function') { var v = sIndex.get(sid); if (v != null) return v; }
        if (stIdxList) { for (var i = 0; i < stIdxList.length; i++) if (stIdxList[i] && stIdxList[i].id === sid) return i; }
        return -1;
      }
      function lineNameOf(lid) { var L = rawLines[lid]; return L ? (L.name || lid) : lid; }
      // 站点服务线路（优先编译结果 stationLines，退回扫描区段）
      var segLines = {};
      if (net.segments) {
        var segs = net.segments;
        for (var se in segs) {
          if (!Object.prototype.hasOwnProperty.call(segs, se)) continue;
          var sg = segs[se]; if (!sg || !sg.line) continue;
          if (!segLines[sg.a]) segLines[sg.a] = [];
          if (!segLines[sg.b]) segLines[sg.b] = [];
          if (segLines[sg.a].indexOf(sg.line) < 0) segLines[sg.a].push(sg.line);
          if (segLines[sg.b].indexOf(sg.line) < 0) segLines[sg.b].push(sg.line);
        }
      }
      var infos = [];
      for (var sid in rawStations) {
        if (!Object.prototype.hasOwnProperty.call(rawStations, sid)) continue;
        var st = rawStations[sid];
        if (!st || st.v) continue;
        var idx = cIndex(sid);
        var lineIds = [];
        try {
          if (idx >= 0 && Array.isArray(compiled.stationLines) && compiled.stationLines[idx]) {
            var sl = compiled.stationLines[idx];
            if (typeof sl.forEach === 'function') sl.forEach(function (x) { lineIds.push(x); });
            else if (Array.isArray(sl)) lineIds = sl.slice();
          }
        } catch (e1) { lineIds = []; }
        if (!lineIds.length && segLines[sid]) lineIds = segLines[sid].slice();
        lineIds.sort(function (a, b) { return (Number((rawLines[a] || {}).num) || 0) - (Number((rawLines[b] || {}).num) || 0); });
        var pl = 'M';
        try { pl = typeof M.platLen === 'function' ? M.platLen(st) : (st.pl || (st.size === 'XL' ? 'L' : (st.size === 'S' || st.size === 'L' ? st.size : 'M'))); } catch (e2) { pl = st.pl || 'M'; }
        var pf = 'island';
        try { pf = typeof M.platForm === 'function' ? M.platForm(st) : (st.pf || (st.type === 'underground' ? 'island' : 'side')); } catch (e3) { pf = st.pf || 'island'; }
        var carsMax = 0;
        try { if (typeof M.platCars === 'function') carsMax = Number(M.platCars(net, sid)) || 0; } catch (e4) { carsMax = 0; }
        if (!carsMax) carsMax = Number(carsBySize[pl]) || 0;
        var levels = [];
        try { levels = typeof M.stationLevels === 'function' ? M.stationLevels(net, sid) : [st.type]; } catch (e5) { levels = [st.type]; }
        var levelsText = levels.map(function (t) { return typeName[t] || t; }).join(' + ');
        var levelByLine = [];
        if (st.lv) {
          for (var lvLid in st.lv) {
            if (!Object.prototype.hasOwnProperty.call(st.lv, lvLid)) continue;
            if (st.lv[lvLid] && st.lv[lvLid] !== st.type) levelByLine.push({ line: lineNameOf(lvLid), type: st.lv[lvLid], typeName: typeName[st.lv[lvLid]] || st.lv[lvLid] });
          }
        }
        var sharedWith = Array.isArray(st.xp) && st.xp.length === 2 ? st.xp.slice() : [];
        var capG = 0, capX = 0;
        try {
          if (idx >= 0 && compiled.capG && compiled.capG.length > idx) capG = Number(compiled.capG[idx]) || 0;
          if (idx >= 0 && compiled.capX && compiled.capX.length > idx) capX = Number(compiled.capX[idx]) || 0;
        } catch (e6) { capG = 0; capX = 0; }
        if (!capG) capG = Number((mc.stationCap || {})[st.size]) || 0;
        if (!capX) capX = Number((mc.xferCap || {})[st.size]) || 0;
        var tod = Number(st.tod) || 0;
        infos.push({
          id: sid,
          name: st.name || sid,
          lines: lineIds,
          lineNames: lineIds.map(lineNameOf),
          type: st.type || '',
          typeName: typeName[st.type] || st.type || '',
          size: st.size || '',
          sizeName: sizeName[st.size] || st.size || '',
          pl: pl,
          carsMax: carsMax,
          pf: pf,
          pfName: pfName[pf] || pf || '',
          levels: levels,
          levelsText: levelsText,
          levelByLine: levelByLine,
          shared: sharedWith.length === 2,
          sharedLines: sharedWith,
          sharedNames: sharedWith.map(lineNameOf),
          capG: Math.round(capG),
          capX: Math.round(capX),
          tod: tod,
          todName: (todLevels[tod] && todLevels[tod].name) || '未开发',
          isXfer: lineIds.length >= 2
        });
      }
      var fleet = readFleetState(g);
      var flById = {};
      (fleet.lines || []).forEach(function (l) { flById[l.id] = l; });
      var routeList = Array.isArray(compiled.routes) ? compiled.routes : [];
      var lineOut = [];
      for (var lid in rawLines) {
        if (!Object.prototype.hasOwnProperty.call(rawLines, lid)) continue;
        var L = rawLines[lid] || {};
        var baseCars = 0, anyCars = 0, stCount = 0;
        for (var ri = 0; ri < routeList.length; ri++) {
          var rt = routeList[ri];
          if (!rt || rt.lineId !== lid) continue;
          var c = Number(rt.cars) || 0;
          if (c > anyCars) anyCars = c;
          if (!rt.svc && c > baseCars) baseCars = c;
          if (!rt.svc && Array.isArray(rt.stIds) && rt.stIds.length > stCount) stCount = rt.stIds.length;
        }
        var fl = flById[lid] || null;
        lineOut.push({
          id: lid,
          num: Number(L.num) || 0,
          name: L.name || lid,
          color: L.color || '',
          stationCount: stCount,
          carsLimit: baseCars || anyCars,
          assigned: fl ? fl.avail : 0,
          blocked: fl ? fl.blocked : 0
        });
      }
      lineOut.sort(function (a, b) { return a.num - b.num; });
      out.present = true;
      out.stations = infos;
      out.lines = lineOut;
    } catch (err) {
      out.error = String(err && err.message || err);
      out.present = out.stations.length > 0;
    }
    return out;
  }

  // 运营 / 收支只读快照：资金、票价、满意度、月账（ledger）与当月进度（cur）；全部来自宿主 g.econ
  function readEconomyState(g) {
    var out = { present: false, free: false, mode: '', funds: 0, capex: 0, fare: { flat: 0, mode: 'flat' }, sat: 0, ledger: [], ledgerCount: 0, cur: null, error: '' };
    try {
      var e = g && g.econ;
      if (!e) return out;
      out.present = true;
      out.mode = e.mode || '';
      out.free = e.mode === 'free';
      out.funds = Number(e.funds) || 0;
      out.capex = Number(e.capex) || 0;
      var f = e.fare || {};
      out.fare = { flat: Number(f.flat) || 0, mode: f.mode || 'flat' };
      out.sat = Number(e.sat) || 0;
      function row(r) {
        if (!r) return null;
        return {
          y: Number(r.y) || 0, m: Number(r.m) || 0,
          start: Number(r.start) || 0, end: Number(r.end) || 0,
          grant: Number(r.grant) || 0, fare: Number(r.fare) || 0,
          commerce: Number(r.commerce) || 0,
          reward: Number(r.reward) || 0, ppp: Number(r.ppp) || 0, fleetSale: Number(r.fleetSale) || 0,
          ops: Number(r.ops) || 0, todCost: Number(r.todCost) || 0,
          build: (Number(r.construction) || 0) + (Number(r.demolition) || 0) + (Number(r.upgrade) || 0) + (Number(r.relocation) || 0),
          bond: Number(r.bond) || 0, interest: Number(r.interest) || 0, principal: Number(r.principal) || 0, penalty: Number(r.penalty) || 0,
          days: Number(r.days) || 0, closed: !!r.closed
        };
      }
      var led = Array.isArray(e.ledger) ? e.ledger : [];
      out.ledgerCount = led.length;
      out.ledger = led.slice(-72).map(row).filter(Boolean);
      out.cur = row(e.cur);
    } catch (err) {
      out.error = String(err && err.message || err);
    }
    return out;
  }

  // 实时在线列车只读快照：直接读取宿主正在仿真的 CM.agents（trains / groups / vt），不做任何写入；
  // 仅当浮层打开、当前为「运行图 / 时刻表」顶层页且「实时列车」子页激活时才会被采集。
  function readLiveState(g) {
    var out = { present: false, paused: false, vt: 0, trains: [], groups: [], error: '' };
    try {
      var A = CM.agents;
      if (!A || !Array.isArray(A.trains)) return out;
      out.paused = !!(g && Number(g.speed) === 0);
      var net = A.netRef, C = net && net.C;
      if (!C || !Array.isArray(C.routes) || !Array.isArray(C.stations)) return out;
      out.present = true;
      out.vt = Math.round((Number(A.vt) || 0) * 10) / 10;
      var stations = C.stations, routes = C.routes;
      var rawLines = (g && g.net && g.net.lines) || {};
      var F = CM.Fleet || {};
      var shortOf = (typeof F.shortOf === 'function') ? F.shortOf : function (m) { return m && (m.short || m.name) || ''; };
      function round1(v) { return Math.round(v * 10) / 10; }
      function lineMeta(lid) { var L = rawLines[lid] || {}; return { name: L.name || lid || '', color: L.color || '', num: Number(L.num) || 0 }; }
      function stName(idx) { var s = stations[idx]; return s ? (s.name || '') : ''; }

      // 交路分组（线路 / 交路 / 方向）：在线数按车所属 gkey 统计
      var grpOut = [], grpByKey = {};
      if (A.groups && typeof A.groups.forEach === 'function') {
        A.groups.forEach(function (gr) {
          if (!gr || !gr.rt) return;
          var rt = gr.rt, lm = lineMeta(rt.lineId);
          var hSec = Number(gr.h);
          var dir = Number(gr.dir) || 0;
          var item = {
            key: gr.key || '',
            lineId: rt.lineId || '',
            lineNum: lm.num,
            lineName: lm.name,
            color: rt.color || lm.color || '',
            routeIdx: Number(gr.r) || 0,
            routeId: Number(rt.id) || 0,
            label: rt.label || lm.name || '交路',
            svc: rt.svc || '',
            loop: !!rt.loop,
            dir: dir,
            dirName: rt.loop ? (dir === 0 ? '顺行' : '逆行') : '双向',
            stops: Array.isArray(rt.stIdx) ? rt.stIdx.length : 0,
            online: 0,
            need: Math.max(0, Number(gr.need) || 0),
            headwaySec: isFinite(hSec) && hSec > 0 ? round1(hSec) : 0,
            cycleSec: round1(Number(gr.cycle) || 0),
            lastDepSec: Number(gr.lastDep) || 0,
            lastDepAgeSec: null
          };
          grpByKey[item.key] = item;
          grpOut.push(item);
        });
      }

      var trainsOut = [];
      var list = A.trains;
      for (var i = 0; i < list.length; i++) {
        var t = list[i];
        if (!t || t.dying || !t.g || !t.g.rt) continue;
        var gr2 = t.g, rt2 = gr2.rt;
        var legs = gr2.legs || [];
        var li = Math.max(0, Math.min(legs.length - 1, Number(t.leg) || 0));
        var L = legs[li];
        if (!L) continue;
        var n = Array.isArray(rt2.stIdx) ? rt2.stIdx.length : 0;
        var k = Number(L.k) || 0;
        var rev = !!L.rev;
        var nextIdx, prevIdx;
        if (rt2.loop) {
          nextIdx = rev ? rt2.stIdx[k] : rt2.stIdx[(k + 1) % n];
          prevIdx = rev ? rt2.stIdx[(k + 1) % n] : rt2.stIdx[k];
        } else {
          nextIdx = rev ? rt2.stIdx[k] : rt2.stIdx[k + 1];
          prevIdx = rev ? rt2.stIdx[k + 1] : rt2.stIdx[k];
        }
        var T = Number(L.T) || 0;
        var tt = Number(t.t) || 0;
        var stateCode = tt < 0 ? 'hold' : (tt >= T ? 'dwell' : 'run');
        var prog = stateCode === 'hold' ? 0 : (stateCode === 'dwell' ? 1 : (T > 0 ? Math.max(0, Math.min(1, tt / T)) : 0));
        var spd = 0, pax = 0, cap = 0;
        try { if (typeof A.trainSpeed === 'function') spd = Number(A.trainSpeed(t)) || 0; } catch (e1) { spd = 0; }
        try { if (typeof A.trainPassengers === 'function') pax = Number(A.trainPassengers(t)) || 0; } catch (e2) { pax = 0; }
        try { if (CM.Agents && typeof CM.Agents.trainCapacity === 'function') cap = Number(CM.Agents.trainCapacity(t)) || 0; } catch (e3) { cap = 0; }
        if (!(cap > 0)) cap = Number(rt2.cap) || 0;
        var lm2 = lineMeta(rt2.lineId);
        var isLoop = !!rt2.loop;
        var gdir = Number(gr2.dir) || 0;
        var dirCode = isLoop ? (gdir === 0 ? 'cw' : 'ccw') : (rev ? 'down' : 'up');
        var dirText = isLoop ? (gdir === 0 ? '顺行' : '逆行') : (rev ? '下行' : '上行');
        var cars = Number(t.cars) || Number(rt2.cars) || 0;
        var mdlShort = t.mdl ? String(shortOf(t.mdl) || t.mdl.name || '') : '';
        var trOut = {
          id: t.id != null ? t.id : 0,
          code: t.id != null ? ('#' + t.id) : '',
          lineId: rt2.lineId || '',
          lineNum: lm2.num,
          lineName: lm2.name,
          color: rt2.color || lm2.color || '',
          routeIdx: Number(gr2.r) || 0,
          routeId: Number(rt2.id) || 0,
          routeLabel: rt2.label || lm2.name || '交路',
          svc: rt2.svc || '',
          loop: isLoop,
          dir: dirCode,
          dirText: dirText,
          state: stateCode,
          k: k,
          rev: rev,
          prevName: stName(prevIdx),
          nextName: stName(nextIdx),
          progress: Math.round(prog * 1000) / 1000,
          speedKmh: Math.round(spd * 3.6),
          pax: Math.round(pax),
          cap: Math.round(cap),
          load: cap > 0 ? Math.round((pax / cap) * 1000) / 1000 : 0,
          cars: cars,
          modelShort: mdlShort
        };
        trainsOut.push(trOut);
        var gk = t.gkey || '';
        if (grpByKey[gk]) grpByKey[gk].online++;
      }

      for (var gi = 0; gi < grpOut.length; gi++) {
        var it = grpOut[gi];
        if (it.lastDepSec > -1e8) it.lastDepAgeSec = Math.max(0, round1(out.vt - it.lastDepSec));
      }
      grpOut.sort(function (a, b) {
        return (a.lineNum - b.lineNum) || (a.lineId < b.lineId ? -1 : a.lineId > b.lineId ? 1 : 0) || (a.routeIdx - b.routeIdx) || (a.dir - b.dir);
      });
      trainsOut.sort(function (a, b) {
        return (a.lineNum - b.lineNum) || (a.routeIdx - b.routeIdx) || (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0) || ((Number(a.id) || 0) - (Number(b.id) || 0));
      });
      out.trains = trainsOut;
      out.groups = grpOut;
    } catch (err) {
      out.error = String((err && err.message) || err);
      out.present = out.trains.length > 0;
    }
    return out;
  }

  // 时刻模板只读快照：读取宿主 g.fleet.ops（智能 / 手动模式与各交路四时段投入列车数）与各线 lineInfo（实际频率 / 需要列车 / 单列定员 / 运能）
  function readOpsState(g) {
    var out = { present: false, lines: [], error: '' };
    try {
      var fl = g && g.fleet;
      var rawLines = (g && g.net && g.net.lines) || {};
      if (!fl || !rawLines) return out;
      var F = CM.Fleet || {};
      var lidList = Object.keys(rawLines);
      if (!lidList.length) { out.present = true; return out; }
      var lines = [];
      for (var i = 0; i < lidList.length; i++) {
        var lid = lidList[i], L = rawLines[lid] || {};
        var o = fl.ops && fl.ops[lid] ? fl.ops[lid] : null;
        var raw = [];
        try { if (typeof F.lineInfo === 'function') raw = F.lineInfo(g, lid) || []; } catch (e1) { raw = []; }
        var routes = [];
        for (var r = 0; r < raw.length; r++) {
          var s = raw[r] || {};
          var per = null;
          if (Array.isArray(s.per)) {
            per = [];
            for (var p = 0; p < 4; p++) {
              var pp = s.per[p];
              per.push(pp ? {
                f: Number(pp.f) || 0,
                run: Number(pp.run) || 0,
                needN: Number(pp.needN) || 0,
                capH: Number(pp.capH) || 0,
                load: Number(pp.load) || 0,
                lf: Number(pp.lf) || 0
              } : null);
            }
          }
          var nArr = null;
          if (o && o.n && s.id && Array.isArray(o.n[s.id])) {
            nArr = [];
            for (var q = 0; q < 4; q++) {
              var v = o.n[s.id][q];
              nArr.push(v == null || !isFinite(Number(v)) ? null : Math.max(0, Math.round(Number(v))));
            }
          }
          routes.push({
            id: s.id || '', name: s.name || s.id || '', svc: s.svc || '',
            skipped: Number(s.skipped) || 0, stops: Number(s.stops) || 0,
            dir: Number(s.d) || 0, loop: !!(s.rt && s.rt.loop),
            cycleMin: Number(s.cycleMin) || 0,
            avail: Number(s.avail) || 0, peakNeed: Number(s.peakNeed) || 0,
            short: Number(s.short) || 0, maxCars: Number(s.maxCars) || 0,
            per: per, n: nArr
          });
        }
        lines.push({
          id: lid, num: Number(L.num) || 0, name: L.name || lid, color: L.color || '',
          mode: o && o.mode === 'manual' ? 'manual' : 'auto',
          hasOps: !!o, routes: routes.slice(0, 48)
        });
      }
      lines.sort(function (a, b) { return (a.num - b.num) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
      out.present = true;
      out.lines = lines;
    } catch (err) {
      out.error = String((err && err.message) || err);
    }
    return out;
  }

  // 客流 / 断面只读快照：读取宿主仿真模型 g.model（OD 小区出行、各线主线各区间的断面客流 / 频率 / 满载率、各站厅闸机 / 换乘 / 站台利用率与瓶颈）
  function readTrafficState(g) {
    var out = {
      present: false, ready: false, stale: false, dayType: '', trafficReady: null,
      daily: null, sections: [], stations: [], stationCount: 0,
      od: [], odTotal: 0, odPairCount: 0, odAvailable: false, error: ''
    };
    try {
      var m = g && g.model;
      if (!m || !m.net || !m.net.C) return out;
      var net = m.net, C = net.C;
      var res = m.live || (typeof m.resultsFor === 'function' ? m.resultsFor(m.dayType) : null);
      var per = res && Array.isArray(res.per) ? res.per : null;
      if (!per || !per.length) return out;
      var cacheKey = [m.version || 0, m.cycles || 0, m.dayType || '', m.dailyStale ? 1 : 0, net.nE || 0, net.R || 0, (g.fleet && g.fleet.ver) || 0].join('|');
      if (cacheKey === trafficCacheKey && trafficCacheData) return trafficCacheData;

      out.present = true;
      out.ready = typeof m.trafficReady === 'function' ? !!m.trafficReady() : true;
      out.trafficReady = out.ready;
      out.stale = !!m.dailyStale;
      out.dayType = m.dayType === 'we' ? 'we' : 'wd';
      var Model = CM.Model || {};
      var CFGm = CM.CFG || {};
      var rawLines = (g && g.net && g.net.lines) || {};
      var daily = m.daily || m.dailyNow || null;
      if (daily) {
        out.daily = {
          trips: Math.round(Number(daily.trips) || 0),
          metro: Math.round(Number(daily.metro) || 0),
          metroShare: Number(daily.metroShare) || 0,
          carKm: Math.round(Number(daily.carKm) || 0)
        };
      }

      // ---- 各线主线交路断面（四时段 × 双向） ----
      var routes = Array.isArray(C.routes) ? C.routes : [];
      var pickByLine = {};
      for (var r = 0; r < routes.length; r++) {
        var rt = routes[r];
        if (!rt || !rt.lineId || !Array.isArray(rt.stIdx)) continue;
        var prev = pickByLine[rt.lineId];
        if (prev == null) { pickByLine[rt.lineId] = r; continue; }
        var prt = routes[prev];
        var better = (!rt.svc && prt.svc) || ((!!rt.svc === !!prt.svc) && rt.stIdx.length > prt.stIdx.length);
        if (better) pickByLine[rt.lineId] = r;
      }
      var sections = [];
      for (var lid in pickByLine) {
        if (!Object.prototype.hasOwnProperty.call(pickByLine, lid)) continue;
        var ri = pickByLine[lid], route = routes[ri], re = net.rideEdge && net.rideEdge[ri];
        if (!route || !re) continue;
        var n = route.stIdx.length;
        if (n < 2) continue;
        var stNames = [], stIds = [];
        for (var k = 0; k < n; k++) {
          var cs = C.stations[route.stIdx[k]] || {};
          stNames.push(cs.name || cs.id || ('站 ' + (k + 1)));
          stIds.push(cs.id || '');
        }
        var cap = Number(route.cap) || 0;
        try { if (typeof m.capOf === 'function') cap = Number(m.capOf(ri, net)) || cap; } catch (e0) { /* 保留 route.cap */ }
        var dirDefs = [];
        if (route.loop) {
          var cwNames = [], ccwNames = [];
          for (var a = 0; a < n; a++) cwNames.push(stNames[a]);
          ccwNames.push(stNames[0]);
          for (var b = n - 1; b >= 1; b--) ccwNames.push(stNames[b]);
          dirDefs.push({ key: 'cw', text: '顺行', names: cwNames, ids: stIds.slice(), edges: (function () {
            var arr = []; for (var j = 0; j < n; j++) arr.push({ e: re[2 * j], to: (j + 1) % n }); return arr;
          })() });
          dirDefs.push({ key: 'ccw', text: '逆行', names: ccwNames, ids: (function () { var a2 = [stIds[0]]; for (var j2 = n - 1; j2 >= 1; j2--) a2.push(stIds[j2]); return a2; })(), edges: (function () {
            var arr = []; var order = [0]; for (var j3 = n - 1; j3 >= 1; j3--) order.push(j3);
            for (var j4 = 0; j4 < n; j4++) { var fromI = order[j4], toI = order[(j4 + 1) % n]; arr.push({ e: re[2 * toI + 1], to: toI }); }
            return arr;
          })() });
        } else {
          var upEdges = [], downEdges = [], downNames = [], downIds = [];
          for (var u = 0; u < n - 1; u++) upEdges.push({ e: re[2 * u], to: u + 1 });
          for (var v = n - 2; v >= 0; v--) downEdges.push({ e: re[2 * v + 1], to: v });
          for (var w = n - 1; w >= 0; w--) { downNames.push(stNames[w]); downIds.push(stIds[w]); }
          dirDefs.push({ key: 'up', text: '上行', names: stNames.slice(), ids: stIds.slice(), edges: upEdges });
          dirDefs.push({ key: 'down', text: '下行', names: downNames, ids: downIds, edges: downEdges });
        }
        var dirs = [];
        for (var di = 0; di < dirDefs.length; di++) {
          var dd = dirDefs[di];
          var segsByP = [[], [], [], []];
          for (var p = 0; p < 4; p++) {
            var P = per[p], loadArr = P && P.load ? P.load : null;
            var f = 0;
            try {
              if (typeof Model.dirFreq === 'function') f = Number(Model.dirFreq(P, net, ri, route.loop ? (dd.key === 'ccw' ? 1 : 0) : 0)) || 0;
              else f = Number(P && P.freq ? P.freq[ri] : 0) || 0;
            } catch (eF) { f = Number(P && P.freq ? P.freq[ri] : 0) || 0; }
            var fR = Math.round(f * 100) / 100;
            var capH = f * cap;
            for (var gi = 0; gi < dd.edges.length; gi++) {
              var edge = dd.edges[gi].e;
              var load = loadArr ? Number(loadArr[edge]) || 0 : 0;
              var lf = capH > 1e-9 ? load / capH : (load > 0 ? 9 : 0);
              segsByP[p].push({
                from: dd.names[gi], to: dd.names[gi + 1],
                load: Math.round(load * 10) / 10,
                freq: fR,
                capH: Math.round(capH),
                lf: Math.round(lf * 1000) / 1000
              });
            }
          }
          dirs.push({ key: dd.key, text: dd.text, names: dd.names, segments: segsByP });
        }
        sections.push({
          lineId: lid,
          lineName: (rawLines[lid] && rawLines[lid].name) || lid,
          lineNum: (rawLines[lid] && Number(rawLines[lid].num)) || 0,
          color: (rawLines[lid] && rawLines[lid].color) || '',
          routeLabel: route.label || '',
          stationCount: n,
          trainCap: Math.round(cap),
          dirs: dirs
        });
      }
      sections.sort(function (a, b) { return (a.lineNum - b.lineNum) || (a.lineId < b.lineId ? -1 : 1); });
      out.sections = sections;

      // ---- 站厅瓶颈（工作日常态日汇总：进/出/换乘、高峰、闸机 / 换乘 / 站台能力与利用率） ----
      var sd = (m.dailyStale ? null : (m.stDailyWk || m.stDaily)) || null;
      if (sd && sd.inn && sd.inn.length) {
        var capG = C.capG, capX = C.capX, capP = C.capP;
        var stationOut = [];
        for (var si = 0; si < C.stations.length; si++) {
          var st = C.stations[si] || {};
          var inn = Number(sd.inn[si]) || 0, out2 = Number(sd.out[si]) || 0, xfer = Number(sd.xfer[si]) || 0, peak = Number(sd.peak[si]) || 0;
          var total = inn + out2 + xfer;
          var lineIds = [];
          try {
            var sl = C.stationLines && C.stationLines[si];
            if (sl) {
              if (typeof sl.forEach === 'function') sl.forEach(function (x) { lineIds.push(x); });
              else if (Array.isArray(sl)) lineIds = sl.slice();
            }
          } catch (eS) { lineIds = []; }
          var lineNames = lineIds.map(function (id) { var L2 = rawLines[id]; return L2 ? (L2.name || id) : id; });
          var gateP = Number(sd.gate && sd.gate[si]) || 0, xpP = Number(sd.xp && sd.xp[si]) || 0, platP = Number(sd.plat && sd.plat[si]) || 0;
          var gC = capG ? Number(capG[si]) || 0 : 0, xC = capX ? Number(capX[si]) || 0 : 0, pC = capP ? Number(capP[si]) || 0 : 0;
          var ratio = 0;
          try { ratio = typeof Model.stRatio === 'function' ? Number(Model.stRatio(sd, si, C)) || 0 : Number(sd.ratio && sd.ratio[si]) || 0; } catch (eR) { ratio = Number(sd.ratio && sd.ratio[si]) || 0; }
          var worst = 'gate', worstR = gC > 0 ? gateP / gC : 0;
          if (xC > 0 && xpP / xC > worstR) { worst = 'xfer'; worstR = xpP / xC; }
          if (pC > 0 && platP / pC > worstR) { worst = 'plat'; worstR = platP / pC; }
          try {
            if (typeof Model.stBottleneck === 'function') {
              var bn = Model.stBottleneck(sd, si, C);
              if (bn && bn.worst) { worst = bn.worst.kind; worstR = Number(bn.worst.r) || 0; }
            }
          } catch (eB) { /* 保留按能力估算 */ }
          if (!(total > 0) && !(ratio > 0)) continue;
          stationOut.push({
            id: st.id || '', name: st.name || '', lineNames: lineNames,
            dailyIn: Math.round(inn), dailyOut: Math.round(out2), dailyXfer: Math.round(xfer), dailyTotal: Math.round(total),
            peak: Math.round(peak),
            gate: { peak: Math.round(gateP), cap: Math.round(gC), r: gC > 0 ? Math.round(gateP / gC * 1000) / 1000 : 0 },
            xfer: { peak: Math.round(xpP), cap: Math.round(xC), r: xC > 0 ? Math.round(xpP / xC * 1000) / 1000 : 0 },
            plat: { peak: Math.round(platP), cap: Math.round(pC), r: pC > 0 ? Math.round(platP / pC * 1000) / 1000 : 0 },
            ratio: Math.round(ratio * 1000) / 1000,
            worst: worst
          });
        }
        stationOut.sort(function (a, b) { return (b.ratio - a.ratio) || (b.dailyTotal - a.dailyTotal); });
        out.stationCount = stationOut.length;
        out.stations = stationOut.slice(0, 120);
      }

      // ---- OD 小区出行 → 最近站聚合（mod 侧聚合口径，非精确站间 OD） ----
      var od = m.od;
      if (od && od.start && od.dest && od.t && m.zCx && m.zCy && C.stations && C.stations.length) {
        out.odAvailable = true;
        var Z = Number(m.Z) || 0;
        var WALK = 4.5;
        try { WALK = (Number(CFGm.walk && CFGm.walk.maxAccessM) || 750) / (Number(CFGm.CELL_M) || 100); } catch (eW) { WALK = 4.5; }
        var nS = C.stations.length;
        var zoneStation = new Int16Array(Z);
        for (var z = 0; z < Z; z++) {
          var zx = Number(m.zCx[z]) || 0, zy = Number(m.zCy[z]) || 0, best = WALK, bi = -1;
          for (var sj = 0; sj < nS; sj++) {
            var sst = C.stations[sj];
            var dx = (Number(sst.x) || 0) - zx, dy = (Number(sst.y) || 0) - zy;
            var dist = Math.sqrt(dx * dx + dy * dy);
            if (dist < best) { best = dist; bi = sj; }
          }
          zoneStation[z] = bi >= 0 ? bi : -1;
        }
        var NQ = Array.isArray(od.t) ? od.t.length : 0;
        var pairMap = {}, odTotal = 0, pairCount = 0;
        for (var oz = 0; oz < Z; oz++) {
          var so = zoneStation[oz];
          if (so < 0) continue;
          var k0 = Number(od.start[oz]) || 0, k1 = Number(od.start[oz + 1]) || 0;
          for (var kk = k0; kk < k1; kk++) {
            var dz = od.dest[kk];
            if (!(dz >= 0 && dz < Z)) continue;
            var sdz = zoneStation[dz];
            if (sdz < 0 || sdz === so) continue;
            var v = 0;
            for (var q = 0; q < NQ; q++) {
              var arr = od.t[q];
              if (arr) v += Number(arr[kk]) || 0;
            }
            if (!(v > 0)) continue;
            var pk = so + '|' + sdz;
            if (!pairMap[pk]) { pairMap[pk] = { f: so, t: sdz, v: 0 }; pairCount++; }
            pairMap[pk].v += v;
            odTotal += v;
          }
        }
        var list = [];
        for (var pk2 in pairMap) if (Object.prototype.hasOwnProperty.call(pairMap, pk2)) list.push(pairMap[pk2]);
        list.sort(function (a2, b2) { return b2.v - a2.v; });
        out.od = list.slice(0, 40).map(function (x) {
          var sa = C.stations[x.f] || {}, sb = C.stations[x.t] || {};
          return {
            from: sa.name || sa.id || '',
            to: sb.name || sb.id || '',
            trips: Math.round(x.v),
            share: odTotal > 0 ? Math.round(x.v / odTotal * 10000) / 10000 : 0
          };
        });
        out.odTotal = Math.round(odTotal);
        out.odPairCount = pairCount;
      }

      trafficCacheKey = cacheKey;
      trafficCacheData = out;
    } catch (err) {
      out.error = String((err && err.message) || err);
    }
    return out;
  }

  function readHostState() {
    var g = CM.game, net = g && g.net, clock = g && g.clock;
    if (!g || !net || !clock) return null;
    var compiled = g.compiled || {};
    var rawStations = net.stations || {};
    var stations = {};
    var stationCount = 0;
    for (var sid in rawStations) {
      if (!Object.prototype.hasOwnProperty.call(rawStations, sid)) continue;
      var st = rawStations[sid];
      if (!st || st.v) continue;
      stations[sid] = { name: st.name || sid };
      stationCount++;
    }
    var routes = Array.isArray(compiled.routes) ? compiled.routes : [];

    function summarizeRoute(r) {
      var stIds = Array.isArray(r.stIds) ? r.stIds.slice() : [];
      var names = stIds.map(function (id) {
        return (stations[id] && stations[id].name) || (rawStations[id] && rawStations[id].name) || id;
      });
      return {
        id: Number(r.id) || 0,
        label: r.label || '',
        svc: r.svc || '',
        loop: !!r.loop,
        branch: !!r.branch,
        main: !!r.main,
        skipped: Number(r.skipped) || 0,
        cars: Number(r.cars) || 0,
        cap: Number(r.cap) || 0,
        kmh: Number(r.kmh) || 0,
        dwell: Number(r.dwell) || 0,
        runSec: Number(r.runSec) || 0,
        cycleSec: Number(r.cycleSec) || 0,
        stIds: stIds,
        stationNames: names,
        legSec: Array.isArray(r.legSec) ? r.legSec.slice() : [],
        dw: Array.isArray(r.dw) ? r.dw.slice() : null,
        stopDist: Array.isArray(r.stopDist) ? r.stopDist.slice() : null
      };
    }

    var rawLines = net.lines || {};
    var lines = [];
    var lineIds = Object.keys(rawLines);
    for (var i = 0; i < lineIds.length; i++) {
      var lid = lineIds[i], line = rawLines[lid] || {};
      var lr = [];
      for (var j = 0; j < routes.length; j++) {
        if (routes[j] && routes[j].lineId === lid) lr.push(summarizeRoute(routes[j]));
      }
      var primary = null;
      for (var k = 0; k < lr.length; k++) {
        if (!primary || lr[k].stIds.length > primary.stIds.length) primary = lr[k];
      }
      lines.push({
        id: lid,
        num: Number(line.num) || 0,
        name: line.name || lid,
        color: line.color || '',
        stationIds: primary ? primary.stIds.slice() : [],
        stationNames: primary ? primary.stationNames.slice() : [],
        routeCount: lr.length,
        holdMode: line.holdMode || '',
        routes: lr.slice(0, 48)
      });
    }

    var city = '';
    try {
      city = (g.mapId && typeof CM.mapDisplayName === 'function') ? CM.mapDisplayName(g.mapId) : (g.mapId || '');
    } catch (e) { city = g.mapId || ''; }

    return {
      schema: 6,
      source: 'city-and-metro',
      mod: 'railops',
      modVersion: VERSION,
      gameVersion: (CM.CFG && CM.CFG.GAME_VERSION) || '',
      city: city,
      mapId: g.mapId || '',
      tutorial: !!g.tutorial,
      clock: {
        y: Number(clock.y) || 0,
        m: Number(clock.m) || 0,
        d: Number(clock.d) || 0,
        minute: Number(clock.minute) || 0
      },
      counts: {
        lines: lines.length,
        stations: stationCount,
        segments: net.segments ? Object.keys(net.segments).length : 0,
        routes: routes.length
      },
      stations: stations,
      lines: lines,
      fleet: readFleetState(g),
      ops: readOpsState(g),
      platform: readPlatformState(g),
      economy: readEconomyState(g),
      traffic: readTrafficState(g),
      live: (open && activeView === 'board' && liveActive) ? readLiveState(g) : null
    };
  }

  function ensureDom() {
    if (!document.body) return;
    if (!fab || !document.body.contains(fab)) {
      fab = document.getElementById('railopsFab');
      if (!fab) {
        fab = document.createElement('button');
        fab.id = 'railopsFab';
        fab.className = 'ro-fab ro-hidden';
        fab.type = 'button';
        fab.setAttribute('aria-label', '打开 RailOps 只读看板（运行图 / 车辆段）');
        fab.innerHTML = '<span class="ro-fab-ico" aria-hidden="true"></span><span class="ro-fab-tx">运行图</span>';
        fab.addEventListener('click', function () { openPanel(); });
        document.body.appendChild(fab);
      }
    }
  }

  function viewById(id) {
    for (var i = 0; i < VIEWS.length; i++) if (VIEWS[i].id === id) return VIEWS[i];
    return VIEWS[0];
  }

  function buildOverlay() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.id = 'railopsOverlay';
    overlay.className = 'ro-overlay';
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'RailOps 只读看板（运行图 / 车辆段）');
    var tabsHtml = '';
    for (var i = 0; i < VIEWS.length; i++) {
      tabsHtml += '<button type="button" class="ro-tab' + (VIEWS[i].id === activeView ? ' is-active' : '') + '" role="tab" aria-selected="' + (VIEWS[i].id === activeView ? 'true' : 'false') + '" data-view="' + VIEWS[i].id + '">' + VIEWS[i].label + '</button>';
    }
    overlay.innerHTML =
      '<div class="ro-panel">' +
        '<header class="ro-panel-head">' +
          '<div class="ro-panel-title"><span class="ro-panel-badge">只读</span><strong>RailOps 看板</strong><span class="ro-panel-sub" id="railopsStatus"></span></div>' +
          '<div class="ro-tabs" role="tablist" aria-label="看板视图">' + tabsHtml + '</div>' +
          '<button type="button" class="ro-close" id="railopsClose" aria-label="返回城市（Esc）">返回城市 <kbd>Esc</kbd></button>' +
        '</header>' +
        '<iframe id="railopsFrame" class="ro-frame" title="RailOps 只读看板" src="' + viewById(activeView).src + '"></iframe>' +
      '</div>';
    document.body.appendChild(overlay);
    frame = document.getElementById('railopsFrame');
    statusEl = document.getElementById('railopsStatus');
    var closeBtn = document.getElementById('railopsClose');
    if (closeBtn) closeBtn.addEventListener('click', function () { closePanel(); });
    var tabBtns = overlay.querySelectorAll('.ro-tab');
    for (var t = 0; t < tabBtns.length; t++) {
      tabBtns[t].addEventListener('click', function () { setView(this.getAttribute('data-view')); });
    }
    if (frame) {
      frame.addEventListener('load', function () {
        frameReady = true;
        postStateToFrame();
      });
    }
    updateStatus();
  }

  function setView(id) {
    var v = viewById(id);
    if (!v || v.id === activeView) return;
    activeView = v.id;
    if (v.id !== 'board') liveActive = false;
    if (!overlay) return;
    var tabBtns = overlay.querySelectorAll('.ro-tab');
    for (var i = 0; i < tabBtns.length; i++) {
      var on = tabBtns[i].getAttribute('data-view') === activeView;
      tabBtns[i].classList.toggle('is-active', on);
      tabBtns[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    frameReady = false;
    if (frame) frame.src = v.src;
    postStateToFrame();
  }

  function updateStatus() {
    if (!statusEl) return;
    if (!state) { statusEl.textContent = '等待宿主状态…'; return; }
    var c = state.clock || {};
    var hm = pad2(Math.floor((c.minute || 0) / 60)) + ':' + pad2(Math.floor((c.minute || 0) % 60));
    statusEl.textContent = (state.city || state.mapId || '未知城市') + ' · ' + c.y + '-' + pad2(c.m) + '-' + pad2(c.d) + ' ' + hm + ' · ' + state.counts.lines + ' 线 / ' + state.counts.stations + ' 站';
  }

  function updateFab() {
    ensureDom();
    if (!fab) return;
    if (state) fab.classList.remove('ro-hidden');
    else fab.classList.add('ro-hidden');
  }

  function postStateToFrame() {
    if (!frame || !frame.contentWindow) return;
    try {
      frame.contentWindow.postMessage({ source: 'railops-host', type: 'host-state', version: 1, state: state }, '*');
    } catch (e) { /* 忽略 */ }
  }

  function broadcast() {
    updateFab();
    updateStatus();
    for (var i = 0; i < subscribers.length; i++) {
      try { subscribers[i](state); } catch (e) { /* 忽略订阅者异常 */ }
    }
    if (open && frameReady) postStateToFrame();
  }

  function poll() {
    // App 切到后台（WebView 不可见）时不做采集；回到前台由 visibilitychange 立即补一次
    if (document.hidden) return;
    var g = CM.game;
    var alive = !!(g && g.net && g.clock);
    if (!alive) {
      if (state) { state = null; stateSig = ''; broadcast(); }
      return;
    }
    // 面板关闭且已有快照：只保留胶囊入口，不再每 800ms 重建整份快照 / JSON.stringify。
    // 打开面板（openPanel）或手动 refresh() 时会立即全量重读，所以展示的数据仍是最新。
    // state.live 非空（刚从实时列车子页关闭）时仍需全量一次以清空 live。
    if (!open && state && !forceFullPoll && state.live == null && state.mapId === (g.mapId || '')) return;
    forceFullPoll = false;
    var s = readHostState();
    var sig = s ? JSON.stringify(s) : '';
    if (sig === stateSig) return;
    state = s;
    stateSig = sig;
    if (!s && open) closePanel();
    broadcast();
  }

  function focusQuietly(el) {
    if (!el || typeof el.focus !== 'function') return false;
    try { el.focus({ preventScroll: true }); return true; } catch (e) { try { el.focus(); return true; } catch (e2) { return false; } }
  }

  function supportsInert(el) {
    try { return !!el && ('inert' in el); } catch (e) { return false; }
  }

  // F11：模态背景隔离。支持 inert 的现代 WebView 直接屏蔽背景（焦点、点击、读屏树）；
  // 旧 WebView（Android 6–10）没有 inert：逐元素 aria-hidden=true，并把可聚焦后代记为 tabindex=-1，
  // 关闭时全部按原值恢复（只恢复本函数改过的节点）。
  function applyModalGuard() {
    if (modalGuard) return;
    var body = document.body;
    if (!body) return;
    var guard = { inert: [], aria: [], tab: [] };
    modalGuard = guard;
    var kids = body.children || [];
    for (var i = 0; i < kids.length; i++) {
      var el = kids[i];
      if (el === overlay || el.nodeType !== 1) continue;
      if (supportsInert(el)) {
        try { if (!el.inert) { el.inert = true; guard.inert.push(el); } } catch (eI) { /* 个别节点不可写时保持原状 */ }
        continue;
      }
      try {
        if (!el.hasAttribute('aria-hidden')) { el.setAttribute('aria-hidden', 'true'); guard.aria.push(el); }
      } catch (eA) { /* 忽略 */ }
      var fs = null;
      try { fs = el.querySelectorAll ? el.querySelectorAll(FOCUSABLE_SEL) : null; } catch (eQ) { fs = null; }
      if (!fs) continue;
      for (var j = 0; j < fs.length; j++) {
        var f = fs[j];
        if (overlay && (f === overlay || overlay.contains(f))) continue;
        var had = false, old = null;
        try { had = f.hasAttribute('tabindex'); old = had ? f.getAttribute('tabindex') : null; f.setAttribute('tabindex', '-1'); } catch (eT) { continue; }
        guard.tab.push({ el: f, had: had, old: old });
      }
    }
  }

  function releaseModalGuard() {
    var g = modalGuard;
    modalGuard = null;
    if (!g) return;
    for (var i = 0; i < g.inert.length; i++) { try { g.inert[i].inert = false; } catch (eI) { /* 忽略 */ } }
    for (var j = 0; j < g.aria.length; j++) { try { g.aria[j].removeAttribute('aria-hidden'); } catch (eA) { /* 忽略 */ } }
    for (var k = 0; k < g.tab.length; k++) {
      var t = g.tab[k];
      try { if (t.had) t.el.setAttribute('tabindex', t.old == null ? '' : t.old); else t.el.removeAttribute('tabindex'); } catch (eT) { /* 忽略 */ }
    }
  }

  function openPanel() {
    if (!document.body) return;
    if (!overlay) buildOverlay();
    var closeBtn = document.getElementById('railopsClose');
    if (open) { focusQuietly(closeBtn); return; }
    var ae = document.activeElement;
    returnFocusEl = (ae && ae !== document.body && ae !== document.documentElement) ? ae : null;
    open = true;
    overlay.hidden = false;
    overlay.classList.add('is-open');
    applyModalGuard();
    // 关闭期间只做轻量检查；打开瞬间强制全量重读并恢复 800ms（实时 500ms）节奏
    stateSig = '\u0000';
    poll();
    schedulePoll(nextPollDelay());
    updateStatus();
    if (frameReady) postStateToFrame();
    focusQuietly(closeBtn);
  }

  function schedulePoll(delay) {
    if (timer) { window.clearTimeout(timer); timer = 0; }
    timer = window.setTimeout(function () {
      timer = 0;
      poll();
      schedulePoll(nextPollDelay());
    }, delay == null ? nextPollDelay() : delay);
  }

  function closePanel() {
    if (!open) return;
    open = false;
    liveActive = false;
    if (overlay) {
      overlay.hidden = true;
      overlay.classList.remove('is-open');
    }
    releaseModalGuard();
    // 关闭时让内嵌页回到默认子标签（时刻表），并立刻刷新一次状态以清除 live 数据
    try {
      if (frame && frame.contentWindow) frame.contentWindow.postMessage({ source: 'railops-host', type: 'reset-sub' }, '*');
    } catch (e) { /* 忽略 */ }
    if (timer) schedulePoll(0);
    var target = returnFocusEl;
    returnFocusEl = null;
    if (target && target !== document.body && document.contains(target)) focusQuietly(target);
    if (document.activeElement !== target && fab && !fab.classList.contains('ro-hidden')) focusQuietly(fab);
  }

  // 旧 WebView 兜底：即使有脚本/鼠标试图把焦点移到背景，也拉回模态内的关闭按钮。
  function onFocusIn(ev) {
    if (!open || !overlay || !ev || !ev.target) return;
    if (ev.target === overlay || overlay.contains(ev.target)) return;
    var closeBtn = document.getElementById('railopsClose');
    if (closeBtn && ev.target !== closeBtn) focusQuietly(closeBtn);
  }

  function onKey(ev) {
    if (open && (ev.key === 'Escape' || ev.keyCode === 27)) {
      ev.preventDefault();
      ev.stopPropagation();
      closePanel();
    }
  }

  function onMessage(ev) {
    var d = ev && ev.data;
    if (!d || d.source !== 'railops-board') return;
    if (d.type === 'ready') {
      frameReady = true;
      postStateToFrame();
    } else if (d.type === 'close') {
      closePanel();
    } else if (d.type === 'live') {
      var want = !!d.active && open && activeView === 'board';
      if (want !== liveActive) {
        liveActive = want;
        poll();
        schedulePoll(nextPollDelay());
      }
    }
  }

  function api() {
    return {
      version: VERSION,
      open: openPanel,
      close: closePanel,
      toggle: function () { if (open) closePanel(); else openPanel(); },
      isOpen: function () { return open; },
      activeView: function () { return activeView; },
      setView: function (id) { setView(id); },
      getHostState: function () { return state; },
      refresh: function () { stateSig = '\u0000'; fleetCacheKey = ''; trafficCacheKey = ''; forceFullPoll = true; poll(); },
      subscribe: function (fn) {
        if (typeof fn !== 'function') return function () {};
        subscribers.push(fn);
        return function () {
          var i = subscribers.indexOf(fn);
          if (i >= 0) subscribers.splice(i, 1);
        };
      }
    };
  }

  function init() {
    if (started) return;
    started = true;
    ensureDom();
    window.addEventListener('message', onMessage);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && timer) schedulePoll(0);
    });
    poll();
    schedulePoll(nextPollDelay());
  }

  window.RailOps = api();
  CM.RailOps = window.RailOps;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window.CM, window, document);
