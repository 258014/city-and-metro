'use strict';
/* 站点候车软上限纯函数核心（MetroPlus 规格 6.5/6.6 的候车/限流思路，按宿主聚合模型适配）
 * 宿主 v3.7 已有排队延误曲线 CAP=CFG.metro.queue：利用率 r≤free 无延误；free→1 线性到 at1；
 * r>1 每超 100% 加 slope 分钟，并封顶 max（软上限：到顶后不再无限增加，但仍保留最少限流值）。
 * 本批把原先固定的 30 分钟变为设置项 waitCapMin（15/30/45/60），默认 30 与原版一致；不伪造逐乘客放弃/进站限流。
 */
(function (CM) {
  'use strict';
  var DEFAULTS = { free: 0.8, at1: 2, slope: 20, max: 30 }, ALLOWED_CAPS = [15, 30, 45, 60];
  function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
  function normalizeCap(v) { var n = Number(v); return ALLOWED_CAPS.indexOf(n) >= 0 ? n : 30; }
  /** r=能力利用率（需求/容量）；policy 可覆盖 free/at1/slope/max。返回分钟，有上限的软延误。 */
  function queuePenalty(r, policy) {
    policy = policy || {};
    var Q = DEFAULTS, free = num(policy.free, Q.free), at1 = num(policy.at1, Q.at1), slope = num(policy.slope, Q.slope), max = Math.max(0, num(policy.max, Q.max));
    r = Number(r); if (!isFinite(r) || !(r > free)) return 0;
    if (r <= 1) return at1 * (r - free) / Math.max(1e-9, 1 - free);
    return Math.min(max, at1 + slope * (r - 1));
  }
  /** 从 CFG.metro.queue 与 Settings.waitCapMin 组出策略（无 Settings 时回退默认30）。 */
  function policyFor(cfgQueue, capMin) {
    cfgQueue = cfgQueue || {};
    return { free: num(cfgQueue.free, DEFAULTS.free), at1: num(cfgQueue.at1, DEFAULTS.at1), slope: num(cfgQueue.slope, DEFAULTS.slope), max: normalizeCap(capMin == null ? DEFAULTS.max : capMin) };
  }
  CM.WaitCore = { DEFAULTS: DEFAULTS, ALLOWED_CAPS: ALLOWED_CAPS, normalizeCap: normalizeCap, queuePenalty: queuePenalty, policyFor: policyFor };
})(window.CM = window.CM || {});
