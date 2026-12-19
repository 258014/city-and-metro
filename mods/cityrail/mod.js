'use strict';
// CityRail 调度实验室 · 社区修改版桥接层（P1 PoC）
// 只读读取《城市与地铁》宿主当前线网与时钟，通过贴靠在宿主右下角坞的入口打开 CityRail 面板。
// 本文件不修改宿主 CM.* 既有对象，只新增 CM.CityRailMod 命名空间；不写宿主存档。
(function (CM, window, document) {
  if (!CM || CM.CityRailMod) return;

  var VERSION = '0.1.0';
  var APP_URL = 'mods/cityrail/app/index.html';
  var active = false, btn = null, overlay = null, frame = null, statusEl = null, closeBtn = null;
  var lastSig = '', state = null, frameReady = false, dockHidden = null;
  var subscribers = [], timers = [];

  function fmt2(n) { return n < 10 ? '0' + n : '' + n; }
  function fmtClock(c) {
    if (!c) return '—';
    var h = Math.floor((Number(c.minute) || 0) / 60), m = Math.floor((Number(c.minute) || 0) % 60);
    return c.y + '-' + fmt2(c.m) + '-' + fmt2(c.d) + ' ' + fmt2(h) + ':' + fmt2(m);
  }

  function readHostState() {
    var g = CM.game, net = g && g.net, clock = g && g.clock;
    if (!g || !net || !clock) return null;
    var c = g.compiled || {};
    var stations = Object.keys(net.stations || {}).map(function (id) { return net.stations[id]; });
    var real = stations.filter(function (s) { return s && !s.v; });
    var routes = c.routes || [];
    var lines = Object.keys(net.lines || {}).map(function (id) {
      var line = net.lines[id] || {}, lr = routes.filter(function (r) { return r && r.lineId === id; });
      var primary = lr.slice().sort(function (a, b) { return (b.stIds ? b.stIds.length : 0) - (a.stIds ? a.stIds.length : 0); })[0];
      var stIds = primary && primary.stIds ? primary.stIds.slice() : [];
      return {
        id: id, num: line.num, name: line.name || id, color: line.color || '',
        stationIds: stIds,
        stationNames: stIds.map(function (sid) { return (net.stations[sid] && net.stations[sid].name) || sid; }),
        routeCount: lr.length,
        routes: lr.slice(0, 12).map(function (r) {
          return { label: r.label || '', stops: r.stIds ? r.stIds.length : 0, runSec: r.runSec || 0, cycleSec: r.cycleSec || 0, cars: r.cars || 0 };
        })
      };
    });
    var city = g.mapId ? (typeof CM.mapDisplayName === 'function' ? CM.mapDisplayName(g.mapId) : g.mapId) : '';
    return {
      schema: 1, source: 'city-and-metro', modVersion: VERSION,
      city: city, mapId: g.mapId || '', tutorial: !!g.tutorial,
      clock: { y: clock.y, m: clock.m, d: clock.d, minute: clock.minute, text: fmtClock(clock) },
      speed: Number(g.speed) || 0, paused: !(Number(g.speed) > 0),
      counts: {
        stations: real.length, virtualStations: stations.length - real.length,
        lines: lines.length, segments: Object.keys(net.segments || {}).length, routes: routes.length,
        links: Object.keys(net.links || {}).length
      },
      lines: lines
    };
  }

  function statusText(s) {
    if (!s) return '未连接宿主 · 请先进入一座城市';
    return s.city + ' · ' + s.clock.text + ' · ' + s.counts.lines + ' 线 / ' + s.counts.stations + ' 站 / ' + s.counts.segments + ' 区段' + (s.paused ? ' · 已暂停' : ' · ' + s.speed + '×');
  }

  function emit() {
    subscribers.slice().forEach(function (fn) { try { fn(state); } catch (e) { console.error(e); } });
  }

  function postState() {
    if (!frame || !frameReady || !frame.contentWindow) return;
    try { frame.contentWindow.postMessage({ source: 'cityrail-host', type: 'host-state', version: 1, state: state }, '*'); } catch (e) {}
  }

  function refresh(force) {
    var next = readHostState();
    var sig = next ? JSON.stringify([next.city, next.clock, next.counts, next.lines, next.paused, next.speed]) : '';
    state = next;
    if (statusEl) statusEl.textContent = statusText(next);
    if (force || sig !== lastSig) {
      lastSig = sig;
      emit();
      postState();
    }
    return next;
  }

  function ensureButton() {
    var br = document.querySelector('.br-dock');
    if (!br) return false;
    if (btn && btn.parentNode === br) return true;
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'cityrailModDock';
      btn.className = 'sat-dock cityrail-dock hidden';
      btn.setAttribute('data-tip', 'CityRail 调度实验室：接入当前城市线网（社区修改版）');
      btn.setAttribute('aria-label', 'CityRail 调度实验室');
      btn.innerHTML = '<span class="sd-face" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3" width="14" height="14" rx="3"></rect><path d="M5 11h14M8.5 21l2-4M15.5 21l-2-4"></path><circle cx="9" cy="14" r="1" fill="currentColor" stroke="none"></circle><circle cx="15" cy="14" r="1" fill="currentColor" stroke="none"></circle></svg></span>' +
        '<span class="sd-tx"><small>CityRail</small><b class="sd-v">调度</b></span>';
      btn.addEventListener('click', function () { if (active) closePanel(); else openPanel(); });
    }
    br.appendChild(btn);
    return true;
  }

  function ensureOverlay() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.id = 'cityrailModOverlay';
    overlay.className = 'crm-overlay hidden';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'CityRail 调度实验室');
    overlay.innerHTML =
      '<div class="crm-back" data-crm-close="1"></div>' +
      '<section class="crm-shell">' +
        '<header class="crm-bar">' +
          '<div class="crm-brand"><span class="crm-badge" aria-hidden="true">CR</span><div class="crm-title"><b>CityRail 调度实验室</b><small>社区修改版 · 仅非商业 · 数据桥接 PoC</small></div></div>' +
          '<div class="crm-status" id="crmStatus" role="status" aria-live="polite">未连接宿主</div>' +
          '<button type="button" class="crm-close" id="crmClose" aria-label="关闭并返回城市（Esc）"><span aria-hidden="true">✕</span> 返回城市</button>' +
        '</header>' +
        '<div class="crm-body"><iframe id="crmFrame" title="CityRail 调度实验室" loading="lazy"></iframe></div>' +
        '<footer class="crm-foot"><span>只读桥接：《城市与地铁》当前城市线网 / 时钟 → 面板；不改宿主引擎与存档。</span><span class="crm-dot" aria-hidden="true"></span><span id="crmPhase">P1 · 界面共存 + 只读数据桥</span></footer>' +
      '</section>';
    document.body.appendChild(overlay);
    statusEl = overlay.querySelector('#crmStatus');
    closeBtn = overlay.querySelector('#crmClose');
    frame = overlay.querySelector('#crmFrame');
    closeBtn.addEventListener('click', closePanel);
    overlay.querySelector('.crm-back').addEventListener('click', closePanel);
    frame.addEventListener('load', function () {
      frameReady = true;
      bindFrameKeys();
      postState();
    });
  }

  // Esc 焦点在 iframe 内时也要能关闭面板（同源，直接监听子文档捕获阶段）
  function bindFrameKeys() {
    try {
      var d = frame && frame.contentDocument;
      if (d && !d.__crmKeys) {
        d.__crmKeys = true;
        d.addEventListener('keydown', onKey, true);
      }
    } catch (e) {}
  }

  function onKey(e) {
    if (!active) return;
    if (e.key === 'Escape' || e.key === 'Esc') {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      closePanel();
    }
  }

  function openPanel() {
    var host = readHostState();
    if (!host) return;
    ensureOverlay();
    active = true;
    overlay.classList.remove('hidden');
    overlay.removeAttribute('aria-hidden');
    document.body.classList.add('cityrail-mod-open');
    refresh(true);
    var title = overlay.querySelector('.crm-title b');
    if (title) title.textContent = 'CityRail 调度实验室 · ' + (host.city || '当前城市');
    if (!frame.getAttribute('src')) frame.setAttribute('src', APP_URL);
    else if (frameReady) postState();
    window.addEventListener('keydown', onKey, true);
    bindFrameKeys();
    try { frame.focus(); } catch (e) {}
  }

  function closePanel() {
    if (!active) return;
    active = false;
    if (overlay) { overlay.classList.add('hidden'); overlay.setAttribute('aria-hidden', 'true'); }
    document.body.classList.remove('cityrail-mod-open');
    window.removeEventListener('keydown', onKey, true);
    if (btn) { try { btn.focus({ preventScroll: true }); } catch (e) {} }
  }

  function syncDock() {
    if (!ensureButton()) return;
    var ui = CM.ui, ops = ui && ui.opsDock;
    var hiddenNow = !ops || ops.classList.contains('hidden') || !CM.game || !CM.game.clock;
    if (hiddenNow !== dockHidden) {
      dockHidden = hiddenNow;
      btn.classList.toggle('hidden', hiddenNow);
      btn.inert = hiddenNow;
      btn.setAttribute('aria-hidden', hiddenNow ? 'true' : 'false');
      if (hiddenNow && active) closePanel();
    }
  }

  function boot() {
    if (timers.length) return;
    ensureOverlay();
    syncDock();
    refresh(true);
    timers.push(setInterval(function () { syncDock(); refresh(false); }, 700));
    // 宿主事件优先触发刷新（若宿主提供 Emitter 事件总线）
    var hookGame = function () {
      var g = CM.game;
      if (!g || typeof g.on !== 'function' || g.__cityrailModHooked) return;
      g.__cityrailModHooked = true;
      ['network', 'month', 'money', 'speed', 'draft'].forEach(function (name) {
        try { g.on(name, function () { refresh(false); }); } catch (e) {}
      });
    };
    hookGame();
    timers.push(setInterval(hookGame, 1500));
  }

  var api = {
    version: VERSION,
    isOpen: function () { return active; },
    open: openPanel,
    close: closePanel,
    toggle: function () { if (active) closePanel(); else openPanel(); },
    refresh: function () { return refresh(true); },
    getHostState: function () { return readHostState(); },
    subscribe: function (fn) {
      if (typeof fn !== 'function') return function () {};
      subscribers.push(fn);
      if (state) { try { fn(state); } catch (e) {} }
      return function () { var i = subscribers.indexOf(fn); if (i >= 0) subscribers.splice(i, 1); };
    }
  };
  CM.CityRailMod = api;
  window.CityRailMod = api;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
  window.addEventListener('metro-ready', function () { syncDock(); refresh(true); });
})(window.CM, window, document);
