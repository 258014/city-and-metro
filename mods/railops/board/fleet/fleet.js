/*
 * RailOps · 车辆段 / 维保只读看板（原生 JS，无第三方依赖）
 * 由宿主 mod.js 通过 postMessage 推送只读状态快照；本页只渲染，不向宿主写回任何数据。
 */
(function () {
  'use strict';
  var FT = window.RailOpsFleet;
  var EX = window.RailOpsExport;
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
  function formatInt(n) {
    return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function post(type) {
    try {
      if (window.parent && window.parent !== window) window.parent.postMessage({ source: 'railops-board', type: type }, '*');
    } catch (e) { /* 忽略 */ }
  }

  function init() {
    [
      'ro-hostpill', 'ro-meta', 'fleet-summary', 'fleet-empty', 'fleet-main',
      'fleet-lines-table', 'fleet-idle-table', 'fleet-trains-table', 'fleet-trains-note',
      'fleet-trains-card', 'fl-filter-line', 'fl-filter-status', 'fl-filter-model', 'fl-sort', 'fl-reset', 'fl-export-csv'
    ].forEach(function (id) { els[id] = $(id); });

    els['fl-export-csv'].addEventListener('click', exportTrainsCsv);

    ['fl-filter-line', 'fl-filter-status', 'fl-filter-model', 'fl-sort'].forEach(function (id) {
      els[id].addEventListener('change', renderTrains);
    });
    els['fl-reset'].addEventListener('click', function () {
      els['fl-filter-line'].value = 'all';
      els['fl-filter-status'].value = 'all';
      els['fl-filter-model'].value = 'all';
      els['fl-sort'].value = 'ageDesc';
      renderTrains();
    });
    els['fleet-lines-table'].addEventListener('click', function (ev) {
      var tr = ev.target && ev.target.closest ? ev.target.closest('tr[data-line]') : null;
      if (!tr) return;
      var id = tr.getAttribute('data-line');
      if (!id) return;
      els['fl-filter-line'].value = id;
      els['fl-filter-status'].value = 'all';
      els['fl-filter-model'].value = 'all';
      renderTrains();
      var card = els['fleet-trains-card'];
      if (card && card.scrollIntoView) {
        try { card.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { /* 忽略 */ }
      }
    });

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
    var cnt = s.counts || {};
    var fleet = s.fleet || {};
    els['ro-hostpill'].textContent = '宿主 · ' + (s.city || s.mapId || '未知城市') + ' · ' + clock + ' · ' + (cnt.lines || 0) + ' 线 / ' + (cnt.stations || 0) + ' 站 · 车队 ' + ((fleet.trains && fleet.trains.length) || 0) + ' 列';
    els['ro-hostpill'].classList.add('is-live');
    els['ro-meta'].textContent = '数据只读 · 宿主 v' + (s.gameVersion || '?') + ' · RailOps v' + (s.modVersion || '?');
  }

  function receiveState(state) {
    hostState = state || null;
    updateHostPill();
    var fleet = hostState && hostState.fleet ? hostState.fleet : null;
    var sig = fleet ? JSON.stringify(fleet) : '';
    if (sig === dataSig && board) return;
    dataSig = sig;
    board = FT.buildFleetBoard(fleet);
    render();
  }

  function renderEmpty(text) {
    els['fleet-empty'].hidden = false;
    els['fleet-empty'].textContent = text;
    els['fleet-main'].hidden = true;
    els['fleet-summary'].innerHTML = '';
    board = board || null;
  }

  function render() {
    if (!hostState) { renderEmpty('等待宿主状态…'); return; }
    if (!board || !board.present) {
      renderEmpty('宿主尚未建立车队数据（进入城市并完成车队初始化后再查看）。');
      return;
    }
    els['fleet-empty'].hidden = true;
    els['fleet-main'].hidden = false;
    renderSummary();
    renderLines();
    renderIdle();
    refreshFilterOptions();
    renderTrains();
  }

  function renderSummary() {
    var s = board.summary;
    var cards = [
      ['列车总数', s.total + ' 列（' + s.cars + ' 节）'],
      ['运用中', s.assigned + ' 列'],
      ['车辆段在库（闲置）', s.idle + ' 列'],
      ['超龄（>100%）', s.overdue + ' 列'],
      ['临近寿命（≥80%）', s.near + ' 列'],
      ['定期检修关注（≥50%）', s.attention + ' 列'],
      ['高峰缺口', s.peakShort + ' 列'],
      ['车队残值', FT.formatMoney(s.residual)],
      ['定员合计', formatInt(s.seats) + ' 人']
    ];
    var html = '';
    if (board.infoError) {
      html += '<div class="ro-warn" data-testid="railops-fleet-warning">部分线路的配属 / 高峰需要未能读取（宿主接口异常），已仅按车队清单展示列车明细。</div>';
    }
    html += cards.map(function (c) {
      return '<div class="ro-stat"><span class="ro-stat-k">' + esc(c[0]) + '</span><span class="ro-stat-v">' + esc(c[1]) + '</span></div>';
    }).join('');
    els['fleet-summary'].innerHTML = html;
  }

  function statusBadge(t) {
    return '<span class="fl-badge fl-badge-' + t.status + '">' + esc(t.statusLabel) + '</span>';
  }

  function assignText(t) {
    if (t.assignment === 'idle') return '<span class="fl-idle-tag">在库</span>';
    return esc(t.lineName) + (t.svcName ? ' <span class="fl-muted">· ' + esc(t.svcName) + '</span>' : '');
  }

  function renderLines() {
    var tbody = els['fleet-lines-table'].querySelector('tbody');
    if (!board.lines.length) {
      tbody.innerHTML = '<tr><td class="fl-none" colspan="10">暂无线路数据</td></tr>';
      return;
    }
    tbody.innerHTML = board.lines.map(function (l) {
      var hasInfo = !!l.infoAvailable;
      var gapCell = !hasInfo ? '<span class="fl-muted">—</span>' : (l.gap > 0 ? '<span class="fl-badge fl-badge-gap">缺 ' + l.gap + '</span>' : '<span class="fl-muted">—</span>');
      var surplusCell = !hasInfo ? '<span class="fl-muted">—</span>' : (l.surplus > 0 ? '<span class="fl-badge fl-badge-normal">余 ' + l.surplus + '</span>' : '<span class="fl-muted">—</span>');
      return '<tr class="fl-clickable" data-line="' + esc(l.id) + '">' +
        '<td class="fl-td-left"><span class="fl-line"><i class="fl-line-dot" style="background:' + esc(l.color || '#8fa3b5') + '"></i>' + esc(l.name) + '</span></td>' +
        '<td>' + l.assigned + ' 列</td>' +
        '<td>' + (hasInfo ? l.peakNeed + ' 列' : '<span class="fl-muted">—</span>') + '</td>' +
        '<td>' + gapCell + '</td>' +
        '<td>' + surplusCell + '</td>' +
        '<td>' + (hasInfo ? l.svcCount : '<span class="fl-muted">—</span>') + '</td>' +
        '<td' + (l.overdue > 0 ? ' class="fl-bad"' : '') + '>' + l.overdue + ' 列</td>' +
        '<td>' + (l.avgSeats > 0 ? formatInt(l.avgSeats) + ' 人' : '<span class="fl-muted">—</span>') + '</td>' +
        '<td>' + (l.peakCapH > 0 ? formatInt(l.peakCapH) + ' 人/时' : '<span class="fl-muted">—</span>') + '</td>' +
        '<td class="fl-td-left fl-muted">' + esc(l.models) + '</td>' +
        '</tr>';
    }).join('');
  }

  function renderIdle() {
    var tbody = els['fleet-idle-table'].querySelector('tbody');
    var idle = board.trains.filter(function (t) { return t.assignment === 'idle'; });
    if (!idle.length) {
      tbody.innerHTML = '<tr><td class="fl-none" colspan="8">车辆段暂无在库列车（全部列车均已配属线路）</td></tr>';
      return;
    }
    var sorted = FT.sortTrains(idle, 'ageDesc');
    tbody.innerHTML = sorted.map(function (t) {
      return '<tr data-train="' + esc(t.id) + '">' +
        '<td class="fl-td-left fl-strong">' + esc(t.id) + '</td>' +
        '<td class="fl-td-left">' + esc(t.modelShort) + '</td>' +
        '<td>' + t.cars + ' 节</td>' +
        '<td>' + formatInt(t.capTotal) + ' 人</td>' +
        '<td>' + esc(t.boughtText) + '</td>' +
        '<td>' + FT.formatAge(t.ageYears) + '</td>' +
        '<td>' + statusBadge(t) + '</td>' +
        '<td>' + FT.formatMoney(t.residual) + '</td>' +
        '</tr>';
    }).join('');
  }

  function refreshFilterOptions() {
    var lineSel = els['fl-filter-line'];
    var prevLine = lineSel.value || 'all';
    var lineOpts = '<option value="all">全部线路</option><option value="idle">车辆段闲置</option>';
    lineOpts += board.lines.map(function (l) {
      return '<option value="' + esc(l.id) + '">' + esc(l.name) + '（' + l.assigned + ' 列）</option>';
    }).join('');
    lineSel.innerHTML = lineOpts;
    var validLine = prevLine === 'all' || prevLine === 'idle' || board.lines.some(function (l) { return l.id === prevLine; });
    lineSel.value = validLine ? prevLine : 'all';

    var modelSel = els['fl-filter-model'];
    var prevModel = modelSel.value || 'all';
    modelSel.innerHTML = '<option value="all">全部车型</option>' + board.models.map(function (m) {
      return '<option value="' + esc(m.id) + '">' + esc(m.label) + '</option>';
    }).join('');
    modelSel.value = board.models.some(function (m) { return m.id === prevModel; }) ? prevModel : 'all';
  }

  function currentTrains() {
    var filters = {
      line: els['fl-filter-line'].value || 'all',
      status: els['fl-filter-status'].value || 'all',
      model: els['fl-filter-model'].value || 'all'
    };
    var filtered = FT.filterTrains(board.trains, filters);
    return FT.sortTrains(filtered, els['fl-sort'].value || 'ageDesc');
  }

  function exportTrainsCsv() {
    if (!board || !board.present || !EX) return;
    var list = currentTrains();
    if (!list.length) return;
    var rows = [['车号', '车型', '编组（节）', '定员（人）', '配属', '交路', '购置年月', '车龄（年）', '设计寿命（年）', '剩余寿命（年）', '寿命状态', '成本系数', '残值（万元）']];
    list.forEach(function (t) {
      rows.push([
        t.id, t.modelShort, t.cars, t.capTotal,
        t.assignment === 'idle' ? '车辆段' : t.lineName, t.svcName || '',
        t.boughtText, Number(t.ageYears).toFixed(1), t.life, Number(t.remainingYears).toFixed(1),
        t.statusLabel, Number(t.opsF).toFixed(2), t.residual
      ]);
    });
    EX.download(EX.fileName('railops-车队明细', 'csv'), EX.toCsv(rows), 'text/csv;charset=utf-8');
  }

  function renderTrains() {
    if (!board || !board.present) return;
    var sorted = currentTrains();
    els['fleet-trains-note'].textContent = '显示 ' + sorted.length + ' / ' + board.trains.length + ' 列 · 按 车龄 ÷ 设计寿命 推演';
    var tbody = els['fleet-trains-table'].querySelector('tbody');
    if (!sorted.length) {
      tbody.innerHTML = '<tr><td class="fl-none" colspan="11">' + (board.trains.length ? '当前筛选条件下没有列车' : '暂无列车（车队为空）') + '</td></tr>';
      return;
    }
    tbody.innerHTML = sorted.map(function (t) {
      var remain = t.status === 'overdue'
        ? '<span class="fl-bad">超 ' + (t.ageYears - t.life).toFixed(1) + ' 年</span>'
        : t.remainingYears.toFixed(1) + ' 年';
      return '<tr data-train="' + esc(t.id) + '" data-status="' + esc(t.status) + '">' +
        '<td class="fl-td-left fl-strong">' + esc(t.id) + '</td>' +
        '<td class="fl-td-left">' + esc(t.modelShort) + '</td>' +
        '<td>' + t.cars + ' 节 × ' + formatInt(t.capTotal) + '</td>' +
        '<td class="fl-td-left">' + assignText(t) + '</td>' +
        '<td>' + esc(t.boughtText) + '</td>' +
        '<td>' + FT.formatAge(t.ageYears) + '</td>' +
        '<td>' + t.life + ' 年</td>' +
        '<td>' + remain + '</td>' +
        '<td>' + statusBadge(t) + '</td>' +
        '<td' + (t.overdue ? ' class="fl-bad"' : '') + '>×' + t.opsF.toFixed(2) + '</td>' +
        '<td>' + FT.formatMoney(t.residual) + '</td>' +
        '</tr>';
    }).join('');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
