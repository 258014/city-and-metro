/*
 * RailOps · 客流 / 断面只读看板（原生 JS，无第三方依赖）
 * 由宿主 mod.js 通过 postMessage 推送只读状态快照（state.traffic）；本页只渲染，不向宿主写回任何数据。
 */
(function () {
  'use strict';
  var TR = window.RailOpsTraffic;
  var hostState = null;
  var board = null;
  var dataSig = '';
  var selectedLineId = '';
  var selectedDirKey = 'up';
  var selectedPeriod = 0;
  var hoverSeg = -1;
  var chartGeom = null;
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
      'ro-hostpill', 'ro-meta', 'tr-summary', 'tr-empty', 'tr-main', 'tr-section-note',
      'tr-line', 'tr-period', 'tr-dir', 'tr-chart', 'tr-chart-wrap', 'tr-tip',
      'tr-segs-table', 'tr-od-note', 'tr-od-table', 'tr-station-note', 'tr-st-filter',
      'tr-st-sort', 'tr-st-reset', 'tr-st-table'
    ].forEach(function (id) { els[id] = $(id); });

    els['tr-line'].addEventListener('change', function () {
      selectedLineId = this.value;
      var sec = TR.getSection(board ? board.sections : [], selectedLineId);
      rebuildDirOptions(sec);
      renderSegments();
    });
    els['tr-dir'].addEventListener('change', function () {
      selectedDirKey = this.value;
      renderSegments();
    });
    els['tr-period'].addEventListener('change', function () {
      selectedPeriod = Number(this.value) || 0;
      renderSegments();
    });
    els['tr-st-filter'].addEventListener('change', renderStations);
    els['tr-st-sort'].addEventListener('change', renderStations);
    els['tr-st-reset'].addEventListener('click', function () {
      els['tr-st-filter'].value = 'all';
      els['tr-st-sort'].value = 'ratio';
      renderStations();
    });
    els['tr-chart'].addEventListener('mousemove', onChartMove);
    els['tr-chart'].addEventListener('mouseleave', function () {
      hoverSeg = -1;
      els['tr-tip'].hidden = true;
      scheduleDraw();
    });
    window.addEventListener('resize', scheduleDraw);
    if (typeof ResizeObserver === 'function') {
      try { new ResizeObserver(scheduleDraw).observe(els['tr-chart-wrap']); } catch (e) { /* 忽略 */ }
    }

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
    var tr = hostState && hostState.traffic ? hostState.traffic : null;
    var sig = tr ? JSON.stringify(tr) : '';
    if (sig === dataSig && board) return;
    dataSig = sig;
    board = tr || null;
    render();
  }

  function renderEmpty(text) {
    els['tr-empty'].hidden = false;
    els['tr-empty'].textContent = text;
    els['tr-main'].hidden = true;
    els['tr-summary'].innerHTML = '';
    els['tr-segs-table'].querySelector('tbody').innerHTML = '';
    els['tr-od-table'].querySelector('tbody').innerHTML = '';
    els['tr-st-table'].querySelector('tbody').innerHTML = '';
    board = board || null;
  }

  function render() {
    if (!hostState) { renderEmpty('等待宿主状态…'); return; }
    if (!board || !board.present) {
      renderEmpty('宿主客流模型尚未就绪（需要进入城市并产生客流求解结果后再查看）。');
      return;
    }
    els['tr-empty'].hidden = true;
    els['tr-main'].hidden = false;
    renderSummary();
    refreshLineOptions();
    renderSegments();
    renderOd();
    renderStations();
    scheduleDraw();
  }

  function renderSummary() {
    var s = TR.summarizeTraffic(board);
    var cards = [
      ['数据口径', s.dayTypeText + (s.stale ? ' · 日汇总重算中' : '')],
      ['客流模型', s.ready ? '已就绪' : '未完全收敛'],
      ['地铁分担率', TR.formatPct(s.metroShare, 1)],
      ['日均地铁出行', TR.formatTrips(s.metro) + ' 人次'],
      ['日均总出行', TR.formatTrips(s.trips) + ' 人次'],
      ['最大断面满载', s.peakLf ? (TR.formatLf(s.peakLf.lf) + ' · ' + s.peakLf.lineName + ' ' + s.peakLf.from + '→' + s.peakLf.to + '（' + s.peakLf.periodLabel + ' ' + s.peakLf.dirText + '）') : '—'],
      ['超负荷车站', s.overStations + ' 站' + (s.maxStation ? ' · 最高 ' + TR.formatPct(s.maxStation.ratio, 0) : '')],
      ['线路 / 车站', s.lineCount + ' 线 / ' + s.stationCount + ' 站'],
      ['OD 站间流向', s.odAvailable ? (s.odPairCount + ' 对 · 需求 ' + TR.formatTrips(s.odTotal)) : '—']
    ];
    var html = '';
    if (board.error) html += '<div class="ro-warn">读取客流模型时出现异常：' + esc(board.error) + '</div>';
    if (!board.ready) html += '<div class="ro-warn">宿主客流模型尚未完全收敛，当前数值为阶段性结果，稍后会自动刷新。</div>';
    if (board.stale) html += '<div class="ro-warn">宿主日客流汇总正在后台重算（dailyStale），站厅日汇总与日客流可能为上一轮结果。</div>';
    html += cards.map(function (c) {
      return '<div class="ro-stat"><span class="ro-stat-k">' + esc(c[0]) + '</span><span class="ro-stat-v">' + esc(c[1]) + '</span></div>';
    }).join('');
    els['tr-summary'].innerHTML = html;
  }

  function refreshLineOptions() {
    var sections = Array.isArray(board.sections) ? board.sections : [];
    var sel = els['tr-line'];
    if (!sections.length) {
      sel.innerHTML = '<option value="">（暂无断面数据）</option>';
      sel.disabled = true;
      els['tr-dir'].innerHTML = '<option value="up">上行</option>';
      return;
    }
    sel.disabled = false;
    var exists = false;
    for (var i = 0; i < sections.length; i++) if (sections[i].lineId === selectedLineId) { exists = true; break; }
    if (!exists) selectedLineId = sections[0].lineId;
    sel.innerHTML = sections.map(function (sec) {
      return '<option value="' + esc(sec.lineId) + '">' + esc(sec.lineName) + '（' + sec.stationCount + ' 站 · 定员 ' + sec.trainCap + ' 人）</option>';
    }).join('');
    sel.value = selectedLineId;
    rebuildDirOptions(TR.getSection(sections, selectedLineId));
  }

  function rebuildDirOptions(section) {
    var dirSel = els['tr-dir'];
    var dirs = section && Array.isArray(section.dirs) ? section.dirs : [];
    if (!dirs.length) {
      dirSel.innerHTML = '<option value="up">上行</option>';
      selectedDirKey = 'up';
      return;
    }
    var exists = false;
    for (var i = 0; i < dirs.length; i++) if (dirs[i].key === selectedDirKey) { exists = true; break; }
    if (!exists) selectedDirKey = dirs[0].key;
    dirSel.innerHTML = dirs.map(function (d) {
      return '<option value="' + esc(d.key) + '">' + esc(d.text || d.key) + '</option>';
    }).join('');
    dirSel.value = selectedDirKey;
  }

  function renderSegments() {
    var sections = Array.isArray(board.sections) ? board.sections : [];
    var sec = TR.getSection(sections, selectedLineId);
    var tbody = els['tr-segs-table'].querySelector('tbody');
    if (!sec) {
      els['tr-section-note'].textContent = '暂无线网断面数据（宿主当前没有已编译的线路交路）';
      tbody.innerHTML = '<tr><td class="tr-none" colspan="7">暂无线网断面数据（请先建立线路并运营）</td></tr>';
      scheduleDraw();
      return;
    }
    var dir = TR.getDir(sec, selectedDirKey);
    var segs = TR.getSegments(dir, selectedPeriod);
    var period = TR.PERIODS[selectedPeriod] || TR.PERIODS[0];
    var peak = TR.segmentPeak(segs);
    els['tr-section-note'].textContent = sec.lineName + ' · ' + (sec.routeLabel || '主线') + ' · ' + dir.text + ' · ' + period.label +
      ' · 站数 ' + sec.stationCount + ' · 单列定员 ' + sec.trainCap + ' 人' +
      (peak ? ' · 峰值 ' + TR.formatLf(peak.lf) + '（' + peak.from + '→' + peak.to + '）' : '');
    if (!segs.length) {
      tbody.innerHTML = '<tr><td class="tr-none" colspan="7">该线路该时段暂无断面客流数据</td></tr>';
      scheduleDraw();
      return;
    }
    tbody.innerHTML = segs.map(function (sg, idx) {
      var badge = TR.segmentBadge(sg);
      var w = Math.max(0, Math.min(100, Math.round((sg.lf || 0) * 100)));
      var capPer = sg.freq > 0 ? Math.round(sg.capH / sg.freq) : sec.trainCap;
      return '<tr data-seg="' + idx + '">' +
        '<td class="tr-td-left tr-seg-name">' + esc(sg.from) + '<span class="tr-seg-arrow">→</span>' + esc(sg.to) + '</td>' +
        '<td>' + TR.formatInt(sg.load) + '</td>' +
        '<td>' + esc(TR.formatFreq(sg.freq)) + '</td>' +
        '<td>' + TR.formatInt(capPer) + '</td>' +
        '<td>' + TR.formatInt(sg.capH) + '</td>' +
        '<td><span class="tr-loadbar is-' + TR.levelOf(sg.lf) + '"><i style="width:' + w + '%"></i></span>' + esc(TR.formatLf(sg.lf)) + '</td>' +
        '<td><span class="tr-badge tr-badge-' + badge.level + '">' + esc(badge.text) + '</span></td>' +
        '</tr>';
    }).join('');
    scheduleDraw();
  }

  function renderOd() {
    var tbody = els['tr-od-table'].querySelector('tbody');
    var flows = TR.topOdFlows(board.od, 20);
    if (!board.odAvailable) {
      els['tr-od-note'].textContent = '宿主未提供 OD 数据';
      tbody.innerHTML = '<tr><td class="tr-none" colspan="5">暂无 OD 数据（线网或需求模型尚未就绪）</td></tr>';
      return;
    }
    els['tr-od-note'].textContent = '前 ' + flows.length + ' 条 / 共 ' + (board.odPairCount || 0) + ' 对站间流向 · 小区→最近站聚合口径';
    if (!flows.length) {
      tbody.innerHTML = '<tr><td class="tr-none" colspan="5">当前线网站点步行范围内暂无有效 OD 出行需求</td></tr>';
      return;
    }
    tbody.innerHTML = flows.map(function (f, i) {
      return '<tr>' +
        '<td class="tr-od-rank' + (i < 3 ? ' is-top' : '') + '">' + (i + 1) + '</td>' +
        '<td class="tr-td-left tr-strong">' + esc(f.from) + '</td>' +
        '<td class="tr-td-left tr-strong">' + esc(f.to) + '</td>' +
        '<td>' + TR.formatInt(f.trips) + '</td>' +
        '<td>' + esc(TR.formatPct(f.share, 2)) + '</td>' +
        '</tr>';
    }).join('');
  }

  function renderStations() {
    var tbody = els['tr-st-table'].querySelector('tbody');
    var all = Array.isArray(board.stations) ? board.stations : [];
    if (!all.length) {
      els['tr-station-note'].textContent = '暂无车站客流数据';
      tbody.innerHTML = '<tr><td class="tr-none" colspan="12">暂无车站客流 / 站厅瓶颈数据（日客流汇总尚未生成）</td></tr>';
      return;
    }
    var opts = { onlyOver: els['tr-st-filter'].value === 'over', sort: els['tr-st-sort'].value || 'ratio' };
    var list = TR.filterStations(all, opts);
    els['tr-station-note'].textContent = '显示 ' + list.length + ' / ' + (board.stationCount || all.length) + ' 站 · 工作日常态日汇总';
    if (!list.length) {
      tbody.innerHTML = '<tr><td class="tr-none" colspan="12">当前筛选条件下没有车站</td></tr>';
      return;
    }
    tbody.innerHTML = list.map(function (st) {
      var lv = TR.stationLevel(st.ratio);
      return '<tr>' +
        '<td class="tr-td-left tr-strong">' + esc(st.name) + '</td>' +
        '<td class="tr-td-left tr-muted">' + esc((st.lineNames || []).join(' / ') || '—') + '</td>' +
        '<td>' + TR.formatInt(st.dailyIn) + '</td>' +
        '<td>' + TR.formatInt(st.dailyOut) + '</td>' +
        '<td>' + TR.formatInt(st.dailyXfer) + '</td>' +
        '<td class="tr-strong">' + TR.formatInt(st.dailyTotal) + '</td>' +
        '<td>' + TR.formatInt(st.peak) + '</td>' +
        '<td>' + esc(TR.formatPct(st.gate && st.gate.r, 0)) + '</td>' +
        '<td>' + esc(TR.formatPct(st.xfer && st.xfer.r, 0)) + '</td>' +
        '<td>' + esc(TR.formatPct(st.plat && st.plat.r, 0)) + '</td>' +
        '<td><span class="tr-badge tr-badge-' + lv + '">' + esc(TR.formatPct(st.ratio, 0)) + ' · ' + esc(TR.levelText(lv)) + '</span></td>' +
        '<td>' + esc(TR.worstText(st.worst)) + '</td>' +
        '</tr>';
    }).join('');
  }

  // ---------------- Canvas：断面客流 / 满载率图 ----------------
  var rafId = 0;
  function scheduleDraw() {
    if (rafId) return;
    rafId = window.requestAnimationFrame(function () { rafId = 0; drawChart(); });
  }

  function fitText(ctx, text, maxW) {
    text = String(text || '');
    if (ctx.measureText(text).width <= maxW) return text;
    var s = text;
    while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
    return s + '…';
  }

  function levelColor(lv) {
    if (lv === 'over') return '#d83a3a';
    if (lv === 'high') return '#c98200';
    if (lv === 'mid') return '#4d8fc9';
    return '#2f6fa8';
  }

  function drawChart() {
    var canvas = els['tr-chart'], wrap = els['tr-chart-wrap'];
    if (!board || !canvas || !wrap) return;
    if (wrap.clientWidth <= 0) { chartGeom = null; return; }
    var sections = Array.isArray(board.sections) ? board.sections : [];
    var sec = TR.getSection(sections, selectedLineId);
    var dir = sec ? TR.getDir(sec, selectedDirKey) : null;
    var segs = dir ? TR.getSegments(dir, selectedPeriod) : [];
    var cssW = Math.max(320, Math.floor(wrap.clientWidth - 20));
    var cssH = 210;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    if (!segs.length) { chartGeom = null; els['tr-tip'].hidden = true; return; }

    var m = { l: cssW < 520 ? 42 : 52, r: 14, t: 16, b: 34 };
    var plotW = Math.max(80, cssW - m.l - m.r);
    var plotH = Math.max(80, cssH - m.t - m.b);
    var n = segs.length;
    var maxLoad = 0;
    for (var i = 0; i < n; i++) if (segs[i].load > maxLoad) maxLoad = segs[i].load;
    if (!(maxLoad > 0)) maxLoad = 1;
    var step = Math.pow(10, Math.floor(Math.log(maxLoad) / Math.LN10));
    var niceMax = Math.ceil(maxLoad / step * 1.12) * step;
    if (!(niceMax > maxLoad)) niceMax = maxLoad * 1.15 || 1;
    var xOf = function (idx) { return m.l + (n <= 1 ? plotW / 2 : (idx + 0.5) / n * plotW); };
    var yOf = function (v) { return m.t + plotH - Math.max(0, Math.min(1, v / niceMax)) * plotH; };

    // 背景网格 + 纵轴刻度（人/时）
    ctx.font = '10px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (var g = 0; g <= 4; g++) {
      var gv = niceMax * g / 4;
      var gy = yOf(gv);
      ctx.strokeStyle = 'rgba(27, 54, 92, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(m.l, Math.round(gy) + 0.5);
      ctx.lineTo(m.l + plotW, Math.round(gy) + 0.5);
      ctx.stroke();
      ctx.fillStyle = '#5d6c82';
      ctx.fillText(TR.formatTrips(gv), m.l - 6, gy);
    }

    // 河流 / 面积带：断面客流
    var grad = ctx.createLinearGradient(0, m.t, 0, m.t + plotH);
    grad.addColorStop(0, 'rgba(47, 111, 168, 0.34)');
    grad.addColorStop(1, 'rgba(47, 111, 168, 0.05)');
    ctx.beginPath();
    ctx.moveTo(m.l, m.t + plotH);
    for (var k = 0; k < n; k++) ctx.lineTo(xOf(k), yOf(segs[k].load));
    ctx.lineTo(m.l + plotW, m.t + plotH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = '#2f6fa8';
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (var k2 = 0; k2 < n; k2++) {
      var px = xOf(k2), py = yOf(segs[k2].load);
      if (k2 === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();

    // 满载率点（按分档着色）+ 悬停高亮
    for (var k3 = 0; k3 < n; k3++) {
      var cx = xOf(k3), cy = yOf(segs[k3].load);
      var lv = TR.levelOf(segs[k3].lf);
      ctx.beginPath();
      ctx.arc(cx, cy, k3 === hoverSeg ? 5 : 3.4, 0, Math.PI * 2);
      ctx.fillStyle = levelColor(lv);
      ctx.fill();
      if (k3 === hoverSeg) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      // 满载率标注（间隔太密则只标较高以上）
      if (n <= 14 || lv === 'high' || lv === 'over') {
        ctx.fillStyle = '#44546a';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.font = '10px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
        ctx.fillText(TR.formatLf(segs[k3].lf), cx, cy - 6);
      }
    }

    // 横轴：区间两端站名（站名过多时抽稀）
    var names = dir.names || [];
    var every = n + 1 > 10 ? Math.ceil((n + 1) / 8) : 1;
    ctx.font = '10.5px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
    ctx.fillStyle = '#5d6c82';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (var s = 0; s <= n; s++) {
      if (s % every !== 0 && s !== n) continue;
      var sx = m.l + (s / n) * plotW;
      var label = names[s] || (s === 0 ? '起点' : (s === n ? '终点' : ''));
      var maxW = Math.max(34, plotW / Math.max(1, Math.ceil((n + 1) / every)) - 6);
      ctx.fillText(fitText(ctx, label, maxW), sx, m.t + plotH + 8);
    }

    ctx.strokeStyle = 'rgba(27, 54, 92, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(m.l, Math.round(m.t + plotH) + 0.5);
    ctx.lineTo(m.l + plotW, Math.round(m.t + plotH) + 0.5);
    ctx.stroke();

    chartGeom = { m: m, plotW: plotW, plotH: plotH, n: n, xOf: xOf, segs: segs, sec: sec, dir: dir, cssW: cssW, cssH: cssH };
  }

  function onChartMove(ev) {
    if (!chartGeom) return;
    var canvas = els['tr-chart'];
    var rect = canvas.getBoundingClientRect();
    var x = ev.clientX - rect.left, y = ev.clientY - rect.top;
    var g = chartGeom;
    var idx = -1;
    if (x >= g.m.l && x <= g.m.l + g.plotW) {
      idx = Math.max(0, Math.min(g.n - 1, Math.floor((x - g.m.l) / g.plotW * g.n)));
    } else {
      var best = 14;
      for (var i = 0; i < g.n; i++) {
        var d = Math.abs(x - g.xOf(i));
        if (d < best) { best = d; idx = i; }
      }
    }
    if (idx !== hoverSeg) { hoverSeg = idx; scheduleDraw(); }
    if (idx < 0 || idx >= g.n) { els['tr-tip'].hidden = true; return; }
    var seg = g.segs[idx];
    var tip = els['tr-tip'];
    tip.innerHTML = '<b>' + esc(seg.from) + ' → ' + esc(seg.to) + '</b> · 断面 ' + esc(TR.formatInt(seg.load)) + ' 人/时 · ' +
      '频率 ' + esc(TR.formatFreq(seg.freq)) + ' · 运能 ' + esc(TR.formatInt(seg.capH)) + ' 人/时 · 满载 ' + esc(TR.formatLf(seg.lf)) +
      '（' + esc(TR.levelText(TR.levelOf(seg.lf))) + '）';
    tip.hidden = false;
    var wr = els['tr-chart-wrap'].getBoundingClientRect();
    var tx = ev.clientX - wr.left + 14, ty = ev.clientY - wr.top + 12;
    var maxX = els['tr-chart-wrap'].clientWidth - tip.offsetWidth - 6;
    if (tx > maxX) tx = Math.max(6, ev.clientX - wr.left - tip.offsetWidth - 12);
    tip.style.left = Math.round(tx) + 'px';
    tip.style.top = Math.round(ty) + 'px';
    void y;
  }

  init();
})();
