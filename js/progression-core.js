'use strict';
/* 本地成就 / 奖章 / 熟练度纯函数核心（借鉴 MetroPlus 规格 9.5 的等级/里程碑分档思路，阈值与奖励用宿主口径重新设计）
 * 仅 localStorage 保存本机荣誉，不写游戏存档、不发资金/不影响数值。Node 回归：scripts/test-host-progression.mjs。
 */
(function (CM) {
  'use strict';
  var KEY = 'citymetro.local.achievements.v1';
  var TIER_META = [{ key: 'bronze', name: '铜章' }, { key: 'silver', name: '银章' }, { key: 'gold', name: '金章' }];
  var METRICS = ['stations', 'lines', 'peakRiders', 'satisfaction', 'profitMonths', 'trains', 'bestShare'];
  var MEDALS = [
    { id: 'builder', name: '轨道筑城', icon: 'station', metric: 'stations', fmt: 'int', unit: '站', tiers: [5, 20, 50], desc: '让更多车站投入线网。' },
    { id: 'planner', name: '线网织造', icon: 'route', metric: 'lines', fmt: 'int', unit: '条', tiers: [1, 5, 12], desc: '扩展地铁线路数量。' },
    { id: 'rider', name: '客流领航', icon: 'people', metric: 'peakRiders', fmt: 'people', unit: '人次/日', tiers: [10000, 100000, 500000], desc: '提升单日地铁客运量。' },
    { id: 'service', name: '服务之星', icon: 'star', metric: 'satisfaction', fmt: 'num1', unit: '分', tiers: [60, 75, 90], desc: '保持市民满意度。' },
    { id: 'finance', name: '稳健经营', icon: 'wallet', metric: 'profitMonths', fmt: 'int', unit: '个盈利月', tiers: [1, 6, 12], desc: '累计经营净额为正的月份。' },
    { id: 'fleet', name: '车队管家', icon: 'train', metric: 'trains', fmt: 'int', unit: '列', tiers: [1, 10, 30], desc: '拥有并管理列车。' },
    { id: 'green', name: '绿色出行', icon: 'chart', metric: 'bestShare', fmt: 'pct', unit: '%', tiers: [20, 35, 50], desc: '提高地铁在城市出行中的分担率。' }
  ];
  var PROFICIENCIES = [
    { id: 'plan', name: '线网规划', icon: 'map', desc: '车站与线路规模带来的规划熟练度。' },
    { id: 'ops', name: '运营调度', icon: 'train', desc: '列车规模与高峰客流带来的运营熟练度。' },
    { id: 'finance', name: '财务管理', icon: 'wallet', desc: '盈利月份累积的财务熟练度。' },
    { id: 'service', name: '乘客服务', icon: 'people', desc: '满意度与分担率带来的服务熟练度。' }
  ];
  function num(v) { v = Number(v); return isFinite(v) ? v : 0; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function fresh() { return { v: 1, best: {}, unlocked: {}, createdAt: 0, updatedAt: 0 }; }

  function formatMetric(medal, value) {
    var v = num(value);
    if (medal.fmt === 'pct') return v.toFixed(1) + '%';
    if (medal.fmt === 'num1') return v.toFixed(1) + ' ' + medal.unit;
    var s = String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return s + ' ' + medal.unit;
  }

  /** 从宿主游戏状态提取只读进度快照（无 DOM/无存储副作用）。 */
  function snapshotFromGame(g) {
    var out = {}; METRICS.forEach(function (k) { out[k] = 0; });
    if (!g) return out;
    var net = g.net || {}, compiled = g.compiled || {}, model = g.model || {}, econ = g.econ || {};
    out.stations = Array.isArray(compiled.stations) ? compiled.stations.length : Object.keys(net.stations || {}).length;
    out.lines = Object.keys(net.lines || {}).length;
    out.trains = (g.fleet && Array.isArray(g.fleet.trains)) ? g.fleet.trains.length : 0;
    var hist = Array.isArray(g.history) ? g.history : [];
    var d = model.daily || {}, dwk = model.dailyWk || {}, dwe = model.dailyWe || {};
    var peak = Math.max(num(d.metro), num(dwk.metro), num(dwe.metro));
    var share = Math.max(num(d.metroShare), num(dwk.metroShare), num(dwe.metroShare));
    for (var i = 0; i < hist.length; i++) {
      var r = hist[i] || {}; peak = Math.max(peak, num(r.riders)); share = Math.max(share, num(r.share));
    }
    out.peakRiders = Math.round(peak);
    out.satisfaction = clamp(num(econ.sat), 0, 100);
    out.bestShare = clamp(share <= 1 ? share * 100 : share, 0, 100);
    var led = Array.isArray(econ.ledger) ? econ.ledger : [];
    for (var j = 0; j < led.length; j++) { if (CM.AnalyticsCore && CM.AnalyticsCore.ledgerNet(led[j]) > 0) out.profitMonths++; }
    return out;
  }

  function mergeBest(a, b) {
    var out = {}; a = a || {}; b = b || {};
    for (var i = 0; i < METRICS.length; i++) { var k = METRICS[i]; out[k] = Math.max(num(a[k]), num(b[k])); }
    return out;
  }
  function computeXp(best) {
    best = best || {};
    return {
      plan: Math.round(num(best.stations) * 3 + num(best.lines) * 15),
      ops: Math.round(num(best.trains) * 8 + num(best.peakRiders) / 500),
      finance: Math.round(num(best.profitMonths) * 60),
      service: Math.round(num(best.satisfaction) * 4 + num(best.bestShare) * 2)
    };
  }
  function xpForLevel(level) { var l = Math.max(1, num(level)); return Math.round(100 * (l - 1) * (l - 1)); }
  function levelInfo(xp) {
    xp = Math.max(0, num(xp)); var level = 1;
    while (level < 99 && xp >= xpForLevel(level + 1)) level++;
    var at = xpForLevel(level), next = xpForLevel(level + 1);
    return { level: level, xp: xp, at: at, nextAt: next, progress: next > at ? clamp((xp - at) / (next - at), 0, 1) : 1 };
  }
  /** 纯评估：给定历史最佳指标，返回 7 枚奖章 × 3 档 + 4 项熟练度等级。 */
  function evaluate(best) {
    best = best || {};
    var totalUnlocked = 0, totalBadges = MEDALS.length * TIER_META.length;
    var medals = MEDALS.map(function (m) {
      var val = num(best[m.metric]), highest = 0;
      var tiers = m.tiers.map(function (target, i) { var on = val >= target; if (on) highest = i + 1; return { index: i + 1, key: TIER_META[i].key, name: TIER_META[i].name, target: target, on: on }; });
      totalUnlocked += highest;
      var prev = highest > 0 ? m.tiers[highest - 1] : 0, next = highest < m.tiers.length ? m.tiers[highest] : null;
      return { id: m.id, name: m.name, icon: m.icon, desc: m.desc, metric: m.metric, unit: m.unit, value: val, display: formatMetric(m, val), highest: highest, tiers: tiers, nextTarget: next, nextDisplay: next == null ? '' : formatMetric(m, next), progress: next == null ? 1 : clamp((val - prev) / Math.max(1e-9, next - prev), 0, 1) };
    });
    var xp = computeXp(best);
    var proficiencies = PROFICIENCIES.map(function (p) { var li = levelInfo(xp[p.id]); return { id: p.id, name: p.name, icon: p.icon, desc: p.desc, level: li.level, xp: li.xp, at: li.at, nextAt: li.nextAt, progress: li.progress }; });
    return { medals: medals, proficiencies: proficiencies, totalUnlocked: totalUnlocked, totalBadges: totalBadges };
  }
  function normalizeState(raw) {
    if (!raw || typeof raw !== 'object') return fresh();
    var out = fresh(); out.createdAt = num(raw.createdAt); out.updatedAt = num(raw.updatedAt);
    for (var i = 0; i < METRICS.length; i++) { var k = METRICS[i]; out.best[k] = Math.max(0, num(raw.best && raw.best[k])); }
    if (raw.unlocked && typeof raw.unlocked === 'object') Object.keys(raw.unlocked).forEach(function (id) { var t = num(raw.unlocked[id]); if (t > 0) out.unlocked[id] = t; });
    return out;
  }
  /** 更新本地荣誉：指标取历史最大（单调不回退），奖章首次达成时记录时间戳。纯函数，不修改输入。 */
  function updateState(state, snapshot, now) {
    var s = normalizeState(state), stamp = num(now), best = mergeBest(s.best, snapshot), unlocked = {};
    Object.keys(s.unlocked).forEach(function (k) { unlocked[k] = s.unlocked[k]; });
    MEDALS.forEach(function (m) { m.tiers.forEach(function (target, i) { var id = m.id + ':' + (i + 1); if (best[m.metric] >= target && !unlocked[id]) unlocked[id] = stamp || 1; }); });
    return { v: 1, best: best, unlocked: unlocked, createdAt: s.createdAt || stamp, updatedAt: stamp };
  }
  function loadState(storage) { try { var raw = storage && storage.getItem(KEY); return normalizeState(raw ? JSON.parse(raw) : null); } catch (e) { return fresh(); } }
  function saveState(storage, state) { try { storage.setItem(KEY, JSON.stringify(normalizeState(state))); return true; } catch (e) { return false; } }
  function resetState(storage) { try { storage.removeItem(KEY); } catch (e) {} return fresh(); }

  CM.ProgressionCore = { KEY: KEY, TIER_META: TIER_META, METRICS: METRICS, MEDALS: MEDALS, PROFICIENCIES: PROFICIENCIES, fresh: fresh, formatMetric: formatMetric, snapshotFromGame: snapshotFromGame, mergeBest: mergeBest, computeXp: computeXp, xpForLevel: xpForLevel, levelInfo: levelInfo, evaluate: evaluate, normalizeState: normalizeState, updateState: updateState, loadState: loadState, saveState: saveState, resetState: resetState };
})(window.CM = window.CM || {});
