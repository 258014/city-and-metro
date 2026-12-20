/*
 * RailOps · 运行图 / 时刻表只读页（原生 JS，无第三方依赖）
 * 由宿主 mod.js 通过 postMessage 推送只读状态快照；本页只渲染，不向宿主写回任何数据。
 */
(function () {
  'use strict';
  var TT = window.RailOpsTimetable;
  var EX = window.RailOpsExport;
  var hostState = null;
  var dataSig = '';
  var selectedLineId = '';
  var selectedRouteIdx = 0;
  var headwayTouched = false; // false = 跟随宿主该交路该方向该时段频率；true = 手动覆盖预览间隔
  var lastBoard = null;
  var pinnedTripCode = '';
  var hoverTripCode = '';
  var chartGeom = null;
  var chartSegs = [];
  var rafId = 0;
  var activeSub = 'timetable'; // 'timetable' | 'live' | 'template'（运行图页内子标签：时刻表推演 / 宿主实时列车 / 时刻模板）
  var els = {};

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  function init() {
    [
      'ro-hostpill', 'ro-h1', 'ro-subline', 'ro-sub-timetable', 'ro-sub-live', 'ro-sub-template', 'ro-view-timetable', 'ro-view-live', 'ro-view-template',
      'ro-line', 'ro-route', 'ro-dir', 'ro-period', 'ro-start', 'ro-end', 'ro-headway', 'ro-reset',
      'ro-export-csv', 'ro-export-png',
      'ro-summary', 'ro-empty', 'ro-main', 'ro-table', 'ro-table-note', 'ro-chart', 'ro-chart-wrap',
      'ro-tip', 'ro-meta', 'ro-legend'
    ].forEach(function (id) { els[id] = $(id); });

    els['ro-sub-timetable'].addEventListener('click', function () { setSub('timetable'); });
    els['ro-sub-live'].addEventListener('click', function () { setSub('live'); });
    els['ro-sub-template'].addEventListener('click', function () { setSub('template'); });

    els['ro-export-csv'].addEventListener('click', exportTableCsv);
    els['ro-export-png'].addEventListener('click', exportChartPng);

    els['ro-line'].addEventListener('change', function () {
      selectedLineId = this.value;
      selectedRouteIdx = 0;
      headwayTouched = false; // 换线路：恢复跟随宿主该线交路频率
      rebuildRouteOptions();
      render();
    });
    els['ro-route'].addEventListener('change', function () {
      selectedRouteIdx = Math.max(0, Number(this.value) || 0);
      headwayTouched = false; // 换交路：恢复跟随宿主该交路频率
      render();
    });
    ['ro-dir', 'ro-start', 'ro-end', 'ro-period'].forEach(function (id) {
      els[id].addEventListener('change', function () {
        normalizeInputs();
        render();
      });
    });
    els['ro-headway'].addEventListener('change', function () {
      var raw = String(this.value).trim();
      var v = Number(raw);
      if (raw === '' || !isFinite(v) || v <= 0) headwayTouched = false; // 清空/非法：恢复跟随宿主
      else headwayTouched = true;
      render();
    });
    els['ro-reset'].addEventListener('click', function () {
      els['ro-dir'].value = 'both';
      els['ro-period'].value = '0';
      els['ro-start'].value = '06:00';
      els['ro-end'].value = '23:00';
      els['ro-headway'].value = '';
      headwayTouched = false;
      render();
    });
    els['ro-table'].addEventListener('click', function (ev) {
      var tr = ev.target && ev.target.closest ? ev.target.closest('tr[data-trip]') : null;
      if (!tr) return;
      var code = tr.getAttribute('data-trip');
      pinnedTripCode = pinnedTripCode === code ? '' : code;
      syncRowSelection();
      scheduleDraw();
    });

    var chart = els['ro-chart'];
    chart.addEventListener('mousemove', onChartMove);
    chart.addEventListener('mouseleave', function () {
      hoverTripCode = '';
      els['ro-tip'].hidden = true;
      scheduleDraw();
    });
    chart.addEventListener('click', onChartClick);
    window.addEventListener('resize', scheduleDraw);
    if (typeof ResizeObserver === 'function') {
      try { new ResizeObserver(scheduleDraw).observe(els['ro-chart-wrap']); } catch (e) { /* 忽略 */ }
    }

    window.addEventListener('message', function (ev) {
      var d = ev && ev.data;
      if (!d || d.source !== 'railops-host') return;
      if (d.type === 'reset-sub') {
        // 面板关闭时由 mod.js 通知：回到默认子标签「时刻表 / 运行图」，停止实时采集
        if (activeSub !== 'timetable') setSub('timetable');
        return;
      }
      if (d.type !== 'host-state') return;
      receiveState(d.state);
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' || ev.keyCode === 27) post('close');
    });

    render();
    post('ready');
  }

  function post(type, extra) {
    try {
      if (window.parent && window.parent !== window) {
        var msg = { source: 'railops-board', type: type };
        if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) msg[k] = extra[k];
        window.parent.postMessage(msg, '*');
      }
    } catch (e) { /* 忽略 */ }
  }

  /** 运行图页内子标签切换：时刻表推演 ↔ 实时列车 ↔ 时刻模板（实时子页激活时请求宿主加快到 500ms 轮询）。 */
  function setSub(name) {
    var sub = name === 'live' ? 'live' : (name === 'template' ? 'template' : 'timetable');
    if (sub === activeSub) return;
    activeSub = sub;
    var liveOn = sub === 'live';
    var tplOn = sub === 'template';
    var timeOn = sub === 'timetable';
    els['ro-sub-timetable'].classList.toggle('is-active', timeOn);
    els['ro-sub-live'].classList.toggle('is-active', liveOn);
    els['ro-sub-template'].classList.toggle('is-active', tplOn);
    els['ro-sub-timetable'].setAttribute('aria-selected', timeOn ? 'true' : 'false');
    els['ro-sub-live'].setAttribute('aria-selected', liveOn ? 'true' : 'false');
    els['ro-sub-template'].setAttribute('aria-selected', tplOn ? 'true' : 'false');
    els['ro-view-timetable'].hidden = !timeOn;
    els['ro-view-live'].hidden = !liveOn;
    els['ro-view-template'].hidden = !tplOn;
    if (els['ro-h1']) els['ro-h1'].textContent = liveOn ? '实时列车' : (tplOn ? '时刻模板' : '运行图 / 时刻表');
    if (liveOn) {
      if (window.RailOpsLive) { window.RailOpsLive.setActive(true); window.RailOpsLive.receive(hostState); }
      post('live', { active: true });
    } else {
      if (window.RailOpsLive) window.RailOpsLive.setActive(false);
      if (window.RailOpsTemplateView) { if (tplOn) { window.RailOpsTemplateView.setActive(true); window.RailOpsTemplateView.receive(hostState); } else window.RailOpsTemplateView.setActive(false); }
      post('live', { active: false });
      if (timeOn) scheduleDraw();
    }
  }

  function normalizeInputs() {
    var s = TT.inputToMinutes(els['ro-start'].value);
    var e = TT.inputToMinutes(els['ro-end'].value);
    if (s == null) s = 360;
    if (e == null) e = 1380;
    if (e <= s) e = Math.min(23 * 60 + 59, s + 60);
    var o = TT.normalizeOptions({ startMin: s, endMin: e, direction: els['ro-dir'].value });
    els['ro-start'].value = TT.minutesToInput(o.startMin);
    els['ro-end'].value = TT.minutesToInput(o.endMin);
    els['ro-dir'].value = o.direction;
    return o;
  }

  function fmtHeadwayValue(min) {
    if (min == null || !isFinite(min)) return '';
    var r = Math.round(min * 10) / 10;
    return r % 1 === 0 ? String(r) : r.toFixed(1);
  }

  function currentOptions() {
    var base = normalizeInputs();
    var opts = {
      startMin: base.startMin, endMin: base.endMin, direction: base.direction,
      periodIdx: Number(els['ro-period'].value) || 0,
      followHost: !headwayTouched
    };
    if (headwayTouched) {
      var v = Number(String(els['ro-headway'].value).trim());
      if (!isFinite(v) || v <= 0) { headwayTouched = false; opts.followHost = true; }
      else opts.headwayMin = v;
    }
    return TT.normalizeOptions(opts);
  }

  /** 把规范化后的间隔/宿主间隔回显到输入框（仅在跟随宿主时回显宿主值）。 */
  function syncHeadwayInput(board) {
    var input = els['ro-headway'];
    if (!board || !board.ok) return;
    if (headwayTouched) {
      input.value = fmtHeadwayValue(board.options.headwayMin);
      input.placeholder = '';
      input.title = '手动覆盖预览间隔（1–120 分钟）；清空恢复跟随宿主频率';
      return;
    }
    var s = board.summary;
    var v = s.upHeadwayMin != null ? s.upHeadwayMin : s.downHeadwayMin;
    input.value = v == null ? '' : fmtHeadwayValue(v);
    input.placeholder = v == null ? '停运' : '跟随宿主';
    input.title = s.followHost
      ? ('宿主「' + s.periodName + '」' + (s.upFreq != null ? s.upFreq : '—') + ' 列/时' + (v != null ? ' → ' + fmtHeadwayValue(v) + ' 分钟' : '（停运）') + '；手动输入可覆盖预览，清空恢复跟随宿主')
      : '预览间隔（1–120 分钟）';
  }

  function receiveState(state) {
    hostState = state || null;
    // 实时子页每次都要收到最新快照（live 段随 500ms 轮询变化，不能因线路签名未变而跳过）
    if (window.RailOpsLive) window.RailOpsLive.receive(hostState);
    if (window.RailOpsTemplateView) window.RailOpsTemplateView.receive(hostState);
    updateHostPill();
    var sig = hostState ? JSON.stringify({
      city: hostState.city, mapId: hostState.mapId, lines: hostState.lines,
      // 宿主各线交路四时段频率变化时也要刷新（跟随宿主间隔的默认值与提示）
      fleet: hostState.fleet && hostState.fleet.lines ? hostState.fleet.lines : null
    }) : '';
    if (sig === dataSig && lastBoard) {
      // 面板关闭后重开或从隐藏视图恢复：若画布尚未按当前可见宽度绘制则补画一次
      if (activeSub === 'timetable' && !els['ro-view-timetable'].hidden && !chartGeom) scheduleDraw();
      return;
    }
    dataSig = sig;
    refreshControls();
    render();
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
    els['ro-hostpill'].textContent = '宿主 · ' + (s.city || s.mapId || '未知城市') + ' · ' + clock + ' · ' + (cnt.lines || 0) + ' 线 / ' + (cnt.stations || 0) + ' 站 / ' + (cnt.segments || 0) + ' 区段';
    els['ro-hostpill'].classList.add('is-live');
    els['ro-meta'].textContent = '数据只读 · 宿主 v' + (s.gameVersion || '?') + ' · RailOps v' + (s.modVersion || '?');
  }

  function lines() { return hostState && Array.isArray(hostState.lines) ? hostState.lines : []; }

  function refreshControls() {
    var ls = lines();
    var lineSel = els['ro-line'];
    if (!ls.length) {
      lineSel.innerHTML = '<option value="">（无线路）</option>';
      lineSel.disabled = true;
      els['ro-route'].innerHTML = '<option value="">（无交路）</option>';
      els['ro-route'].disabled = true;
      selectedLineId = '';
      return;
    }
    lineSel.disabled = false;
    var exists = false;
    for (var i = 0; i < ls.length; i++) if (ls[i].id === selectedLineId) { exists = true; break; }
    if (!exists) selectedLineId = ls[0].id;
    lineSel.innerHTML = ls.map(function (ln) {
      var n = Array.isArray(ln.routes) ? ln.routes.length : 0;
      return '<option value="' + esc(ln.id) + '">' + esc(ln.name || ('线路 ' + ln.num)) + '（' + n + ' 交路）</option>';
    }).join('');
    lineSel.value = selectedLineId;
    rebuildRouteOptions();
  }

  function rebuildRouteOptions() {
    var ls = lines();
    var ln = null;
    for (var i = 0; i < ls.length; i++) if (ls[i].id === selectedLineId) { ln = ls[i]; break; }
    var rs = ln && Array.isArray(ln.routes) ? ln.routes : [];
    var sel = els['ro-route'];
    if (!rs.length) {
      sel.innerHTML = '<option value="">（无交路）</option>';
      sel.disabled = true;
      selectedRouteIdx = 0;
      return;
    }
    sel.disabled = false;
    if (selectedRouteIdx < 0 || selectedRouteIdx >= rs.length) selectedRouteIdx = 0;
    var seen = {};
    sel.innerHTML = rs.map(function (r, idx) {
      var stops = Array.isArray(r.stationNames) ? r.stationNames.length : (Array.isArray(r.stIds) ? r.stIds.length : 0);
      var base = (r.label || (ln && ln.name) || ('交路 ' + (idx + 1)));
      seen[base] = (seen[base] || 0) + 1;
      var text = base + ' · ' + stops + ' 站' + (r.cars ? ' · ' + r.cars + ' 辆' : '') + (r.loop ? ' · 环线' : '') + (r.branch ? ' · 支线' : '');
      return '<option value="' + idx + '">' + esc(text) + '</option>';
    }).join('');
    sel.value = String(selectedRouteIdx);
  }

  function render() {
    updateHostPill();
    var ls = lines();
    var emptyEl = els['ro-empty'], mainEl = els['ro-main'], summaryEl = els['ro-summary'];
    if (!hostState) {
      lastBoard = null;
      summaryEl.innerHTML = '';
      emptyEl.hidden = false;
      emptyEl.textContent = '等待宿主状态…';
      mainEl.hidden = true;
      clearChart();
      return;
    }
    if (!ls.length) {
      lastBoard = null;
      summaryEl.innerHTML = '';
      emptyEl.hidden = false;
      emptyEl.textContent = '宿主当前线网为空：请先在城市里建一条线路并至少连接 2 座车站，再回到此页。';
      mainEl.hidden = true;
      clearChart();
      return;
    }
    var ln = null;
    for (var i = 0; i < ls.length; i++) if (ls[i].id === selectedLineId) { ln = ls[i]; break; }
    var rs = ln && Array.isArray(ln.routes) ? ln.routes : [];
    if (!rs.length) {
      lastBoard = null;
      summaryEl.innerHTML = '';
      emptyEl.hidden = false;
      emptyEl.textContent = '所选线路暂无已编译交路：请回到城市完成线路绘制/编译后再查看。';
      mainEl.hidden = true;
      clearChart();
      return;
    }
    var options = currentOptions();
    var board = TT.buildBoard(hostState, selectedLineId, selectedRouteIdx, options);
    lastBoard = board;
    if (!board.ok) {
      summaryEl.innerHTML = '';
      emptyEl.hidden = false;
      emptyEl.textContent = board.error || '暂无可推演交路';
      mainEl.hidden = true;
      clearChart();
      return;
    }
    emptyEl.hidden = true;
    mainEl.hidden = false;
    syncHeadwayInput(board);
    renderSummary(board);
    renderTable(board);
    scheduleDraw();
  }

  function dirsSelected(board) {
    var d = board.options.direction;
    return { up: d !== 'down', down: d !== 'up' };
  }

  function headwayText(board) {
    var s = board.summary;
    var sel = dirsSelected(board);
    if (!s.followHost) return fmtHeadwayValue(s.headwayMin) + ' 分钟（手动/固定）';
    var upStopped = sel.up && s.upSource === 'stopped';
    var downStopped = sel.down && s.downSource === 'stopped';
    // 所选方向全部停运（或上下行都停运）
    if ((upStopped || downStopped) && (!sel.up || upStopped) && (!sel.down || downStopped)) return '停运（宿主 · ' + s.periodName + '）';
    var upNone = s.upHeadwayMin == null;
    var downNone = s.downHeadwayMin == null;
    if (upNone && downNone) return '停运（宿主 · ' + s.periodName + '）';
    var upTxt = upNone ? '停运' : fmtHeadwayValue(s.upHeadwayMin) + ' 分' + (s.upSource === 'fallback' ? '（回退）' : '');
    var downTxt = downNone ? '停运' : fmtHeadwayValue(s.downHeadwayMin) + ' 分' + (s.downSource === 'fallback' ? '（回退）' : '');
    var differ = (upNone !== downNone) || (s.upHeadwayMin != null && s.downHeadwayMin != null && Math.abs(s.upHeadwayMin - s.downHeadwayMin) > 1e-6);
    var body = differ ? ('上行 ' + upTxt + ' / 下行 ' + downTxt) : (upNone ? downTxt : upTxt);
    var freq = '';
    if (s.upSource === 'host' && s.upFreq != null) freq = ' · ' + s.upFreq + ' 列/时';
    return body + '（宿主' + (s.periodName ? ' · ' + s.periodName : '') + freq + '）';
  }

  function renderSummary(board) {
    var s = board.summary;
    var cards = [
      ['线路', board.line.name || ('线路 ' + board.line.num)],
      ['交路', board.route.label + (board.route.loop ? '（环线）' : '') + (board.route.branch ? '（支线）' : '')],
      ['停靠站', s.stopCount + ' 站'],
      ['单程用时', TT.formatDuration(s.singleRunSec)],
      ['时段', s.periodName || '早高峰'],
      ['行车间隔', headwayText(board)],
      ['开行班次', '上行 ' + s.upCount + ' · 下行 ' + s.downCount],
      ['运营窗口', TT.formatShort(s.startMin * 60) + ' - ' + TT.formatShort(s.endMin * 60)],
      ['首班 / 末班到', s.tripCount ? TT.formatShort(s.firstDepSec) + ' / ' + TT.formatShort(s.lastArrSec) : '—'],
      ['编组 / 限速', (s.cars ? s.cars + ' 辆' : '—') + ' / ' + (s.kmh ? s.kmh + ' km/h' : '—')]
    ];
    var html = '';
    if (s.timingMissing) {
      html += '<div class="ro-warn" data-testid="railops-warning">宿主未提供足够的区间时序（legSec），已按回退规则估算或占位，结果仅供预览。</div>';
    }
    if (s.followHost) {
      var sel = dirsSelected(board);
      var stoppedDir = [];
      if (sel.up && s.upSource === 'stopped') stoppedDir.push('上行');
      if (sel.down && s.downSource === 'stopped') stoppedDir.push('下行');
      if (stoppedDir.length) {
        html += '<div class="ro-warn" data-testid="railops-host-stopped">宿主「' + esc(s.periodName) + '」时段该交路 ' + stoppedDir.join(' / ') + ' 停运（频率 0）：可在间隔栏手动输入间隔做预览。</div>';
      }
      var fallbackDir = [];
      if (sel.up && s.upSource === 'fallback') fallbackDir.push('上行');
      if (sel.down && s.downSource === 'fallback') fallbackDir.push('下行');
      if (fallbackDir.length) {
        html += '<div class="ro-warn" data-testid="railops-host-fallback">宿主未提供该交路「' + esc(s.periodName) + '」' + fallbackDir.join(' / ') + ' 频率，已回退为 6 分钟预览；可在间隔栏手动输入。</div>';
      }
    }
    html += cards.map(function (c) {
      return '<div class="ro-stat"><span class="ro-stat-k">' + esc(c[0]) + '</span><span class="ro-stat-v">' + esc(c[1]) + '</span></div>';
    }).join('');
    els['ro-summary'].innerHTML = html;
  }

  function renderTable(board) {
    var stops = board.stops;
    var trips = board.trips;
    var thead = '<tr><th class="ro-th-code">车次</th><th class="ro-th-dir">方向</th>' + stops.map(function (name, i) {
      var tag = i === 0 ? '始发' : i === stops.length - 1 ? '终到' : '停靠';
      return '<th class="ro-th-stop" title="' + esc(name) + '"><em>' + tag + '</em>' + esc(name) + '</th>';
    }).join('') + '</tr>';
    var tbody;
    if (!trips.length) {
      var s = board.summary;
      var hostStopped = s.followHost && (s.upSource === 'stopped' || s.downSource === 'stopped');
      var msg = hostStopped
        ? '宿主「' + s.periodName + '」时段该交路停运（频率 0）；可在间隔栏手动输入间隔做预览。'
        : '当前窗口内没有班次，请调整首班、末班或间隔。';
      tbody = '<tr><td class="ro-none" colspan="' + (stops.length + 2) + '">' + esc(msg) + '</td></tr>';
    } else {
      tbody = trips.map(function (trip) {
        var cells = '<td class="ro-td-code">' + esc(trip.code) + '</td>' +
          '<td class="ro-td-dir"><span class="ro-dir ro-dir-' + trip.dir + '">' + trip.dirText + '</span></td>';
        for (var i = 0; i < trip.stops.length; i++) {
          var st = trip.stops[i];
          if (i === 0) {
            cells += '<td class="ro-td-time ro-td-origin">' + esc(TT.formatClock(st.depSec)) + '</td>';
          } else if (i === trip.stops.length - 1) {
            cells += '<td class="ro-td-time ro-td-terminal">' + esc(TT.formatClock(st.arrSec)) + '</td>';
          } else {
            cells += '<td class="ro-td-mid"><span class="ro-mini ro-mini-a">' + esc(TT.formatClock(st.arrSec)) + '</span><span class="ro-mini ro-mini-d">' + esc(TT.formatClock(st.depSec)) + '</span></td>';
          }
        }
        return '<tr data-trip="' + esc(trip.code) + '"' + (trip.code === pinnedTripCode ? ' class="is-pinned"' : '') + '>' + cells + '</tr>';
      }).join('');
    }
    var table = els['ro-table'];
    table.querySelector('thead').innerHTML = thead;
    table.querySelector('tbody').innerHTML = tbody;
    els['ro-table-note'].textContent = '共 ' + trips.length + ' 班 · 中间站每格上行为到点、下行为发点 · 点行可在运行图高亮';
  }

  function syncRowSelection() {
    var rows = els['ro-table'].querySelectorAll('tbody tr[data-trip]');
    for (var i = 0; i < rows.length; i++) {
      rows[i].classList.toggle('is-pinned', rows[i].getAttribute('data-trip') === pinnedTripCode);
    }
  }

  function clearChart() {
    var canvas = els['ro-chart'];
    var ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    chartGeom = null;
    chartSegs = [];
    els['ro-tip'].hidden = true;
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

  function drawChart() {
    var board = lastBoard;
    var canvas = els['ro-chart'], wrap = els['ro-chart-wrap'];
    if (!board || !board.ok || !board.trips.length) { clearChart(); return; }
    // 视图被隐藏（子标签切到实时列车 / 面板关闭）时容器宽度为 0：保留旧画布，等重新可见后再补画
    if (wrap.clientWidth <= 0) { chartGeom = null; return; }
    var availW = Math.max(300, Math.floor(wrap.clientWidth - 20));
    var stopCount = board.stops.length;
    var cssH = Math.max(260, Math.min(560, 92 + stopCount * 34));
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var m0 = { l: availW < 520 ? 82 : 106, r: 16, t: 20, b: 32 };
    var xMin0 = board.options.startMin * 60;
    var xMax0 = Math.max(board.summary.lastArrSec || 0, board.options.endMin * 60);
    if (xMax0 <= xMin0) xMax0 = xMin0 + 3600;
    xMax0 = Math.ceil(xMax0 / 900) * 900;
    var naturalW = Math.ceil((xMax0 - xMin0) / 3600 * 46) + m0.l + m0.r;
    var cssW = Math.max(availW, naturalW);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    var m = { l: availW < 520 ? 82 : 106, r: 16, t: 20, b: 32 };
    var plotW = Math.max(120, cssW - m.l - m.r);
    var plotH = Math.max(80, cssH - m.t - m.b);
    var xMin = xMin0;
    var xMax = xMax0;
    var span = xMax - xMin;
    var xOf = function (sec) { return m.l + (sec - xMin) / span * plotW; };
    var yOf = function (idx) { return m.t + (stopCount <= 1 ? plotH / 2 : idx / (stopCount - 1) * plotH); };

    ctx.fillStyle = '#f4f7fb';
    ctx.fillRect(m.l, m.t, plotW, plotH);

    var font = '11px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
    var tickStep = span > 16 * 3600 ? 7200 : 3600;
    var tickStart = Math.ceil(xMin / tickStep) * tickStep;
    ctx.font = '10.5px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (var t = tickStart; t <= xMax + 1; t += tickStep) {
      var x = xOf(t);
      ctx.strokeStyle = 'rgba(27, 54, 92, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, m.t);
      ctx.lineTo(Math.round(x) + 0.5, m.t + plotH);
      ctx.stroke();
      ctx.fillStyle = '#5d6c82';
      ctx.fillText(TT.formatShort(t), x, m.t + plotH + 8);
    }

    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = '11.5px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
    for (var i = 0; i < stopCount; i++) {
      var y = yOf(i);
      ctx.strokeStyle = i === 0 || i === stopCount - 1 ? 'rgba(27, 54, 92, 0.16)' : 'rgba(27, 54, 92, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(m.l, Math.round(y) + 0.5);
      ctx.lineTo(m.l + plotW, Math.round(y) + 0.5);
      ctx.stroke();
      ctx.fillStyle = '#17263d';
      ctx.fillText(fitText(ctx, board.stops[i], m.l - 14), m.l - 8, y);
    }
    ctx.strokeStyle = 'rgba(27, 54, 92, 0.16)';
    ctx.lineWidth = 1;
    ctx.strokeRect(m.l + 0.5, m.t + 0.5, plotW - 1, plotH - 1);

    chartSegs = [];
    var UP = '#2f6fa8', DOWN = '#c2711a';
    for (var ti = 0; ti < board.trips.length; ti++) {
      var trip = board.trips[ti];
      var isPinned = trip.code === pinnedTripCode;
      var isHover = trip.code === hoverTripCode;
      var color = trip.dir === 'up' ? UP : DOWN;
      var alpha = isPinned ? 1 : (isHover ? 1 : 0.52);
      var lw = isPinned ? 3 : (isHover ? 2.3 : 1.15);
      ctx.strokeStyle = color;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = lw;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'butt';
      var n = trip.stops.length;
      for (var k = 0; k < n - 1; k++) {
        var a = trip.stops[k], b = trip.stops[k + 1];
        var pi = trip.dir === 'up' ? k : stopCount - 1 - k;
        var pj = trip.dir === 'up' ? k + 1 : stopCount - 1 - (k + 1);
        if (a.arrSec != null && a.depSec != null && a.depSec > a.arrSec) {
          var dx1 = xOf(a.arrSec), dx2 = xOf(a.depSec), dy = yOf(pi);
          ctx.beginPath();
          ctx.moveTo(dx1, dy);
          ctx.lineTo(dx2, dy);
          ctx.stroke();
          chartSegs.push({ x1: dx1, y1: dy, x2: dx2, y2: dy, trip: trip });
        }
        var x1 = xOf(a.depSec != null ? a.depSec : a.arrSec), y1 = yOf(pi);
        var x2 = xOf(b.arrSec != null ? b.arrSec : b.depSec), y2 = yOf(pj);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        chartSegs.push({ x1: x1, y1: y1, x2: x2, y2: y2, trip: trip });
      }
    }
    ctx.globalAlpha = 1;
    chartGeom = { m: m, plotW: plotW, plotH: plotH, xMin: xMin, xMax: xMax, cssW: cssW, cssH: cssH, stopCount: stopCount };
  }

  function findTripAt(x, y) {
    var best = null, bestD = 7;
    for (var i = 0; i < chartSegs.length; i++) {
      var seg = chartSegs[i];
      var dx = seg.x2 - seg.x1, dy = seg.y2 - seg.y1;
      var len2 = dx * dx + dy * dy;
      var t = len2 ? ((x - seg.x1) * dx + (y - seg.y1) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      var px = seg.x1 + t * dx, py = seg.y1 + t * dy;
      var d = Math.sqrt((x - px) * (x - px) + (y - py) * (y - py));
      if (d < bestD) { bestD = d; best = seg.trip; }
    }
    return best;
  }

  function onChartMove(ev) {
    if (!chartGeom) return;
    var canvas = els['ro-chart'];
    var rect = canvas.getBoundingClientRect();
    var x = ev.clientX - rect.left, y = ev.clientY - rect.top;
    var trip = findTripAt(x, y);
    var code = trip ? trip.code : '';
    if (code !== hoverTripCode) {
      hoverTripCode = code;
      scheduleDraw();
    }
    var tip = els['ro-tip'];
    if (!trip) { tip.hidden = true; return; }
    tip.hidden = false;
    tip.innerHTML = '<b>' + esc(trip.code) + '</b> ' + trip.dirText + ' · ' + esc(trip.origin) + ' ' + esc(TT.formatShort(trip.departSec)) + ' → ' + esc(trip.terminal) + ' ' + esc(TT.formatShort(trip.arriveSec));
    var wr = els['ro-chart-wrap'].getBoundingClientRect();
    var wrapScrollL = els['ro-chart-wrap'].scrollLeft || 0;
    var wrapScrollT = els['ro-chart-wrap'].scrollTop || 0;
    var relX = ev.clientX - wr.left + wrapScrollL;
    var relY = ev.clientY - wr.top + wrapScrollT;
    var tx = relX + 14;
    var ty = relY + 12;
    var maxX = els['ro-chart-wrap'].scrollWidth - tip.offsetWidth - 6;
    if (tx > maxX) tx = Math.max(6, relX - tip.offsetWidth - 12);
    var maxY = els['ro-chart-wrap'].scrollHeight - tip.offsetHeight - 6;
    if (ty > maxY) ty = Math.max(6, relY - tip.offsetHeight - 10);
    tip.style.left = Math.round(tx) + 'px';
    tip.style.top = Math.round(ty) + 'px';
  }

  function onChartClick(ev) {
    if (!chartGeom) return;
    var rect = els['ro-chart'].getBoundingClientRect();
    var trip = findTripAt(ev.clientX - rect.left, ev.clientY - rect.top);
    if (!trip) return;
    pinnedTripCode = pinnedTripCode === trip.code ? '' : trip.code;
    syncRowSelection();
    scheduleDraw();
  }

  // ---------------- 导出（仅本地下载，不写宿主） ----------------
  function exportTableCsv() {
    var board = lastBoard;
    if (!board || !board.ok || !board.trips.length || !EX) return;
    var header = ['车次', '方向'];
    board.stops.forEach(function (name) { header.push(name + '（到）', name + '（发）'); });
    var rows = [header];
    board.trips.forEach(function (t) {
      var row = [t.code, t.dirText];
      t.stops.forEach(function (st) {
        row.push(st.arrSec == null ? '' : TT.formatClock(st.arrSec));
        row.push(st.depSec == null ? '' : TT.formatClock(st.depSec));
      });
      rows.push(row);
    });
    var prefix = 'railops-时刻表-' + (board.line.name || '线路') + '-' + (board.route.label || '交路') + '-' + board.summary.periodName;
    EX.download(EX.fileName(prefix, 'csv'), EX.toCsv(rows), 'text/csv;charset=utf-8');
  }

  function exportChartPng() {
    var board = lastBoard, src = els['ro-chart'];
    if (!board || !board.ok || !board.trips.length || !EX) return;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    drawChart();
    if (!chartGeom) return;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var pad = Math.round(16 * dpr);
    var headH = Math.round(78 * dpr);
    var footH = Math.round(28 * dpr);
    var bodyW = Math.max(src.width, Math.round(620 * dpr));
    var W = bodyW + pad * 2;
    var H = headH + src.height + footH;
    var out = document.createElement('canvas');
    out.width = W; out.height = H;
    var ctx = out.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var s = board.summary;
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillStyle = '#17263d';
    ctx.font = '600 15px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
    ctx.fillText('RailOps 运行图 · ' + (board.line.name || '线路') + ' · ' + (board.route.label || '交路'), 16, 13);
    ctx.fillStyle = '#5d6c82';
    ctx.font = '11.5px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
    ctx.fillText('时段 ' + s.periodName + ' · 窗口 ' + TT.formatShort(s.startMin * 60) + '–' + TT.formatShort(s.endMin * 60) +
      ' · 行车间隔 ' + headwayText(board) + ' · 共 ' + s.tripCount + ' 班（上 ' + s.upCount + ' / 下 ' + s.downCount + '）', 16, 38);
    ctx.fillText('只读推演（数据来自《城市与地铁》）· 宿主 v' + ((hostState && hostState.gameVersion) || '?') +
      ' · RailOps v' + ((hostState && hostState.modVersion) || '?') + ' · 导出于 ' + new Date().toLocaleString(), 16, 56);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(src, pad, headH);
    ctx.fillStyle = '#8b9bab';
    ctx.font = Math.round(10.5 * dpr) + 'px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('蓝线 上行 · 橙线 下行 · 间隔与时刻仅本页推演预览，不改写宿主排班/存档', pad, headH + src.height + Math.round(14 * dpr));
    var filename = EX.fileName('railops-运行图-' + (board.line.name || '线路') + '-' + (board.route.label || '交路') + '-' + s.periodName, 'png');
    try {
      out.toBlob(function (blob) { if (blob) EX.download(filename, blob, 'image/png'); }, 'image/png');
    } catch (e) { /* 忽略 */ }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
