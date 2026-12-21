/*
 * RailOps · ATS 越行待避只读页（原生 JS，无第三方依赖）
 * 由宿主 mod.js 通过 postMessage 推送只读状态快照；本页只渲染，不向宿主写回任何数据。
 */
(function () {
  'use strict';
  var AT = window.RailOpsAts;
  var EX = window.RailOpsExport;
  var hostState = null;
  var dataSig = '';
  var candidates = null;
  var selectedLineId = '';
  var baseIdx = -1;
  var expIdx = -1;
  var board = null;
  var filterMode = 'all';
  var holdTouched = false;   // 用户手动改过待避线后，不再用宿主 line.holdMode 覆盖
  var pinnedPair = '';
  var pinnedTrain = '';
  var hoverTrain = null; // { type: 'local'|'express', code }
  var autoFillSig = '';
  var hwLocalTouched = false;
  var hwExpTouched = false;
  var lastRows = [];
  var chartGeom = null;
  var chartSegs = [];
  var chartMarks = [];
  var rafId = 0;
  var els = {};
  var HISTORY_KEY = 'railops.ats.history.v1';
  var HISTORY_MAX = 60;
  var historyList = [];

  var COLORS = {
    local: '#2f6fa8',
    express: '#2a9d8f',
    wait: '#d99a00',
    conflict: '#d83a3a',
    grid: 'rgba(27, 54, 92, 0.08)',
    axis: '#5d6c82',
    label: '#17263d',
    plotBg: '#f4f7fb',
    border: 'rgba(27, 54, 92, 0.16)'
  };
  var FONT = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  function init() {
    [
      'ro-hostpill', 'ro-meta', 'ats-line', 'ats-base', 'ats-exp', 'ats-dir', 'ats-period',
      'ats-start', 'ats-end', 'ats-local-hw', 'ats-exp-hw', 'ats-margin', 'ats-reset',
      'ats-summary', 'ats-empty', 'ats-main', 'ats-table-note', 'ats-filter',
      'ats-events-table', 'ats-cand', 'ats-chart', 'ats-chart-wrap', 'ats-tip', 'ats-export-csv', 'ats-export-png',
      'ats-hold-mode', 'ats-history-table', 'ats-history-clear', 'ats-history-note'
    ].forEach(function (id) { els[id] = $(id); });

    els['ats-export-csv'].addEventListener('click', exportEventsCsv);
    els['ats-export-png'].addEventListener('click', exportChartPng);

    els['ats-period'].innerHTML = AT.PERIODS.map(function (p) {
      return '<option value="' + p.idx + '">' + esc(p.label) + '</option>';
    }).join('');

    els['ats-line'].addEventListener('change', function () {
      selectedLineId = this.value;
      holdTouched = false;
      baseIdx = -1; expIdx = -1;
      candidates = AT.listCandidates(hostState, selectedLineId);
      rebuildBaseOptions();
      markAutoFillStale();
      render();
    });
    els['ats-base'].addEventListener('change', function () {
      baseIdx = Number(this.value);
      rebuildExpOptions();
      markAutoFillStale();
      render();
    });
    els['ats-exp'].addEventListener('change', function () {
      expIdx = Number(this.value);
      markAutoFillStale();
      render();
    });
    ['ats-dir', 'ats-period'].forEach(function (id) {
      els[id].addEventListener('change', function () {
        // 仅未手动覆盖的间隔输入会随方向 / 时段重新读取宿主频率；手动覆盖保留
        render();
      });
    });
    ['ats-start', 'ats-end', 'ats-margin'].forEach(function (id) {
      els[id].addEventListener('change', function () { render(); });
    });
    els['ats-hold-mode'].addEventListener('change', function () { holdTouched = true; render(); });
    els['ats-history-clear'].addEventListener('click', function () {
      historyList = [];
      saveHistory();
      renderHistory();
    });
    els['ats-local-hw'].addEventListener('input', function () { hwLocalTouched = true; });
    els['ats-exp-hw'].addEventListener('input', function () { hwExpTouched = true; });
    ['ats-local-hw', 'ats-exp-hw'].forEach(function (id) {
      els[id].addEventListener('change', function () {
        // 清空 / 非法 / ≤0 视为恢复读取宿主该时段频率
        if (readHeadway(this) == null) {
          if (id === 'ats-local-hw') hwLocalTouched = false;
          else hwExpTouched = false;
          this.value = '';
        }
        render();
      });
    });
    els['ats-reset'].addEventListener('click', function () {
      els['ats-dir'].value = 'up';
      els['ats-period'].value = '0';
      els['ats-start'].value = '06:00';
      els['ats-end'].value = '23:00';
      els['ats-margin'].value = '15';
      els['ats-hold-mode'].value = 'both';
      els['ats-local-hw'].value = '';
      els['ats-exp-hw'].value = '';
      hwLocalTouched = false;
      hwExpTouched = false;
      markAutoFillStale();
      filterMode = 'all';
      els['ats-filter'].value = 'all';
      render();
    });
    els['ats-filter'].addEventListener('change', function () {
      filterMode = this.value || 'all';
      renderTable();
    });
    els['ats-events-table'].addEventListener('click', function (ev) {
      var tr = ev.target && ev.target.closest ? ev.target.closest('tr[data-key]') : null;
      if (!tr) return;
      var key = tr.getAttribute('data-key') || '';
      pinnedPair = pinnedPair === key ? '' : key;
      pinnedTrain = '';
      syncRowSelection();
      scheduleDraw();
    });

    var chart = els['ats-chart'];
    chart.addEventListener('mousemove', onChartMove);
    chart.addEventListener('mouseleave', function () {
      hoverTrain = null;
      els['ats-tip'].hidden = true;
      scheduleDraw();
    });
    chart.addEventListener('click', onChartClick);
    window.addEventListener('resize', scheduleDraw);
    if (typeof ResizeObserver === 'function') {
      try { new ResizeObserver(scheduleDraw).observe(els['ats-chart-wrap']); } catch (e) { /* 忽略 */ }
    }

    window.addEventListener('message', function (ev) {
      var d = ev && ev.data;
      if (!d || d.source !== 'railops-host' || d.type !== 'host-state') return;
      receiveState(d.state);
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' || ev.keyCode === 27) post('close');
    });

    loadHistory();
    renderHistory();
    renderEmpty('等待宿主状态…');
    post('ready');
  }

  function post(type) {
    try {
      if (window.parent && window.parent !== window) window.parent.postMessage({ source: 'railops-board', type: type }, '*');
    } catch (e) { /* 忽略 */ }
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

  function lines() { return hostState && Array.isArray(hostState.lines) ? hostState.lines : []; }
  function findLine(lineId) {
    var ls = lines();
    for (var i = 0; i < ls.length; i++) if (ls[i].id === lineId) return ls[i];
    return null;
  }
  function currentBaseRoute() {
    var ln = findLine(selectedLineId);
    return ln && Array.isArray(ln.routes) && ln.routes[baseIdx] ? ln.routes[baseIdx] : null;
  }
  function currentExpRoute() {
    var ln = findLine(selectedLineId);
    return ln && Array.isArray(ln.routes) && ln.routes[expIdx] ? ln.routes[expIdx] : null;
  }

  function receiveState(state) {
    hostState = state || null;
    updateHostPill();
    var sig = hostState ? JSON.stringify({
      lines: hostState.lines,
      fleetLines: hostState.fleet && hostState.fleet.lines
    }) : '';
    if (sig === dataSig && candidates) return;
    dataSig = sig;
    refreshLineOptions();
    render();
  }

  function refreshLineOptions() {
    var ls = lines();
    var sel = els['ats-line'];
    if (!ls.length) {
      sel.innerHTML = '<option value="">（无线路）</option>';
      sel.disabled = true;
      els['ats-base'].innerHTML = '<option value="">（无交路）</option>';
      els['ats-base'].disabled = true;
      els['ats-exp'].innerHTML = '<option value="">（无交路）</option>';
      els['ats-exp'].disabled = true;
      candidates = null;
      selectedLineId = '';
      return;
    }
    sel.disabled = false;
    var has = function (id) { for (var k = 0; k < ls.length; k++) if (ls[k].id === id) return true; return false; };
    if (!has(selectedLineId)) {
      selectedLineId = '';
      for (var i = 0; i < ls.length; i++) {
        if (AT.listCandidates(hostState, ls[i].id).ok) { selectedLineId = ls[i].id; break; }
      }
      if (!selectedLineId) selectedLineId = ls[0].id;
    }
    sel.innerHTML = ls.map(function (ln) {
      var cand = AT.listCandidates(hostState, ln.id);
      var suffix = cand.ok ? (' · ' + cand.base.reduce(function (a, b) { return a + b.express.length; }, 0) + ' 条快车交路') : ' · 暂无快车交路';
      return '<option value="' + esc(ln.id) + '">' + esc(ln.name || ('线路 ' + ln.num)) + suffix + '</option>';
    }).join('');
    sel.value = selectedLineId;
    if (!holdTouched) { for (var hi = 0; hi < ls.length; hi++) if (ls[hi].id === selectedLineId && ls[hi].holdMode) { els['ats-hold-mode'].value = ls[hi].holdMode; break; } }

    candidates = AT.listCandidates(hostState, selectedLineId);
    var prevBase = baseIdx;
    rebuildBaseOptions(prevBase);
  }

  function rebuildBaseOptions(preferIdx) {
    var sel = els['ats-base'];
    if (!candidates || !candidates.ok || !candidates.base.length) {
      sel.innerHTML = '<option value="">（无可用慢车交路）</option>';
      sel.disabled = true;
      els['ats-exp'].innerHTML = '<option value="">（无快车交路）</option>';
      els['ats-exp'].disabled = true;
      baseIdx = -1; expIdx = -1;
      return;
    }
    sel.disabled = false;
    var pick = 0;
    for (var i = 0; i < candidates.base.length; i++) if (candidates.base[i].idx === preferIdx) { pick = i; break; }
    sel.innerHTML = candidates.base.map(function (b, i) {
      var text = b.label + ' · ' + b.stops + ' 站' + (b.loop ? ' · 环线' : '') + (b.branch ? ' · 支线' : '') + ' · ' + b.express.length + ' 条快车交路';
      return '<option value="' + i + '">' + esc(text) + '</option>';
    }).join('');
    sel.value = String(pick);
    baseIdx = candidates.base[pick].idx;
    rebuildExpOptions();
  }

  function rebuildExpOptions() {
    var baseEntry = null;
    for (var i = 0; i < candidates.base.length; i++) if (candidates.base[i].idx === baseIdx) { baseEntry = candidates.base[i]; break; }
    var sel = els['ats-exp'];
    if (!baseEntry || !baseEntry.express.length) {
      sel.innerHTML = '<option value="">（无快车/区间车交路）</option>';
      sel.disabled = true;
      expIdx = -1;
      return;
    }
    sel.disabled = false;
    var pick = 0;
    for (var k = 0; k < baseEntry.express.length; k++) if (baseEntry.express[k].idx === expIdx) { pick = k; break; }
    sel.innerHTML = baseEntry.express.map(function (e, idx) {
      var kind = e.skipped > 0 ? ('跳 ' + e.skipped + ' 站 · 停 ' + e.stops + ' 站') : ('区间 · 停 ' + e.stops + ' 站');
      return '<option value="' + idx + '">' + esc(e.label + '（' + kind + '）') + '</option>';
    }).join('');
    sel.value = String(pick);
    expIdx = baseEntry.express[pick].idx;
  }

  function markAutoFillStale() {
    autoFillSig = '';
    hwLocalTouched = false;
    hwExpTouched = false;
  }

  function fillHwInput(input, route, dirIdx, pid, key) {
    if (!route) { input.value = ''; return; }
    var h = AT.hostPeriodFreq(hostState, selectedLineId, route, dirIdx, pid);
    if (h.found) {
      if (h.f > 0) {
        var m = Math.round(60 / h.f * 10) / 10;
        input.value = String(m);
        input.placeholder = '宿主 ' + AT.formatHeadway(m);
      } else {
        input.value = '';
        input.placeholder = '宿主停运';
      }
    } else {
      input.value = '';
      input.placeholder = '默认 ' + AT.FALLBACK_HEADWAY_MIN[key] + ' 分';
    }
  }

  function maybeRefreshHeadways() {
    var dirKey = els['ats-dir'].value === 'down' ? 1 : 0;
    var pid = Number(els['ats-period'].value) || 0;
    var sig = [selectedLineId, baseIdx, expIdx, dirKey, pid].join('|');
    if (sig !== autoFillSig) autoFillSig = sig;
    if (!hwLocalTouched) fillHwInput(els['ats-local-hw'], currentBaseRoute(), dirKey, pid, 'local');
    if (!hwExpTouched) fillHwInput(els['ats-exp-hw'], currentExpRoute(), dirKey, pid, 'express');
  }

  function readHeadway(el) {
    var raw = String(el.value == null ? '' : el.value).trim();
    if (raw === '') return null;
    var n = Number(raw);
    if (!isFinite(n) || n <= 0) return null;
    return n;
  }

  function renderEmpty(text) {
    els['ats-empty'].hidden = false;
    els['ats-empty'].textContent = text;
    els['ats-main'].hidden = true;
    els['ats-summary'].innerHTML = '';
    els['ats-cand'].innerHTML = '';
    board = null;
    clearChart();
  }

  function render() {
    updateHostPill();
    if (!hostState) { renderEmpty('等待宿主状态…'); return; }
    if (!lines().length) { renderEmpty('宿主当前线网为空：请先在城市里建一条线路并运营，再回到此页。'); return; }
    if (!candidates) candidates = AT.listCandidates(hostState, selectedLineId);
    if (!candidates || !candidates.ok) {
      renderEmpty((candidates && candidates.error) || '该线路暂无可推演的快慢车组合。');
      return;
    }
    var baseRoute = currentBaseRoute();
    var expRoute = currentExpRoute();
    if (!baseRoute || !expRoute) { renderEmpty('所选线路暂无可推演的快慢车组合。'); return; }

    // 环线仅顺行
    var dirSel = els['ats-dir'];
    var downOpt = dirSel.querySelector('option[value="down"]');
    if (baseRoute.loop) {
      dirSel.value = 'up';
      if (downOpt) { downOpt.disabled = true; downOpt.textContent = '逆行（环线暂不支持）'; }
    } else if (downOpt) {
      downOpt.disabled = false;
      downOpt.textContent = '下行';
    }

    maybeRefreshHeadways();

    // 未手动改动过的间隔输入不传给核心：由核心按宿主该时段频率精确计算（输入框仅作回显）
    var opts = {
      direction: dirSel.value,
      periodIdx: Number(els['ats-period'].value) || 0,
      startMin: AT.inputToMinutes(els['ats-start'].value),
      endMin: AT.inputToMinutes(els['ats-end'].value),
      localHeadwayMin: hwLocalTouched ? readHeadway(els['ats-local-hw']) : null,
      expressHeadwayMin: hwExpTouched ? readHeadway(els['ats-exp-hw']) : null,
      marginSec: els['ats-margin'].value === '' ? 15 : Number(els['ats-margin'].value),
      holdMode: els['ats-hold-mode'].value || 'both'
    };
    var norm = AT.normalizeOptions(opts, baseRoute);
    // 回显规范化后的输入
    els['ats-start'].value = AT.minutesToInput(norm.startMin);
    els['ats-end'].value = AT.minutesToInput(norm.endMin);
    els['ats-margin'].value = String(norm.marginSec);
    els['ats-hold-mode'].value = norm.holdMode;
    if (hwLocalTouched) {
      if (norm.localHeadwayMin == null) els['ats-local-hw'].value = '';
      else if (Number(els['ats-local-hw'].value) !== norm.localHeadwayMin) els['ats-local-hw'].value = String(norm.localHeadwayMin);
    }
    if (hwExpTouched) {
      if (norm.expressHeadwayMin == null) els['ats-exp-hw'].value = '';
      else if (Number(els['ats-exp-hw'].value) !== norm.expressHeadwayMin) els['ats-exp-hw'].value = String(norm.expressHeadwayMin);
    }

    var b = AT.buildAtsBoard(hostState, selectedLineId, baseIdx, expIdx, norm);
    if (!b.ok) {
      renderEmpty(b.error || '暂无可推演数据');
      return;
    }
    board = b;
    els['ats-empty'].hidden = true;
    els['ats-main'].hidden = false;
    renderSummary();
    renderTable();
    renderCand();
    recordHistory(b);
    scheduleDraw();
  }

  function renderSummary() {
    var s = board.summary;
    var cards = [
      ['线路', s.lineName],
      ['慢车 / 快车交路', s.baseLabel + ' → ' + s.expressLabel],
      ['方向 · 时段', s.directionText + ' · ' + s.periodLabel],
      ['运营窗口', AT.formatShort(s.startMin * 60) + ' - ' + AT.formatShort(s.endMin * 60)],
      ['慢车 / 快车班次', s.localCount + ' 班 / ' + s.expressCount + ' 班'],
      ['行车间隔', '慢 ' + AT.formatHeadway(s.localHeadwayMin) + ' / 快 ' + AT.formatHeadway(s.expressHeadwayMin)],
      ['越行站', s.candidateCount + ' 个'],
      ['待避事件', s.waitEventCount + ' 次' + (s.totalWaitSec > 0 ? '（共 ' + AT.formatDuration(s.totalWaitSec) + '）' : '')],
      ['直接越行（无需额外待避）', s.passEventCount + ' 次'],
      ['无法待避冲突', s.conflictCount + ' 次'],
      ['最大单次待避', s.maxWaitSec > 0 ? AT.formatSeconds(s.maxWaitSec) + (s.maxWaitEvent ? ' · ' + s.maxWaitEvent.stationName : '') : '—'],
      ['快车单程节省', AT.formatDuration(s.timeSavedSec)],
      ['待避线（预览）', s.holdModeLabel + (s.crossConflictCount ? ' · 双向占用冲突 ' + s.crossConflictCount + ' 处' : '')]
    ];
    var html = '';
    if (s.warnings && s.warnings.length) {
      html += s.warnings.map(function (w) { return '<div class="ro-warn">' + esc(w) + '</div>'; }).join('');
    }
    if (s.crossDay) {
      html += '<div class="ro-warn">跨日：部分事件 / 待避发生在次日（时刻前带「次日」标记）。</div>';
    }
    if (s.localHeadwaySource === 'override' || s.expressHeadwaySource === 'override') {
      html += '<div class="ro-warn">已手动覆盖行车间隔（仅本页预览，不写回宿主）；清空输入框可恢复读取宿主时段频率。</div>';
    }
    html += cards.map(function (c) {
      return '<div class="ro-stat"><span class="ro-stat-k">' + esc(c[0]) + '</span><span class="ro-stat-v">' + esc(c[1]) + '</span></div>';
    }).join('');
    els['ats-summary'].innerHTML = html;
  }

  function buildRows() {
    var rows = [];
    board.events.forEach(function (ev) {
      rows.push({
        key: ev.expressCode + '|' + ev.localCode,
        kind: ev.kind,
        time: ev.expressSec,
        expressCode: ev.expressCode,
        localCode: ev.localCode,
        stationName: ev.stationName,
        localArrSec: ev.localArrSec,
        naturalDepSec: ev.localNaturalDepSec,
        adjDepSec: ev.localDepSec,
        waitSec: ev.waitSec,
        slackSec: ev.slackSec,
        lookedBack: !!ev.lookedBack,
        reason: ''
      });
    });
    board.conflicts.forEach(function (cf) {
      rows.push({
        key: cf.expressCode + '|' + cf.localCode,
        kind: 'conflict',
        time: cf.expressSec,
        expressCode: cf.expressCode,
        localCode: cf.localCode,
        stationName: cf.stationName,
        localArrSec: cf.localArrSec,
        naturalDepSec: cf.localDepSec,
        adjDepSec: null,
        waitSec: null,
        slackSec: null,
        reason: cf.reason || '无法待避'
      });
    });
    rows.sort(function (a, b) {
      return a.time - b.time || (a.kind === 'conflict' ? 1 : 0) - (b.kind === 'conflict' ? 1 : 0) ||
        a.expressCode.localeCompare(b.expressCode) || a.localCode.localeCompare(b.localCode);
    });
    return rows;
  }

  function filteredRows() {
    if (filterMode === 'all') return lastRows;
    return lastRows.filter(function (r) {
      if (filterMode === 'wait') return r.kind === 'wait';
      if (filterMode === 'pass') return r.kind === 'pass';
      if (filterMode === 'conflict') return r.kind === 'conflict';
      return true;
    });
  }

  function renderTable() {
    if (!board) return;
    lastRows = buildRows();
    var s = board.summary;
    var filtered = filteredRows();
    els['ats-table-note'].textContent = '待避 ' + s.waitEventCount + ' · 越行 ' + s.passEventCount + ' · 无法待避 ' + s.conflictCount + ' · 显示 ' + filtered.length + ' 条';
    var tbody = els['ats-events-table'].querySelector('tbody');
    if (!filtered.length) {
      var msg;
      if (!s.localCount || !s.expressCount) msg = '当前窗口 / 时段没有可推演的班次（慢车 ' + s.localCount + ' 班 · 快车 ' + s.expressCount + ' 班），请调整时段、首末班或间隔。';
      else if (filterMode !== 'all') msg = '当前筛选条件下没有事件。';
      else msg = '推演结果：没有快车追上慢车（快车可能晚于慢车，或行车间隔过大）。';
      tbody.innerHTML = '<tr><td class="ro-none" colspan="10">' + esc(msg) + '</td></tr>';
      return;
    }
    tbody.innerHTML = filtered.map(function (r) {
      var badge, stationCell, waitCell, slackCell, adjCell;
      if (r.kind === 'conflict') {
        badge = '<span class="ats-badge ats-badge-conflict">无法待避</span>';
        stationCell = '<span class="ats-td-bad">' + esc(r.stationName) + '</span>';
        adjCell = '<span class="ats-td-muted">—</span>';
        waitCell = '<span class="ats-td-muted">—</span>';
        slackCell = '<span class="ats-td-muted">—</span>';
      } else if (r.kind === 'wait') {
        badge = '<span class="ats-badge ats-badge-wait">待避</span>';
        stationCell = esc(r.stationName);
        adjCell = esc(AT.formatClock(r.adjDepSec));
        waitCell = '<span class="ats-td-wait">+' + esc(AT.formatSeconds(r.waitSec)) + '</span>';
        slackCell = esc(AT.formatSeconds(r.slackSec));
      } else {
        badge = '<span class="ats-badge ats-badge-pass">越行</span>';
        stationCell = esc(r.stationName);
        adjCell = esc(AT.formatClock(r.adjDepSec));
        waitCell = '<span class="ats-td-muted">0 秒</span>';
        slackCell = esc(AT.formatSeconds(r.slackSec));
      }
      var cls = [];
      if (r.kind === 'conflict') cls.push('ats-row-conflict');
      if (r.key === pinnedPair) cls.push('is-pinned', 'ats-row-pinned');
      return '<tr data-key="' + esc(r.key) + '" data-kind="' + esc(r.kind) + '"' + (cls.length ? ' class="' + cls.join(' ') + '"' : '') +
        (r.kind === 'conflict' ? ' title="' + esc(r.reason) + '"' : '') + '>' +
        '<td class="ats-td-strong">' + esc(AT.formatClock(r.time)) + '</td>' +
        '<td>' + badge + '</td>' +
        '<td class="ats-td-code">' + esc(r.expressCode) + '</td>' +
        '<td class="ats-td-code">' + esc(r.localCode) + '</td>' +
        '<td class="ats-td-left">' + stationCell + '</td>' +
        '<td>' + esc(AT.formatClock(r.localArrSec)) + '</td>' +
        '<td>' + esc(AT.formatClock(r.naturalDepSec)) + '</td>' +
        '<td>' + adjCell + '</td>' +
        '<td>' + waitCell + '</td>' +
        '<td>' + slackCell + '</td>' +
        '</tr>';
    }).join('');
  }

  function syncRowSelection() {
    var rows = els['ats-events-table'].querySelectorAll('tbody tr[data-key]');
    for (var i = 0; i < rows.length; i++) {
      var on = !!pinnedPair && rows[i].getAttribute('data-key') === pinnedPair;
      rows[i].classList.toggle('is-pinned', on);
      rows[i].classList.toggle('ats-row-pinned', on);
    }
  }

  // ---------------- 导出（仅本地下载，不写宿主） ----------------
  function exportEventsCsv() {
    if (!board || !EX) return;
    var rows = filteredRows();
    if (!rows.length) return;
    var out = [['快车时刻', '类型', '快车', '慢车', '越行站', '慢车到达', '原定发车', '调整后发车', '待避（秒）', '余量（秒）', '说明']];
    rows.forEach(function (r) {
      var kindText = r.kind === 'conflict' ? '无法待避' : (r.kind === 'wait' ? '待避' : '越行');
      var note = r.kind === 'conflict' ? (r.reason || '') : (r.lookedBack ? '回溯更早越行站' : '');
      out.push([
        AT.formatClock(r.time), kindText, r.expressCode, r.localCode, r.stationName,
        AT.formatClock(r.localArrSec), AT.formatClock(r.naturalDepSec),
        r.adjDepSec == null ? '' : AT.formatClock(r.adjDepSec),
        r.waitSec == null ? '' : Math.round(r.waitSec * 10) / 10,
        r.slackSec == null ? '' : Math.round(r.slackSec * 10) / 10,
        note
      ]);
    });
    var s = board.summary;
    var prefix = 'railops-ATS事件-' + s.lineName + '-' + s.baseLabel + '-' + s.expressLabel + '-' + s.directionText + s.periodLabel;
    EX.download(EX.fileName(prefix, 'csv'), EX.toCsv(out), 'text/csv;charset=utf-8');
  }

  function exportChartPng() {
    if (!board || !EX) return;
    var src = els['ats-chart'];
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    drawChart();
    if (!chartGeom) return;
    var s = board.summary;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var pad = Math.round(16 * dpr);
    var headH = Math.round(96 * dpr);
    var footH = Math.round(28 * dpr);
    var bodyW = Math.max(src.width, Math.round(680 * dpr));
    var W = bodyW + pad * 2;
    var H = headH + src.height + footH;
    var out = document.createElement('canvas');
    out.width = W; out.height = H;
    var ctx = out.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillStyle = '#17263d';
    ctx.font = '600 15px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
    ctx.fillText('RailOps 越行运行图 · ' + s.lineName + ' · ' + s.baseLabel + ' → ' + s.expressLabel, 16, 12);
    ctx.fillStyle = '#5d6c82';
    ctx.font = '11.5px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
    ctx.fillText(s.directionText + ' · ' + s.periodLabel + ' · 窗口 ' + AT.formatShort(s.startMin * 60) + '–' + AT.formatShort(s.endMin * 60) +
      ' · 慢车 ' + s.localCount + ' 班 / 快车 ' + s.expressCount + ' 班 · 间隔 慢 ' + AT.formatHeadway(s.localHeadwayMin) + ' / 快 ' + AT.formatHeadway(s.expressHeadwayMin) +
      ' · 余量 ' + s.marginSec + ' 秒', 16, 36);
    ctx.fillText('待避 ' + s.waitEventCount + ' 次 · 直接越行 ' + s.passEventCount + ' 次 · 无法待避 ' + s.conflictCount + ' 次 · 越行站 ' + s.candidateCount + ' 个' +
      (s.crossDay ? ' · 含次日事件' : '') + ' · 共 ' + lastRows.length + ' 条事件', 16, 54);
    ctx.fillText('只读推演：宿主不模拟越行（数据来自《城市与地铁》）· 宿主 v' + ((hostState && hostState.gameVersion) || '?') +
      ' · RailOps v' + ((hostState && hostState.modVersion) || '?') + ' · 导出于 ' + new Date().toLocaleString(), 16, 72);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(src, pad, headH);
    ctx.fillStyle = '#8b9bab';
    ctx.font = Math.round(10.5 * dpr) + 'px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('蓝线 慢车 · 青绿线 快车/区间车 · 金色水平段/圆点 待避 · 红 × 无法待避 · 本页只读推演，不改写宿主调度/存档', pad, headH + src.height + Math.round(14 * dpr));
    var filename = EX.fileName('railops-ATS越行图-' + s.lineName + '-' + s.expressLabel + '-' + s.directionText + s.periodLabel, 'png');
    try {
      out.toBlob(function (blob) { if (blob) EX.download(filename, blob, 'image/png'); }, 'image/png');
    } catch (e) { /* 忽略 */ }
  }

  // ---------------- 本地推演记录（仅 mod 自己的 localStorage key，不写宿主存档） ----------------
  function stampNow() {
    var d = new Date();
    function p2(n) { return n < 10 ? '0' + n : '' + n; }
    return {
      date: d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()),
      time: p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds()),
      ts: d.getTime()
    };
  }
  function loadHistory() {
    historyList = [];
    try {
      var raw = window.localStorage.getItem(HISTORY_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      if (Array.isArray(arr)) {
        historyList = arr.filter(function (x) { return x && typeof x === 'object' && x.sig; }).slice(-HISTORY_MAX);
      }
    } catch (e) { historyList = []; }
  }
  function saveHistory() {
    try { window.localStorage.setItem(HISTORY_KEY, JSON.stringify(historyList)); } catch (e) { /* 忽略存储异常 */ }
  }
  function historySig(b) {
    var s = b.summary;
    return JSON.stringify([
      b.line.id, b.base.idx, b.express.idx, s.direction, s.periodIdx, s.startMin, s.endMin, s.marginSec, s.holdMode,
      s.localHeadwayMin, s.expressHeadwayMin, s.waitEventCount, s.passEventCount, s.conflictCount, s.crossConflictCount, s.crossDay
    ]);
  }
  function recordHistory(b) {
    if (!b || !b.ok) return;
    var sig = historySig(b);
    var last = historyList.length ? historyList[historyList.length - 1] : null;
    if (last && last.sig === sig) return;
    var st = stampNow();
    var s = b.summary;
    historyList.push({
      sig: sig, date: st.date, time: st.time, ts: st.ts,
      line: s.lineName, base: s.baseLabel, exp: s.expressLabel,
      dirText: s.directionText, periodLabel: s.periodLabel,
      windowText: AT.formatShort(s.startMin * 60) + '–' + AT.formatShort(s.endMin * 60),
      holdModeLabel: s.holdModeLabel,
      wait: s.waitEventCount, pass: s.passEventCount, conflict: s.conflictCount, cross: s.crossConflictCount,
      maxWait: s.maxWaitSec > 0 ? AT.formatSeconds(s.maxWaitSec) : '—',
      crossDay: !!s.crossDay
    });
    if (historyList.length > HISTORY_MAX) historyList = historyList.slice(-HISTORY_MAX);
    saveHistory();
    renderHistory();
  }
  function renderHistory() {
    var tbody = els['ats-history-table'] && els['ats-history-table'].querySelector('tbody');
    if (!tbody) return;
    var list = historyList.slice().reverse();
    if (!list.length) {
      tbody.innerHTML = '<tr><td class="ats-history-empty" colspan="10">暂无推演记录：调整参数产生推演结果后会自动按日期时间留存（仅本机浏览器）。</td></tr>';
    } else {
      tbody.innerHTML = list.map(function (h) {
        return '<tr>' +
          '<td>' + esc(h.date + ' ' + h.time) + '</td>' +
          '<td>' + esc(h.line) + '</td>' +
          '<td>' + esc(h.base + ' → ' + h.exp) + '</td>' +
          '<td>' + esc(h.dirText + ' · ' + h.periodLabel) + '</td>' +
          '<td>' + esc(h.windowText) + '</td>' +
          '<td>' + esc(h.holdModeLabel || '—') + '</td>' +
          '<td>' + h.wait + '</td>' +
          '<td>' + h.pass + '</td>' +
          '<td>' + (h.conflict > 0 ? '<span class="ats-bad">' + h.conflict + '</span>' : '0') + '</td>' +
          '<td>' + esc(h.maxWait) + '</td>' +
          '</tr>';
      }).join('');
    }
    if (els['ats-history-note']) {
      els['ats-history-note'].textContent = '共 ' + historyList.length + ' 条 · 仅本机 localStorage（mod 自己的 key）· 最新在上';
    }
  }

  function renderCand() {
    var cands = board ? board.candidates : [];
    var s = board ? board.summary : null;
    if (!cands.length) {
      var why = s && s.holdBlockedReason ? ('待避线「' + esc(s.holdModeLabel) + '」：' + esc(s.holdBlockedReason) + '，当前方向不可在越行站待避。')
        : '无（该快车交路没有跳过任何站，不会产生越行）。';
      els['ats-cand'].innerHTML = '<b>越行站候选</b>：' + why;
      return;
    }
    els['ats-cand'].innerHTML = '<b>越行站候选（快车通过、慢车停靠 · 待避线「' + esc(s ? s.holdModeLabel : '双向共用') + '」）</b>：' + cands.map(function (c) {
      return '<span class="ats-cand-chip">' + esc(c.name) + '</span>';
    }).join('') + ' · 共 ' + cands.length + ' 站';
  }

  function clearChart() {
    var canvas = els['ats-chart'];
    var ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    chartGeom = null;
    chartSegs = [];
    chartMarks = [];
    els['ats-tip'].hidden = true;
  }

  function scheduleDraw() {
    if (rafId) return;
    rafId = requestAnimationFrame(function () { rafId = 0; drawChart(); });
  }

  function fitText(ctx, text, maxW) {
    text = String(text || '');
    if (ctx.measureText(text).width <= maxW) return text;
    var s = text;
    while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
    return s + '…';
  }

  function isPinnedTrain(type, code) {
    if (pinnedTrain) return pinnedTrain === type + ':' + code;
    if (pinnedPair) {
      var parts = pinnedPair.split('|');
      return type === 'express' ? parts[0] === code : parts[1] === code;
    }
    return false;
  }
  function isPinnedPair(ev) {
    return !!pinnedPair && pinnedPair === ev.expressCode + '|' + ev.localCode;
  }

  function drawChart() {
    var b = board;
    var canvas = els['ats-chart'], wrap = els['ats-chart-wrap'];
    if (!b || !b.ok) { clearChart(); return; }
    var n = b.stops.length;
    if (n < 2) { clearChart(); return; }
    var availW = Math.max(300, Math.floor(wrap.clientWidth - 20));
    var cssH = Math.max(260, Math.min(560, 92 + n * 34));
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var m = { l: availW < 520 ? 82 : 106, r: 16, t: 20, b: 32 };

    var xMin = b.options.startMin * 60;
    var xMax = b.options.endMin * 60;
    for (var li = 0; li < b.locals.length; li++) {
      var lt = b.locals[li].times[n - 1].arr;
      if (lt > xMax) xMax = lt;
    }
    for (var ei = 0; ei < b.expresses.length; ei++) {
      if (b.expresses[ei].arriveSec > xMax) xMax = b.expresses[ei].arriveSec;
    }
    if (b.summary.lastEventSec > xMax) xMax = b.summary.lastEventSec;
    if (!(xMax > xMin)) xMax = xMin + 3600;
    xMax = Math.ceil(xMax / 900) * 900;
    var span = xMax - xMin;
    var naturalW = Math.ceil(span / 3600 * 46) + m.l + m.r;
    var cssW = Math.max(availW, naturalW);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    var plotW = Math.max(120, cssW - m.l - m.r);
    var plotH = Math.max(80, cssH - m.t - m.b);
    var xOf = function (sec) { return m.l + (sec - xMin) / span * plotW; };
    var yOf = function (pos) { return m.t + (n <= 1 ? plotH / 2 : pos / (n - 1) * plotH); };

    ctx.fillStyle = COLORS.plotBg;
    ctx.fillRect(m.l, m.t, plotW, plotH);

    // 时间网格
    var tickStep = span > 16 * 3600 ? 7200 : 3600;
    var tickStart = Math.ceil(xMin / tickStep) * tickStep;
    ctx.font = '10.5px ' + FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (var t = tickStart; t <= xMax + 1; t += tickStep) {
      var x = xOf(t);
      ctx.strokeStyle = COLORS.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, m.t);
      ctx.lineTo(Math.round(x) + 0.5, m.t + plotH);
      ctx.stroke();
      ctx.fillStyle = COLORS.axis;
      ctx.fillText(AT.formatShort(t), x, m.t + plotH + 8);
    }

    // 站名横线
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = '11.5px ' + FONT;
    for (var p = 0; p < n; p++) {
      var y = yOf(p);
      ctx.strokeStyle = p === 0 || p === n - 1 ? 'rgba(27, 54, 92, 0.16)' : COLORS.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(m.l, Math.round(y) + 0.5);
      ctx.lineTo(m.l + plotW, Math.round(y) + 0.5);
      ctx.stroke();
      ctx.fillStyle = COLORS.label;
      ctx.fillText(fitText(ctx, b.stops[p], m.l - 14), m.l - 8, y);
    }
    ctx.strokeStyle = COLORS.border;
    ctx.lineWidth = 1;
    ctx.strokeRect(m.l + 0.5, m.t + 0.5, plotW - 1, plotH - 1);

    chartSegs = [];
    chartMarks = [];

    // 慢车轨迹（实际时刻，含待避顺延）
    for (var a = 0; a < b.locals.length; a++) {
      var loc = b.locals[a];
      var pin = isPinnedTrain('local', loc.code);
      var hov = hoverTrain && hoverTrain.type === 'local' && hoverTrain.code === loc.code;
      ctx.strokeStyle = COLORS.local;
      ctx.globalAlpha = pin || hov ? 1 : 0.4;
      ctx.lineWidth = pin ? 2.8 : (hov ? 2.1 : 1.1);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'butt';
      for (var k = 0; k < n - 1; k++) {
        var ta = loc.times[k], tb = loc.times[k + 1];
        if (ta.dep - ta.arr > 1e-6) {
          var hx1 = xOf(ta.arr), hx2 = xOf(ta.dep), hy = yOf(k);
          ctx.beginPath(); ctx.moveTo(hx1, hy); ctx.lineTo(hx2, hy); ctx.stroke();
          chartSegs.push({ x1: hx1, y1: hy, x2: hx2, y2: hy, type: 'local', trip: loc });
        }
        var lx1 = xOf(ta.dep), ly1 = yOf(k), lx2 = xOf(tb.arr), ly2 = yOf(k + 1);
        ctx.beginPath(); ctx.moveTo(lx1, ly1); ctx.lineTo(lx2, ly2); ctx.stroke();
        chartSegs.push({ x1: lx1, y1: ly1, x2: lx2, y2: ly2, type: 'local', trip: loc });
      }
      var lastT = loc.times[n - 1];
      if (lastT.dep - lastT.arr > 1e-6) {
        var ex1 = xOf(lastT.arr), ex2 = xOf(lastT.dep), ey = yOf(n - 1);
        ctx.beginPath(); ctx.moveTo(ex1, ey); ctx.lineTo(ex2, ey); ctx.stroke();
      }
    }

    // 快车 / 区间车轨迹（固定时刻）
    for (var e = 0; e < b.expresses.length; e++) {
      var exp = b.expresses[e];
      var pinE = isPinnedTrain('express', exp.code);
      var hovE = hoverTrain && hoverTrain.type === 'express' && hoverTrain.code === exp.code;
      ctx.strokeStyle = COLORS.express;
      ctx.globalAlpha = pinE || hovE ? 1 : 0.5;
      ctx.lineWidth = pinE ? 2.8 : (hovE ? 2.1 : 1.2);
      ctx.lineJoin = 'round';
      var first = b.layout.exp.span.first, last = b.layout.exp.span.last, isShort = exp.isShort;
      for (var q = first; q <= last; q++) {
        if (q < last) {
          // 停靠站水平段
          if (exp.absDep[q] - exp.absArr[q] > 1e-6) {
            var ehx1 = xOf(exp.absArr[q]), ehx2 = xOf(exp.absDep[q]), ehy = yOf(q);
            ctx.beginPath(); ctx.moveTo(ehx1, ehy); ctx.lineTo(ehx2, ehy); ctx.stroke();
            chartSegs.push({ x1: ehx1, y1: ehy, x2: ehx2, y2: ehy, type: 'express', trip: exp });
          }
          var nx1 = xOf(exp.absDep[q]), ny1 = yOf(q);
          var nx2 = xOf(exp.absArr[q + 1]), ny2 = yOf(q + 1);
          ctx.beginPath(); ctx.moveTo(nx1, ny1); ctx.lineTo(nx2, ny2); ctx.stroke();
          chartSegs.push({ x1: nx1, y1: ny1, x2: nx2, y2: ny2, type: 'express', trip: exp });
        }
      }
      if (isShort) {
        // 区间车始发 / 终到标记
        ctx.globalAlpha = pinE || hovE ? 1 : 0.7;
        ctx.fillStyle = COLORS.express;
        ctx.beginPath();
        ctx.arc(xOf(exp.absArr[first]), yOf(first), 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    // 待避 / 越行 / 无法待避标记
    b.events.forEach(function (ev) {
      var mx = xOf(ev.expressSec), my = yOf(ev.pos);
      var pin = isPinnedPair(ev);
      if (ev.kind === 'wait') {
        // 待避水平段：原定发车 → 待避后实际发车（慢车在站多停的时间）
        var wx1 = xOf(ev.localNaturalDepSec);
        var wx2 = xOf(ev.localDepSec);
        ctx.strokeStyle = COLORS.wait;
        ctx.globalAlpha = pin ? 1 : 0.8;
        ctx.lineWidth = pin ? 5 : 3.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(wx1 + 1, yOf(ev.pos) - 3.2);
        ctx.lineTo(wx2, yOf(ev.pos) - 3.2);
        ctx.stroke();
        ctx.lineCap = 'butt';
        ctx.fillStyle = COLORS.wait;
        ctx.beginPath();
        ctx.arc(mx, my, pin ? 5 : 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        chartMarks.push({ x: mx, y: my, kind: 'wait', ev: ev });
      } else if (ev.kind === 'pass') {
        ctx.strokeStyle = COLORS.express;
        ctx.globalAlpha = pin ? 1 : 0.85;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(mx, my, pin ? 4.5 : 3.2, 0, Math.PI * 2);
        ctx.stroke();
        chartMarks.push({ x: mx, y: my, kind: 'pass', ev: ev });
      }
    });
    b.conflicts.forEach(function (cf) {
      var mx = xOf(cf.expressSec), my = yOf(cf.pos);
      var pin = isPinnedPair(cf);
      var r = pin ? 6 : 4.4;
      ctx.strokeStyle = COLORS.conflict;
      ctx.globalAlpha = 1;
      ctx.lineWidth = pin ? 2.4 : 1.8;
      ctx.beginPath();
      ctx.moveTo(mx - r, my - r); ctx.lineTo(mx + r, my + r);
      ctx.moveTo(mx + r, my - r); ctx.lineTo(mx - r, my + r);
      ctx.stroke();
      chartMarks.push({ x: mx, y: my, kind: 'conflict', ev: cf });
    });
    ctx.globalAlpha = 1;

    chartGeom = { m: m, plotW: plotW, plotH: plotH, xMin: xMin, xMax: xMax, cssW: cssW, cssH: cssH, n: n };
  }

  function findHit(x, y) {
    // 先命中标记（待避 / 越行 / 冲突）
    var bestMark = null, bestMD = 9;
    for (var i = 0; i < chartMarks.length; i++) {
      var mk = chartMarks[i];
      var md = Math.sqrt((x - mk.x) * (x - mk.x) + (y - mk.y) * (y - mk.y));
      if (md < bestMD) { bestMD = md; bestMark = mk; }
    }
    if (bestMark) return { kind: 'mark', mark: bestMark };
    // 再命中列车线
    var best = null, bestD = 6;
    for (var k = 0; k < chartSegs.length; k++) {
      var seg = chartSegs[k];
      var dx = seg.x2 - seg.x1, dy = seg.y2 - seg.y1;
      var len2 = dx * dx + dy * dy;
      var t = len2 ? ((x - seg.x1) * dx + (y - seg.y1) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      var px = seg.x1 + t * dx, py = seg.y1 + t * dy;
      var d = Math.sqrt((x - px) * (x - px) + (y - py) * (y - py));
      if (d < bestD) { bestD = d; best = seg; }
    }
    if (best) return { kind: 'train', type: best.type, trip: best.trip };
    return null;
  }

  function positionTip(ev, tip, html) {
    tip.hidden = false;
    tip.innerHTML = html;
    var wr = els['ats-chart-wrap'].getBoundingClientRect();
    var relX = ev.clientX - wr.left + (els['ats-chart-wrap'].scrollLeft || 0);
    var relY = ev.clientY - wr.top + (els['ats-chart-wrap'].scrollTop || 0);
    var tx = relX + 14;
    var ty = relY + 12;
    var maxX = els['ats-chart-wrap'].scrollWidth - tip.offsetWidth - 6;
    if (tx > maxX) tx = Math.max(6, relX - tip.offsetWidth - 12);
    var maxY = els['ats-chart-wrap'].scrollHeight - tip.offsetHeight - 6;
    if (ty > maxY) ty = Math.max(6, relY - tip.offsetHeight - 10);
    tip.style.left = Math.round(tx) + 'px';
    tip.style.top = Math.round(ty) + 'px';
  }

  function dirTextOf(b) { return b.summary.directionText; }

  function onChartMove(ev) {
    if (!chartGeom || !board) return;
    var canvas = els['ats-chart'];
    var rect = canvas.getBoundingClientRect();
    var x = ev.clientX - rect.left, y = ev.clientY - rect.top;
    var hit = findHit(x, y);
    var tip = els['ats-tip'];
    if (!hit) {
      if (hoverTrain) { hoverTrain = null; scheduleDraw(); }
      tip.hidden = true;
      return;
    }
    if (hit.kind === 'mark') {
      var mk = hit.mark;
      var next = null;
      if (hoverTrain) { hoverTrain = null; scheduleDraw(); }
      if (mk.kind === 'wait') {
        var e = mk.ev;
        positionTip(ev, tip,
          '<b>待避</b> 快 ' + esc(e.expressCode) + ' × 慢 ' + esc(e.localCode) + ' · ' + esc(e.stationName) +
          ' · 待避 +' + esc(AT.formatSeconds(e.waitSec)) + ' · 余量 ' + esc(AT.formatSeconds(e.slackSec)) +
          ' · 快车通过 ' + esc(AT.formatShort(e.expressSec)) + (e.lookedBack ? ' · 回溯更早越行站' : ''));
      } else if (mk.kind === 'pass') {
        var e2 = mk.ev;
        positionTip(ev, tip,
          '<b>越行</b> 快 ' + esc(e2.expressCode) + ' × 慢 ' + esc(e2.localCode) + ' · ' + esc(e2.stationName) +
          ' · 无需额外待避（自然停站覆盖）· 余量 ' + esc(AT.formatSeconds(e2.slackSec)));
      } else {
        var cf = mk.ev;
        positionTip(ev, tip,
          '<b>无法待避</b> 快 ' + esc(cf.expressCode) + ' × 慢 ' + esc(cf.localCode) + ' · ' + esc(cf.stationName) +
          ' · ' + esc(cf.reason || ''));
      }
      return;
    }
    if (hit.kind === 'train') {
      var type = hit.type, trip = hit.trip;
      if (!hoverTrain || hoverTrain.type !== type || hoverTrain.code !== trip.code) {
        hoverTrain = { type: type, code: trip.code };
        scheduleDraw();
      }
      if (type === 'local') {
        positionTip(ev, tip,
          '<b>慢车 ' + esc(trip.code) + '</b> ' + esc(dirTextOf(board)) + ' · ' + esc(AT.formatShort(trip.departSec)) + ' → ' + esc(AT.formatShort(trip.times[board.stops.length - 1].arr)) +
          ' · 待避 ' + trip.waits + ' 次（共 ' + esc(AT.formatDuration(trip.waitTotalSec)) + '）');
      } else {
        var seq = board.layout.exp.pos.length;
        positionTip(ev, tip,
          '<b>' + (trip.isShort ? '区间车 ' : '快车 ') + esc(trip.code) + '</b> ' + esc(dirTextOf(board)) + ' · ' + esc(AT.formatShort(trip.departSec)) + ' → ' + esc(AT.formatShort(trip.arriveSec)) +
          ' · 停 ' + seq + ' 站 / 通过 ' + board.summary.skippedCount + ' 站');
      }
      return;
    }
  }

  function onChartClick(ev) {
    if (!chartGeom || !board) return;
    var rect = els['ats-chart'].getBoundingClientRect();
    var hit = findHit(ev.clientX - rect.left, ev.clientY - rect.top);
    if (!hit) return;
    if (hit.kind === 'mark') {
      var key = hit.mark.ev.expressCode + '|' + hit.mark.ev.localCode;
      pinnedPair = pinnedPair === key ? '' : key;
      pinnedTrain = '';
    } else if (hit.kind === 'train') {
      var tk = hit.type + ':' + hit.trip.code;
      pinnedTrain = pinnedTrain === tk ? '' : tk;
      pinnedPair = '';
    }
    syncRowSelection();
    scheduleDraw();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
