/*
 * RailOps · 运营 / 收支只读看板（原生 JS，无第三方依赖）
 * 由宿主 mod.js 通过 postMessage 推送只读状态快照；本页只渲染，不向宿主写回任何数据。
 */
(function () {
  'use strict';
  var FIN = window.RailOpsFinance;
  var hostState = null;
  var board = null;
  var dataSig = '';
  var els = {};

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function post(type) {
    try {
      if (window.parent && window.parent !== window) window.parent.postMessage({ source: 'railops-board', type: type }, '*');
    } catch (e) { /* 忽略 */ }
  }

  function init() {
    [
      'ro-hostpill', 'ro-meta', 'fin-summary', 'fin-empty', 'fin-main',
      'fin-comp', 'fin-months-note', 'fin-range', 'fin-table', 'fin-rule'
    ].forEach(function (id) { els[id] = $(id); });

    els['fin-range'].addEventListener('change', renderMonths);
    window.addEventListener('message', function (ev) {
      var d = ev && ev.data;
      if (!d || d.source !== 'railops-host' || d.type !== 'host-state') return;
      receiveState(d.state);
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' || ev.keyCode === 27) post('close');
    });

    renderEmpty('等待宿主状态…');
    post('ready');
  }

  function updateHostPill() {
    var s = hostState;
    if (!s || !s.clock) {
      els['ro-hostpill'].textContent = '等待宿主状态…';
      els['ro-hostpill'].classList.remove('is-live');
      els['ro-meta'].textContent = '';
      return;
    }
    var c = s.clock;
    var clock = c.y + '-' + pad2(c.m) + '-' + pad2(c.d) + ' ' + pad2(Math.floor((Number(c.minute) || 0) / 60)) + ':' + pad2(Math.floor((Number(c.minute) || 0) % 60));
    var eco = s.economy || {};
    var fundsTxt = eco.present && !eco.free ? ' · 资金 ' + FIN.formatMoney(eco.funds) : '';
    els['ro-hostpill'].textContent = '宿主 · ' + (s.city || s.mapId || '未知城市') + ' · ' + clock + fundsTxt;
    els['ro-hostpill'].classList.add('is-live');
    els['ro-meta'].textContent = '数据只读 · 宿主 v' + (s.gameVersion || '?') + ' · RailOps v' + (s.modVersion || '?');
  }

  function receiveState(state) {
    hostState = state || null;
    updateHostPill();
    var eco = hostState && hostState.economy ? hostState.economy : null;
    var sig = eco ? JSON.stringify(eco) : '';
    if (sig === dataSig && board) return;
    dataSig = sig;
    board = FIN.buildFinanceBoard(eco);
    render();
  }

  function renderEmpty(text) {
    els['fin-empty'].hidden = false;
    els['fin-empty'].textContent = text;
    els['fin-main'].hidden = true;
    els['fin-summary'].innerHTML = '';
  }

  function render() {
    if (!hostState) { renderEmpty('等待宿主状态…'); return; }
    if (!board || !board.present) {
      renderEmpty('宿主尚未提供经营账本（进入城市并开始经营后再查看）。');
      return;
    }
    if (board.free) {
      renderEmpty('当前为自由模式（宿主不记账）：无资金、票价与月度账本数据。');
      return;
    }
    els['fin-empty'].hidden = true;
    els['fin-main'].hidden = false;
    renderSummary();
    renderComp();
    renderMonths();
  }

  function renderSummary() {
    var sum = board.summary;
    var s12 = sum.sum12;
    var cur = board.cur;
    var cards = [
      ['可用资金', FIN.formatMoney(board.funds)],
      ['建设专项资金', FIN.formatMoney(board.capex)],
      ['票价', '¥' + board.fareFlat + '（' + board.fareModeText + '）'],
      ['满意度', Math.round(board.sat) + ' / 100'],
      ['本月经营净额', cur ? FIN.formatSignedMoney(cur.net) + '（' + cur.days + ' 天）' : '—'],
      ['近 12 月票款', FIN.formatMoney(s12.fare)],
      ['近 12 月运营成本', FIN.formatMoney(s12.opsCost)],
      ['近 12 月经营净额', FIN.formatSignedMoney(s12.net)],
      ['已结算月份', sum.monthsCount + ' 个月']
    ];
    var html = '';
    if (board.error) {
      html += '<div class="ro-warn" data-testid="railops-finance-warning">经营账本读取不完整，已按可得数据显示。</div>';
    }
    html += cards.map(function (c) {
      return '<div class="ro-stat"><span class="ro-stat-k">' + esc(c[0]) + '</span><span class="ro-stat-v">' + esc(c[1]) + '</span></div>';
    }).join('');
    els['fin-summary'].innerHTML = html;
  }

  function compGroup(title, total, parts) {
    var visible = parts.filter(function (p) { return p.value > 0.5; });
    var bar = '<div class="fin-bar">' + visible.map(function (p) {
      return '<span class="fin-seg fin-seg-' + esc(p.key) + '" style="width:' + Math.max(0, Math.min(100, p.pct)).toFixed(2) + '%" title="' + esc(p.label + ' ' + FIN.formatMoney(p.value) + '（' + FIN.formatPercent(p.pct) + '）') + '"></span>';
    }).join('') + '</div>';
    var legend = visible.length ? visible.map(function (p) {
      return '<span class="fin-lg"><i class="fin-sw fin-seg-' + esc(p.key) + '"></i>' + esc(p.label) + ' ' + esc(FIN.formatMoney(p.value)) + ' <span class="fin-pct">' + esc(FIN.formatPercent(p.pct)) + '</span></span>';
    }).join('') : '<span class="fin-muted">暂无记录</span>';
    return '<div class="fin-comp-row">' +
      '<div class="fin-comp-head"><b>' + esc(title) + '</b><span class="fin-comp-amt">' + esc(FIN.formatMoney(total)) + '</span></div>' +
      bar + '<div class="fin-legend">' + legend + '</div>' +
      '</div>';
  }

  function renderComp() {
    var comp = board.composition;
    if (!comp || (comp.total.income < 0.5 && comp.total.opsCost < 0.5)) {
      els['fin-comp'].innerHTML = '<div class="fin-comp-empty">最近 12 个已结算月暂无收支记录。</div>';
      return;
    }
    els['fin-comp'].innerHTML =
      compGroup('收入合计', comp.total.income, comp.income) +
      compGroup('成本合计', comp.total.opsCost, comp.cost);
  }

  function monthRow(r, isCur) {
    var netCls = r.net > 0.5 ? 'fin-pos' : (r.net < -0.5 ? 'fin-neg' : 'fin-muted');
    var netTxt = (r.net > 0.5 ? '+' : '') + FIN.formatCompact(r.net);
    var endTxt = FIN.formatCompact(r.end);
    return '<tr' + (isCur ? ' class="fin-row-cur"' : '') + ' data-month="' + esc(r.label) + '">' +
      '<td class="fin-td-left fin-strong">' + esc(r.label) + (isCur ? '<span class="fin-cur-tag">进行中</span>' : '') + '</td>' +
      '<td>' + FIN.formatCompact(r.fare) + '</td>' +
      '<td>' + FIN.formatCompact(r.grant) + '</td>' +
      '<td>' + FIN.formatCompact(r.commerce) + '</td>' +
      '<td>' + FIN.formatCompact(r.other) + '</td>' +
      '<td>' + FIN.formatCompact(r.ops) + '</td>' +
      '<td>' + FIN.formatCompact(r.todCost) + '</td>' +
      '<td class="' + netCls + '">' + netTxt + '</td>' +
      '<td>' + FIN.formatCompact(r.build) + '</td>' +
      '<td class="fin-strong">' + endTxt + '</td>' +
      '</tr>';
  }

  function renderMonths() {
    if (!board || !board.present) return;
    var range = els['fin-range'].value === 'all' ? 'all' : '12';
    var rows = FIN.sliceMonths(board.rows, range);
    els['fin-months-note'].textContent = '单位：万元 · 已结算 ' + rows.length + ' 个月' + (board.cur ? ' · 含本月进行中' : '');
    var tbody = els['fin-table'].querySelector('tbody');
    if (!rows.length && !board.cur) {
      tbody.innerHTML = '<tr><td class="fin-none" colspan="10">暂无已结算月份（完成首月运营后由宿主生成月账）。</td></tr>';
      return;
    }
    var html = '';
    if (board.cur) html += monthRow(board.cur, true);
    for (var i = rows.length - 1; i >= 0; i--) html += monthRow(rows[i], false);
    tbody.innerHTML = html;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
