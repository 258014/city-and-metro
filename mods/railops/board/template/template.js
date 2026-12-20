/*
 * RailOps · 时刻模板只读页（原生 JS，无第三方依赖；嵌入运行图页作为第三个子标签）
 * 只读展示宿主 g.fleet.ops（智能调度 / 手动时刻）与 CM.Fleet.lineInfo 的四时段投入列车、频率、间隔、单列定员与运能；
 * 不向宿主写回任何数据。
 */
(function () {
  'use strict';
  var TP = window.RailOpsTemplate;
  var hostState = null;
  var board = null;
  var dataSig = '';
  var active = false;
  var selectedLine = 'all';
  var periodIdx = 0;
  var els = {};

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function init() {
    [
      'tpl-summary', 'tpl-empty', 'tpl-main', 'tpl-line', 'tpl-period', 'tpl-reset',
      'tpl-lines-table', 'tpl-line-note', 'tpl-routes-table', 'tpl-routes-note', 'tpl-meta'
    ].forEach(function (id) { els[id] = $(id); });
    if (!els['tpl-summary'] || !TP) return;

    if (els['tpl-period']) {
      els['tpl-period'].innerHTML = TP.PERIODS.map(function (p) {
        return '<option value="' + p.idx + '">' + esc(p.label) + '</option>';
      }).join('');
    }
    if (els['tpl-line']) {
      els['tpl-line'].addEventListener('change', function () {
        selectedLine = this.value || 'all';
        renderRoutes();
      });
    }
    if (els['tpl-period']) {
      els['tpl-period'].addEventListener('change', function () {
        periodIdx = Number(this.value) || 0;
        render();
      });
    }
    if (els['tpl-reset']) {
      els['tpl-reset'].addEventListener('click', function () {
        selectedLine = 'all';
        periodIdx = 0;
        if (els['tpl-line']) els['tpl-line'].value = 'all';
        if (els['tpl-period']) els['tpl-period'].value = '0';
        render();
      });
    }
    if (els['tpl-lines-table']) {
      els['tpl-lines-table'].addEventListener('click', function (ev) {
        var tr = ev.target && ev.target.closest ? ev.target.closest('tr[data-line]') : null;
        if (!tr) return;
        selectedLine = tr.getAttribute('data-line') || 'all';
        if (els['tpl-line']) els['tpl-line'].value = selectedLine;
        renderLines();
        renderRoutes();
      });
    }
    render();
  }

  function setActive(on) {
    active = !!on;
    if (active) render();
  }
  function isActive() { return active; }

  function receive(state) {
    hostState = state || null;
    var ops = hostState && hostState.ops;
    var sig = ops ? JSON.stringify(ops) : '';
    if (sig === dataSig && board) return;
    dataSig = sig;
    if (active) render();
  }

  function renderEmpty(text) {
    if (!els['tpl-empty']) return;
    els['tpl-empty'].hidden = false;
    els['tpl-empty'].textContent = text;
    if (els['tpl-main']) els['tpl-main'].hidden = true;
    if (els['tpl-summary']) els['tpl-summary'].innerHTML = '';
  }

  function render() {
    if (!els['tpl-summary']) return;
    if (!hostState) { renderEmpty('等待宿主状态…'); return; }
    var ops = hostState.ops;
    if (!ops || !ops.present) { renderEmpty('宿主尚未提供时刻模板数据（进入城市并完成车队初始化后再查看）。'); return; }
    board = TP.buildTemplateBoard(ops, { periodIdx: periodIdx });
    if (els['tpl-empty']) els['tpl-empty'].hidden = true;
    if (els['tpl-main']) els['tpl-main'].hidden = false;
    refreshLineSelect();
    renderSummary();
    renderLines();
    renderRoutes();
    if (els['tpl-meta']) {
      els['tpl-meta'].textContent = '数据只读 · 宿主 v' + ((hostState && hostState.gameVersion) || '?') + ' · RailOps v' + ((hostState && hostState.modVersion) || '?');
    }
  }

  function refreshLineSelect() {
    var sel = els['tpl-line'];
    if (!sel || !board) return;
    var lines = board.lines;
    var exists = selectedLine === 'all';
    for (var i = 0; i < lines.length; i++) if (lines[i].id === selectedLine) { exists = true; break; }
    if (!exists) selectedLine = 'all';
    sel.innerHTML = '<option value="all">全部线路（' + lines.length + '）</option>' + lines.map(function (l) {
      return '<option value="' + esc(l.id) + '">' + esc(l.name) + '（' + esc(l.modeText) + '）</option>';
    }).join('');
    sel.value = selectedLine;
  }

  function renderSummary() {
    var s = board.summary;
    var cards = [
      ['时段', s.periodLabel],
      ['线路（手动 / 智能）', s.manualCount + ' / ' + s.autoCount + '（共 ' + s.lineCount + '）'],
      ['交路数', s.routeCount + ' 个'],
      ['当前时段投入合计', s.plannedTotal + ' 列'],
      ['当前时段需要合计', s.needTotal + ' 列'],
      ['缺口 / 富余', s.needTotal > 0 ? (s.shortTotal > 0 ? '缺 ' + s.shortTotal + ' 列' : '富余 ' + Math.max(0, s.plannedTotal - s.needTotal) + ' 列') : '—'],
      ['当前时段运能', TP.formatInt(s.capHTotal) + ' 人/时'],
      ['单列定员口径', '运能 ÷ 频率（人/列）']
    ];
    var html = '';
    if (s.routesMissingPer > 0) {
      html += '<div class="ro-warn">有 ' + s.routesMissingPer + ' 个交路缺少当前时段频率数据（宿主 lineInfo 未返回），相关列显示为「—」。</div>';
    }
    html += cards.map(function (c) {
      return '<div class="ro-stat"><span class="ro-stat-k">' + esc(c[0]) + '</span><span class="ro-stat-v">' + esc(c[1]) + '</span></div>';
    }).join('');
    els['tpl-summary'].innerHTML = html;
  }

  function periodCells(line) {
    var cur = board.periodIdx;
    return line.trainsByPeriod.map(function (v, p) {
      return '<td' + (p === cur ? ' class="tp-col-cur"' : '') + '>' + (line.needByPeriod[p] || line.trainsByPeriod[p] ? v + ' 列' : '—') + '</td>';
    }).join('');
  }

  function renderLines() {
    var tbody = els['tpl-lines-table'].querySelector('tbody');
    var lines = TP.filterLines(board.lines, selectedLine);
    if (!lines.length) {
      tbody.innerHTML = '<tr><td class="tp-none" colspan="10">暂无线路时刻模板数据</td></tr>';
      return;
    }
    var cur = board.periodIdx;
    var curLabel = board.periodLabel;
    tbody.innerHTML = lines.map(function (l) {
      var gap = l.need > 0 ? (l.delta < 0 ? '缺 ' + (-l.delta) + ' 列' : (l.delta > 0 ? '余 ' + l.delta + ' 列' : '匹配')) : '—';
      var modeBadge = '<span class="tp-badge ' + (l.mode === 'manual' ? 'tp-badge-manual' : 'tp-badge-auto') + '">' + esc(l.modeText) + '</span>';
      return '<tr class="tp-clickable' + (selectedLine === l.id ? ' is-pinned' : '') + '" data-line="' + esc(l.id) + '">' +
        '<td class="tp-td-left"><span class="tp-line"><i class="tp-line-dot" style="background:' + esc(l.color || '#8fa3b5') + '"></i>' + esc(l.name) + '</span></td>' +
        '<td>' + modeBadge + '</td>' +
        '<td>' + l.routeCount + '</td>' +
        '<td>' + l.trainsByPeriod[0] + ' 列</td>' +
        '<td>' + l.trainsByPeriod[1] + ' 列</td>' +
        '<td>' + l.trainsByPeriod[2] + ' 列</td>' +
        '<td>' + l.trainsByPeriod[3] + ' 列</td>' +
        '<td class="tp-strong">' + (l.need > 0 ? l.need + ' 列' : '—') + '</td>' +
        '<td>' + esc(gap) + '</td>' +
        '<td>' + TP.formatInt(l.capByPeriod[cur]) + '</td>' +
        '</tr>';
    }).join('');
    if (els['tpl-line-note']) {
      els['tpl-line-note'].textContent = '四时段投入列数（列）· 高亮列为当前时段「' + curLabel + '」· 点线路行可筛选下方明细';
    }
  }

  function routeTypeText(rt) {
    if (!rt.svc) return rt.loop ? '全程（环线）' : '全程站站停';
    var extra = [];
    if (rt.skipped > 0) extra.push('跳 ' + rt.skipped + ' 站');
    extra.push(rt.stops + ' 站');
    return '快车 / 区间车' + (extra.length ? '（' + extra.join(' · ') + '）' : '');
  }

  function renderRoutes() {
    if (!board || !els['tpl-routes-table']) return;
    var tbody = els['tpl-routes-table'].querySelector('tbody');
    var lines = TP.filterLines(board.lines, selectedLine);
    var cur = board.periodIdx;
    var rows = [];
    lines.forEach(function (l) {
      (l.routes || []).forEach(function (rt) {
        rows.push({ line: l, rt: rt, row: rt.current || {} });
      });
    });
    if (!rows.length) {
      tbody.innerHTML = '<tr><td class="tp-none" colspan="12">当前线路暂无交路时刻模板数据</td></tr>';
      if (els['tpl-routes-note']) els['tpl-routes-note'].textContent = '';
      return;
    }
    tbody.innerHTML = rows.map(function (x) {
      var l = x.line, rt = x.rt, row = x.row;
      var plannedTxt = row.planned == null ? '—' : (row.planned + ' 列' + (row.source === 'manual' ? '（手动）' : ''));
      var needTxt = row.needN == null ? '—' : (row.needN + ' 列');
      var deltaTxt = (row.planned != null && row.needN != null)
        ? (row.planned < row.needN ? '<span class="tp-bad">缺 ' + (row.needN - row.planned) + '</span>' : (row.planned > row.needN ? '<span class="tp-good">余 ' + (row.planned - row.needN) + '</span>' : '匹配'))
        : '—';
      var manualTpl = null;
      if (rt.manualN && Array.isArray(rt.manualN) && rt.manualN.some(function (v) { return v != null; })) {
        manualTpl = rt.manualN.map(function (v) { return v == null ? '—' : String(v); }).join(' / ');
      }
      var lf = row.lf;
      var lfLv = lf >= 1 ? 'over' : (lf >= 0.85 ? 'high' : (lf >= 0.6 ? 'mid' : 'low'));
      var lfTxt = row.f > 0 ? Math.round(lf * 100) + '%' : '—';
      return '<tr>' +
        '<td class="tp-td-left"><span class="tp-line"><i class="tp-line-dot" style="background:' + esc(l.color || '#8fa3b5') + '"></i>' + esc(l.name) + '</span></td>' +
        '<td class="tp-td-left">' + esc(rt.name || rt.id || '—') + '</td>' +
        '<td class="tp-td-left"><span class="tp-muted">' + esc(routeTypeText(rt)) + '</span></td>' +
        '<td>' + esc(TP.formatFreq(row.f)) + '</td>' +
        '<td>' + esc(TP.formatHeadwayMin(row.intervalMin)) + '</td>' +
        '<td class="tp-strong">' + esc(plannedTxt) + '</td>' +
        '<td>' + esc(needTxt) + '</td>' +
        '<td>' + deltaTxt + '</td>' +
        '<td>' + (row.seats > 0 ? TP.formatInt(row.seats) + ' 人' : '—') + '</td>' +
        '<td>' + (row.capH > 0 ? TP.formatInt(row.capH) + ' 人/时' : '—') + '</td>' +
        '<td>' + (row.f > 0 ? '<span class="tp-badge tp-badge-' + lfLv + '">' + esc(lfTxt) + '</span>' : '—') + '</td>' +
        '<td>' + (manualTpl ? esc(manualTpl) : '<span class="tp-muted">—</span>') + '</td>' +
        '</tr>';
    }).join('');
    if (els['tpl-routes-note']) {
      els['tpl-routes-note'].textContent = '显示 ' + rows.length + ' 个交路 · 当前时段「' + board.periodLabel + '」· 单列定员 = 运能 ÷ 频率 · 手动模板为四时段（早/平/晚/夜）列数';
    }
  }

  window.RailOpsTemplateView = {
    init: init,
    setActive: setActive,
    isActive: isActive,
    receive: receive
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
