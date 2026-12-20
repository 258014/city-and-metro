/*
 * RailOps · 站台 / 配线只读看板（原生 JS，无第三方依赖）
 * 由宿主 mod.js 通过 postMessage 推送只读状态快照；本页只渲染，不向宿主写回任何数据。
 */
(function () {
  'use strict';
  var PL = window.RailOpsPlatform;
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
      'ro-hostpill', 'ro-meta', 'plat-summary', 'plat-empty', 'plat-main',
      'plat-lines-table', 'plat-stations-table', 'plat-note', 'plat-stations-card',
      'pl-filter-line', 'pl-filter-pl', 'pl-filter-pf', 'pl-filter-size', 'pl-sort', 'pl-reset'
    ].forEach(function (id) { els[id] = $(id); });

    ['pl-filter-line', 'pl-filter-pl', 'pl-filter-pf', 'pl-filter-size', 'pl-sort'].forEach(function (id) {
      els[id].addEventListener('change', renderStations);
    });
    els['pl-reset'].addEventListener('click', function () {
      els['pl-filter-line'].value = 'all';
      els['pl-filter-pl'].value = 'all';
      els['pl-filter-pf'].value = 'all';
      els['pl-filter-size'].value = 'all';
      els['pl-sort'].value = 'line';
      renderStations();
    });
    els['plat-lines-table'].addEventListener('click', function (ev) {
      var tr = ev.target && ev.target.closest ? ev.target.closest('tr[data-line]') : null;
      if (!tr) return;
      var id = tr.getAttribute('data-line');
      if (!id) return;
      els['pl-filter-line'].value = id;
      els['pl-filter-pl'].value = 'all';
      els['pl-filter-pf'].value = 'all';
      els['pl-filter-size'].value = 'all';
      els['pl-sort'].value = 'line';
      renderStations();
      var card = els['plat-stations-card'];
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
    els['ro-hostpill'].textContent = '宿主 · ' + (s.city || s.mapId || '未知城市') + ' · ' + clock + ' · ' + (cnt.lines || 0) + ' 线 / ' + (cnt.stations || 0) + ' 站';
    els['ro-hostpill'].classList.add('is-live');
    els['ro-meta'].textContent = '数据只读 · 宿主 v' + (s.gameVersion || '?') + ' · RailOps v' + (s.modVersion || '?');
  }

  function receiveState(state) {
    hostState = state || null;
    updateHostPill();
    var plat = hostState && hostState.platform ? hostState.platform : null;
    var sig = plat ? JSON.stringify(plat) : '';
    if (sig === dataSig && board) return;
    dataSig = sig;
    board = PL.buildPlatformBoard(plat);
    render();
  }

  function renderEmpty(text) {
    els['plat-empty'].hidden = false;
    els['plat-empty'].textContent = text;
    els['plat-main'].hidden = true;
    els['plat-summary'].innerHTML = '';
  }

  function render() {
    if (!hostState) { renderEmpty('等待宿主状态…'); return; }
    if (!board || !board.present) {
      renderEmpty('宿主尚未提供站点配线数据（进入城市并完成线网编译后再查看）。');
      return;
    }
    els['plat-empty'].hidden = true;
    els['plat-main'].hidden = false;
    renderSummary();
    renderLines();
    refreshFilterOptions();
    renderStations();
  }

  function renderSummary() {
    var s = board.summary;
    var cards = [
      ['站点总数', s.total + ' 站'],
      ['运营站点', s.served + ' 站'],
      ['换乘站', s.xfer + ' 站'],
      ['共享站台（双岛同台）', s.shared + ' 处'],
      ['站台长度 S / M / L', s.pl.S + ' / ' + s.pl.M + ' / ' + s.pl.L],
      ['站台形式 岛 / 侧 / 一岛两侧', s.pf.island + ' / ' + s.pf.side + ' / ' + s.pf.spanish],
      ['站厅规模 小 / 中 / 大 / 超大', s.size.S + ' / ' + s.size.M + ' / ' + s.size.L + ' / ' + s.size.XL],
      ['编组受阻列车', s.blocked + ' 列']
    ];
    var html = '';
    if (board.error) {
      html += '<div class="ro-warn" data-testid="railops-platform-warning">部分站点站台字段读取不完整，已按可得数据显示。</div>';
    }
    html += cards.map(function (c) {
      return '<div class="ro-stat"><span class="ro-stat-k">' + esc(c[0]) + '</span><span class="ro-stat-v">' + esc(c[1]) + '</span></div>';
    }).join('');
    els['plat-summary'].innerHTML = html;
  }

  function renderLines() {
    var tbody = els['plat-lines-table'].querySelector('tbody');
    if (!board.lines.length) {
      tbody.innerHTML = '<tr><td class="pl-none" colspan="5">暂无线路数据</td></tr>';
      return;
    }
    tbody.innerHTML = board.lines.map(function (l) {
      return '<tr data-line="' + esc(l.id) + '" style="cursor:pointer">' +
        '<td class="pl-td-left"><span class="pl-line"><i class="pl-line-dot" style="background:' + esc(l.color || '#8fa3b5') + '"></i>' + esc(l.name) + '</span></td>' +
        '<td>' + l.stationCount + ' 站</td>' +
        '<td class="pl-strong">' + (l.carsLimit > 0 ? l.carsLimit + ' 节' : '<span class="pl-muted">—</span>') + '</td>' +
        '<td>' + l.assigned + ' 列</td>' +
        '<td>' + (l.blocked > 0 ? '<span class="pl-badge pl-badge-bad">受阻 ' + l.blocked + ' 列</span>' : '<span class="pl-muted">—</span>') + '</td>' +
        '</tr>';
    }).join('');
  }

  function refreshFilterOptions() {
    var lineSel = els['pl-filter-line'];
    var prevLine = lineSel.value || 'all';
    var opts = '<option value="all">全部线路</option>' + board.lines.map(function (l) {
      return '<option value="' + esc(l.id) + '">' + esc(l.name) + '（' + l.stationCount + ' 站 · 上限 ' + l.carsLimit + ' 节）</option>';
    }).join('');
    lineSel.innerHTML = opts;
    var validLine = prevLine === 'all' || board.lines.some(function (l) { return l.id === prevLine; });
    lineSel.value = validLine ? prevLine : 'all';
  }

  function lineChip(id) {
    var meta = null;
    for (var i = 0; i < board.lines.length; i++) if (board.lines[i].id === id) { meta = board.lines[i]; break; }
    var name = meta ? meta.name : id;
    var color = meta && meta.color ? meta.color : '#8fa3b5';
    return '<span class="pl-line"><i class="pl-line-dot" style="background:' + esc(color) + '"></i>' + esc(name) + '</span>';
  }

  function renderStations() {
    if (!board || !board.present) return;
    var filters = {
      line: els['pl-filter-line'].value || 'all',
      pl: els['pl-filter-pl'].value || 'all',
      pf: els['pl-filter-pf'].value || 'all',
      size: els['pl-filter-size'].value || 'all'
    };
    var list = PL.sortStations(PL.filterStations(board.stations, filters), els['pl-sort'].value || 'line', board.lines);
    els['plat-note'].textContent = '显示 ' + list.length + ' / ' + board.stations.length + ' 站 · 点上方线路行可联动筛选';
    var tbody = els['plat-stations-table'].querySelector('tbody');
    if (!list.length) {
      tbody.innerHTML = '<tr><td class="pl-none" colspan="11">' + (board.stations.length ? '当前筛选条件下没有站点' : '暂无站点数据') + '</td></tr>';
      return;
    }
    tbody.innerHTML = list.map(function (s) {
      var linesCell = s.lines.length ? s.lines.map(lineChip).join('') : '<span class="pl-muted">—</span>';
      var levelCell = esc(s.levelsText || s.typeName || '—');
      if (s.levelByLine.length) {
        var extra = s.levelByLine.map(function (x) { return x.line + ' ' + x.typeName; }).join('、');
        levelCell += ' <span class="pl-muted">（' + esc(extra) + '）</span>';
      }
      var sharedCell = s.shared
        ? '<span class="pl-badge pl-badge-shared">同台</span> ' + esc(s.sharedNames.join(' ↔ '))
        : '<span class="pl-muted">—</span>';
      var todCell = s.tod > 0 ? esc(s.todName) : '<span class="pl-muted">未开发</span>';
      return '<tr data-station="' + esc(s.id) + '" data-pl="' + esc(s.pl) + '" data-pf="' + esc(s.pf) + '" data-size="' + esc(s.size) + '">' +
        '<td class="pl-td-left pl-strong">' + esc(s.name) + '</td>' +
        '<td class="pl-td-left">' + linesCell + '</td>' +
        '<td>' + (s.isXfer ? '<span class="pl-badge pl-badge-xfer">换乘站</span>' : '<span class="pl-muted">—</span>') + '</td>' +
        '<td>' + esc(s.sizeName) + '</td>' +
        '<td>' + esc(s.pl) + ' · ' + s.carsMax + ' 节</td>' +
        '<td>' + esc(s.pfName) + '</td>' +
        '<td class="pl-td-left">' + levelCell + '</td>' +
        '<td class="pl-td-left">' + sharedCell + '</td>' +
        '<td>' + esc(s.capGText) + '</td>' +
        '<td>' + esc(s.capXText) + '</td>' +
        '<td>' + todCell + '</td>' +
        '</tr>';
    }).join('');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
