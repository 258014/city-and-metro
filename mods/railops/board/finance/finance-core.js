/*
 * RailOps · 运营 / 收支只读看板纯函数核心
 * 无 DOM、无宿主依赖：浏览器页（window.RailOpsFinance）与 Node 单测（module.exports）共用。
 * 只读整理 mod.js 采到的宿主经营账本（g.econ：资金 / 票价 / 满意度 / ledger 月账 / cur 当月），不写回宿主。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.RailOpsFinance = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var FARE_MODE_TEXT = { flat: '一票制', dist: '分段计价' };

  function num(v, dflt) {
    var n = Number(v);
    return isFinite(n) ? n : dflt;
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function round1(n) { return Math.round(n * 10) / 10; }

  /** 万元 → 可读金额（负数带负号）；≥1 亿按亿元显示。 */
  function formatMoney(v) {
    var n = num(v, 0);
    var sign = n < 0 ? '-' : '';
    var absN = Math.abs(Math.round(n));
    if (absN === 0) return '0 万元';
    if (absN >= 10000) {
      var yi = (absN / 10000).toFixed(2).replace(/\.?0+$/, '');
      return sign + yi + ' 亿元';
    }
    return sign + String(absN).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + ' 万元';
  }

  /** 带正负号的万元金额（用于净额 / 差值）。 */
  function formatSignedMoney(v) {
    var n = num(v, 0);
    if (Math.round(Math.abs(n)) === 0) return '0 万元';
    return (n > 0 ? '+' : '') + formatMoney(n);
  }

  function formatInt(n) {
    return String(Math.round(num(n, 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  /** 表格用紧凑金额：取整到万元、逗号分位、负数带负号（不带单位）。 */
  function formatCompact(v) {
    var n = Math.round(num(v, 0));
    return (n < 0 ? '-' : '') + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function formatPercent(p) {
    var n = num(p, 0);
    return round1(n).toFixed(1).replace(/\.0$/, '') + '%';
  }

  /**
   * 规范化单个月账记录并派生经营口径：
   * 收入 income = 票款 fare + 财政拨款 grant + 商业开发 commerce + 其他（任务奖励 reward + 政府合同 ppp + 列车出售 fleetSale）
   * 运营成本 opsCost = 行车运营费用 ops + 车站商业运营维护 todCost
   * 经营净额 net = income − opsCost（不含建设支出、债券募集与还本付息）
   */
  function normalizeMonth(r) {
    r = r || {};
    var fare = num(r.fare, 0);
    var grant = num(r.grant, 0);
    var commerce = num(r.commerce, 0);
    var reward = num(r.reward, 0);
    var ppp = num(r.ppp, 0);
    var fleetSale = num(r.fleetSale, 0);
    var ops = num(r.ops, 0);
    var todCost = num(r.todCost, 0);
    var other = reward + ppp + fleetSale;
    var income = fare + grant + commerce + other;
    var opsCost = ops + todCost;
    var y = Math.round(num(r.y, 0)), m = Math.round(num(r.m, 0));
    var start = num(r.start, 0), end = num(r.end, 0);
    return {
      y: y, m: m,
      label: y + '-' + pad2(m <= 0 ? 1 : m),
      start: start, end: end, delta: end - start,
      fare: fare, grant: grant, commerce: commerce, other: other,
      reward: reward, ppp: ppp, fleetSale: fleetSale,
      income: income,
      ops: ops, todCost: todCost, opsCost: opsCost,
      net: income - opsCost,
      build: num(r.build, 0),
      bond: num(r.bond, 0), interest: num(r.interest, 0), principal: num(r.principal, 0), penalty: num(r.penalty, 0),
      days: Math.max(0, Math.round(num(r.days, 0))),
      closed: !!r.closed
    };
  }

  /** 对一组月份求和（返回各口径合计）。 */
  function sumRows(rows) {
    var out = { fare: 0, grant: 0, commerce: 0, other: 0, income: 0, ops: 0, todCost: 0, opsCost: 0, net: 0, build: 0 };
    (rows || []).forEach(function (r) {
      out.fare += r.fare;
      out.grant += r.grant;
      out.commerce += r.commerce;
      out.other += r.other;
      out.income += r.income;
      out.ops += r.ops;
      out.todCost += r.todCost;
      out.opsCost += r.opsCost;
      out.net += r.net;
      out.build += r.build;
    });
    return out;
  }

  /** 取月份范围：'12' 最近 12 个已结算月；'all' 全部已结算月。 */
  function sliceMonths(rows, range) {
    var list = rows || [];
    if (range === '12') return list.slice(-12);
    return list.slice();
  }

  /** 收支构成（按最近 N 月合计）：收入构成与成本构成的金额与百分比。 */
  function compose(rows) {
    var s = sumRows(rows);
    function parts(total, items) {
      return items.map(function (it) {
        return { key: it.key, label: it.label, value: it.value, pct: total > 0 ? it.value / total * 100 : 0 };
      });
    }
    return {
      total: s,
      income: parts(s.income, [
        { key: 'fare', label: '票款', value: s.fare },
        { key: 'grant', label: '财政拨款', value: s.grant },
        { key: 'commerce', label: '商业开发', value: s.commerce },
        { key: 'other', label: '其他收入（奖励 / 合同 / 售车）', value: s.other }
      ]),
      cost: parts(s.opsCost, [
        { key: 'ops', label: '行车运营成本', value: s.ops },
        { key: 'todCost', label: '商业运营维护', value: s.todCost }
      ])
    };
  }

  /** 从 mod.js 的 economy 快照构建收支看板数据。 */
  function buildFinanceBoard(economy) {
    var src = economy || {};
    var empty = { present: false, free: false, mode: '', error: src.error || '', rows: [], cur: null, curActive: false, funds: 0, capex: 0, fareFlat: 0, fareMode: 'flat', fareModeText: '一票制', sat: 0, summary: null, composition: null };
    if (!src.present) return empty;
    var rows = (Array.isArray(src.ledger) ? src.ledger : []).map(normalizeMonth).filter(function (r) { return r.y > 0 && r.m > 0; });
    var cur = src.cur ? normalizeMonth(src.cur) : null;
    var curActive = !!(cur && (cur.days > 0 || cur.income !== 0 || cur.opsCost !== 0 || cur.net !== 0 || cur.build !== 0));
    var last12 = rows.slice(-12);
    var fare = src.fare || {};
    var fareMode = fare.mode === 'dist' ? 'dist' : 'flat';
    var sumAll = sumRows(rows);
    var sum12 = sumRows(last12);
    return {
      present: true,
      free: !!src.free,
      mode: src.mode || '',
      error: src.error || '',
      funds: num(src.funds, 0),
      capex: num(src.capex, 0),
      fareFlat: num(fare.flat, 0),
      fareMode: fareMode,
      fareModeText: FARE_MODE_TEXT[fareMode] || fareMode,
      sat: num(src.sat, 0),
      rows: rows,
      cur: curActive ? cur : null,
      curRaw: cur,
      curActive: curActive,
      summary: {
        ledgerCount: Math.max(num(src.ledgerCount, rows.length), rows.length),
        monthsCount: rows.length,
        last12: last12,
        sum12: sum12,
        sumAll: sumAll
      },
      composition: compose(last12)
    };
  }

  return {
    FARE_MODE_TEXT: FARE_MODE_TEXT,
    formatMoney: formatMoney,
    formatSignedMoney: formatSignedMoney,
    formatInt: formatInt,
    formatCompact: formatCompact,
    formatPercent: formatPercent,
    normalizeMonth: normalizeMonth,
    sumRows: sumRows,
    sliceMonths: sliceMonths,
    compose: compose,
    buildFinanceBoard: buildFinanceBoard
  };
});
