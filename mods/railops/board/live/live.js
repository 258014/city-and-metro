/*
 * RailOps · 实时列车只读页（原生 JS，无第三方依赖；嵌入运行图页作为子标签）
 * 由 mod.js 只读采集宿主正在仿真的 CM.agents（在线列车 / 交路分组），经 postMessage 推送；
 * 本页只渲染与筛选，不向宿主写回任何数据。仅当本子页激活时请求宿主加快到 500ms 轮询。
 */
(function () {
  'use strict';
  var LC = window.RailOpsLiveCore;
  var hostState = null;
  var live = null;
  var active = false;
  var pinnedCode = '';
  var lineOptsSig = '';
  var els = {};

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function init() {
    [
      'lv-summary', 'lv-empty', 'lv-main', 'lv-groups-table', 'lv-group-note',
      'lv-trains-table', 'lv-trains-note', 'lv-filter-line', 'lv-filter-state',
      'lv-filter-load', 'lv-sort', 'lv-reset', 'lv-meta'
    ].forEach(function (id) { els[id] = $(id); });
    if (!els['lv-summary'] || !LC) return;

    ['lv-filter-line', 'lv-filter-state', 'lv-filter-load', 'lv-sort'].forEach(function (id) {
      els[id].addEventListener('change', function () { render(); });
    });
    els['lv-reset'].addEventListener('click', function () {
      els['lv-filter-line'].value = 'all';
      els['lv-filter-state'].value = 'all';
      els['lv-filter-load'].value = 'all';
      els['lv-sort'].value = 'line';
      render();
    });
    els['lv-trains-table'].addEventListener('click', function (ev) {
      var tr = ev.target && ev.target.closest ? ev.target.closest('tr[data-code]') : null;
      if (!tr) return;
      var code = tr.getAttribute('data-code');
      pinnedCode = pinnedCode === code ? '' : code;
      render();
    });
    els['lv-groups-table'].addEventListener('click', function (ev) {
      var tr = ev.target && ev.target.closest ? ev.target.closest('tr[data-line]') : null;
      if (!tr) return;
      var lid = tr.getAttribute('data-line');
      els['lv-filter-line'].value = lid;
      if (els['lv-filter-line'].value !== lid) els['lv-filter-line'].value = 'all';
      render();
    });
    render();
  }

  function isActive() { return active; }

  /** 运行图页切换子标签时调用：决定是否渲染并请求宿主加快轮询（请求由 board.js 代为 postMessage）。 */
  function setActive(on) {
    active = !!on;
    if (active) render();
  }

  /** 由 board.js 在每次收到宿主 host-state 时转发（无论子标签是否激活，先缓存）。 */
  function receive(state) {
    hostState = state || null;
    if (!active) return;
    live = hostState ? (hostState.live || null) : null;
    render();
  }

  function rebuildLineOptions(trains) {
    var sel = els['lv-filter-line'];
    if (!sel) return;
    var lines = [];
    if (hostState && Array.isArray(hostState.lines)) {
      lines = hostState.lines.map(function (l) {
        return { id: l.id, name: l.name || ('线路 ' + l.num), num: Number(l.num) || 0 };
      });
    }
    if (!lines.length) lines = LC.collectLines(trains);
    lines.sort(function (a, b) { return (a.num - b.num) || String(a.id).localeCompare(String(b.id)); });
    var sig = lines.map(function (l) { return l.id + ':' + l.name; }).join('|');
    if (sig !== lineOptsSig) {
      lineOptsSig = sig;
      var prev = sel.value || 'all';
      sel.innerHTML = '<option value="all">全部线路</option>' + lines.map(function (l) {
        return '<option value="' + esc(l.id) + '">' + esc(l.name) + '</option>';
      }).join('');
      var ok = false;
      for (var i = 0; i < sel.options.length; i++) if (sel.options[i].value === prev) { ok = true; break; }
      sel.value = ok ? prev : 'all';
    }
  }

  function render() {
    if (!active) return;
    if (!els['lv-summary']) return;
    var summaryEl = els['lv-summary'], emptyEl = els['lv-empty'], mainEl = els['lv-main'];
    var s = hostState;
    if (!s) {
      summaryEl.innerHTML = '';
      emptyEl.hidden = false; emptyEl.textContent = '等待宿主状态…';
      mainEl.hidden = true;
      els['lv-meta'].textContent = '';
      return;
    }
    if (!live) {
      summaryEl.innerHTML = '';
      emptyEl.hidden = false; emptyEl.textContent = '正在读取宿主实时列车…';
      mainEl.hidden = true;
      els['lv-meta'].textContent = '';
      return;
    }
    if (!live.present) {
      summaryEl.innerHTML = '';
      emptyEl.hidden = false;
      emptyEl.textContent = live.error ? ('读取宿主实时列车失败：' + live.error) : '宿主尚未开始列车仿真：请先进入城市并让线路通车运行，再回到此页。';
      mainEl.hidden = true;
      els['lv-meta'].textContent = '';
      return;
    }
    var trains = Array.isArray(live.trains) ? live.trains : [];
    var groups = Array.isArray(live.groups) ? live.groups : [];
    rebuildLineOptions(trains);
    var sum = LC.summarize(live);
    renderSummary(sum, trains.length, groups.length);
    els['lv-meta'].textContent = '数据只读 · 宿主 v' + (s.gameVersion || '?') + ' · RailOps v' + (s.modVersion || '?') + ' · 实时页激活时 500ms 刷新';

    if (!trains.length && !groups.length) {
      emptyEl.hidden = false;
      emptyEl.textContent = sum.paused
        ? '宿主仿真已暂停，且当前线路尚未开行列车（可能处于停运时段或线路未通车）。'
        : '当前没有在线列车：可能线路尚未通车、处于停运时段，或列车正在车辆段待发。';
      mainEl.hidden = true;
      return;
    }
    emptyEl.hidden = true;
    mainEl.hidden = false;
    renderGroups(groups);
    renderTrains(trains);
  }

  function renderSummary(sum, trainCount, groupCount) {
    var cards = [
      ['在线 / 需要', sum.online + ' / ' + sum.need + ' 列'],
      ['缺口 / 富余', sum.need > 0 ? (sum.gap > 0 ? ('缺 ' + sum.gap + ' 列') : (sum.surplus > 0 ? ('余 ' + sum.surplus + ' 列') : '匹配')) : '—'],
      ['区间运行 / 停靠 / 候发', sum.run + ' / ' + sum.dwell + ' / ' + sum.hold],
      ['车上乘客', sum.online ? LC.formatInt(sum.pax) + ' 人' : '—'],
      ['平均满载率', sum.online ? LC.formatLoad(sum.avgLoad) : '—'],
      ['最高满载', sum.online && sum.maxLoad > 0 ? LC.formatLoad(sum.maxLoad) + (sum.maxLoadCode ? ' · ' + sum.maxLoadCode : '') : '—'],
      ['拥挤 / 超员', sum.crowded + ' / ' + sum.over + ' 列'],
      ['平均运行速度', sum.run ? LC.formatSpeed(sum.avgSpeed) : '—'],
      ['车型', sum.models.length ? (sum.models.slice(0, 3).join('、') + (sum.models.length > 3 ? ' 等 ' + sum.models.length + ' 种' : '')) : '—'],
      ['仿真状态', sum.paused ? '已暂停' : '运行中']
    ];
    var html = '';
    if (sum.paused) {
      html += '<div class="ro-warn" data-testid="railops-live-paused">宿主仿真已暂停：以下为暂停瞬间的在线列车快照，恢复运行后自动刷新。</div>';
    }
    html += cards.map(function (c) {
      return '<div class="ro-stat"><span class="ro-stat-k">' + esc(c[0]) + '</span><span class="ro-stat-v">' + esc(c[1]) + '</span></div>';
    }).join('');
    els['lv-summary'].innerHTML = html;
  }

  function renderGroups(groups) {
    var html = groups.map(function (g) {
      var gap = LC.groupGap(g);
      var gapCell = gap.kind === 'stopped'
        ? '<span class="lv-muted">' + esc(gap.text) + '</span>'
        : gap.kind === 'gap'
          ? '<span class="lv-badge lv-badge-over">' + esc(gap.text) + '</span>'
          : gap.kind === 'surplus'
            ? '<span class="lv-badge lv-badge-good">' + esc(gap.text) + '</span>'
            : '<span class="lv-muted">匹配</span>';
      var hw = g.headwaySec > 0 ? LC.formatHeadway(g.headwaySec) : '—';
      var cyc = g.cycleSec > 0 ? LC.formatDuration(g.cycleSec) : '—';
      var last = g.lastDepAgeSec == null ? '—' : (LC.formatDuration(g.lastDepAgeSec) + ' 前');
      return '<tr class="lv-clickable" data-line="' + esc(g.lineId) + '">' +
        '<td class="lv-td-left"><span class="lv-line"><i class="lv-line-dot" style="background:' + esc(g.color || '#8fa3b5') + '"></i>' + esc(g.lineName || g.lineId) + '</span></td>' +
        '<td class="lv-td-left">' + esc(g.label) + '</td>' +
        '<td>' + esc(g.loop ? g.dirName : '双向') + '</td>' +
        '<td>' + g.online + ' / ' + g.need + '</td>' +
        '<td>' + gapCell + '</td>' +
        '<td title="宿主按当前发车频率折算（3600 ÷ 列/时）">' + esc(hw) + '</td>' +
        '<td>' + esc(cyc) + '</td>' +
        '<td>' + esc(last) + '</td>' +
      '</tr>';
    }).join('');
    if (!html) html = '<tr><td class="lv-none" colspan="8">暂无交路分组（线路可能尚未通车或未编译交路）。</td></tr>';
    els['lv-groups-table'].querySelector('tbody').innerHTML = html;
    var onlineGroups = groups.filter(function (g) { return g.online > 0 || g.need > 0; }).length;
    els['lv-group-note'].textContent = '共 ' + groups.length + ' 个交路分组 · ' + onlineGroups + ' 个开行中 · 点行筛选下方列车';
  }

  function trainPositionHtml(tr) {
    if (tr.state === 'hold') {
      return '<span class="lv-pos-main">在 ' + esc(tr.prevName || '终点站') + ' 等候发车</span>';
    }
    if (tr.state === 'dwell') {
      return '<span class="lv-pos-main">停靠 ' + esc(tr.nextName || '—') + ' 站</span>';
    }
    return '<span class="lv-pos-main">' + esc(tr.prevName || '—') + ' → ' + esc(tr.nextName || '—') + '</span>';
  }

  function renderTrains(trains) {
    var filters = {
      line: els['lv-filter-line'].value || 'all',
      state: els['lv-filter-state'].value || 'all',
      load: els['lv-filter-load'].value || 'all'
    };
    var sortKey = els['lv-sort'].value || 'line';
    var filtered = LC.filterTrains(trains, filters);
    var sorted = LC.sortTrains(filtered, sortKey);
    var tbody = '';
    if (!sorted.length) {
      var hasFilter = filters.line !== 'all' || filters.state !== 'all' || filters.load !== 'all';
      var msg = hasFilter
        ? '没有符合当前筛选的在线列车：可调整筛选条件或点击「重置筛选」。'
        : '当前没有在线列车：可能处于停运时段、线路尚未通车，或仿真已暂停。';
      tbody = '<tr><td class="lv-none" colspan="11">' + esc(msg) + '</td></tr>';
    } else {
      tbody = sorted.map(function (tr) {
        var lf = LC.trainLoad(tr);
        var lvl = LC.loadLevel(lf);
        var pct = Math.max(0, Math.min(100, Math.round((Number(tr.progress) || 0) * 100)));
        var stateCls = tr.state === 'run' ? 'run' : (tr.state === 'dwell' ? 'dwell' : 'hold');
        var loadBadge = '<span class="lv-badge lv-badge-' + lvl + '">' + esc(LC.formatLoad(lf) + ' · ' + LC.loadText(lvl)) + '</span>';
        var modelTxt = (tr.cars ? tr.cars + ' 节' : '—') + (tr.modelShort ? ' · ' + tr.modelShort : '');
        var pinned = tr.code === pinnedCode;
        return '<tr data-code="' + esc(tr.code) + '" data-train="' + esc(tr.id) + '"' + (pinned ? ' class="is-pinned"' : '') + '>' +
          '<td class="lv-td-code">' + esc(tr.code) + '</td>' +
          '<td class="lv-td-left"><span class="lv-line"><i class="lv-line-dot" style="background:' + esc(tr.color || '#8fa3b5') + '"></i>' + esc(tr.lineName || tr.lineId) + '</span></td>' +
          '<td class="lv-td-left">' + esc(tr.routeLabel || '—') + '</td>' +
          '<td><span class="lv-badge lv-badge-dir-' + esc(tr.dir) + '">' + esc(tr.dirText || '—') + '</span></td>' +
          '<td><span class="lv-badge lv-badge-' + stateCls + '">' + esc(LC.stateText(tr.state)) + '</span></td>' +
          '<td class="lv-td-left lv-pos">' + trainPositionHtml(tr) + '</td>' +
          '<td><span class="lv-prog"><span class="lv-prog-bar"><i style="width:' + pct + '%"></i></span><span class="lv-prog-tx">' + pct + '%</span></span></td>' +
          '<td>' + esc(LC.formatSpeed(tr.state === 'run' ? tr.speedKmh : 0)) + '</td>' +
          '<td>' + esc(Math.max(0, Number(tr.pax) || 0) + ' / ' + Math.max(0, Number(tr.cap) || 0)) + '</td>' +
          '<td>' + loadBadge + '</td>' +
          '<td>' + esc(modelTxt) + '</td>' +
        '</tr>';
      }).join('');
    }
    els['lv-trains-table'].querySelector('tbody').innerHTML = tbody;
    els['lv-trains-note'].textContent = '显示 ' + sorted.length + ' / ' + trains.length + ' 列 · 每 500ms 刷新';
  }

  window.RailOpsLive = {
    init: init,
    isActive: isActive,
    setActive: setActive,
    receive: receive
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
