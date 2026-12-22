'use strict';
/* 宿主运营分析纯函数核心（F11：把 F6/F8 等新功能的计算抽成无 DOM、无存档依赖的纯函数）
 * 浏览器挂到 CM.AnalyticsCore；Node 回归见 scripts/test-host-analytics.mjs。
 * 口径：只做数值汇总/分档，不读全局状态、不修改传入对象。
 */
(function (CM) {
  'use strict';
  function num(v) {
    v = Number(v);
    return isFinite(v) ? v : 0;
  }

  /** F6 车龄四档：age / max(1, life)。与车队总览的展示口径一致。 */
  function ageBand(age, life) {
    var l = Math.max(1, num(life));
    var r = num(age) / l;
    if (r > 1) return 'overdue';
    if (r >= 0.8) return 'near';
    if (r >= 0.5) return 'attention';
    return 'normal';
  }

  /** F8 单月收入四项；other = 奖励 + PPP/政府合同 + 售车。 */
  function ledgerIncome(r) {
    r = r || {};
    var fare = num(r.fare), grant = num(r.grant), commerce = num(r.commerce);
    var other = num(r.reward) + num(r.ppp) + num(r.fleetSale);
    return { fare: fare, grant: grant, commerce: commerce, other: other, total: fare + grant + commerce + other };
  }

  /** F8 经营净额 = 四项收入 − 运营成本 − 商业维护（不含建设、偿债）。 */
  function ledgerNet(r) {
    r = r || {};
    return ledgerIncome(r).total - num(r.ops) - num(r.todCost);
  }

  /** F8 多个月收入构成汇总与占比（合计为 0 时占比全为 0）。 */
  function summarizeLedger(rows) {
    var sums = { fare: 0, grant: 0, commerce: 0, other: 0 };
    var count = 0;
    for (var i = 0; i < (rows ? rows.length : 0); i++) {
      var x = ledgerIncome(rows[i]);
      sums.fare += x.fare; sums.grant += x.grant; sums.commerce += x.commerce; sums.other += x.other;
      count++;
    }
    var total = sums.fare + sums.grant + sums.commerce + sums.other;
    var share = function (v) { return total > 0 ? v / total : 0; };
    return {
      count: count, sums: sums, total: total,
      shares: { fare: share(sums.fare), grant: share(sums.grant), commerce: share(sums.commerce), other: share(sums.other) }
    };
  }

  CM.AnalyticsCore = { ageBand: ageBand, ledgerIncome: ledgerIncome, ledgerNet: ledgerNet, summarizeLedger: summarizeLedger };
})(window.CM = window.CM || {});
