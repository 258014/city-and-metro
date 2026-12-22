'use strict';
/* 线路维护档位纯函数核心（MetroPlus 规格 9.4 的 mtDay / mtCurve / MT_TARGET / MT_F 借鉴）
 * 宿主适配：维护状态存 line.maintCond（0.05..1，默认 .82）、档位 line.maintLevel（0 节省/1 标准/2 加强）。
 * 费用按宿主万元/日规模缩放：维护附加/减免 = 在配车厢数 × 0.04 × MT_F[档位]，标准档为 0（基准运营费已含常规维护）。
 * 风险倍率仅展示与提示；本批不引入 MetroPlus 的事故/故障概率与修复流程。
 */
(function (CM) {
  'use strict';
  var MT_TARGET = [0.3, 0.82, 1], MT_F = [-1, 0, 1.2], UNIT = 0.04;
  var LEVELS = [{ id: 0, key: 'save', name: '节省', desc: '少花维护费，但状态会持续下滑、风险上升。' }, { id: 1, key: 'standard', name: '标准', desc: '常规维护，状态缓慢回落到 .82 附近。' }, { id: 2, key: 'boost', name: '加强', desc: '多投入维护费，把状态更快恢复到 1。' }];
  function num(v) { v = Number(v); return isFinite(v) ? v : 0; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function normalizeLevel(v) { v = Number(v); return v === 0 || v === 2 ? v : 1; }
  function levelInfo(level) { return LEVELS[normalizeLevel(level)]; }
  /** 规格 9.4：状态 → 风险倍率；.82 为基准 1，低状态风险更高，满状态 0.75。 */
  function mtCurve(cond) {
    var c = clamp(num(cond) || 0.82, 0.05, 1);
    return c >= 0.82 ? 1 - 0.25 * (c - 0.82) / 0.18 : 1 + 3 * Math.pow((0.82 - c) / 0.82, 1.3);
  }
  /** 规格 9.4 mtDay：向档位目标靠近；需要恢复时 .16，高于目标回落时 .055，夹在 .05..1。 */
  function mtDay(cond, level) {
    var lv = normalizeLevel(level), v = clamp(num(cond) || 0.82, 0.05, 1), target = MT_TARGET[lv];
    return clamp(v + (target - v) * (target > v ? 0.16 : 0.055), 0.05, 1);
  }
  /** 单日维护附加费（正=加收，负=减免，万元/日）；cars 为该线在配列车的车厢总数。 */
  function dailyAdjustment(cars, level) { return Math.round(Math.max(0, num(cars)) * UNIT * MT_F[normalizeLevel(level)] * 10000) / 10000; }
  function lineCars(g, lid) {
    var list = (g && g.fleet && Array.isArray(g.fleet.trains)) ? g.fleet.trains : [], n = 0;
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].line === lid) n += Math.max(0, num(list[i].cars));
    return n;
  }
  function totalDailyAdjustment(g) {
    var lines = (g && g.net && g.net.lines) || {}, sum = 0;
    for (var lid in lines) if (Object.prototype.hasOwnProperty.call(lines, lid)) sum += dailyAdjustment(lineCars(g, lid), lines[lid].maintLevel);
    return Math.round(sum * 10000) / 10000;
  }
  /** 宿主适配：提交一天后推进各线路状态（由 Game.settleDay 在结算成功后调用，失败回滚不会改状态）。 */
  function advanceDay(g) {
    var lines = (g && g.net && g.net.lines) || {};
    for (var lid in lines) if (Object.prototype.hasOwnProperty.call(lines, lid)) {
      var line = lines[lid]; line.maintLevel = normalizeLevel(line.maintLevel);
      line.maintCond = Math.round(mtDay(line.maintCond, line.maintLevel) * 10000) / 10000;
    }
  }
  function setLevel(g, lid, level) { if (!g || !g.net || !g.net.lines || !g.net.lines[lid]) return false; g.net.lines[lid].maintLevel = normalizeLevel(level); if (!(num(g.net.lines[lid].maintCond) > 0)) g.net.lines[lid].maintCond = 0.82; return true; }
  function status(g, lid) {
    var line = (g && g.net && g.net.lines && g.net.lines[lid]) || {}, lv = normalizeLevel(line.maintLevel), cond = clamp(num(line.maintCond) || 0.82, 0.05, 1), cars = lineCars(g, lid);
    return { level: lv, info: LEVELS[lv], cond: cond, risk: mtCurve(cond), next: mtDay(cond, lv), cars: cars, adjust: dailyAdjustment(cars, lv) };
  }
  CM.MaintenanceCore = { MT_TARGET: MT_TARGET, MT_F: MT_F, UNIT: UNIT, LEVELS: LEVELS, normalizeLevel: normalizeLevel, levelInfo: levelInfo, mtCurve: mtCurve, mtDay: mtDay, dailyAdjustment: dailyAdjustment, lineCars: lineCars, totalDailyAdjustment: totalDailyAdjustment, advanceDay: advanceDay, setLevel: setLevel, status: status };
  CM.Maintenance = CM.MaintenanceCore;
})(window.CM = window.CM || {});
