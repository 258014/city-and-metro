(() => {
  'use strict';

  /* ============================================================ constants */
  const VW = 1000;
  const VH = 600;
  const MODES = {
    compact:  { collapsed: 40, open: 248, min: 224, max: 280 },
    standard: { collapsed: 44, open: 296, min: 264, max: 336 },
    desktop:  { collapsed: 48, open: 360, min: 320, max: 420 }
  };

  const SCENE_DEFS = [
    {
      id: 'hold',
      option: '1 扣放15秒',
      optionShort: '1 扣放',
      name: '场景1 · 扣放与15秒',
      simDate: '2026-12-19',
      startSec: 8 * 3600,
      duration: 70,
      scriptHoldAt: 10,
      scriptReleaseAt: 40,
      front: {
        code: 'GF1上01', depDate: '2026-12-19', vehicleIds: ['V0011'], units: 1, cars: 6,
        enteredAt: 0, held: false, heldSince: null
      },
      rear: {
        code: 'GF1上02', depDate: '2026-12-19', vehicleIds: ['V0021', 'V0022'], units: 2, cars: 12,
        requestTime: 20
      },
      eventsInit: [
        { t: 0, kind: 'occupy', key: 'front', source: '初始' }
      ]
    },
    {
      id: 'overnight',
      option: '2 跨日同号',
      optionShort: '2 跨日',
      name: '场景2 · 跨日同号并存',
      simDate: '2026-12-20',
      startSec: 2 * 60,
      duration: 40,
      scriptHoldAt: null,
      scriptReleaseAt: 10,
      front: {
        code: 'GF1上01', depDate: '2026-12-19', vehicleIds: ['V0001'], units: 1, cars: 6,
        enteredAt: -40, held: true, heldSince: -20
      },
      rear: {
        code: 'GF1上01', depDate: '2026-12-20', vehicleIds: ['V0011'], units: 1, cars: 6,
        requestTime: -10
      },
      eventsInit: [
        { t: -40, kind: 'occupy', key: 'front', source: '初始' },
        { t: -20, kind: 'hold', key: 'front', source: '脚本' },
        { t: -10, kind: 'request', key: 'rear', source: '初始' },
        { t: 0, kind: 'coexist', key: 'front', source: '初始' }
      ]
    }
  ];

  const TRACKS = {
    U: { id: 'U', name: '上行正线 U', desc: 'A站 → C站（往 C）', y: 90, x1: 60, x2: 940, label: '上行正线' },
    S: { id: 'S', name: '共用待避线 S', desc: '双向共用 · 上下行均可申请（示意）', y: 282, x1: 250, x2: 750, label: '共用待避' },
    D: { id: 'D', name: '下行正线 D', desc: 'C站 → A站（往 A）', y: 474, x1: 60, x2: 940, label: '下行正线' }
  };

  const OV = {
    A: { x: 150, y: 330 },
    B: { x: 500, y: 296, yLine: 292 },
    C: { x: 850, y: 330 },
    upAB: { p0: { x: 150, y: 326 }, c: { x: 325, y: 246 }, p1: { x: 500, y: 292 } },
    upBC: { p0: { x: 500, y: 292 }, c: { x: 675, y: 236 }, p1: { x: 850, y: 326 } }
  };

  const SIGNALS = [[122, 70], [878, 70], [226, 304], [774, 304], [122, 494], [878, 494]];

  const TONE_LIGHT = { run: '#0B7F78', occupied: '#C4493B', hold: '#B97A12', buffer: '#D2604F', wait: '#BE5F2F', approach: '#3F78B5', unknown: '#7D8A8E', info: '#4F6A76' };
  const TONE_DARK = { run: '#3FC7B8', occupied: '#E27060', hold: '#E0A63A', buffer: '#F08A7B', wait: '#E58A54', approach: '#6FA9DF', unknown: '#8FA2A5', info: '#7D9AA4' };

  /* ================================================================ icons */
  function svg(inner, sw = 1.8) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${inner}</svg>`;
  }
  const ICONS = {
    overview: svg('<path d="M4 17c3-6 5-7 8-4s4 1 8-5"/><circle cx="4" cy="17" r="1.8" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="20" cy="8" r="1.8" fill="currentColor" stroke="none"/>'),
    station: svg('<path d="M3 6h18M3 12h18M3 18h18"/><rect x="7" y="9.5" width="10" height="5" rx="1.2" fill="currentColor" fill-opacity=".18"/>'),
    locate: svg('<circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/>'),
    legend: svg('<rect x="3" y="4" width="7" height="7" rx="1.5"/><path d="M14 6h7M14 10h5M3 16h18M3 20h11"/>'),
    play: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 5l11 7-11 7z" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/></svg>',
    reset: svg('<path d="M4.5 10a8 8 0 1 1 2.4 7.2"/><path d="M4 4.5V10h5.5"/>', 2),
    collapse: svg('<path d="M9 6l6 6-6 6"/>', 2),
    expand: svg('<path d="M15 6l-6 6 6 6"/>', 2),
    resize: svg('<path d="M9 5v14M15 5v14"/><path d="M12 9l-2.2 3 2.2 3 2.2-3z" fill="currentColor" stroke="none"/>'),
    chevronUp: svg('<path d="M6 15l6-6 6 6"/>', 2),
    chevronDown: svg('<path d="M6 9l6 6 6-6"/>', 2),
    close: svg('<path d="M6 6l12 12M18 6L6 18"/>', 2),
    run: svg('<circle cx="12" cy="12" r="8"/><path d="M10 8.2l5 3.8-5 3.8z" fill="currentColor" stroke="none"/>'),
    occupied: svg('<rect x="4" y="6.5" width="16" height="11" rx="2"/><path d="M7 16.5l3.4-10M11.2 16.5l3.4-10M15.4 16.5l3-9" stroke-width="1.4"/>'),
    hold: svg('<rect x="5" y="5" width="14" height="14" rx="2.2"/><path d="M9.5 8v8M14.5 8v8" stroke-width="2.4"/>'),
    wait: svg('<circle cx="12" cy="12" r="8" stroke-dasharray="40 8" transform="rotate(-90 12 12)"/><path d="M12 7.5V12l3 2"/>'),
    buffer: svg('<rect x="4" y="6.5" width="16" height="11" rx="2" stroke-dasharray="3 2.6"/><path d="M9.5 9l5 6M14.5 9l-5 6"/>'),
    approach: svg('<path d="M4 12h13M12.5 7l5 5-5 5"/>'),
    unknown: svg('<path d="M12 3.5L20.5 12L12 20.5L3.5 12z" stroke-dasharray="3 2.4"/><path d="M9.6 9.5a2.5 2.5 0 1 1 3.7 2.2c-.8.5-1.3 1-1.3 2"/><circle cx="12" cy="16.4" r=".9" fill="currentColor" stroke="none"/>'),
    info: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5"/><circle cx="12" cy="8" r=".9" fill="currentColor" stroke="none"/>'),
    enter: svg('<path d="M4 12h12M11.5 7l5 5-5 5"/><path d="M19 5v14" opacity=".55"/>'),
    release: svg('<path d="M4 12h13M12.5 7l5 5-5 5"/>'),
    coexist: svg('<rect x="3.5" y="7" width="10" height="11" rx="2"/><path d="M9.5 4H20v10"/>'),
    alert: svg('<path d="M12 3l9 16H3z"/><path d="M12 9v5"/><circle cx="12" cy="16.6" r=".9" fill="currentColor" stroke="none"/>')
  };

  /* =============================================================== dom */
  const $ = (sel) => document.querySelector(sel);
  const dom = {
    app: $('#app'),
    topbar: $('#topbar'),
    clockDate: $('#clockDate'),
    clockTime: $('#clockTime'),
    btnPlay: $('#btnPlay'),
    playIcon: $('#playIcon'),
    btnStep: $('#btnStep'),
    sceneSelect: $('#sceneSelect'),
    btnReset: $('#btnReset'),
    resetIcon: $('#resetIcon'),
    workspace: $('#workspace'),
    rail: $('#rail'),
    stageCol: $('#stageCol'),
    stage: $('#stage'),
    stageScene: $('#stageScene'),
    overviewLayer: $('#overviewLayer'),
    stationLayer: $('#stationLayer'),
    overviewArrows: $('#overviewArrows'),
    overviewDyn: $('#overviewDynamic'),
    stationDyn: $('#stationDynamic'),
    stageOverlay: $('#stageOverlay'),
    stageHead: $('#stageHead'),
    stageFoot: $('#stageFoot'),
    legendPanel: $('#legendPanel'),
    toast: $('#toast'),
    eventBar: $('#eventBar'),
    eventList: $('#eventList'),
    eventToggle: $('#eventToggle'),
    inspector: $('#inspector'),
    inspHeader: $('#inspHeader'),
    inspBody: $('#inspBody'),
    inspActions: $('#inspActions'),
    inspDock: $('#inspDock')
  };

  /* =============================================================== state */
  const state = {
    sceneId: 'hold',
    playing: false,
    view: 'overview',
    selection: { type: 'train', key: 'front' },
    legendOpen: false,
    eventsExpanded: false,
    inspectorOpen: true,
    inspectorWidth: 296,
    camera: { zoom: 1, panX: 0, panY: 0 },
    pulseKey: null,
    stepFeedback: []
  };
  let scene = null;
  let currentMode = modeOf(window.innerWidth);
  let layout = { W: 0, H: 0, s: 1, ox: 0, oy: 0 };
  let playTimer = null;
  let toastTimer = null;
  let pulseTimer = null;
  let lastSelSig = null;
  let suppressClickUntil = 0;
  let activePointers = new Map();
  let gesture = { mode: 'idle' };
  let resizeDrag = null;

  function modeOf(w) {
    return w < 800 ? 'compact' : w < 1200 ? 'standard' : 'desktop';
  }
  function isDesktop() {
    return window.matchMedia('(min-width: 1200px)').matches;
  }

  /* ============================================================== helpers */
  const pad = (n) => String(n).padStart(2, '0');
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function fmtClock(sec) {
    let s = Math.floor(sec) % 86400;
    if (s < 0) s += 86400;
    return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
  }
  function absClock(t) {
    return fmtClock(scene.def.startSec + t);
  }
  function mmss(sec) {
    const s = Math.max(0, Math.floor(sec));
    return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
  }
  function mmdd(date) {
    return date.slice(5);
  }
  function px(x) { return layout.ox + x * layout.s; }
  function py(y) { return layout.oy + y * layout.s; }
  function quad(curve, t) {
    const u = 1 - t;
    return {
      x: u * u * curve.p0.x + 2 * u * t * curve.c.x + t * t * curve.p1.x,
      y: u * u * curve.p0.y + 2 * u * t * curve.c.y + t * t * curve.p1.y
    };
  }
  function mmddOf(tr) { return mmdd(tr.depDate); }
  function isYesterday(tr) { return tr.depDate < scene.def.simDate; }
  function dateWord(tr) {
    if (tr.depDate < scene.def.simDate) return '昨日';
    if (tr.depDate === scene.def.simDate) return '今日';
    return tr.depDate;
  }
  function trainDisplayLabel(key) {
    const tr = scene[key];
    return `${dateWord(tr)} ${tr.code}`;
  }
  function formationLong(tr) {
    return tr.vehicleIds.length > 1 ? `重联 2×6 节 · ${tr.cars} 节` : `单组 · ${tr.cars} 节`;
  }
  function formationShort(tr) {
    return tr.vehicleIds.length > 1 ? '重联' : '单组';
  }

  /* ========================================================= scene logic */
  function buildScene(def) {
    const mkTrain = (o) => ({
      code: o.code, depDate: o.depDate, vehicleIds: o.vehicleIds.slice(), units: o.vehicleIds.length,
      cars: o.cars, requestTime: o.requestTime != null ? o.requestTime : null,
      enteredAt: o.enteredAt != null ? o.enteredAt : null,
      held: !!o.held, heldSince: o.heldSince != null ? o.heldSince : null,
      departed: false, departedAt: null, bufferEventDone: false
    });
    const s = {
      def,
      t: 0,
      front: mkTrain(def.front),
      rear: mkTrain(def.rear),
      events: [],
      seq: 0,
      requestEventDone: false
    };
    for (const ev of def.eventsInit) {
      s.seq += 1;
      s.events.push({ id: 'e' + s.seq, kind: ev.kind, key: ev.key || null, source: ev.source || null, t: ev.t, seq: s.seq });
      if (ev.kind === 'request') s.requestEventDone = true;
    }
    return s;
  }

  function pushEvent(kind, key, source, t) {
    scene.seq += 1;
    const ev = { id: 'e' + scene.seq, kind, key: key || null, source: source || null, t: typeof t === 'number' ? t : scene.t, seq: scene.seq };
    scene.events.push(ev);
    return ev;
  }

  function applyHold(key, t, source) {
    const tr = scene[key];
    if (!tr || tr.enteredAt == null || tr.departed || tr.held) return false;
    if (t < tr.enteredAt) return false;
    tr.held = true;
    tr.heldSince = t;
    pushEvent('hold', key, source || '手动', t);
    return true;
  }

  function applyRelease(key, t, source) {
    const tr = scene[key];
    if (!tr || !tr.held || tr.departed || tr.enteredAt == null) return false;
    tr.held = false;
    tr.heldSince = null;
    tr.departed = true;
    tr.departedAt = t;
    tr.bufferEventDone = false;
    pushEvent('release', key, source || '手动', t);
    return true;
  }

  function processSecond(nt) {
    const s = scene;
    const def = s.def;
    const fb = state.stepFeedback;

    // 1. scripted hold (example timeline)
    if (def.scriptHoldAt === nt) {
      const f = s.front;
      if (f.enteredAt != null && nt >= f.enteredAt && !f.departed && !f.held) {
        applyHold('front', nt, '脚本');
        fb.push(`示例脚本：${absClock(nt)} 扣车 ${trainDisplayLabel('front')}`);
      }
    }

    // 2. scripted release, then immediate departure in this example
    if (def.scriptReleaseAt === nt) {
      const f = s.front;
      if (f.held && !f.departed) {
        applyRelease('front', nt, '脚本');
        fb.push(`示例脚本：${absClock(nt)} 放行 ${trainDisplayLabel('front')} · 本示例立即离站`);
      }
    }

    // 3. rear requests entry
    if (s.rear.enteredAt == null && s.rear.requestTime === nt && !s.requestEventDone) {
      s.requestEventDone = true;
      pushEvent('request', 'rear', null, nt);
      fb.push(`${absClock(nt)} ${trainDisplayLabel('rear')} 请求进入 S 线（开始等待，不计占用）`);
    }

    // 4. release clearance ends, 15 s after actual departure
    for (const key of ['front', 'rear']) {
      const tr = s[key];
      if (tr.departed && !tr.bufferEventDone && nt === tr.departedAt + 15) {
        tr.bufferEventDone = true;
        pushEvent('buffer_end', key, null, nt);
        fb.push(`${absClock(nt)} 释放余量结束（15 秒）· ${trainDisplayLabel(key)} 不再保留 S 线`);
      }
    }

    // 5. rear may enter only after the buffer ends and its request time
    if (s.rear.enteredAt == null && s.front.departed) {
      const entryTime = Math.max(s.rear.requestTime, s.front.departedAt + 15);
      if (nt >= entryTime) {
        s.rear.enteredAt = nt;
        s.rear.held = false;
        s.rear.heldSince = null;
        pushEvent('enter', 'rear', null, nt);
        fb.push(`${absClock(nt)} ${trainDisplayLabel('rear')} 进入 S 线（等待结束）`);
      }
    }
  }

  function advanceTo(target) {
    const s = scene;
    target = Math.min(s.def.duration, Math.max(s.t, Math.floor(target)));
    if (target <= s.t) return false;
    while (s.t < target) {
      s.t += 1;
      processSecond(s.t);
    }
    return true;
  }

  function isOnSiding(tr) {
    return tr.enteredAt != null && scene.t >= tr.enteredAt && !tr.departed;
  }
  function isHeldActive(tr) {
    return isOnSiding(tr) && tr.held;
  }
  function isBuffer(tr) {
    return tr.departed && scene.t >= tr.departedAt && scene.t < tr.departedAt + 15;
  }
  function bufferRemain(tr) {
    if (!tr.departed) return 0;
    return Math.max(0, tr.departedAt + 15 - scene.t);
  }
  function isWaitingRear() {
    const r = scene.rear;
    return r.enteredAt == null && scene.t >= r.requestTime;
  }
  function sidingState() {
    const f = scene.front;
    const r = scene.rear;
    if (isOnSiding(f)) return { kind: 'occupied', key: 'front', since: f.enteredAt };
    if (isOnSiding(r)) return { kind: 'occupied', key: 'rear', since: r.enteredAt };
    if (isBuffer(f)) return { kind: 'buffer', key: 'front', since: f.departedAt, until: f.departedAt + 15 };
    if (isBuffer(r)) return { kind: 'buffer', key: 'rear', since: r.departedAt, until: r.departedAt + 15 };
    return { kind: 'free' };
  }

  function sectionABState() {
    if (scene.rear.enteredAt != null) return { key: 'free', label: '未占用' };
    if (isWaitingRear()) return { key: 'waiting', label: '等待股道' };
    return { key: 'occupied', label: '占用' };
  }
  function sectionBCState() {
    return scene.front.departed ? { key: 'occupied', label: '占用' } : { key: 'free', label: '未占用' };
  }

  function trainStatus(key) {
    const tr = scene[key];
    const t = scene.t;
    const fs = formationShort(tr);

    if (isOnSiding(tr)) {
      const occ = t - tr.enteredAt;
      if (tr.held) {
        const heldFor = t - (tr.heldSince != null ? tr.heldSince : t);
        return {
          tone: 'hold', icon: 'hold',
          statusLabel: '扣车 · 占用 S 线',
          tagStatus: `扣车 ${mmss(heldFor)}`,
          timerBig: mmss(occ), timerUnit: '占用计时',
          timerMeta: `实际入线 ${absClock(tr.enteredAt)} 起算 · 扣车自 ${absClock(tr.heldSince)}（已 ${mmss(heldFor)}）`,
          reason: `人工扣车自 ${absClock(tr.heldSince)} 起，等待放行；占用继续计时，后车不得进入 S 线。`
        };
      }
      return {
        tone: 'occupied', icon: 'occupied',
        statusLabel: '占用 S 线',
        tagStatus: `占用 ${mmss(occ)}`,
        timerBig: mmss(occ), timerUnit: '占用计时',
        timerMeta: `实际入线 ${absClock(tr.enteredAt)} 起算 · 15 秒余量离站后另计`,
        reason: `占用 B 站共用待避线 S；实际入线 ${absClock(tr.enteredAt)} 起算，离站后另保留 15 秒余量。`
      };
    }

    if (tr.departed) {
      const rem = bufferRemain(tr);
      if (rem > 0) {
        return {
          tone: 'buffer', icon: 'buffer',
          statusLabel: `已离站 · 释放余量 ${mmss(rem)}`,
          tagStatus: `余量 ${mmss(rem)}`,
          timerBig: mmss(rem), timerUnit: '释放余量',
          timerMeta: `实际离站 ${absClock(tr.departedAt)} 起算（非按键）· 余量至 ${absClock(tr.departedAt + 15)}`,
          reason: `已实际离站 ${absClock(tr.departedAt)}；15 秒余量至 ${absClock(tr.departedAt + 15)}，结束前后车不得进入。`
        };
      }
      return {
        tone: 'run', icon: 'run',
        statusLabel: key === 'front' ? '区间运行 · 已驶向 C' : '区间运行 · 已离站',
        tagStatus: '运行',
        timerBig: '—', timerUnit: '不占用 B站 S 线',
        timerMeta: `实际离站 ${absClock(tr.departedAt)} · 余量已于 ${absClock(tr.departedAt + 15)} 结束`,
        reason: '已离开 B 站并驶向 C 方向；不占用 B 站 S 线，释放余量已结束。'
      };
    }

    // not yet on siding (rear approach / waiting)
    const reqT = scene.rear.requestTime;
    if (t < reqT) {
      return {
        tone: 'approach', icon: 'approach',
        statusLabel: '接近 B 站 · 区间 A—B',
        tagStatus: '接近 B站',
        timerBig: '—', timerUnit: '尚未占用 S 线',
        timerMeta: `示例脚本 ${absClock(reqT)} 到达入口并申请 · 当前不计占用`,
        reason: '在区间 A—B 上行接近 B 站，尚未到达入口，也未申请 S 线；无占用计时。'
      };
    }

    const waitSec = Math.max(0, t - reqT);
    const f = scene.front;
    let waitReason;
    if (isOnSiding(f)) {
      waitReason = f.held
        ? `等待 S 线释放：${trainDisplayLabel('front')} 占用中并人工扣车；须等放行离站满 15 秒。等待不计入占用。`
        : `等待 S 线释放：被 ${trainDisplayLabel('front')} 占用；须等其离站并满 15 秒余量。等待不计入占用。`;
    } else if (isBuffer(f)) {
      waitReason = `前车 ${trainDisplayLabel('front')} 已离站，S 线余量保留至 ${absClock(f.departedAt + 15)}（15 秒）；等待不计入占用。`;
    } else {
      waitReason = '等待进入 S 线；等待不计入占用。';
    }
    return {
      tone: 'wait', icon: 'wait',
      statusLabel: '站外等待 · 等待股道释放',
      tagStatus: '等待股道',
      timerBig: mmss(waitSec), timerUnit: '等待计时 · 不计占用',
      timerMeta: `等待自 ${absClock(reqT)} 起 · 入线后才计占用`,
      reason: waitReason
    };
  }

  const EVENT_META = {
    occupy:      { tone: 'occupied', icon: 'occupied' },
    hold:        { tone: 'hold',     icon: 'hold' },
    request:     { tone: 'wait',     icon: 'wait' },
    release:     { tone: 'run',      icon: 'release' },
    buffer_end:  { tone: 'buffer',   icon: 'buffer' },
    enter:       { tone: 'occupied', icon: 'enter' },
    coexist:     { tone: 'info',     icon: 'coexist' }
  };
  function eventText(ev) {
    const L = ev.key ? trainDisplayLabel(ev.key) : '';
    switch (ev.kind) {
      case 'occupy': return `占用 · ${L} 进入 S 线`;
      case 'hold': return `${ev.source === '脚本' ? '扣车（示例脚本）' : '扣车（手动）'} · ${L}`;
      case 'request': return `申请 · ${L} 请求进入 S 线（等待股道）`;
      case 'release': return `放行 · ${L} 离站（实际离站 ${absClock(ev.t)}）`;
      case 'buffer_end': return `释放余量结束 · 15 秒 · ${L} 不再保留 S 线`;
      case 'enter': return `进入 S 线 · ${L}（余量已结束）`;
      case 'coexist': return '跨日并存 · 昨日/今日 GF1上01 分列';
      default: return '';
    }
  }
  function visibleEventsLatest3() {
    return scene.events
      .filter((ev) => ev.t <= scene.t)
      .sort((a, b) => (b.t - a.t) || (b.seq - a.seq))
      .slice(0, 3);
  }

  /* ========================================================= stage layout */
  function syncLayout() {
    const W = dom.stage.clientWidth;
    const H = dom.stage.clientHeight;
    if (layout.W === W && layout.H === H && layout.s > 0) return;
    const s = Math.min(W / VW, H / VH);
    layout = { W, H, s, ox: (W - VW * s) / 2, oy: (H - VH * s) / 2 };
  }
  function applyCamera() {
    const c = state.camera;
    dom.stageScene.style.transform = `translate(${c.panX.toFixed(2)}px, ${c.panY.toFixed(2)}px) scale(${c.zoom.toFixed(4)})`;
  }
  function clampCamera(cam) {
    cam.zoom = clamp(cam.zoom, 1, 2.4);
    if (cam.zoom <= 1.001) { cam.zoom = 1; cam.panX = 0; cam.panY = 0; return; }
    const mx = (cam.zoom - 1) * layout.W / 2;
    const my = (cam.zoom - 1) * layout.H / 2;
    cam.panX = clamp(cam.panX, -mx, mx);
    cam.panY = clamp(cam.panY, -my, my);
  }
  function resetCamera() {
    state.camera.zoom = 1;
    state.camera.panX = 0;
    state.camera.panY = 0;
    applyCamera();
  }

  /* ====================================================== overview render */
  function buildOverviewArrows() {
    const curves = [
      [OV.upAB, true], [OV.upBC, true],
      [{ p0: { x: 850, y: 334 }, c: { x: 675, y: 244 }, p1: { x: 500, y: 300 } }, false],
      [{ p0: { x: 500, y: 300 }, c: { x: 325, y: 254 }, p1: { x: 150, y: 334 } }, false]
    ];
    let html = '';
    for (const [cv, up] of curves) {
      for (const t of [0.28, 0.72]) {
        const u = 1 - t;
        const x = u * u * cv.p0.x + 2 * u * t * cv.c.x + t * t * cv.p1.x;
        const y = u * u * cv.p0.y + 2 * u * t * cv.c.y + t * t * cv.p1.y;
        const dx = 2 * u * (cv.c.x - cv.p0.x) + 2 * t * (cv.p1.x - cv.c.x);
        const dy = 2 * u * (cv.c.y - cv.p0.y) + 2 * t * (cv.p1.y - cv.c.y);
        const ang = Math.atan2(dy, dx) * 180 / Math.PI;
        html += `<path d="M -5 -4 L 6 0 L -5 4 Z" transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${ang.toFixed(1)})" fill="${up ? '#075E59' : '#34837C'}" opacity="${up ? '0.95' : '0.75'}"/>`;
      }
    }
    dom.overviewArrows.innerHTML = html;
  }

  function rearOverviewT() {
    if (scene.def.id === 'hold') {
      if (scene.t < 20) return 0.35 + (0.82 - 0.35) * Math.max(0, scene.t) / 20;
      return 0.82;
    }
    return 0.82;
  }
  function overviewPos(key) {
    const tr = scene[key];
    if (key === 'front') {
      if (!tr.departed) return { x: OV.B.x, y: OV.B.yLine };
      const prog = Math.min(0.72, Math.max(0, scene.t - tr.departedAt) / 45);
      return quad(OV.upBC, prog);
    }
    if (tr.enteredAt != null && scene.t >= tr.enteredAt) return { x: OV.B.x, y: OV.B.yLine };
    return quad(OV.upAB, rearOverviewT());
  }

  function overviewGlyph(cx, cy, coupled, tone, selected) {
    const w = coupled ? 40 : 24;
    const stroke = selected ? '#2D7FF9' : '#14242B';
    const sw = selected ? 1.8 : 1.5;
    return `<g transform="translate(${cx} ${cy})">` +
      `<rect x="${-w / 2}" y="-5.5" width="${w}" height="11" rx="3.2" fill="#F8FBF9" stroke="${stroke}" stroke-width="${sw}"/>` +
      (coupled ? '<path d="M 0 -4.5 V 4.5" stroke="#14242B" stroke-width="1.1"/>' : '') +
      `<path d="M ${w / 2 - 2} -4.4 L ${w / 2 + 5} 0 L ${w / 2 - 2} 4.4 Z" fill="${tone}" stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round"/>` +
      '</g>';
  }

  function renderOverviewDyn() {
    let out = '';
    for (const key of ['front', 'rear']) {
      const tr = scene[key];
      const p = overviewPos(key);
      const st = trainStatus(key);
      const sel = state.selection && state.selection.type === 'train' && state.selection.key === key;
      const tone = TONE_LIGHT[st.tone] || '#0B7F78';
      if (sel) out += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="22" fill="none" stroke="#2D7FF9" stroke-width="2" stroke-dasharray="4 3" opacity="0.95"/>`;
      out += overviewGlyph(p.x, p.y, tr.vehicleIds.length > 1, tone, sel);
    }
    dom.overviewDyn.innerHTML = out;
  }

  /* ======================================================= station render */
  function trainGlyphStation(cx, cy, coupled, tone, selected) {
    const stroke = selected ? '#7FB6FF' : '#071116';
    const sw = selected ? 2.1 : 1.5;
    const h = 18;
    const win = (x) => `<rect x="${x}" y="-2.7" width="10" height="5.4" rx="1.3" fill="#0B161C" opacity="0.55"/>`;
    if (!coupled) {
      return `<g transform="translate(${cx} ${cy})">` +
        `<rect x="-42" y="${-h / 2}" width="84" height="${h}" rx="4" fill="#DCE8E5" stroke="${stroke}" stroke-width="${sw}"/>` +
        `<path d="M 42 -7 L 52 0 L 42 7 Z" fill="${tone}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>` +
        win(-31) + win(-15) + win(1) + win(17) +
        '</g>';
    }
    return `<g transform="translate(${cx} ${cy})">` +
      `<rect x="-73" y="${-h / 2}" width="70" height="${h}" rx="4" fill="#DCE8E5" stroke="${stroke}" stroke-width="${sw}"/>` +
      `<rect x="-1" y="${-h / 2}" width="70" height="${h}" rx="4" fill="#DCE8E5" stroke="${stroke}" stroke-width="${sw}"/>` +
      `<path d="M 2 0 H -3" stroke="#071116" stroke-width="2.4"/>` +
      `<path d="M 69 -7 L 79 0 L 69 7 Z" fill="${tone}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>` +
      win(-63) + win(-48) + win(-33) + win(-18) + win(9) + win(24) + win(39) + win(54) +
      '</g>';
  }

  function trackHighlightSvg(id) {
    let r;
    if (id === 'U') r = '<rect x="54" y="72" width="892" height="36" rx="9"/>';
    else if (id === 'S') r = '<rect x="242" y="264" width="516" height="36" rx="9"/>';
    else r = '<rect x="54" y="456" width="892" height="36" rx="9"/>';
    return `<g fill="rgba(45,127,249,0.09)" stroke="#7FB6FF" stroke-width="1.6" stroke-dasharray="6 4">${r}</g>`;
  }

  function renderStationDyn() {
    const t = scene.t;
    const res = sidingState();
    let out = '';

    if (state.selection && state.selection.type === 'track') out += trackHighlightSvg(state.selection.id);

    if (res.kind === 'occupied') {
      const held = isHeldActive(scene[res.key]);
      out += `<rect x="288" y="265" width="424" height="34" rx="7" fill="rgba(196,73,59,0.05)" stroke="${held ? '#E0A63A' : '#D25A4A'}" stroke-width="1.4" stroke-dasharray="6 4"/>`;
      out += `<line x1="304" y1="282" x2="696" y2="282" stroke="url(#${held ? 'hatchAmber' : 'hatch'})" stroke-width="16"/>`;
    } else if (res.kind === 'buffer') {
      out += `<line x1="304" y1="282" x2="696" y2="282" stroke="#D25A4A" stroke-width="9" stroke-dasharray="10 8" opacity="0.62"/>`;
    }

    const selKey = state.selection && state.selection.type === 'train' ? state.selection.key : null;
    for (const key of ['front', 'rear']) {
      const tr = scene[key];
      let cx = null;
      let cy = null;
      if (isOnSiding(tr)) { cx = 644; cy = 282; }
      else if (tr.departed) { cx = 884; cy = 90; }
      else if (key === 'rear') { cx = 140; cy = 90; }
      if (cx == null) continue;
      const st = trainStatus(key);
      const tone = TONE_DARK[st.tone] || '#3FC7B8';
      out += trainGlyphStation(cx, cy, tr.vehicleIds.length > 1, tone, selKey === key);
    }
    dom.stationDyn.innerHTML = out;
  }

  /* ======================================================= stage overlays */
  function trainTagHtml(key, place) {
    const tr = scene[key];
    const st = trainStatus(key);
    const selected = state.selection && state.selection.type === 'train' && state.selection.key === key;
    const pulse = state.pulseKey === 'tag-' + key;
    const main = (isYesterday(tr) ? '昨日 ' : '') + tr.code;
    const badge = tr.vehicleIds.length > 1 ? '<span class="tt-badge">重联</span>' : '';
    const sub = `${mmddOf(tr)} · ${st.tagStatus}`;
    const style = `left:${place.left.toFixed(1)}px;top:${place.top.toFixed(1)}px;${place.transform ? 'transform:' + place.transform + ';' : ''}`;
    return `<button type="button" class="train-tag${selected ? ' is-selected' : ''}${pulse ? ' pulse' : ''}" data-train="${key}" data-tone="${st.tone}" data-focus-key="tag-${key}" aria-pressed="${selected}" aria-label="${esc(trainDisplayLabel(key) + '，' + st.statusLabel + '，点击选择')}" style="${style}">` +
      `<span class="tt-ico" aria-hidden="true">${ICONS[st.icon] || ICONS.info}</span>` +
      `<span class="tt-txt"><span class="tt-code">${esc(main)}${badge}</span><span class="tt-sub">${esc(sub)}</span></span>` +
      '</button>';
  }

  function overviewTagPlace(key) {
    const tr = scene[key];
    const TAG_W = 128;
    if (key === 'front') {
      if (!tr.departed) return { left: px(500), top: py(296) - 8, transform: 'translate(-50%, -100%)' };
      const p = overviewPos(key);
      return { left: px(p.x), top: py(p.y) - 12, transform: 'translate(-50%, -100%)' };
    }
    if (tr.enteredAt != null && scene.t >= tr.enteredAt) {
      return { left: px(500), top: py(296) - 8, transform: 'translate(-50%, -100%)' };
    }
    if (tr.departed) return { left: px(500), top: py(296) - 8, transform: 'translate(-50%, -100%)' };
    const p = overviewPos(key);
    const sx = px(p.x);
    const sy = py(p.y);
    const bleft = px(500) - 54;
    const right = Math.min(sx - 12, bleft - 10);
    if (right - TAG_W >= 6) {
      return { left: right, top: sy + 10, transform: 'translate(-100%, 0)' };
    }
    return { left: 6, top: sy + 10, transform: 'none' };
  }

  function buildOverviewOverlay() {
    const parts = [];
    parts.push(`<span class="map-ghost" style="left:${px(80).toFixed(1)}px;top:${py(128).toFixed(1)}px">佛山方向</span>`);
    parts.push(`<span class="map-ghost right" style="left:${px(930).toFixed(1)}px;top:${py(118).toFixed(1)}px">广州方向</span>`);
    parts.push(`<span class="station-static no-dot" style="left:${px(150).toFixed(1)}px;top:${(py(330) - 12).toFixed(1)}px"><span class="st-name">A站</span></span>`);
    parts.push(`<span class="station-static no-dot" style="left:${px(850).toFixed(1)}px;top:${(py(330) - 12).toFixed(1)}px"><span class="st-name">C站</span></span>`);

    const res = sidingState();
    const scls = res.kind === 'free' ? 'off' : 's';
    const selected = state.selection && state.selection.type === 'track';
    const pulse = state.pulseKey === 'station-B';
    parts.push(
      `<button type="button" class="station-btn${selected ? ' is-selected' : ''}${pulse ? ' pulse' : ''}" data-station-b data-focus-key="station-B" aria-label="进入 B 站站场放大${res.kind === 'free' ? '' : '，S 线占用中'}" style="left:${px(500).toFixed(1)}px;top:${(py(296) + 10).toFixed(1)}px;transform:translate(-50%, 0)">` +
      `<span class="sb-track" aria-hidden="true"><i></i><i class="${scls}"></i><i></i></span>` +
      `<span class="sb-txt"><strong>B站</strong><small>进入站场</small></span>` +
      `<span class="sb-arrow" aria-hidden="true">›</span></button>`
    );

    const ab = sectionABState();
    const bc = sectionBCState();
    parts.push(`<span class="section-pill" data-state="${ab.key}" style="left:${px(260).toFixed(1)}px;top:${py(486).toFixed(1)}px">区间 A—B · 上行 <span class="st">· ${esc(ab.label)}</span></span>`);
    parts.push(`<span class="section-pill" data-state="${bc.key}" style="left:${px(740).toFixed(1)}px;top:${py(486).toFixed(1)}px">区间 B—C · 上行 <span class="st">· ${esc(bc.label)}</span></span>`);

    parts.push(trainTagHtml('front', overviewTagPlace('front')));
    parts.push(trainTagHtml('rear', overviewTagPlace('rear')));
    dom.stageOverlay.innerHTML = parts.join('');
  }

  function stationTagPlaces() {
    const places = {};
    let slot = 0;
    for (const key of ['front', 'rear']) {
      const tr = scene[key];
      if (isOnSiding(tr)) {
        places[key] = { left: px(650), top: py(282) - 4, transform: 'translate(-50%, -100%)' };
      } else if (tr.departed) {
        places[key] = { left: layout.W - 8, top: py(90) + 10 + slot * 46, transform: 'translate(-100%, 0)' };
        slot += 1;
      } else if (key === 'rear') {
        places[key] = { left: 8, top: py(90) + 10, transform: 'none' };
      } else {
        places[key] = { left: layout.W - 8, top: py(90) + 10, transform: 'translate(-100%, 0)' };
      }
    }
    return places;
  }

  function trackAria(id) {
    if (id === 'S') {
      const res = sidingState();
      if (res.kind === 'occupied') {
        const held = isHeldActive(scene[res.key]) ? '扣车中' : '占用中';
        return `选择股道：共用待避线 S，双向共用（示意），${trainDisplayLabel(res.key)} ${held}`;
      }
      if (res.kind === 'buffer') return '选择股道：共用待避线 S，释放余量中（示意）';
      return '选择股道：共用待避线 S，当前未被占用（示意）';
    }
    return `选择股道：${TRACKS[id].name}，实时占用未接入，仅示意`;
  }

  function buildStationOverlay() {
    const W = layout.W;
    const parts = [];

    for (const [x, y] of SIGNALS) {
      parts.push(`<span class="sig-q" style="left:${px(x).toFixed(1)}px;top:${py(y).toFixed(1)}px" title="信号状态未知 · 未接入">?</span>`);
    }

    parts.push(`<span class="lane-label" style="left:${px(318).toFixed(1)}px;top:${(py(90) - 4).toFixed(1)}px;transform:translate(0, -100%)">U 上行正线 <em>往 C →</em></span>`);
    parts.push(`<span class="lane-label lane-label-s" style="left:${px(290).toFixed(1)}px;top:${(py(282) - 4).toFixed(1)}px;transform:translate(0, -100%)">S 共用待避线 <em>双向</em></span>`);
    parts.push(`<span class="lane-label" style="left:${px(318).toFixed(1)}px;top:${(py(474) + 6).toFixed(1)}px">D 下行正线 <em>往 A</em></span>`);

    parts.push(`<span class="platform-label" style="left:${px(312).toFixed(1)}px;top:${py(186).toFixed(1)}px">P1 站台 <em>示意</em></span>`);
    parts.push(`<span class="platform-label" style="left:${px(312).toFixed(1)}px;top:${py(378).toFixed(1)}px">P2 站台 <em>示意</em></span>`);

    for (const id of ['U', 'S', 'D']) {
      const trk = TRACKS[id];
      const selected = state.selection && state.selection.type === 'track' && state.selection.id === id;
      const pulse = state.pulseKey === 'hot-' + id;
      const left = px(trk.x1);
      const top = py(trk.y) - 20;
      const width = Math.max(44, (trk.x2 - trk.x1) * layout.s);
      parts.push(
        `<button type="button" class="track-hot${pulse ? ' pulse' : ''}" data-track="${id}" data-focus-key="hot-${id}" aria-pressed="${selected}" aria-label="${esc(trackAria(id))}" style="left:${left.toFixed(1)}px;top:${top.toFixed(1)}px;width:${width.toFixed(1)}px;height:40px"><span class="sr-only">${esc(trackAria(id))}</span></button>`
      );
    }

    const places = stationTagPlaces();
    parts.push(trainTagHtml('front', places.front));
    parts.push(trainTagHtml('rear', places.rear));

    const res = sidingState();
    if (res.kind === 'buffer') {
      parts.push(`<span class="buffer-chip" style="left:${px(650).toFixed(1)}px;top:${(py(282) + 14).toFixed(1)}px">释放余量 ${mmss(res.until - scene.t)}</span>`);
    }
    dom.stageOverlay.innerHTML = parts.join('');
  }

  function buildStageHeadFoot() {
    if (state.view === 'overview') {
      dom.stageHead.innerHTML =
        '<div class="chips"><span class="s-chip s-chip-title">线路总览 · 广佛示意</span><span class="s-chip s-chip-opt">A站—B站—C站</span></div>' +
        '<div class="chips"><span class="s-chip s-chip-opt">浅底城市示意</span><span class="s-chip">点 B 站进入站场</span></div>';
      dom.stageFoot.innerHTML =
        '<span class="foot-chip">广佛示意 · 非实测地图</span>' +
        '<span class="foot-chip foot-mid">双指缩放 · 单指平移</span>' +
        '<span class="foot-chip">点选列车或 B 站</span>';
      return;
    }

    dom.stageHead.innerHTML =
      '<div class="chips"><span class="s-chip s-chip-title">B站 · 单站放大</span><span class="s-chip s-chip-warn">示意配线 · 非实测</span></div>' +
      '<div class="chips"><span class="s-chip s-chip-unk">信号 ? 未知 · 进路未锁闭</span></div>';

    const ab = sectionABState();
    const bc = sectionBCState();
    const dotCls = (k) => k === 'occupied' ? 'occ' : k === 'waiting' ? 'wait' : '';
    const compact = layout.W < 420;
    const abTxt = compact ? `A—B · ${ab.label}` : `← A · 区间 A—B · ${ab.label}`;
    const bcTxt = compact ? `B—C · ${bc.label}` : `区间 B—C · ${bc.label} → C`;
    dom.stageFoot.innerHTML =
      `<span class="foot-chip"><span class="dot ${dotCls(ab.key)}"></span>${esc(abTxt)}</span>` +
      '<span class="foot-chip foot-mid">双指缩放 · 单指平移</span>' +
      `<span class="foot-chip"><span class="dot ${dotCls(bc.key)}"></span>${esc(bcTxt)}</span>`;
  }

  function renderStage() {
    syncLayout();
    const W = layout.W;
    dom.stage.dataset.view = state.view;
    dom.stage.dataset.size = W < 420 ? 'xs' : W < 560 ? 'sm' : 'lg';
    const isOv = state.view === 'overview';
    dom.overviewLayer.style.display = isOv ? '' : 'none';
    dom.stationLayer.style.display = isOv ? 'none' : '';
    if (isOv) {
      renderOverviewDyn();
      buildOverviewOverlay();
    } else {
      renderStationDyn();
      buildStationOverlay();
    }
    buildStageHeadFoot();
    clampCamera(state.camera);
    applyCamera();
  }

  /* ============================================================== events */
  function renderEvents() {
    const latest = visibleEventsLatest3();
    const total = latest.length;
    const expanded = !isDesktop() && state.eventsExpanded && total > 1;
    const limit = isDesktop() ? 3 : (expanded ? 3 : 1);
    const rows = latest.slice(0, limit);
    dom.eventList.innerHTML = rows.map((ev) => {
      const meta = EVENT_META[ev.kind] || { tone: 'info', icon: 'info' };
      const full = eventText(ev);
      const related = state.selection && state.selection.type === 'train' && ev.key && ev.key === state.selection.key;
      return `<button type="button" class="event-row${related ? ' is-related' : ''}" data-event-id="${ev.id}" data-tone="${meta.tone}" data-focus-key="event-${ev.id}" title="${esc(full)}">` +
        `<span class="ev-time">${absClock(ev.t)}</span>` +
        `<span class="ev-ico" aria-hidden="true">${ICONS[meta.icon] || ICONS.info}</span>` +
        `<span class="ev-text">${esc(full)}</span></button>`;
    }).join('');

    const canExpand = !isDesktop() && total > 1;
    dom.eventToggle.hidden = !canExpand;
    dom.eventToggle.disabled = !canExpand;
    dom.eventToggle.setAttribute('aria-expanded', String(expanded));
    dom.eventToggle.setAttribute('aria-label', expanded ? '收起事件栏' : `展开事件栏：查看最近 ${total} 条事件`);
    dom.eventToggle.innerHTML = `${expanded ? ICONS.chevronDown : ICONS.chevronUp}<span class="ev-count">${total}</span>`;
  }

  /* =========================================================== inspector */
  function selectionSig() {
    if (!state.selection) return 'none';
    return state.selection.type === 'train' ? 'train:' + state.selection.key : 'track:' + state.selection.id;
  }

  function actionBtnHtml(a) {
    const cls = a.cls || 'btn-secondary';
    const fk = `act-${a.act}${a.key ? '-' + a.key : ''}${a.act === 'select-track' ? '' : ''}`;
    return `<button type="button" class="btn ${cls}" data-act="${a.act}"${a.key ? ` data-key="${a.key}"` : ''}${a.track ? ` data-track="${a.track}"` : ''} data-focus-key="${fk}" aria-label="${esc(a.aria || a.label)}">${esc(a.label)}</button>`;
  }
  function basisStripHtml() {
    return '<div class="basis-note in-actions"><b class="b-plan">计划</b> 时刻表 / 越行 1 对（仅计划） · <b class="b-actual">实际</b> 占用与计时 · <b class="b-pred">预测</b> 15 秒余量（规则外推）</div>';
  }
  function actionsHtml(acts, note) {
    let html = basisStripHtml() + acts.map(actionBtnHtml).join('');
    if (note) html += `<div class="action-note">${esc(note)}</div>`;
    return html;
  }

  function trackSwitchHtml() {
    const selId = state.selection && state.selection.type === 'track' ? state.selection.id : null;
    return '<div class="track-switch" role="group" aria-label="选择 B 站股道">' + ['U', 'S', 'D'].map((id) => {
      const t = TRACKS[id];
      return `<button type="button" class="track-btn" data-act="select-track" data-track="${id}" data-focus-key="insp-track-${id}" aria-pressed="${selId === id}"><b>${id}</b><span>${t.label}</span></button>`;
    }).join('') + '</div>';
  }

  function inspectorHeaderHtml(eyebrow, title) {
    return `<button type="button" class="insp-icon-btn" id="resizeBtn" data-focus-key="act-resize" aria-label="调整检查器宽度：拖动或按左右方向键" title="拖动或按 ←/→ 调整检查器宽度">${ICONS.resize}</button>` +
      `<div class="insp-title-wrap"><div class="insp-eyebrow">${esc(eyebrow)}</div><div class="insp-title">${esc(title)}</div></div>` +
      `<button type="button" class="insp-icon-btn" id="collapseBtn" data-act="collapse" data-focus-key="act-collapse" aria-label="收起检查器" title="收起检查器">${ICONS.collapse}</button>`;
  }

  function trainActions(key) {
    const tr = scene[key];
    const acts = [];
    let note = '';
    if (isOnSiding(tr) && tr.held) {
      acts.push({ act: 'release', key, label: '放行', cls: 'btn-primary', aria: `放行 ${trainDisplayLabel(key)}` });
    } else if (isOnSiding(tr) && !tr.held) {
      acts.push({ act: 'hold', key, label: '扣车', cls: 'btn-hold', aria: `扣车 ${trainDisplayLabel(key)}` });
    }
    if (!isOnSiding(tr) && !tr.departed) {
      if (scene.def.id === 'overnight' && key === 'rear' && scene.front.enteredAt != null && !scene.front.departed && scene.front.held) {
        acts.push({ act: 'goto-train', key: 'front', label: '选择昨日 GF1上01', cls: 'btn-secondary', aria: '选择昨日 GF1上01（2026-12-19）' });
        note = '按始发日隔离：今日 2026-12-20 不是昨日车的放行目标。';
      }
    }
    acts.push({ act: 'locate', label: '定位', cls: 'btn-secondary', aria: '定位当前选择' });
    acts.push({ act: 'toggle-view', label: state.view === 'overview' ? '切到站场' : '切到总览', cls: 'btn-secondary' });
    return { acts, note };
  }

  function renderTrainInspector(key) {
    const tr = scene[key];
    const st = trainStatus(key);
    const yest = isYesterday(tr);
    const dateClass = yest ? 'is-yesterday' : 'is-today';
    const veh = tr.vehicleIds.map((v) => `<span class="tag mono">${esc(v)}</span>`).join('');
    const body =
      '<div class="kv">' +
        `<span class="k">始发日</span><span class="v"><span class="tag ${dateClass}">${esc(dateWord(tr))} · ${esc(tr.depDate)}</span><span class="tag mono">${esc(tr.code)}</span><span class="tag">上行 → C</span></span>` +
        `<span class="k">实车号</span><span class="v">${veh}<span>${esc(formationLong(tr))}</span></span>` +
      '</div>' +
      `<div class="insp-sec" style="margin-top:6px" data-tone="${st.tone}">` +
        `<div class="state-line" data-tone="${st.tone}"><span class="st-icon" aria-hidden="true">${ICONS[st.icon] || ICONS.info}</span><span>${esc(st.statusLabel)}</span></div>` +
      '</div>' +
      `<div class="insp-sec" data-tone="${st.tone}">` +
        '<div class="insp-label">占用 / 等待计时</div>' +
        `<div class="timer-row"><span class="timer-big">${esc(st.timerBig)}</span><span class="timer-unit">${esc(st.timerUnit)}</span></div>` +
        `<div class="timer-meta">${esc(st.timerMeta)}</div>` +
      '</div>' +
      `<div class="insp-sec" data-tone="${st.tone}">` +
        '<div class="insp-label">为什么不能走 / 下一步</div>' +
        `<div class="reason-box" data-tone="${st.tone}">${esc(st.reason)}</div>` +
      '</div>';

    const actInfo = trainActions(key);
    return {
      eyebrow: 'ATS 检查器 · 已选列车',
      title: `${dateWord(tr)} ${tr.code}`,
      body,
      actions: actionsHtml(actInfo.acts, actInfo.note)
    };
  }

  function renderTrackInspector(id) {
    const trk = TRACKS[id];
    let statusLabel, tone, iconName, reason, timerBig, timerUnit, timerMeta;
    const acts = [];

    if (id === 'S') {
      const res = sidingState();
      const waitNote = isWaitingRear() ? ` ${trainDisplayLabel('rear')} 在入口外等待，等待计时不计入占用。` : '';
      if (res.kind === 'occupied') {
        const tr = scene[res.key];
        const held = isHeldActive(tr);
        statusLabel = held ? `占用中 · ${trainDisplayLabel(res.key)}（扣车）` : `占用中 · ${trainDisplayLabel(res.key)}`;
        tone = held ? 'hold' : 'occupied';
        iconName = held ? 'hold' : 'occupied';
        reason = held
          ? `S 线被 ${trainDisplayLabel(res.key)} 占用且处于人工扣车（自 ${absClock(tr.heldSince)}）；须待放行离站并满 15 秒余量。${waitNote}`
          : `S 线被 ${trainDisplayLabel(res.key)} 占用；占用自实际入线 ${absClock(res.since)} 起算，离站后保留 15 秒余量。${waitNote}`;
        timerBig = mmss(scene.t - res.since);
        timerUnit = '占用计时';
        timerMeta = `自实际入线 ${absClock(res.since)} 起算 · 15 秒余量在离站后另计（起算依据实际离站）`;
        acts.push({ act: 'goto-train', key: res.key, label: '查看占用车', cls: 'btn-secondary' });
      } else if (res.kind === 'buffer') {
        const tr = scene[res.key];
        statusLabel = `释放余量 · ${trainDisplayLabel(res.key)}`;
        tone = 'buffer'; iconName = 'buffer';
        reason = `前车 ${trainDisplayLabel(res.key)} 已于 ${absClock(tr.departedAt)} 实际离站；S 线保留 15 秒释放余量至 ${absClock(res.until)}（规则外推），余量结束前后车不得进入。${waitNote}`;
        timerBig = mmss(res.until - scene.t);
        timerUnit = '释放余量';
        timerMeta = `实际离站 ${absClock(tr.departedAt)} · 15 秒规则至 ${absClock(res.until)} · 余量计时为规则外推`;
        acts.push({ act: 'goto-train', key: res.key, label: '选择前车', cls: 'btn-secondary' });
      } else {
        statusLabel = '未被占用（示意）';
        tone = 'info'; iconName = 'info';
        reason = 'S 线当前未被占用（示意）。本次为脚本演示：等待列车须确认释放余量结束后才进入，不作联锁判断。';
        timerBig = '—'; timerUnit = '当前无占用';
        timerMeta = 'S 线占用从实际入线起算；当前脚本无占用对象。';
      }
    } else {
      statusLabel = '未接入实时占用';
      tone = 'unknown'; iconName = 'unknown';
      reason = '本次预览仅演示 S 共用待避线的占用、扣放与 15 秒余量；U/D 正线实时占用与区间联锁未接入，不作“空闲 / 可通行”判断。';
      timerBig = '—'; timerUnit = '仅示意';
      timerMeta = '正线仅用于呈现上下行方向、站台相邻关系与区间端名。';
    }

    acts.push({ act: 'locate', label: '定位', cls: 'btn-secondary', aria: '定位当前股道' });
    acts.push({ act: 'toggle-view', label: state.view === 'overview' ? '切到站场' : '切到总览', cls: 'btn-secondary' });

    const wiring = id === 'S' ? 'B站 · 双向共用待避线' : id === 'U' ? 'B站 · 上行正线' : 'B站 · 下行正线';
    const body =
      '<div class="kv">' +
        `<span class="k">配线</span><span class="v"><span>${esc(wiring)}</span>${id === 'S' ? '<span class="tag is-warn">示意配线</span>' : ''}</span>` +
        `<span class="k">方向</span><span class="v">${esc(trk.desc)}</span>` +
        `<span class="k">信号</span><span class="v"><span class="tag">未知 · 未接入</span></span>` +
        '<span class="k">进路</span><span class="v">未锁闭 · 仅示意路径</span>' +
      '</div>' +
      `<div class="insp-sec" style="margin-top:8px" data-tone="${tone}">` +
        '<div class="insp-label">当前状态</div>' +
        `<div class="state-line" data-tone="${tone}"><span class="st-icon" aria-hidden="true">${ICONS[iconName]}</span><span>${esc(statusLabel)}</span></div>` +
      '</div>' +
      `<div class="insp-sec" data-tone="${tone}">` +
        '<div class="insp-label">占用 / 释放余量计时</div>' +
        `<div class="timer-row"><span class="timer-big">${esc(timerBig)}</span><span class="timer-unit">${esc(timerUnit)}</span></div>` +
        `<div class="timer-meta">${esc(timerMeta)}</div>` +
      '</div>' +
      `<div class="insp-sec" data-tone="${tone}">` +
        '<div class="insp-label">为什么不能走 / 下一步</div>' +
        `<div class="reason-box" data-tone="${tone}">${esc(reason)}</div>` +
      '</div>' +
      '<div class="insp-sec"><div class="insp-label">切换股道</div>' + trackSwitchHtml() + '</div>';

    return {
      eyebrow: 'ATS 检查器 · 已选股道',
      title: trk.name,
      body,
      actions: actionsHtml(acts, '')
    };
  }

  function renderNoneInspector() {
    const body =
      '<div class="mini-note">点选舞台上的列车标签、股道或底部事件；左侧「定位」会回到当前选择。底部事件可逐条定位。</div>' +
      '<div class="insp-sec" style="margin-top:8px"><div class="insp-label">B站股道</div>' + trackSwitchHtml() + '</div>' +
      '<div class="insp-sec" data-tone="info"><div class="insp-label">口径</div>' +
        '<div class="reason-box" data-tone="info">信号状态未知 · 未接入；进路未锁闭 · 仅示意。B站配线、站台、道岔为示意，不是实测广佛设施；本预览不输出“已越行/已超越”结论。</div></div>';
    return {
      eyebrow: 'ATS 检查器 · B站场',
      title: '未选择对象',
      body,
      actions: actionsHtml([], '')
    };
  }

  function renderInspector() {
    let data;
    if (!state.selection) data = renderNoneInspector();
    else if (state.selection.type === 'train') data = renderTrainInspector(state.selection.key);
    else data = renderTrackInspector(state.selection.id);

    dom.inspHeader.innerHTML = inspectorHeaderHtml(data.eyebrow, data.title);
    dom.inspBody.innerHTML = data.body;
    dom.inspActions.innerHTML = data.actions;
  }

  /* =========================================================== top / chrome */
  function updateSceneOptionLabels() {
    const compact = currentMode === 'compact';
    [...dom.sceneSelect.options].forEach((opt, i) => {
      const def = SCENE_DEFS[i];
      if (def) opt.textContent = compact ? def.optionShort : def.option;
    });
  }

  function updateTopbar() {
    const def = scene.def;
    dom.clockDate.textContent = mmdd(def.simDate);
    const clock = fmtClock(def.startSec + scene.t);
    dom.clockTime.textContent = clock;
    dom.clockTime.setAttribute('datetime', `${def.simDate}T${clock}`);
    dom.btnPlay.dataset.playing = state.playing ? 'true' : 'false';
    dom.btnPlay.setAttribute('aria-pressed', String(state.playing));
    dom.btnPlay.setAttribute('aria-label', state.playing ? '暂停演示' : '播放演示');
    dom.btnPlay.title = state.playing ? '暂停演示' : '播放演示';
    dom.playIcon.innerHTML = state.playing ? ICONS.pause : ICONS.play;
    dom.sceneSelect.value = state.sceneId;
  }

  function updateInspectorSize() {
    const m = MODES[currentMode];
    let w;
    if (state.inspectorOpen) {
      state.inspectorWidth = clamp(state.inspectorWidth || m.open, m.min, m.max);
      w = state.inspectorWidth;
    } else {
      w = m.collapsed;
    }
    dom.workspace.style.setProperty('--insp-w', `${Math.round(w)}px`);
    dom.inspector.dataset.open = state.inspectorOpen ? 'true' : 'false';
    dom.inspDock.setAttribute('aria-expanded', 'false');
  }

  function updateChrome() {
    dom.workspace.dataset.view = state.view;
    const evCount = visibleEventsLatest3().length;
    const eventsOpen = !isDesktop() && state.eventsExpanded && evCount > 1;
    dom.stageCol.classList.toggle('events-open', eventsOpen);
    if (eventsOpen) dom.stageCol.style.setProperty('--event-rows', String(evCount));
    else dom.stageCol.style.removeProperty('--event-rows');
    const ovBtn = dom.rail.querySelector('[data-tool="overview"]');
    const stBtn = dom.rail.querySelector('[data-tool="station"]');
    const lgBtn = dom.rail.querySelector('[data-tool="legend"]');
    ovBtn.classList.toggle('is-active', state.view === 'overview');
    stBtn.classList.toggle('is-active', state.view === 'station');
    lgBtn.setAttribute('aria-pressed', String(state.legendOpen));
    updateInspectorSize();
  }

  function captureFocusKey() {
    const a = document.activeElement;
    return a && a.dataset && a.dataset.focusKey ? a.dataset.focusKey : null;
  }
  function restoreFocusKey(key) {
    if (!key) return;
    const el = dom.app.querySelector(`[data-focus-key="${key}"]`);
    if (el && el.getClientRects().length > 0) {
      try { el.focus({ preventScroll: true }); } catch (_) { el.focus(); }
    }
  }

  function refreshUI() {
    const focusKey = captureFocusKey();
    const sig = selectionSig();
    const sameSel = sig === lastSelSig;
    lastSelSig = sig;
    const oldScroll = sameSel ? dom.inspBody.scrollTop : 0;

    updateChrome();
    syncLayout();
    updateTopbar();
    renderStage();
    renderEvents();
    renderInspector();

    if (sameSel) dom.inspBody.scrollTop = oldScroll;
    else dom.inspBody.scrollTop = 0;
    restoreFocusKey(focusKey);
  }

  function toast(msg, ms) {
    if (!msg) return;
    dom.toast.textContent = msg;
    dom.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => dom.toast.classList.remove('show'), ms || 2300);
  }

  function schedulePulseClear() {
    clearTimeout(pulseTimer);
    pulseTimer = setTimeout(() => {
      state.pulseKey = null;
      dom.app.querySelectorAll('.pulse').forEach((el) => el.classList.remove('pulse'));
    }, 900);
  }

  /* ============================================================ interaction */
  function selectTrain(key, opts) {
    opts = opts || {};
    if (!scene[key]) return;
    state.selection = { type: 'train', key };
    if (opts.locate) {
      locateSelected({ toast: opts.toast || `已定位：${trainDisplayLabel(key)}` });
      return;
    }
    state.pulseKey = 'tag-' + key;
    refreshUI();
    schedulePulseClear();
    if (opts.toast) toast(opts.toast);
  }

  function selectTrack(id) {
    if (!TRACKS[id]) return;
    state.selection = { type: 'track', id };
    if (state.view !== 'station') {
      state.view = 'station';
      resetCamera();
    }
    state.pulseKey = 'hot-' + id;
    refreshUI();
    schedulePulseClear();
    toast(`已选股道：${TRACKS[id].name}（示意）`, 1700);
  }

  function setView(view, opts) {
    opts = opts || {};
    if (state.view === view) {
      if (!opts.silent) toast(view === 'overview' ? '已在线路总览' : '已在 B 站站场放大', 1500);
      return;
    }
    state.view = view;
    state.pulseKey = null;
    resetCamera();
    refreshUI();
    if (!opts.silent) {
      toast(view === 'station' ? '已切到站场放大 · 保留当前选择与始发日' : '已切到线路总览 · 保留当前选择与始发日', 2000);
    }
  }

  function selectionBasePoint(sel) {
    if (sel.type === 'train') {
      if (state.view === 'overview') {
        const p = overviewPos(sel.key);
        return { x: px(p.x), y: py(p.y) };
      }
      const tr = scene[sel.key];
      if (isOnSiding(tr)) return { x: px(644), y: py(282) };
      if (tr.departed) return { x: px(884), y: py(90) };
      return { x: px(140), y: py(90) };
    }
    const trk = TRACKS[sel.id];
    if (state.view === 'overview') return { x: px(500), y: py(296) };
    return { x: px((trk.x1 + trk.x2) / 2), y: py(trk.y) };
  }

  function centerCameraAt(base) {
    const z = state.camera.zoom;
    if (z <= 1.001) { state.camera.panX = 0; state.camera.panY = 0; return; }
    const cx = layout.W / 2;
    const cy = layout.H / 2;
    state.camera.panX = -(base.x - cx) * z;
    state.camera.panY = -(base.y - cy) * z;
    clampCamera(state.camera);
    applyCamera();
  }

  function locateSelected(opts) {
    opts = opts || {};
    const sel = state.selection;
    if (!sel) { toast('请先选择列车、股道或事件', 1900); return; }

    let label;
    if (sel.type === 'train') {
      label = trainDisplayLabel(sel.key);
      const base = selectionBasePoint(sel);
      centerCameraAt(base);
      state.pulseKey = 'tag-' + sel.key;
    } else {
      label = `B站 ${TRACKS[sel.id].name}`;
      if (state.view !== 'station') {
        state.view = 'station';
        state.legendOpen = false;
        dom.legendPanel.hidden = true;
        resetCamera();
      }
      const base = selectionBasePoint(sel);
      centerCameraAt(base);
      state.pulseKey = 'hot-' + sel.id;
    }
    refreshUI();
    schedulePulseClear();
    toast(opts.toast || `已定位：${label}`, 1800);
  }

  function toggleLegend(force) {
    const next = typeof force === 'boolean' ? force : !state.legendOpen;
    if (next === state.legendOpen) return;
    state.legendOpen = next;
    dom.legendPanel.hidden = !state.legendOpen;
    const lgBtn = dom.rail.querySelector('[data-tool="legend"]');
    lgBtn.setAttribute('aria-pressed', String(state.legendOpen));
    if (state.legendOpen) {
      const close = dom.legendPanel.querySelector('#legendClose');
      if (close) close.focus({ preventScroll: true });
    } else {
      lgBtn.focus({ preventScroll: true });
    }
  }
  function closeLegend(returnFocus) {
    if (!state.legendOpen) return;
    state.legendOpen = false;
    dom.legendPanel.hidden = true;
    const lgBtn = dom.rail.querySelector('[data-tool="legend"]');
    lgBtn.setAttribute('aria-pressed', 'false');
    if (returnFocus) lgBtn.focus({ preventScroll: true });
  }

  function toggleInspector(force) {
    const next = typeof force === 'boolean' ? force : !state.inspectorOpen;
    if (next === state.inspectorOpen) return;
    state.inspectorOpen = next;
    if (next) {
      const m = MODES[currentMode];
      state.inspectorWidth = clamp(state.inspectorWidth || m.open, m.min, m.max);
    }
    refreshUI();
    if (next) {
      const target = dom.inspHeader.querySelector('#resizeBtn') || dom.inspHeader.querySelector('#collapseBtn');
      if (target) target.focus({ preventScroll: true });
    } else {
      dom.inspDock.focus({ preventScroll: true });
    }
  }

  function toggleEvents() {
    if (isDesktop()) return;
    const total = visibleEventsLatest3().length;
    if (!state.eventsExpanded && total <= 1) {
      toast('当前仅 1 条事件，暂无可展开内容', 1500);
      return;
    }
    state.eventsExpanded = !state.eventsExpanded;
    refreshUI();
    toast(state.eventsExpanded ? `已展开事件栏 · 最近 ${total} 条，可点行定位` : '已收起事件栏 · 仅显示最新 1 条', 1600);
  }

  /* ------------------------------------------------------------- timeline */
  function cleanupTimer() {
    if (playTimer) clearInterval(playTimer);
    playTimer = null;
    state.playing = false;
  }

  function playTick() {
    if (!state.playing) return;
    if (scene.t >= scene.def.duration) {
      cleanupTimer();
      refreshUI();
      toast('已到演示终点，可重置场景', 2200);
      return;
    }
    state.stepFeedback = [];
    advanceTo(scene.t + 1);
    refreshUI();
    if (state.stepFeedback.length) toast(state.stepFeedback[state.stepFeedback.length - 1], 1900);
  }

  function startPlay() {
    if (scene.t >= scene.def.duration) { toast('已到演示终点，请重置场景', 2000); return; }
    if (state.playing) return;
    state.playing = true;
    if (playTimer) clearInterval(playTimer);
    playTimer = setInterval(playTick, 1000);
    refreshUI();
    toast('播放演示 · 每秒步进 1 秒（+10s 可手动步进）', 1900);
  }
  function pausePlay() {
    if (!state.playing) return;
    cleanupTimer();
    refreshUI();
    toast('已暂停演示', 1400);
  }
  function togglePlay() {
    if (state.playing) pausePlay(); else startPlay();
  }

  function manualStep() {
    if (scene.t >= scene.def.duration) { toast('已到演示终点，可重置场景', 1900); return; }
    state.stepFeedback = [];
    advanceTo(scene.t + 10);
    refreshUI();
    if (state.stepFeedback.length) toast(state.stepFeedback[state.stepFeedback.length - 1], 2200);
  }

  function setScene(id) {
    const def = SCENE_DEFS.find((d) => d.id === id);
    if (!def) return;
    cleanupTimer();
    state.sceneId = id;
    scene = buildScene(def);
    state.selection = { type: 'train', key: 'front' };
    state.eventsExpanded = false;
    state.stepFeedback = [];
    state.pulseKey = null;
    state.legendOpen = false;
    dom.legendPanel.hidden = true;
    resetCamera();
    dom.sceneSelect.value = id;
    refreshUI();
    toast(`已切换场景：${def.name}（已暂停）`, 2200);
  }

  function resetScene() {
    cleanupTimer();
    const def = SCENE_DEFS.find((d) => d.id === state.sceneId);
    scene = buildScene(def);
    state.selection = { type: 'train', key: 'front' };
    state.eventsExpanded = false;
    state.stepFeedback = [];
    state.pulseKey = null;
    state.legendOpen = false;
    dom.legendPanel.hidden = true;
    resetCamera();
    refreshUI();
    toast(`已重置：${absClock(0)} · 回到场景起点（示意重置，不是生产撤销）`, 2400);
  }

  /* =============================================================== legend */
  function buildLegend() {
    const states = [
      ['#E27060', ICONS.occupied, '占用（朱红斜线 + 矩形）'],
      ['#E0A63A', ICONS.hold, '扣车（琥珀方框双竖条）'],
      ['#E58A54', ICONS.wait, '等待股道（不计占用）'],
      ['#3FC7B8', ICONS.run, '运行 / 已离站'],
      ['#F08A7B', ICONS.buffer, '释放余量（15 秒）'],
      ['#6FA9DF', ICONS.approach, '接近 B 站（未占用）'],
      ['#8FA2A5', ICONS.unknown, '未知 / 未接入（信号）'],
      ['#9FB0D6', ICONS.info, '信息 / 跨日并存']
    ];
    dom.legendPanel.innerHTML =
      '<div class="legend-head"><span class="legend-title">图例与口径</span>' +
      `<button id="legendClose" class="legend-close" type="button" aria-label="关闭图例" data-focus-key="legend-close">${ICONS.close}</button></div>` +
      '<div class="legend-sec"><div class="legend-label">计划 / 实际 / 预测</div>' +
        '<div class="legend-line-row"><span class="legend-line plan"></span><div><b>计划</b>：来自时刻表 / 脚本的站序与越行计划（如“计划越行 1 对”）。<b>计划越行不等于实际超越</b>。</div></div>' +
        '<div class="legend-line-row"><span class="legend-line actual"></span><div><b>实际</b>：当前已发生的占用、扣车、离站与计时，用实线 / 实心状态表示；占用从实际入线起算。</div></div>' +
        '<div class="legend-line-row"><span class="legend-line pred"></span><div><b>预测</b>：按已知规则从实际外推，如“15 秒余量至 …”。本次未接预测引擎，余量截止仅为规则外推并明示。</div></div>' +
      '</div>' +
      '<div class="legend-sec"><div class="legend-label">状态图例（颜色 + 图形 + 文字）</div><div class="legend-grid">' +
        states.map((s) => `<div class="legend-state" style="--tone:${s[0]}"><span class="st-icon">${s[1]}</span><span>${esc(s[2])}</span></div>`).join('') +
      '</div></div>' +
      '<div class="legend-sec"><div class="legend-label">规则与边界</div>' +
        '<div class="legend-rule">占用计时从实际入线起算；放行后 S 线保留 15 秒释放余量。正式系统从实际离站起算，不是放行按键时刻。</div>' +
        '<div class="legend-rule">等待（区间待行 / 站外等待 / 等待股道）单独计时，不计入占用。</div>' +
        '<div class="legend-rule">信号一律显示“未知 / 未接入”，不画成允许通行；进路标“未锁闭 / 仅示意”，不是联锁界面。</div>' +
        '<div class="legend-rule">B站配线、站台、道岔、A/B/C 站、车次、车号与时刻均为示意，不是实测广佛设施或运营数据。</div>' +
        '<div class="legend-rule">双指缩放、单指平移、松指或取消不触发选择、扣放或编辑；Esc 关闭本面板或收起已展开的事件栏。</div>' +
      '</div>';
  }

  /* ================================================================ camera */
  function setSuppress(ms) {
    suppressClickUntil = Math.max(suppressClickUntil, performance.now() + ms);
  }

  function onStagePointerDown(e) {
    if (state.legendOpen) return;
    if (e.pointerType === 'mouse' && e.button !== 0 && activePointers.size === 0) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1) {
      const interactive = !!e.target.closest('button, select, a, input, [data-interactive]');
      if (interactive) {
        gesture = { mode: 'interactive', pointerId: e.pointerId };
      } else {
        gesture = {
          mode: 'panCandidate', pointerId: e.pointerId,
          startX: e.clientX, startY: e.clientY,
          startPanX: state.camera.panX, startPanY: state.camera.panY
        };
      }
    } else if (activePointers.size === 2) {
      const ids = [...activePointers.keys()].slice(0, 2);
      const p0 = activePointers.get(ids[0]);
      const p1 = activePointers.get(ids[1]);
      const rect = dom.stage.getBoundingClientRect();
      gesture = {
        mode: 'pinch', pointers: ids, rect,
        startDist: Math.hypot(p0.x - p1.x, p0.y - p1.y) || 1,
        startMid: { x: (p0.x + p1.x) / 2 - rect.left, y: (p0.y + p1.y) / 2 - rect.top },
        startZoom: state.camera.zoom,
        startPanX: state.camera.panX, startPanY: state.camera.panY
      };
      setSuppress(700);
      for (const id of ids) { try { dom.stage.setPointerCapture(id); } catch (_) {} }
      if (e.cancelable) e.preventDefault();
    } else {
      setSuppress(700);
    }
  }

  function onWindowPointerMove(e) {
    if (!activePointers.has(e.pointerId)) return;
    const rec = activePointers.get(e.pointerId);
    rec.x = e.clientX;
    rec.y = e.clientY;

    if (gesture.mode === 'pinch') {
      const pts = gesture.pointers.map((id) => activePointers.get(id)).filter(Boolean);
      if (pts.length < 2) return;
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      const zoom = clamp(gesture.startZoom * dist / gesture.startDist, 1, 2.4);
      const rect = gesture.rect;
      const mid = {
        x: (pts[0].x + pts[1].x) / 2 - rect.left,
        y: (pts[0].y + pts[1].y) / 2 - rect.top
      };
      const cx = layout.W / 2;
      const cy = layout.H / 2;
      const baseX = (gesture.startMid.x - cx - gesture.startPanX) / gesture.startZoom;
      const baseY = (gesture.startMid.y - cy - gesture.startPanY) / gesture.startZoom;
      state.camera.zoom = zoom;
      state.camera.panX = (mid.x - cx) - baseX * zoom;
      state.camera.panY = (mid.y - cy) - baseY * zoom;
      clampCamera(state.camera);
      applyCamera();
      if (e.cancelable) e.preventDefault();
      return;
    }

    if (gesture.pointerId !== e.pointerId) return;
    if (gesture.mode === 'panCandidate' || gesture.mode === 'pan') {
      const dx = e.clientX - gesture.startX;
      const dy = e.clientY - gesture.startY;
      if (gesture.mode === 'panCandidate') {
        if (Math.hypot(dx, dy) < 7) return;
        gesture.mode = 'pan';
        setSuppress(700);
        try { dom.stage.setPointerCapture(e.pointerId); } catch (_) {}
      }
      state.camera.panX = gesture.startPanX + dx;
      state.camera.panY = gesture.startPanY + dy;
      clampCamera(state.camera);
      applyCamera();
      if (e.cancelable) e.preventDefault();
    }
  }

  function onWindowPointerEnd(e) {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.delete(e.pointerId);

    if (gesture.mode === 'pinch') {
      setSuppress(700);
      if (activePointers.size < 2) {
        gesture = activePointers.size === 1 ? { mode: 'wait' } : { mode: 'idle' };
      }
      return;
    }
    if (gesture.pointerId === e.pointerId) {
      if (gesture.mode === 'pan') setSuppress(350);
      if (activePointers.size === 0) gesture = { mode: 'idle' };
      else if (gesture.mode === 'interactive' || gesture.mode === 'panCandidate') gesture = { mode: 'wait' };
    }
    if (activePointers.size === 0) gesture = { mode: 'idle' };
  }

  function onStageClick(e) {
    if (e.target.closest && e.target.closest('.legend-panel')) return;
    if (e.detail > 0 && performance.now() < suppressClickUntil) {
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    if (state.legendOpen) {
      closeLegend(true);
      return;
    }
    const el = e.target.closest ? e.target.closest('[data-train], [data-track], [data-station-b]') : null;
    if (el) {
      if (el.dataset.train) { selectTrain(el.dataset.train); return; }
      if (el.dataset.track) { selectTrack(el.dataset.track); return; }
      if (el.hasAttribute('data-station-b')) { setView('station'); return; }
    }
    if (e.target.closest && e.target.closest('button, select, a, input')) return;
    if (state.selection) {
      state.selection = null;
      state.pulseKey = null;
      refreshUI();
      toast('已清除选择 · 点选列车、股道或事件继续', 1700);
    }
  }

  /* ============================================================== bindings */
  function bindEvents() {
    dom.btnPlay.addEventListener('click', togglePlay);
    dom.btnStep.addEventListener('click', manualStep);
    dom.btnReset.addEventListener('click', resetScene);
    dom.sceneSelect.addEventListener('change', () => setScene(dom.sceneSelect.value));

    dom.rail.addEventListener('click', (e) => {
      const btn = e.target.closest('.rail-btn');
      if (!btn) return;
      const tool = btn.dataset.tool;
      if (tool === 'overview') setView('overview');
      else if (tool === 'station') setView('station');
      else if (tool === 'locate') locateSelected();
      else if (tool === 'legend') toggleLegend();
    });

    dom.inspDock.addEventListener('click', () => toggleInspector(true));

    dom.inspector.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn || !dom.inspector.contains(btn)) return;
      const act = btn.dataset.act;
      if (act === 'collapse') { toggleInspector(false); return; }
      if (act === 'hold' || act === 'release') {
        const key = btn.dataset.key || (state.selection && state.selection.type === 'train' ? state.selection.key : null);
        if (!key || !scene[key]) return;
        if (act === 'hold') {
          if (applyHold(key, scene.t, '手动')) {
            state.pulseKey = 'tag-' + key;
            refreshUI();
            schedulePulseClear();
            toast(`已扣车：${trainDisplayLabel(key)} · 占用继续计时（人工扣车自 ${absClock(scene[key].heldSince)}）`, 2400);
          } else {
            refreshUI();
            toast('当前状态不能扣车（未在 S 线或已离站）', 2000);
          }
        } else {
          if (applyRelease(key, scene.t, '手动')) {
            state.pulseKey = 'tag-' + key;
            refreshUI();
            schedulePulseClear();
            toast(`已放行：${trainDisplayLabel(key)} · 本示例立即离站，占用保留至 ${absClock(scene[key].departedAt + 15)}（15 秒余量）`, 2900);
          } else {
            refreshUI();
            toast('当前未扣车，不能放行', 2000);
          }
        }
        return;
      }
      if (act === 'locate') { locateSelected(); return; }
      if (act === 'toggle-view') { setView(state.view === 'overview' ? 'station' : 'overview'); return; }
      if (act === 'goto-train') {
        const key = btn.dataset.key;
        if (key && scene[key]) selectTrain(key, { toast: `已选择：${trainDisplayLabel(key)}（${scene[key].depDate}）` });
        return;
      }
      if (act === 'select-track') {
        const id = btn.dataset.track;
        if (id) selectTrack(id);
      }
    });

    dom.eventList.addEventListener('click', (e) => {
      const row = e.target.closest('.event-row');
      if (!row) return;
      const ev = scene.events.find((x) => x.id === row.dataset.eventId);
      if (!ev || !ev.key) return;
      selectTrain(ev.key, { locate: true, toast: `已定位事件：${eventText(ev)}` });
    });
    dom.eventToggle.addEventListener('click', toggleEvents);

    dom.legendPanel.addEventListener('click', (e) => {
      if (e.target.closest('#legendClose')) closeLegend(true);
    });

    dom.stage.addEventListener('pointerdown', onStagePointerDown, true);
    window.addEventListener('pointermove', onWindowPointerMove, true);
    window.addEventListener('pointerup', onWindowPointerEnd, true);
    window.addEventListener('pointercancel', onWindowPointerEnd, true);
    dom.stage.addEventListener('click', onStageClick, true);
    dom.stage.addEventListener('contextmenu', (e) => {
      if (e.target.closest('.legend-panel')) return;
      e.preventDefault();
    });

    /* inspector width drag + keyboard */
    dom.inspector.addEventListener('pointerdown', (e) => {
      const btn = e.target.closest('#resizeBtn');
      if (!btn) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      resizeDrag = { id: e.pointerId, startX: e.clientX, startW: state.inspectorWidth };
      try { btn.setPointerCapture(e.pointerId); } catch (_) {}
    });
    dom.inspector.addEventListener('pointermove', (e) => {
      if (!resizeDrag || e.pointerId !== resizeDrag.id) return;
      const m = MODES[currentMode];
      const w = clamp(Math.round(resizeDrag.startW + (resizeDrag.startX - e.clientX)), m.min, m.max);
      if (w !== state.inspectorWidth) {
        state.inspectorWidth = w;
        updateInspectorSize();
      }
    });
    const endResize = (e) => {
      if (!resizeDrag || e.pointerId !== resizeDrag.id) return;
      resizeDrag = null;
    };
    dom.inspector.addEventListener('pointerup', endResize);
    dom.inspector.addEventListener('pointercancel', endResize);

    dom.inspector.addEventListener('keydown', (e) => {
      if (!e.target.closest || !e.target.closest('#resizeBtn')) return;
      const m = MODES[currentMode];
      let w = state.inspectorWidth;
      let ok = true;
      if (e.key === 'ArrowLeft') w += 16;
      else if (e.key === 'ArrowRight') w -= 16;
      else if (e.key === 'Home') w = m.min;
      else if (e.key === 'End') w = m.max;
      else ok = false;
      if (!ok) return;
      e.preventDefault();
      const nw = clamp(Math.round(w), m.min, m.max);
      if (nw !== state.inspectorWidth) {
        state.inspectorWidth = nw;
        updateInspectorSize();
        toast(`检查器宽度 ${nw}px${nw === m.max ? '（最宽）' : nw === m.min ? '（最窄）' : ''}`, 1200);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (e.target && e.target.tagName === 'SELECT') return;
      if (state.legendOpen) { e.preventDefault(); closeLegend(true); return; }
      if (state.eventsExpanded && !isDesktop()) {
        e.preventDefault();
        state.eventsExpanded = false;
        refreshUI();
        dom.eventToggle.focus({ preventScroll: true });
        toast('已收起事件栏', 1400);
      }
    });

    window.addEventListener('resize', onWindowResize);

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => onStageResize());
      ro.observe(dom.stage);
    }
  }

  function onStageResize() {
    syncLayout();
    const ae = document.activeElement;
    const fk = ae && dom.stageOverlay.contains(ae) && ae.dataset ? ae.dataset.focusKey : null;
    renderStage();
    if (fk) restoreFocusKey(fk);
  }

  function applyModeDefaults() {
    const m = MODES[currentMode];
    state.inspectorOpen = currentMode !== 'compact';
    state.inspectorWidth = m.open;
    state.eventsExpanded = false;
    updateSceneOptionLabels();
  }

  function onWindowResize() {
    const mode = modeOf(window.innerWidth);
    if (mode !== currentMode) {
      currentMode = mode;
      applyModeDefaults();
      refreshUI();
    } else {
      updateChrome();
      syncLayout();
    }
  }

  /* ================================================================== init */
  function init() {
    currentMode = modeOf(window.innerWidth);
    applyModeDefaults();

    // inject static icons
    dom.playIcon.innerHTML = ICONS.play;
    dom.resetIcon.innerHTML = ICONS.reset;
    dom.rail.querySelector('[data-tool="overview"] .rail-ico').innerHTML = ICONS.overview;
    dom.rail.querySelector('[data-tool="station"] .rail-ico').innerHTML = ICONS.station;
    dom.rail.querySelector('[data-tool="locate"] .rail-ico').innerHTML = ICONS.locate;
    dom.rail.querySelector('[data-tool="legend"] .rail-ico').innerHTML = ICONS.legend;
    const dockIco = dom.inspDock.querySelector('.dock-ico');
    if (dockIco) dockIco.innerHTML = ICONS.expand;

    // scene options
    SCENE_DEFS.forEach((def) => {
      const opt = document.createElement('option');
      opt.value = def.id;
      opt.textContent = def.option;
      dom.sceneSelect.appendChild(opt);
    });
    dom.sceneSelect.value = state.sceneId;
    updateSceneOptionLabels();

    buildOverviewArrows();
    buildLegend();
    scene = buildScene(SCENE_DEFS[0]);
    state.selection = { type: 'train', key: 'front' };
    state.view = 'overview';

    bindEvents();
    resetCamera();
    syncLayout();
    refreshUI();

    setTimeout(() => toast('示意场景已载入：点选列车或 B 站，+10s 步进时间轴', 2600), 260);
  }

  init();
})();
