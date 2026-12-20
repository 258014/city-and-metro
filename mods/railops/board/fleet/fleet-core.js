/*
 * RailOps · 车辆段 / 维保只读看板纯函数核心
 * 无 DOM、无宿主依赖：浏览器页（window.RailOpsFleet）与 Node 单测（module.exports）共用。
 * 只读推演：把 mod.js 采到的宿主真实车队快照（trains / lines）按车龄÷设计寿命分档，不写回宿主。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.RailOpsFleet = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var BANDS = { attention: 0.5, nearEnd: 0.8, overdue: 1.0 };
  var OVERDUE_OPS_MULT = 1.25;
  var STATUS_META = {
    normal: { key: 'normal', label: '正常', order: 0 },
    attention: { key: 'attention', label: '定期检修关注', order: 1 },
    near: { key: 'near', label: '临近寿命', order: 2 },
    overdue: { key: 'overdue', label: '超龄', order: 3 }
  };
  var ASSIGN_META = {
    assigned: { key: 'assigned', label: '运用中' },
    idle: { key: 'idle', label: '车辆段闲置' }
  };

  function num(v, dflt) {
    var n = Number(v);
    return isFinite(n) ? n : dflt;
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  /** 按 车龄 ÷ 设计寿命 四档：正常 <50%，定期检修关注 ≥50%，临近寿命 ≥80%，超龄 >100%（严格大于）。 */
  function lifeStatus(ageYears, lifeYears) {
    var life = num(lifeYears, 0) > 0 ? num(lifeYears, 0) : 30;
    var age = Math.max(0, num(ageYears, 0));
    var ratio = age / life;
    var key;
    if (age > life) key = 'overdue';
    else if (ratio >= BANDS.nearEnd) key = 'near';
    else if (ratio >= BANDS.attention) key = 'attention';
    else key = 'normal';
    return {
      key: key,
      label: STATUS_META[key].label,
      ratio: ratio,
      remainingYears: Math.max(0, life - age)
    };
  }

  /** 规范化一列车的展示字段并附加寿命状态 / 配属状态。 */
  function classifyTrain(train) {
    var t = train || {};
    var life = num(t.life, 0) > 0 ? num(t.life, 0) : 30;
    var age = Math.max(0, num(t.ageYears, 0));
    var st = lifeStatus(age, life);
    var idle = t.idle != null ? !!t.idle : !t.line;
    var cars = Math.max(0, Math.round(num(t.cars, 0)));
    var capPerCar = Math.max(0, num(t.capPerCar, 0));
    var capTotal = t.capTotal != null ? Math.max(0, num(t.capTotal, capPerCar * cars)) : capPerCar * cars;
    var opsBase = num(t.opsBase, 1);
    var opsF = t.opsF != null ? num(t.opsF, opsBase * (st.key === 'overdue' ? OVERDUE_OPS_MULT : 1)) : opsBase * (st.key === 'overdue' ? OVERDUE_OPS_MULT : 1);
    var by = Math.round(num(t.boughtYear, 0)), bm = Math.round(num(t.boughtMonth, 0));
    var hasBought = by > 0 && bm >= 1 && bm <= 12;
    var lineId = idle ? '' : (t.line || '');
    var lineName = idle ? '' : (t.lineName || lineId || '');
    var svcName = t.svcName || '';
    return {
      id: t.id || '',
      model: t.model || '',
      modelName: t.modelName || t.modelShort || t.model || '未知车型',
      modelShort: t.modelShort || t.modelName || t.model || '未知车型',
      cars: cars,
      capPerCar: capPerCar,
      capTotal: capTotal,
      kmh: num(t.kmh, 0),
      life: life,
      ageYears: Math.round(age * 100) / 100,
      remainingYears: Math.round(st.remainingYears * 100) / 100,
      lifeRatio: st.ratio,
      status: st.key,
      statusLabel: st.label,
      assignment: idle ? 'idle' : 'assigned',
      assignmentLabel: idle ? ASSIGN_META.idle.label : ASSIGN_META.assigned.label,
      line: lineId,
      lineName: lineName,
      svc: idle ? '' : (t.svc || ''),
      svcName: idle ? '' : svcName,
      boughtYear: hasBought ? by : 0,
      boughtMonth: hasBought ? bm : 0,
      boughtText: hasBought ? by + '-' + pad2(bm) : '—',
      cost: Math.round(num(t.cost, 0)),
      residual: Math.round(num(t.residual, 0)),
      opsBase: opsBase,
      opsF: Math.round(opsF * 1000) / 1000,
      overdue: st.key === 'overdue'
    };
  }

  /** 车型构成文本：如「A 型车 4 节 × 3；节能车 6 节 × 1」。 */
  function modelBreakdown(trains) {
    var groups = {}, order = [];
    for (var i = 0; i < trains.length; i++) {
      var t = trains[i];
      var key = (t.modelShort || t.modelName || t.model || '未知车型') + '|' + t.cars;
      if (!groups[key]) {
        groups[key] = { label: (t.modelShort || t.modelName || t.model || '未知车型') + ' ' + t.cars + ' 节', count: 0 };
        order.push(key);
      }
      groups[key].count++;
    }
    if (!order.length) return '—';
    return order.map(function (k) { return groups[k].label + ' × ' + groups[k].count; }).join('；');
  }

  function enrichLines(fleet, classified) {
    var src = fleet && Array.isArray(fleet.lines) ? fleet.lines : [];
    var out = [];
    for (var i = 0; i < src.length; i++) {
      var line = src[i] || {};
      var assigned = classified.filter(function (t) { return t.assignment === 'assigned' && t.line === line.id; });
      var overdue = 0, near = 0, attention = 0;
      for (var k = 0; k < assigned.length; k++) {
        if (assigned[k].status === 'overdue') overdue++;
        else if (assigned[k].status === 'near') near++;
        else if (assigned[k].status === 'attention') attention++;
      }
      var assignedCount = assigned.length;
      var seatSum = 0;
      for (var sa = 0; sa < assignedCount; sa++) seatSum += num(assigned[sa].capTotal, 0);
      var avgSeats = assignedCount ? Math.round(seatSum / assignedCount) : 0;
      var peakCapH = 0;
      var lineInfo = Array.isArray(line.info) ? line.info : [];
      for (var li = 0; li < lineInfo.length; li++) {
        var lp = lineInfo[li] && Array.isArray(lineInfo[li].per) ? lineInfo[li].per[0] : null;
        if (lp) peakCapH += num(lp.capH, 0);
      }
      var svcCount = num(line.svcCount, 0);
      var infoAvailable = svcCount > 0;
      var peakNeed = num(line.peakNeed, 0);
      var hostShort = Math.max(0, num(line.short, 0));
      var gap = !infoAvailable ? 0 : (hostShort > 0 ? hostShort : Math.max(0, peakNeed - assignedCount));
      var surplus = !infoAvailable || gap > 0 ? 0 : Math.max(0, assignedCount - peakNeed);
      out.push({
        id: line.id || '',
        num: num(line.num, 0),
        name: line.name || line.id || '未命名线路',
        color: line.color || '',
        assigned: assignedCount,
        avail: num(line.avail, 0),
        peakNeed: peakNeed,
        infoAvailable: infoAvailable,
        floor: num(line.floor, 0),
        short: hostShort,
        gap: gap,
        surplus: surplus,
        blocked: Math.max(0, num(line.blocked, 0)),
        slow: Math.max(0, num(line.slow, 0)),
        svcCount: svcCount,
        overdue: overdue,
        near: near,
        attention: attention,
        avgSeats: avgSeats,
        peakCapH: Math.round(peakCapH),
        models: modelBreakdown(assigned)
      });
    }
    return out;
  }

  function summarizeFleet(fleet, classified, lines) {
    var s = {
      total: 0, assigned: 0, idle: 0, cars: 0, seats: 0, residual: 0,
      normal: 0, attention: 0, near: 0, overdue: 0,
      assignedOverdue: 0, idleOverdue: 0,
      peakNeed: 0, peakShort: 0, blocked: 0, slow: 0,
      lineCount: 0, nowYm: num(fleet && fleet.nowYm, 0),
      autoAlloc: !!(fleet && fleet.autoAlloc), autoBuy: !!(fleet && fleet.autoBuy),
      infoError: !!(fleet && fleet.infoError)
    };
    for (var i = 0; i < classified.length; i++) {
      var t = classified[i];
      s.total++;
      if (t.assignment === 'idle') s.idle++; else s.assigned++;
      s.cars += t.cars;
      s.seats += t.capTotal;
      s.residual += t.residual;
      if (t.status === 'overdue') { s.overdue++; if (t.assignment === 'idle') s.idleOverdue++; else s.assignedOverdue++; }
      else if (t.status === 'near') s.near++;
      else if (t.status === 'attention') s.attention++;
      else s.normal++;
    }
    s.residual = Math.round(s.residual);
    for (var k = 0; k < lines.length; k++) {
      s.peakNeed += lines[k].peakNeed;
      s.peakShort += lines[k].short;
      s.blocked += lines[k].blocked;
      s.slow += lines[k].slow;
      s.lineCount++;
    }
    return s;
  }

  /** 过滤条件：{ line: 'all'|'idle'|lineId, status: 'all'|'assigned'|'idle'|'normal'|'attention'|'near'|'overdue', model: 'all'|modelId, query?: string } */
  function filterTrains(trains, filters) {
    filters = filters || {};
    var line = filters.line || 'all';
    var status = filters.status || 'all';
    var model = filters.model || 'all';
    var q = String(filters.query || '').trim().toLowerCase();
    var arr = Array.isArray(trains) ? trains : [];
    return arr.filter(function (t) {
      if (line === 'idle') { if (t.assignment !== 'idle') return false; }
      else if (line && line !== 'all') { if (t.assignment !== 'assigned' || t.line !== line) return false; }
      if (status === 'assigned') { if (t.assignment !== 'assigned') return false; }
      else if (status === 'idle') { if (t.assignment !== 'idle') return false; }
      else if (status && status !== 'all') { if (t.status !== status) return false; }
      if (model && model !== 'all' && t.model !== model) return false;
      if (q) {
        var hay = (t.id + ' ' + t.modelName + ' ' + t.modelShort + ' ' + t.lineName + ' ' + t.svcName).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function cmpNatural(a, b) {
    return String(a || '').localeCompare(String(b || ''), 'zh-CN', { numeric: true, sensitivity: 'base' });
  }

  /** 排序：ageDesc（默认）| remaining | line | id | residualDesc */
  function sortTrains(trains, sortKey) {
    var arr = (Array.isArray(trains) ? trains : []).slice();
    var key = sortKey || 'ageDesc';
    arr.sort(function (a, b) {
      if (key === 'remaining') return (a.remainingYears - b.remainingYears) || (b.ageYears - a.ageYears) || cmpNatural(a.id, b.id);
      if (key === 'line') return ((a.assignment === 'idle' ? 1 : 0) - (b.assignment === 'idle' ? 1 : 0)) || cmpNatural(a.lineName, b.lineName) || cmpNatural(a.id, b.id);
      if (key === 'id') return cmpNatural(a.id, b.id);
      if (key === 'residualDesc') return (b.residual - a.residual) || (b.ageYears - a.ageYears) || cmpNatural(a.id, b.id);
      return (b.ageYears - a.ageYears) || cmpNatural(a.id, b.id);
    });
    return arr;
  }

  function modelOptions(trains) {
    var seen = {}, out = [];
    for (var i = 0; i < trains.length; i++) {
      var t = trains[i];
      if (!t.model || seen[t.model]) continue;
      seen[t.model] = true;
      out.push({ id: t.model, label: t.modelShort || t.modelName || t.model });
    }
    out.sort(function (a, b) { return a.label < b.label ? -1 : a.label > b.label ? 1 : 0; });
    return out;
  }

  function emptySummary(nowYm) {
    return {
      total: 0, assigned: 0, idle: 0, cars: 0, seats: 0, residual: 0,
      normal: 0, attention: 0, near: 0, overdue: 0, assignedOverdue: 0, idleOverdue: 0,
      peakNeed: 0, peakShort: 0, blocked: 0, slow: 0, lineCount: 0,
      nowYm: num(nowYm, 0), autoAlloc: false, autoBuy: false, infoError: false
    };
  }

  /** 汇总入口：把 mod.js 的 fleet 快照转成看板所需数据。 */
  function buildFleetBoard(fleet) {
    if (!fleet || !fleet.present) {
      return {
        present: false, empty: true, infoError: false,
        nowYm: 0, trains: [], lines: [], models: [], summary: emptySummary(0)
      };
    }
    var rawTrains = Array.isArray(fleet.trains) ? fleet.trains : [];
    var classified = rawTrains.map(classifyTrain);
    var lines = enrichLines(fleet, classified);
    var summary = summarizeFleet(fleet, classified, lines);
    return {
      present: true,
      empty: classified.length === 0,
      infoError: !!fleet.infoError,
      nowYm: num(fleet.nowYm, 0),
      autoAlloc: !!fleet.autoAlloc,
      autoBuy: !!fleet.autoBuy,
      trains: classified,
      lines: lines,
      models: modelOptions(classified),
      summary: summary
    };
  }

  /** ym 索引（y*12 + m - 1）→ "YYYY-MM"。 */
  function formatYM(ym) {
    var n = Math.round(num(ym, 0));
    var y = Math.floor(n / 12), m = (n % 12) + 1;
    return y + '-' + pad2(m);
  }

  function formatAge(years) {
    var n = Math.max(0, num(years, 0));
    return (Math.round(n * 10) / 10).toFixed(1) + ' 年';
  }

  /** 金额按宿主单位「万元」格式化：>=1 亿显示亿元。 */
  function formatMoney(v) {
    var n = Math.round(num(v, 0));
    if (n <= 0) return '0 万元';
    if (n >= 10000) {
      var yi = (n / 10000).toFixed(2).replace(/\.?0+$/, '');
      return yi + ' 亿元';
    }
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + ' 万元';
  }

  return {
    BANDS: BANDS,
    OVERDUE_OPS_MULT: OVERDUE_OPS_MULT,
    STATUS_META: STATUS_META,
    ASSIGN_META: ASSIGN_META,
    lifeStatus: lifeStatus,
    classifyTrain: classifyTrain,
    modelBreakdown: modelBreakdown,
    enrichLines: enrichLines,
    summarizeFleet: summarizeFleet,
    filterTrains: filterTrains,
    sortTrains: sortTrains,
    modelOptions: modelOptions,
    buildFleetBoard: buildFleetBoard,
    formatYM: formatYM,
    formatAge: formatAge,
    formatMoney: formatMoney
  };
});
