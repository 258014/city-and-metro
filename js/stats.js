'use strict';
// 统计面板：概览指标卡 + 交通 / 城市 / 财政 / 线路图表（SVG，悬停十字线与提示、图例、表格视图）
(function (CM) {
  const AX = CM.Accessibility;
  const U = CM.U;
  const h = U.h;
  // 分类色（固定顺序，不循环）：浅色 / 深色各自一套
  const PALETTE = {
    light: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'],
    dark: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'],
  };
  const TABS = [['overview', '概览', 'chart'], ['traffic', '交通', 'metro'], ['daily', '运营日报', 'calYear'], ['compare', '换乘对比', 'route'], ['trafficDiag', '客流诊断', 'people'], ['actualMap', '实测运行图', 'train'], ['achievements', '奖章熟练度', 'trophy'], ['civic', '城市营造', 'star'], ['atsLedger', 'ATS 方案台账', 'book'], ['econ', '经济', 'trend'], ['finance', '财政', 'wallet'], ['milestones', '城市纪事', 'book'], ['traits', '城市特色', 'sparkle'], ['review', '城市总评', 'star']];
  let ui = null, tab = 'overview', range = 'all', isOpen = false, charts = [], body = null, sig = '';
  let dailyRange = 30;   // 运营日报：近 N 天
  let cmpA = '', cmpB = '', cmpPer = 0;   // 换乘 A-B 对比：车站索引 / 时段
  let tdRoute = '', tdPer = 0, tdDir = 0;   // 客流诊断：线路交路索引 / 时段 / 方向
  let thRoute = '';   // 实测运行图：所选交路索引
  let finLedgerRange = '12';   // F8 月账：'12' 近12月 / 'all' 全部

  function pal() { return AX.enabled() ? AX.palette() : PALETTE[document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light']; }
  function game() { return ui && ui.g ? ui.g() : CM.game; }
  function esc(s) { return U.esc ? U.esc(String(s)) : String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // ---------- 数据 ----------
  function liveRec(g) {
    const d = g.model.daily || {}, tot = g.city.totals();
    return {
      y: g.clock.y, m: g.clock.m, d: g.clock.d, live: true, pop: tot.pop, jobs: tot.jobs, share: d.metroShare || 0,
      cong: d.cong || 1, commute: d.commute || 0, riders: d.metro || 0, sat: g.econ.sat, funds: g.econ.isFree() ? null : g.econ.funds, debt: g.econ.isFree() ? null : g.econ.debtTotal(), capex: g.econ.isFree() ? null : g.econ.capex,
      coverage: d.coverage || 0, stations: g.compiled.stations.length, crowd: d.crowdShare || 0,
    };
  }
  function timeline(g) {
    let H = g.history.slice();
    H.push(liveRec(g));
    if (range !== 'all') H = H.slice(-(+range) - 1);
    return H;
  }
  function recLabel(r) { return r.live ? '当前 · ' + r.y + '年' + r.m + '月' + r.d + '日' : r.y + '年' + r.m + '月'; }
  function pick(H, key) { return H.map(function (r) { const v = r[key]; return v == null || !isFinite(v) ? null : v; }); }

  // ---------- 刻度 ----------
  function niceTicks(lo, hi, n) {
    if (!(hi > lo)) { hi = lo + (Math.abs(lo) || 1); }
    const step0 = (hi - lo) / n, mag = Math.pow(10, Math.floor(Math.log10(step0))), r = step0 / mag;
    const step = (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * mag;
    const a = Math.floor(lo / step + 1e-9) * step, b = Math.ceil(hi / step - 1e-9) * step;
    const t = []; for (let v = a; v <= b + step * 1e-6; v += step) t.push(+v.toFixed(10));
    return { lo: a, hi: b, ticks: t };
  }

  // ---------- 图表外壳：标题、副标题、图例、提示框 ----------
  function shell(o, legendItems) {
    const card = h('div', { class: 'chart-card' + (o.wide ? ' wide' : '') });
    const plot = h('div', { class: 'ch-plot' });
    const tip = h('div', { class: 'ch-tip' });
    card.append(h('div', { class: 'ch-head' }, o.icon ? CM.icon(o.icon, 16, 'muted') : null, h('div', { class: 'ch-title' }, o.title)));
    if (o.sub) card.appendChild(h('div', { class: 'ch-sub' }, o.sub));
    if (legendItems && legendItems.length >= 2) card.appendChild(h('div', { class: 'ch-legend' }, legendItems.map(function (it, k) { return h('span', null, AX.enabled() && !it.sq ? h('span', { html: '<svg width="28" height="12" aria-hidden="true"><path d="M1 6H27" stroke="' + it.color + '" stroke-width="2.5" stroke-dasharray="' + AX.dash(k) + '"/></svg>' }) : h('i', { class: it.sq ? 'sq' : '', style: { background: it.color, backgroundImage: AX.enabled() && it.sq ? AX.patternCSS(k) : '', backgroundSize: '8px 8px' } }), it.name + (AX.enabled() && !it.sq ? '（' + AX.dashName(k) + '）' : '')); })));
    card.append(plot);
    return { card: card, plot: plot, tip: tip };
  }
  function showTip(sh, html, x, y) {
    const tip = sh.tip;
    tip.innerHTML = html; tip.style.opacity = '1';
    const W = sh.plot.clientWidth, tw = tip.offsetWidth;
    tip.style.left = (x + 14 + tw > W ? Math.max(0, x - tw - 14) : x + 14) + 'px';
    tip.style.top = Math.max(0, y) + 'px';
  }
  function hideTip(sh) { sh.tip.style.opacity = '0'; }
  function tipRows(title, rows) {
    return '<div class="tt">' + esc(title) + '</div>' + rows.map(function (r) { return '<div class="tr">' + (r.color ? '<i style="background:' + r.color + '"></i>' : '') + '<span>' + esc(r.name) + '</span><b style="margin-left:auto;padding-left:10px">' + esc(r.v) + '</b></div>'; }).join('');
  }
  function emptyState(sh, text) { sh.plot.innerHTML = ''; sh.plot.appendChild(h('div', { class: 'empty-chart' }, text)); }

  // ---------- 折线 / 面积图（单一纵轴） ----------
  function lineChart(o) {
    const sh = shell(o, o.series.map(function (s) { return { name: s.name, color: s.color }; }));
    const draw = function () {
      const n = o.labels.length;
      let cnt = 0, lo = Infinity, hi = -Infinity;
      for (const s of o.series) for (const v of s.vals) if (v != null) { cnt++; if (v < lo) lo = v; if (v > hi) hi = v; }
      if (cnt < 2 || n < 2) { emptyState(sh, o.empty || '至少需要两个月的记录。继续运营后这里会显示趋势。'); return; }
      if (o.min0 !== false) lo = Math.min(0, lo);
      if (o.refs) for (const r of o.refs) { if (r.v > hi) hi = r.v; if (r.v < lo) lo = r.v; }
      if (o.max != null) hi = Math.min(Math.max(hi, lo + 1e-6), o.max);
      if (o.int && hi - lo < 4) hi = lo + 4;      // 计数类数据：刻度取整数
      const W = Math.max(260, sh.plot.clientWidth || 420), Hh = o.height || 170;
      const pl = 48, pr = 14, pt = 10, pb = 22;
      const nt = niceTicks(lo, hi, 4);
      const X = function (i) { return pl + i / (n - 1) * (W - pl - pr); };
      const Y = function (v) { return pt + (1 - (v - nt.lo) / (nt.hi - nt.lo)) * (Hh - pt - pb); };
      const af = o.axisFmt || o.fmt;
      let s = '<svg viewBox="0 0 ' + W + ' ' + Hh + '" height="' + Hh + '" font-size="10.5">';
      for (const t of nt.ticks) {
        const y = Y(t).toFixed(1);
        s += '<line x1="' + pl + '" x2="' + (W - pr) + '" y1="' + y + '" y2="' + y + '" style="stroke:var(' + (t === 0 ? '--line-strong' : '--line') + ')" stroke-width="1"/>';
        s += '<text x="' + (pl - 6) + '" y="' + y + '" dy="3.5" text-anchor="end" style="fill:var(--muted)">' + esc(af(t)) + '</text>';
      }
      const nx = Math.min(6, n), seen = {};
      for (let q = 0; q < nx; q++) {
        const i = Math.round(q / (nx - 1) * (n - 1)); if (seen[i]) continue; seen[i] = 1;
        const lab = o.xs[i], anc = q === 0 ? 'start' : (q === nx - 1 ? 'end' : 'middle');
        s += '<text x="' + X(i).toFixed(1) + '" y="' + (Hh - 5) + '" text-anchor="' + anc + '" style="fill:var(--muted)">' + esc(lab) + '</text>';
      }
      if (o.refs) for (const r of o.refs) {
        const y = Y(r.v).toFixed(1);
        s += '<line x1="' + pl + '" x2="' + (W - pr) + '" y1="' + y + '" y2="' + y + '" style="stroke:var(--faint)" stroke-dasharray="4 4" stroke-width="1"/>';
        s += '<text x="' + (W - pr) + '" y="' + y + '" dy="-4" text-anchor="end" style="fill:var(--muted)">' + esc(r.label) + '</text>';
      }
      o.series.forEach(function (sr, seriesIndex) {
        let d = '', pen = false, first = -1, last = -1;
        for (let i = 0; i < n; i++) {
          const v = sr.vals[i];
          if (v == null) { pen = false; continue; }
          const x = X(i).toFixed(1), y = Y(v).toFixed(1);
          if (!pen) { d += 'M' + x + ' ' + y; pen = true; if (first < 0) first = i; }
          else if (o.step) d += 'H' + x + 'V' + y; else d += 'L' + x + ' ' + y;
          last = i;
        }
        if (o.area && o.series.length === 1 && first >= 0) {
          const y0 = Y(Math.max(nt.lo, 0)).toFixed(1);
          s += '<path d="' + d + 'L' + X(last).toFixed(1) + ' ' + y0 + 'L' + X(first).toFixed(1) + ' ' + y0 + 'Z" fill="' + sr.color + '" fill-opacity="0.1"/>';
        }
        s += '<path d="' + d + '" fill="none" stroke="' + sr.color + '"' + (AX.enabled() ? ' stroke-dasharray="' + AX.dash(seriesIndex) + '"' : '') + ' stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
        if (last >= 0) s += '<circle cx="' + X(last).toFixed(1) + '" cy="' + Y(sr.vals[last]).toFixed(1) + '" r="4" fill="' + sr.color + '" style="stroke:var(--surface-solid)" stroke-width="2"/>';
      });
      s += '<g class="hov" style="display:none"><line y1="' + pt + '" y2="' + (Hh - pb) + '" style="stroke:var(--line-strong)" stroke-width="1"/>' + o.series.map(function (sr) { return '<circle r="4.5" fill="' + sr.color + '" style="stroke:var(--surface-solid)" stroke-width="2"/>'; }).join('') + '</g>';
      s += '<rect x="' + pl + '" y="0" width="' + (W - pl - pr) + '" height="' + Hh + '" fill="transparent"/></svg>';
      sh.plot.innerHTML = s; sh.plot.appendChild(sh.tip);
      const hov = sh.plot.querySelector('.hov'), hl = hov.querySelector('line'), dots = hov.querySelectorAll('circle');
      sh.plot.onmousemove = function (e) {
        const r = sh.plot.getBoundingClientRect(), sx = (e.clientX - r.left) * W / r.width;
        const i = U.clamp(Math.round((sx - pl) / (W - pl - pr) * (n - 1)), 0, n - 1);
        const x = X(i);
        hov.style.display = ''; hl.setAttribute('x1', x); hl.setAttribute('x2', x);
        const rows = [];
        o.series.forEach(function (sr, k) {
          const v = sr.vals[i];
          if (v == null) { dots[k].style.display = 'none'; } else { dots[k].style.display = ''; dots[k].setAttribute('cx', x); dots[k].setAttribute('cy', Y(v)); }
          rows.push({ name: sr.name, color: sr.color, v: v == null ? '—' : o.fmt(v) });
        });
        showTip(sh, tipRows(o.tips[i], rows), x * r.width / W, 4);
      };
      sh.plot.onmouseleave = function () { hov.style.display = 'none'; hideTip(sh); };
    };
    charts.push(draw);
    sh.card._draw = draw;
    return sh.card;
  }
  // ---------- 增长率柱状图（正负柱；游戏结果、预测与史实参考分开标识） ----------
  // o.items: [{ lab, x, v（游戏结果或预测）, fc（是否预测）, ref: { v, kind } }]
  function growthChart(o) {
    const P = pal();
    const legend = [{ name: '游戏结果（实际增长）', color: P[0], sq: true }, { name: '本年预测', color: P[3], sq: true }];
    if (o.refLabel) legend.push({ name: o.refLabel + '（参考）', color: P[1] });
    const sh = shell(o, legend);
    const draw = function () {
      const items = o.items, n = items.length;
      if (!n) { emptyState(sh, o.empty || '第一个完整年度在明年 1 月结算后显示。'); return; }
      let lo = 0, hi = 0.02;
      for (const it of items) { if (it.v != null) { lo = Math.min(lo, it.v); hi = Math.max(hi, it.v); } if (it.ref) { lo = Math.min(lo, it.ref.v); hi = Math.max(hi, it.ref.v); } }
      const W = Math.max(260, sh.plot.clientWidth || 420), Hh = o.height || 180, pl = 44, pr = 10, pt = 10, pb = 22;
      const nt = niceTicks(lo, hi, 4);
      const Y = function (v) { return pt + (1 - (v - nt.lo) / (nt.hi - nt.lo)) * (Hh - pt - pb); };
      const slot = (W - pl - pr) / n, bw = Math.max(2, Math.min(22, slot * 0.62));
      const X = function (i) { return pl + slot * (i + 0.5); };
      let s = '<svg viewBox="0 0 ' + W + ' ' + Hh + '" height="' + Hh + '" font-size="10.5">';
      s += '<defs><pattern id="fcHatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="' + P[3] + '" fill-opacity="0.25"/><line x1="0" y1="0" x2="0" y2="5" stroke="' + P[3] + '" stroke-width="2"/></pattern></defs>';
      for (const t of nt.ticks) { const y = Y(t).toFixed(1); s += '<line x1="' + pl + '" x2="' + (W - pr) + '" y1="' + y + '" y2="' + y + '" style="stroke:var(' + (Math.abs(t) < 1e-9 ? '--line-strong' : '--line') + ')"/><text x="' + (pl - 6) + '" y="' + y + '" dy="3.5" text-anchor="end" style="fill:var(--muted)">' + esc(Math.round(t * 100) + '%') + '</text>'; }
      const nx = Math.min(n, Math.max(2, Math.floor((W - pl) / 54))), seen = {};
      for (let q = 0; q < nx; q++) { const i = nx === 1 ? 0 : Math.round(q / (nx - 1) * (n - 1)); if (seen[i]) continue; seen[i] = 1; s += '<text x="' + X(i).toFixed(1) + '" y="' + (Hh - 5) + '" text-anchor="middle" style="fill:var(--muted)">' + esc(items[i].x) + '</text>'; }
      const y0 = Y(0);
      items.forEach(function (it, i) {
        s += '<g class="col">';
        if (it.v != null) {
          const y1 = Y(it.v), top = Math.min(y0, y1), hh = Math.max(0.8, Math.abs(y1 - y0));
          s += '<rect x="' + (X(i) - bw / 2).toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + hh.toFixed(1) + '" rx="' + Math.min(3, bw / 4) + '" fill="' + (it.fc ? 'url(#fcHatch)' : (it.v >= 0 ? P[0] : P[7])) + '"' + (it.fc ? ' stroke="' + P[3] + '" stroke-dasharray="3 2"' : '') + '/>';
        }
        if (it.ref) {
          const yr = Y(it.ref.v).toFixed(1);
          if (it.ref.kind === 'period') s += '<line x1="' + (X(i) - slot / 2).toFixed(1) + '" x2="' + (X(i) + slot / 2).toFixed(1) + '" y1="' + yr + '" y2="' + yr + '" stroke="' + P[1] + '" stroke-width="2" stroke-dasharray="4 3"/>';
          else s += '<path d="M' + X(i).toFixed(1) + ' ' + (yr - 4.5) + 'l4.5 4.5-4.5 4.5-4.5-4.5z" fill="' + P[1] + '" style="stroke:var(--surface-solid)" stroke-width="1.2"/>';
        }
        s += '</g>';
      });
      s += '<rect class="hit" x="' + pl + '" y="0" width="' + (W - pl - pr) + '" height="' + Hh + '" fill="transparent"/></svg>';
      sh.plot.innerHTML = s; sh.plot.appendChild(sh.tip);
      const cols = sh.plot.querySelectorAll('.col');
      sh.plot.onmousemove = function (e) {
        const r = sh.plot.getBoundingClientRect(), sx = (e.clientX - r.left) * W / r.width;
        const i = U.clamp(Math.floor((sx - pl) / slot), 0, n - 1), it = items[i];
        cols.forEach(function (c, k) { c.style.opacity = k === i ? '1' : '0.5'; });
        const rows = [{ name: it.fc ? '本年预测' : '游戏结果', color: it.fc ? P[3] : P[0], v: it.v == null ? '—' : (it.v * 100).toFixed(1) + '%' }];
        if (it.ref) rows.push({ name: o.refLabel + (it.ref.kind === 'period' ? '（' + it.ref.from + '–' + it.ref.to + ' 年平均）' : ''), color: P[1], v: (it.ref.kind === 'year' ? '' : '约 ') + (it.ref.v * 100).toFixed(1) + '%' });
        showTip(sh, tipRows(it.lab, rows), X(i) * r.width / W, 4);
      };
      sh.plot.onmouseleave = function () { cols.forEach(function (c) { c.style.opacity = '1'; }); hideTip(sh); };
    };
    charts.push(draw);
    return sh.card;
  }

  // ---------- 横向条形图（排名；线路用线路自身颜色） ----------
  function hbarChart(o) {
    const sh = shell(o, null);
    const draw = function () {
      sh.plot.innerHTML = '';
      if (!o.items.length) { emptyState(sh, o.empty || '暂无数据'); return; }
      const max = Math.max.apply(null, o.items.map(function (it) { return it.v; })) || 1;
      const box = h('div', { class: 'hbars' });
      o.items.forEach(function (it, k) {
        const row = h('div', { class: 'hbar-row' },
          h('div', { class: 'hbar-name' }, it.sw ? h('i', { style: { background: it.sw } }) : null, h('span', null, it.name)),
          h('div', { class: 'hbar-track' }, h('div', { class: 'hbar-fill', style: { width: Math.max(0.6, it.v / max * 100) + '%', background: it.color } })),
          h('div', { class: 'hbar-val' }, o.fmt(it.v)));
        row.addEventListener('mouseenter', function () { const r = sh.plot.getBoundingClientRect(), rr = row.getBoundingClientRect(); showTip(sh, tipRows(it.name, it.tip || [{ name: o.valCol || '数值', v: o.fmt(it.v) }]), rr.left - r.left + rr.width * 0.45, rr.bottom - r.top + 2); });
        row.addEventListener('mouseleave', function () { hideTip(sh); });
        box.appendChild(row);
      });
      sh.plot.append(box, sh.tip);
    };
    charts.push(draw);
    return sh.card;
  }

  // ---------- 指标卡（含迷你趋势线） ----------
  function kpi(o) {
    const vals = o.vals.filter(function (v) { return v != null; });
    const el = h('div', { class: 'kpi' + (o.onclick ? ' clickable' : ''), onclick: o.onclick || null },
      h('div', { class: 'top' }, h('span', { class: 'badge ' + o.badge }, CM.icon(o.icon)), o.label),
      h('div', { class: 'val' }, o.value, o.unit ? h('small', null, ' ' + o.unit) : null));
    if (o.delta) el.appendChild(h('div', { class: 'delta ' + o.delta.cls }, o.delta.text));
    else el.appendChild(h('div', { class: 'delta muted' }, o.note || ' '));
    if (vals.length >= 2) {
      const W = 200, Hh = 34, lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), sp = hi - lo;
      const pts = vals.map(function (v, i) { return [(i / (vals.length - 1) * (W - 6) + 3).toFixed(1), (sp > 1e-9 ? Hh - 4 - (v - lo) / sp * (Hh - 8) : Hh / 2).toFixed(1)]; });
      const c = pal()[0];
      const d = 'M' + pts.map(function (p) { return p[0] + ' ' + p[1]; }).join('L');
      const svg = '<svg viewBox="0 0 ' + W + ' ' + Hh + '" preserveAspectRatio="none"><path d="' + d + 'L' + pts[pts.length - 1][0] + ' ' + Hh + 'L' + pts[0][0] + ' ' + Hh + 'Z" fill="' + c + '" fill-opacity="0.1"/><path d="' + d + '" fill="none" stroke="' + c + '" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>';
      el.appendChild(h('div', { class: 'spark', html: svg }));
    } else el.appendChild(h('div', { style: { height: '36px' } }));
    return el;
  }
  // 与约一年前比较；better: 'up' 越大越好 / 'down' 越小越好
  function delta(H, key, better, fmt) {
    const n = H.length; if (n < 2) return null;
    const cur = H[n - 1][key]; let k = Math.max(0, n - 13);
    while (k < n - 1 && (H[k][key] == null)) k++;
    const prev = H[k][key];
    if (cur == null || prev == null || k >= n - 1) return null;
    const dv = cur - prev;
    const span = n - 1 - k >= 12 ? '较一年前' : '较 ' + H[k].y + '年' + H[k].m + '月';
    if (Math.abs(dv) < 1e-9) return { text: span + ' 持平', cls: 'muted' };
    const good = better === 'up' ? dv > 0 : dv < 0;
    return { text: span + ' ' + (dv > 0 ? '▲ ' : '▼ ') + fmt(Math.abs(dv)), cls: good ? 'good' : 'bad' };
  }

  // ---------- 各页 ----------
  function axisPeople(v) { return Math.abs(v) >= 1e4 ? (v / 1e4).toFixed(Math.abs(v) >= 1e5 || v === 0 ? 0 : 1) + '万' : String(Math.round(v)); }
  function axisPct(v) { return Math.round(v * 100) + '%'; }
  // 货币时期（巴黎）：图表数值换算为当期显示货币（坐标刻度按显示值取整），提示框再按显示值格式化
  function DV() { return (CM.CFG.money && CM.CFG.money.div) || 1; }
  function cv(v) { return v == null ? v : v / DV(); }
  function fm(v) { return U.fmtMoney(v * DV()); }
  function axisYi(v) { return v === 0 ? '0' : (v / 10000).toFixed(Math.abs(v) >= 1e5 ? 0 : 1) + '亿'; }
  function xsOf(H) {
    const span = H.length;
    return H.map(function (r) { return r.live ? '当前' : (span > 30 ? String(r.y) : (r.y % 100 < 10 ? '0' : '') + r.y % 100 + '.' + r.m); });
  }
  function ts(H, title, sub, list, extra) {
    return lineChart(Object.assign({ title: title, sub: sub, labels: H, xs: xsOf(H), tips: H.map(recLabel), series: list }, extra));
  }

  // 线路与车站客流排名（概览、交通页共用）
  function lineItems(g) {
    const mnet = g.model.net, sd = g.model.dailyStale ? null : g.model.stDaily;
    if (!mnet || !sd || !mnet.C.routes.length) return [];
    const byLine = new Map();
    mnet.C.routes.forEach(function (rt, i) {
      let o = byLine.get(rt.lineId); if (!o) { o = { name: rt.line ? rt.line.name : rt.label, color: AX.line(rt.line || { id: rt.lineId, color: rt.color }), v: 0 }; byLine.set(rt.lineId, o); }
      o.v += sd.routeBoard[i] || 0;
    });
    return Array.from(byLine.values()).sort(function (a, b) { return b.v - a.v; }).map(function (o) { return { name: o.name, v: o.v, color: o.color }; });
  }
  function stationItems(g) {
    const mnet = g.model.net, sd = g.model.dailyStale ? null : g.model.stDaily, P = pal();
    if (!mnet || !sd) return [];
    const C = mnet.C, st = [];
    for (let k = 0; k < C.stations.length; k++) st.push({ k: k, v: (sd.inn[k] || 0) + (sd.out[k] || 0) + (sd.xfer[k] || 0) });
    st.sort(function (a, b) { return b.v - a.v; });
    return st.slice(0, 8).filter(function (o) { return o.v > 0; }).map(function (o) {
      return { name: C.stations[o.k].name, v: o.v, color: P[0], tip: [{ name: '进站', v: U.fmtPeople(sd.inn[o.k]) }, { name: '出站', v: U.fmtPeople(sd.out[o.k]) }, { name: '换乘', v: U.fmtPeople(sd.xfer[o.k]) }] };
    });
  }
  const peopleFmt = function (v) { return U.fmtPeople(v) + ' 人次'; };

  function pageOverview(g, el) {
    const H = timeline(g), P = pal(), cur = H[H.length - 1], free = g.econ.isFree();
    const grid = h('div', { class: 'kpi-grid' });
    const last36 = function (k) { return pick(H.slice(-37), k); };
    grid.append(
      kpi({ icon: 'train', badge: 'b-teal', label: '地铁日客运量', value: U.fmtPeople(cur.riders), unit: '人次', vals: last36('riders'), delta: delta(H, 'riders', 'up', U.fmtPeople), onclick: function () { go('traffic'); } }),
      kpi({ icon: 'metro', badge: 'b-teal', label: '地铁分担率', value: U.fmtPct(cur.share, 1), vals: last36('share'), delta: delta(H, 'share', 'up', function (v) { return (v * 100).toFixed(1) + ' 个百分点'; }), onclick: function () { go('traffic'); } }),
      kpi({ icon: 'car', badge: cur.cong < 1.15 ? 'b-green' : (cur.cong < 1.6 ? 'b-orange' : 'b-red'), label: '道路拥堵指数', value: cur.cong.toFixed(2), vals: last36('cong'), delta: delta(H, 'cong', 'down', function (v) { return v.toFixed(2); }), onclick: function () { go('traffic'); } }),
      kpi({ icon: cur.sat >= 60 ? 'smile' : (cur.sat >= 40 ? 'meh' : 'frown'), badge: cur.sat >= 60 ? 'b-green' : (cur.sat >= 40 ? 'b-orange' : 'b-red'), label: '市民满意度', value: Math.round(cur.sat), unit: '/ 100', vals: last36('sat'), delta: delta(H, 'sat', 'up', function (v) { return v.toFixed(1); }) }),
      kpi({ icon: 'people', badge: 'b-blue', label: '城市人口', value: U.fmtPeople(cur.pop), vals: last36('pop'), delta: delta(H, 'pop', 'up', U.fmtPeople) }),
      free ? kpi({ icon: 'station', badge: 'b-slate', label: '车站 · 覆盖人口', value: String(cur.stations), unit: '站 · ' + U.fmtPct(cur.coverage, 0), vals: last36('coverage'), delta: delta(H, 'coverage', 'up', function (v) { return (v * 100).toFixed(1) + ' 个百分点'; }) })
        : kpi({ icon: 'coin', badge: 'b-gold', label: '可用资金', value: U.fmtMoney(cur.funds), vals: last36('funds'), delta: delta(H, 'funds', 'up', function (v) { return U.fmtMoney(v); }), onclick: function () { go('finance'); } }));
    el.appendChild(grid);
    const cg = h('div', { class: 'chart-grid' });
    cg.append(
      ts(H, '地铁日客运量', '日均乘车人次（周平均；v1.9 之前的记录为典型工作日）', [{ name: '地铁日客运量', color: P[0], vals: pick(H, 'riders') }], { fmt: peopleFmt, axisFmt: axisPeople, area: true, int: true, icon: 'train' }),
      hbarChart({ title: '各线路日客运量', sub: '日均上车人次（周平均）', icon: 'route', items: lineItems(g), fmt: function (v) { return U.fmtPeople(v); }, empty: '还没有运营中的线路。' }));
    el.appendChild(cg);
  }

  function pageTraffic(g, el) {
    const H = timeline(g), P = pal();
    const cg = h('div', { class: 'chart-grid' });
    cg.append(
      ts(H, '地铁分担率与覆盖率', '分担率：地铁出行占全部出行；覆盖率：步行 15 分钟可达车站的人口', [{ name: '分担率', color: P[0], vals: pick(H, 'share') }, { name: '覆盖率', color: P[2], vals: pick(H, 'coverage') }], { fmt: function (v) { return U.fmtPct(v, 1); }, axisFmt: axisPct, icon: 'metro' }),
      ts(H, '道路拥堵指数', '1.15 起缓行，1.35 起拥堵，1.60 起严重拥堵', [{ name: '拥堵指数', color: P[1], vals: pick(H, 'cong') }], { fmt: function (v) { return v.toFixed(2); }, axisFmt: function (v) { return v.toFixed(1); }, min0: false, icon: 'traffic', refs: [{ v: 1.35, label: '拥堵' }, { v: 1.6, label: '严重' }] }),
      ts(H, '平均通勤时间', '家到工作地的门到门时间', [{ name: '平均通勤', color: P[6], vals: pick(H, 'commute') }], { fmt: function (v) { return v.toFixed(1) + ' 分钟'; }, axisFmt: function (v) { return Math.round(v) + '分'; }, min0: false, icon: 'timer' }),
      hbarChart({ title: '客流最高的车站', sub: '进站 + 出站 + 换乘，前 8 名', icon: 'station', items: stationItems(g), fmt: function (v) { return U.fmtPeople(v); }, empty: '车站客流计算中…' }));
    el.appendChild(cg);
  }

  function pageFinance(g, el) {
    const P = pal(), E = g.econ;
    // F8 收支月账增强：近12月/全部切换 + 收入构成占比条 + 当月进行中 + 月账表
    (function () {
      const allLed = Array.isArray(E.ledger) ? E.ledger : [];
      const viewLed = finLedgerRange === 'all' ? allLed : allLed.slice(-12);
      // F11：收入构成 / 净额汇总走 js/analytics-core.js 的纯函数（与 Node 单测同源）。
      const AC = CM.AnalyticsCore;
      const incOf = function (r) { return AC.ledgerIncome(r); };
      const credit = AC.summarizeLedger(viewLed), sums = credit.sums, totInc = credit.total;
      const pct = function (v) { return totInc > 0 ? v / totInc : 0; };
      const f8 = h('div', { class: 'chart-card', 'data-testid': 'fin-ledger-block' });
      f8.appendChild(h('div', { class: 'row', style: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '4px' } },
        h('b', null, '月度账本'),
        h('button', { class: 'btn sm' + (finLedgerRange !== 'all' ? ' primary' : ''), type: 'button', 'data-testid': 'fin-range-12', onclick: function () { finLedgerRange = '12'; renderBody(g, true, true); } }, '近 12 月'),
        h('button', { class: 'btn sm' + (finLedgerRange === 'all' ? ' primary' : ''), type: 'button', 'data-testid': 'fin-range-all', onclick: function () { finLedgerRange = 'all'; renderBody(g, true, true); } }, '全部（' + allLed.length + ' 月）'),
        h('span', { class: 'tiny muted' }, '收入构成（' + viewLed.length + ' 个月合计 ' + U.fmtNum(totInc, 1) + ' 万元）')));
      const bar = h('div', { style: { display: 'flex', height: '12px', borderRadius: '6px', overflow: 'hidden', background: '#eef3f8', margin: '4px 0 4px' } });
      [['票款', sums.fare, P[0]], ['财政拨款', sums.grant, P[3]], ['商业开发', sums.commerce, P[4] || P[2]], ['其他收入', sums.other, P[7] || P[1]]].forEach(function (x) { if (x[1] > 0) bar.appendChild(h('div', { style: { width: (pct(x[1]) * 100).toFixed(1) + '%', background: x[2] }, title: x[0] + ' ' + U.fmtPct(pct(x[1]), 1) })); });
      f8.appendChild(bar);
      f8.appendChild(h('div', { class: 'tiny muted' }, '票款 ' + U.fmtPct(pct(sums.fare), 1) + ' · 财政拨款 ' + U.fmtPct(pct(sums.grant), 1) + ' · 商业开发 ' + U.fmtPct(pct(sums.commerce), 1) + ' · 其他收入 ' + U.fmtPct(pct(sums.other), 1)));
      const ft = h('table', { class: 'tbl fo-tbl', 'data-testid': 'fin-ledger-table' }, h('tr', null, ['月份', '票款', '财政拨款', '商业开发', '其他收入', '运营成本', '商业维护', '经营净额', '建设支出', '月末资金'].map(function (x) { return h('th', null, x); })));
      const mkRow = function (r, cur) { const x = incOf(r); const net = AC.ledgerNet(r); return h('tr', null, h('td', null, r.y + '-' + (r.m < 10 ? '0' : '') + r.m + (cur ? '（进行中）' : '')), h('td', null, U.fmtNum(x.fare, 0)), h('td', null, U.fmtNum(x.grant, 0)), h('td', null, U.fmtNum(x.commerce, 0)), h('td', null, U.fmtNum(x.other, 0)), h('td', null, U.fmtNum(r.ops || 0, 0)), h('td', null, U.fmtNum(r.todCost || 0, 0)), h('td', { class: net < 0 ? 'bad' : '' }, U.fmtNum(net, 0)), h('td', null, U.fmtNum(r.build || 0, 0)), h('td', null, U.fmtNum(r.funds || 0, 0))); };
      if (E.cur) ft.appendChild(mkRow(E.cur, true));
      viewLed.slice().reverse().forEach(function (r) { ft.appendChild(mkRow(r, false)); });
      f8.appendChild(h('div', { class: 'tbl-wrap' }, ft));
      el.appendChild(h('div', { class: 'chart-grid' }, f8));
    })();
    const H = timeline(g);
    let rows = E.ledger.map(function (r) { return { lab: r.y + '年' + r.m + '月', x: (r.y % 100 < 10 ? '0' : '') + r.y % 100 + '.' + r.m, r: r }; });
    if (E.ledger.length > 36) {
      const by = new Map();
      for (const r of E.ledger) { let a = by.get(r.y); if (!a) { a = { y: r.y, grant: 0, fare: 0, reward: 0, construction: 0, demolition: 0, upgrade: 0, relocation: 0, ops: 0, bond: 0, interest: 0, principal: 0, penalty: 0, ppp: 0, pppOut: 0, todCost: 0, fleetSale: 0 }; by.set(r.y, a); } for (const k in a) if (k !== 'y') a[k] += r[k] || 0; }
      rows = Array.from(by.values()).map(function (a) { return { lab: a.y + '年', x: String(a.y), r: a }; });
      // 车站商业按年合计（上面的科目表没有它）
      const cy = new Map(); for (const r of E.ledger) cy.set(r.y, (cy.get(r.y) || 0) + (r.commerce || 0));
      for (const o of rows) o.r.commerce = cy.get(o.r.y) || 0;
    }
    const inc = CM.Economy.incomeOf;
    const exp = function (r) { return (r.construction || 0) + (r.demolition || 0) + (r.upgrade || 0) + (r.relocation || 0) + CM.Economy.opsOf(r) + (r.pppOut || 0); };
    const svc = function (r) { return (r.interest || 0) + (r.principal || 0) + (r.penalty || 0); };
    const anyDebt = E.ledger.some(function (r) { return r.bond || svc(r); }) || E.bonds.length;
    const cg = h('div', { class: 'chart-grid' });
    cg.append(
      ts(H, '资金与债务', '一般资金为负时需尽快扭亏（长期负余额会导致挑战失败）；建设专项资金只能用于建设', [{ name: '一般资金', color: P[3], vals: pick(H, 'funds').map(cv) }].concat(anyDebt ? [{ name: '建设专项资金', color: P[2], vals: pick(H, 'capex').map(cv) }, { name: '债务余额', color: P[6], vals: pick(H, 'debt').map(cv) }] : []), { fmt: fm, axisFmt: axisYi, area: !anyDebt, icon: 'coin', refs: [{ v: 0, label: '' }] }),
      lineChart({ title: '收入与支出', sub: (E.ledger.length > 36 ? '按年' : '按月') + '合计：财政收入 = 拨款 + 票款 + 车站商业 + 政府合同 + 奖励（借款不计入）；支出 = 建设 + 运营（含车站商业成本）+ 合同支出' + (anyDebt ? '；偿债 = 利息 + 本金 + 逾期费用' : ''), icon: 'wallet', labels: rows, xs: rows.map(function (o) { return o.x; }), tips: rows.map(function (o) { return o.lab; }), series: [{ name: '财政收入', color: P[2], vals: rows.map(function (o) { return cv(inc(o.r)); }) }, { name: '建设与运营支出', color: P[1], vals: rows.map(function (o) { return cv(exp(o.r)); }) }].concat(anyDebt ? [{ name: '偿债', color: P[6], vals: rows.map(function (o) { return cv(svc(o.r)); }) }] : []), fmt: fm, axisFmt: axisYi, empty: '尚无完整月份的记录。' }));
    el.appendChild(cg);
    // 车站商业（TOD，v2.3）：开发情况、营运收入构成、票款与商业收入的走势、收入最高的车站
    if (CM.TOD) {
      const T = CM.TOD, mn = g.model.net, sd = g.model.dailyStale ? null : g.model.stDaily, C = mn ? mn.C : null, dev = [];
      if (C && sd) C.stations.forEach(function (s, k) {
        const st = g.net.stations[s.id]; if (!st || !st.tod || k >= sd.inn.length) return;
        const flow = sd.inn[k] + sd.out[k] + sd.xfer[k], hub = CM.Metro.isXfer(C, k);
        dev.push({ name: st.name, lv: st.tod, flow: flow, hub: hub, month: (T.stationDaily(st.tod, flow, hub, g.clock.y, g) - T.stationCost(st.tod, g.clock.y, st.size, hub)) * 30.4 });
      });
      dev.sort(function (a, b) { return b.month - a.month; });
      const L12 = E.ledger.slice(-12), sum = function (k) { return L12.reduce(function (a, r) { return a + (r[k] || 0); }, 0); };
      const com = sum('commerce') - sum('todCost'), fare = sum('fare'), ops = sum('ops'), monthly = dev.reduce(function (a, o) { return a + o.month; }, 0);
      const lvN = [0, 0, 0, 0]; for (const o of dev) lvN[o.lv]++;
      el.appendChild(h('div', { class: 'fs-h' }, CM.icon('bag', 16), h('b', null, '车站商业（TOD）'), h('span', { class: 'tiny muted' }, '高客流车站的广告、商铺与上盖物业收入；在车站详情或地图快捷按钮中开发')));
      const kg = h('div', { class: 'kpi-grid' });
      kg.append(
        kpi({ icon: 'bag', badge: 'b-gold', label: '已开发车站', value: String(dev.length), unit: '站', vals: [], note: dev.length ? '广告 ' + lvN[1] + ' · 商业街 ' + lvN[2] + ' · 站城一体 ' + lvN[3] : '在车站详情或地图快捷按钮中开发' }),
        kpi({ icon: 'coin', badge: monthly < 0 ? 'b-red' : 'b-green', label: '车站商业月净收益', value: fm(monthly), vals: E.ledger.slice(-12).map(function (r) { return (r.commerce || 0) - (r.todCost || 0); }), note: '收入减运营与维护成本，按当前客流估算' }),
        kpi({ icon: 'wallet', badge: 'b-blue', label: '近一年营运收入中的商业占比', value: fare + com > 0 ? U.fmtPct(com / (fare + com), 1) : '—', vals: [], note: ops > 0 ? '（票款 + 商业）覆盖运营费用 ' + U.fmtPct((fare + com) / ops, 0) : '尚无运营费用' }));
      el.appendChild(kg);
      const tg = h('div', { class: 'chart-grid' });
      tg.append(
        lineChart({ title: '票款与车站商业收入', sub: (E.ledger.length > 36 ? '按年' : '按月') + '合计；两者合计越接近运营费用，越不依赖拨款', icon: 'bag', labels: rows, xs: rows.map(function (o) { return o.x; }), tips: rows.map(function (o) { return o.lab; }),
          series: [{ name: '票款', color: P[0], vals: rows.map(function (o) { return cv(o.r.fare || 0); }) }, { name: '车站商业', color: P[4] || P[3], vals: rows.map(function (o) { return cv(o.r.commerce || 0); }) }, { name: '运营费用', color: P[1], vals: rows.map(function (o) { return cv(o.r.ops || 0); }) }],
          fmt: fm, axisFmt: axisYi, empty: '尚无完整月份的记录。' }),
        hbarChart({ title: '商业净收益最高的车站', sub: '每月估算（按周平均客流，扣除运营与维护成本）；换乘站收入 ×' + T.HUB, icon: 'station', fmt: fm, valCol: '每月净收益',
          items: dev.slice(0, 8).map(function (o) { return { name: o.name, v: o.month, color: ['', P[2], P[3], P[4] || P[0]][o.lv], tip: [{ name: '开发等级', v: T.LEVELS[o.lv].name }, { name: '日客流', v: U.fmtPeople(o.flow) + ' 人次' }, { name: '每月净收益', v: fm(o.month) }].concat(o.hub ? [{ name: '换乘站', v: '×' + T.HUB }] : []) }; }),
          empty: '还没有开发商业空间的车站。高客流车站可以在车站详情或地图快捷按钮中开发。' }));
      el.appendChild(tg);
    }
  }
  // ---------- 城市经济：GDP、增长率（游戏结果 / 预测 / 史实参考分开）、地方财政与地铁拨款、交通与周期 ----------
  function pageEcon(g, el) {
    const P = pal(), mv = CM.Macro && g.macro ? CM.Macro.view(g) : null;
    if (!mv) { el.appendChild(h('div', { class: 'empty-chart' }, '本地图没有启用城市经济模拟。')); return; }
    const st = mv.st, c = mv.cfg, recs = st.rec, L = mv.last, fc = mv.fc, free = g.econ.isFree();
    const base = CM.CFG.econBase || CM.CFG.START.y;
    const big = CM.UI.fmtBig, pctS = CM.UI.pctS;
    const grid = h('div', { class: 'kpi-grid' });
    const vals = function (k) { return recs.slice(-12).map(function (r) { return r[k]; }); };
    grid.append(
      kpi({ icon: 'trend', badge: 'b-violet', label: (L ? L.y : fc.y) + ' 年地图范围 GDP' + (L ? '' : '（预测）'), value: big(L ? L.nom : fc.nom), vals: vals('nom'), note: L && L.part ? '接入当年（' + L.n + ' 个月）' : (L ? '名义值，按当年价格' : '第一个完整年度明年 1 月结算') }),
      kpi({ icon: 'pulse', badge: mv.env.cls === 'good' ? 'b-green' : (mv.env.cls === 'bad' ? 'b-red' : (mv.env.cls === 'warn' ? 'b-orange' : 'b-blue')), label: (L && L.growth != null ? L.y + ' 年实际增长' : fc.y + ' 年预测增长'), value: L && L.growth != null ? pctS(L.growth) : pctS(fc.growth), vals: vals('growth'), note: '当前经济环境：' + mv.env.label + (L ? ' · ' + L.y + ' 年价格涨幅 ' + pctS(L.infl) : '') }),
      kpi({ icon: 'people', badge: 'b-blue', label: '人均 GDP', value: L ? U.fmtInt(cv(L.nom * 1e4 / Math.max(1, L.pop))) : U.fmtInt(cv(fc.nom * 1e4 / Math.max(1, g.city.totals().pop))), unit: CM.CFG.money.unit, vals: recs.slice(-12).map(function (r) { return r.nom / Math.max(1, r.pop); }), note: '地图范围常住人口' }),
      kpi({ icon: 'bank', badge: 'b-gold', label: '地方财政收入', value: L ? big(L.rev) : '待结算', vals: vals('rev'), note: L ? '为预期的 ' + Math.round(L.fRaw * 100) + '% · ' + (mv.fisc ? mv.fisc.y + ' 年财力 ×' + mv.fisc.f.toFixed(2) : '') : '' }),
      kpi({ icon: 'metro', badge: 'b-teal', label: '交通对经济', value: pctS(mv.te.eff - 1, 2), vals: vals('te'), note: '当前交通效率 ' + pctS(mv.te.now - 1, 2) }),
      kpi({ icon: 'bolt', badge: mv.shocks.length ? 'b-orange' : 'b-slate', label: '经济事件', value: String(mv.shocks.length), unit: '项影响中', vals: [], note: mv.shocks.length ? mv.shocks.map(function (s) { return s.ev.title.replace(/^模拟：/, ''); }).slice(0, 2).join('、') : (mv.sim ? '模拟阶段' : '暂无') }));
    el.appendChild(grid);
    const cg = h('div', { class: 'chart-grid' });
    const rows = recs.map(function (r) { return { lab: r.y + ' 年' + (r.part ? '（' + r.n + ' 个月）' : '') + (r.sim ? ' · 模拟' : ''), x: String(r.y), r: r }; });
    const fcRow = { lab: fc.y + ' 年 · 预测', x: String(fc.y), r: null };
    const all = rows.concat([fcRow]);
    cg.append(lineChart({ title: '地图范围 GDP', sub: '名义值按当年价格；实际值按 ' + base + ' 年价格（剔除价格变化）。最后一点为本年预测', icon: 'trend', labels: all, xs: all.map(function (o) { return o.x; }), tips: all.map(function (o) { return o.lab; }),
      series: [{ name: '名义 GDP', color: P[0], vals: rows.map(function (o) { return cv(o.r.nom); }).concat([cv(fc.nom)]) }, { name: '实际 GDP（' + base + ' 年价格）', color: P[2], vals: rows.map(function (o) { return cv(o.r.real); }).concat([cv(fc.real)]) }],
      fmt: function (v) { return big(v * DV()); }, axisFmt: function (v) { return v >= 1e8 ? (v / 1e8).toFixed(1) + '万亿' : (v / 1e4).toFixed(0) + '亿'; }, empty: '至少需要两个年度的记录。' }));
    const items = recs.map(function (r) { return { lab: r.y + ' 年', x: String(r.y), v: r.growth == null ? null : r.growth, ref: CM.Macro.refAt(c, r.y) }; });
    items.push({ lab: fc.y + ' 年（预测，不含尚未发生的事件）', x: String(fc.y), v: fc.growth, fc: true, ref: CM.Macro.refAt(c, fc.y) });
    cg.append(growthChart({ title: '实际增长率', sub: '柱：本局地图范围的游戏结果（虚线柱为本年预测）' + (c.ref ? '；橙色：' + c.ref.label + '（全国 / 地区口径的近似参考，菱形为当年值，虚线为时期平均）' : ''), icon: 'chart', items: items, refLabel: c.ref ? c.ref.label : null, wide: false }));
    const anyGrant = !free && g.econ.ledger.length;
    const byY = {};
    for (const r of g.econ.ledger) byY[r.y] = (byY[r.y] || 0) + (r.grant || 0);
    cg.append(lineChart({ title: free ? '地方财政收入' : '地方财政收入与地铁拨款', sub: 'GDP 不等于财政收入；拨款只占财政收入的一部分' + (anyGrant ? '（拨款为当年已发放合计）' : ''), icon: 'bank', labels: rows, xs: rows.map(function (o) { return o.x; }), tips: rows.map(function (o) { return o.lab; }),
      series: [{ name: '地方财政收入', color: P[3], vals: rows.map(function (o) { return cv(o.r.rev); }) }].concat(anyGrant ? [{ name: '地铁拨款', color: P[1], vals: rows.map(function (o) { return byY[o.r.y] != null ? cv(byY[o.r.y]) : null; }) }] : []),
      fmt: function (v) { return big(v * DV()); }, axisFmt: function (v) { return v >= 1e8 ? (v / 1e8).toFixed(1) + '万亿' : (v / 1e4).toFixed(0) + '亿'; }, empty: '至少需要两个年度的记录。' }));
    cg.append(lineChart({ title: '交通效率与经济周期', sub: '交通效率：已计入 GDP 的生产率影响；周期与事件：经济周期与事件冲击使 GDP 偏离趋势的幅度', icon: 'pulse', labels: rows, xs: rows.map(function (o) { return o.x; }), tips: rows.map(function (o) { return o.lab; }),
      series: [{ name: '交通效率', color: P[2], vals: rows.map(function (o) { return o.r.te - 1; }) }, { name: '周期与事件', color: P[7], vals: rows.map(function (o) { return (1 + o.r.gap) * o.r.shock - 1; }) }],
      fmt: function (v) { return pctS(v, 2); }, axisFmt: function (v) { return (v * 100).toFixed(0) + '%'; }, min0: false, refs: [{ v: 0, label: '' }], empty: '至少需要两个年度的记录。' }));
    el.appendChild(cg);
  }

  // ---------- 城市纪事：里程碑书页（文字 + 简笔画）、翻页与时间轴 ----------
  let msFilter = 'all', msAt = null, msFlip = null;
  // 简笔画的笔触：轻微抖动的墨线（SVG 滤镜，全局一份）
  function ensureSketchDefs() {
    if (document.getElementById('sk-defs')) return;
    const d = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    d.id = 'sk-defs'; d.setAttribute('width', '0'); d.setAttribute('height', '0'); d.setAttribute('aria-hidden', 'true');
    d.style.position = 'absolute';
    d.innerHTML = '<filter id="skf" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves="2" seed="7"/><feDisplacementMap in="SourceGraphic" scale="2.2"/></filter>';
    document.body.appendChild(d);
  }
  // 简笔画（200×130）：墨线为当前文字色，.w 为类别色淡彩，.c 为类别色线条，.wf 为纸色填充
  const WAVES = function (y) { let s = 'M12 ' + y; for (let x = 12; x < 186; x += 24) s += 'c4-4 8-4 12 0s8 4 12 0'; return s; };
  const SK = {
    city: '<circle class="w" cx="146" cy="56" r="22"/><path d="M146 24v-7M168 36l5-5M124 36l-5-5M178 56h7M107 56h7"/><path d="M18 110h164"/><path d="M28 110V72h16v38M44 110V58h18v52M62 110V84h12v26M86 110V64h18v46M104 110V78h12v32M122 110V52h16v58M138 110V88h14v22M160 110V74h16v36"/><path d="M50 66h6M50 76h6M50 86h6M128 62h4M128 72h4M128 82h4M92 74h6M92 84h6"/>',
    train: '<path d="M22 120V68a78 56 0 0 1 156 0v52"/><rect class="w" x="66" y="40" width="68" height="64" rx="12"/><rect x="66" y="40" width="68" height="64" rx="12"/><rect x="76" y="50" width="48" height="22" rx="4"/><path d="M100 50v22M86 34h28"/><circle cx="81" cy="88" r="4"/><circle cx="119" cy="88" r="4"/><path d="M78 104l-16 16M122 104l16 16M58 120h84"/>',
    xfer: '<path class="c" d="M14 40C70 40 120 92 186 92" stroke-width="7"/><path d="M14 94C70 94 120 40 186 40" stroke-width="7" opacity=".45"/><circle class="wf" cx="100" cy="66" r="16"/><path d="M92 62h15l-4-4M108 71H93l4 4"/>',
    cross: '<path class="w" d="M10 96h180v26H10z"/><path d="' + WAVES(106) + '"/><path d="M10 74h180"/><path d="M30 74c20-34 50-34 70 0c20-34 50-34 70 0"/><path d="M30 74v24M100 74v24M170 74v24"/><rect class="w" x="54" y="57" width="72" height="14" rx="5"/><rect x="54" y="57" width="72" height="14" rx="5"/><path d="M64 63h8M80 63h8M96 63h8M112 63h8"/>',
    loop: '<ellipse class="c" cx="100" cy="66" rx="74" ry="42" stroke-width="6"/><rect x="70" y="52" width="16" height="30" rx="2"/><rect x="92" y="42" width="16" height="40" rx="2"/><rect x="114" y="56" width="16" height="26" rx="2"/><circle class="wf" cx="26" cy="66" r="6"/><circle class="wf" cx="174" cy="66" r="6"/><circle class="wf" cx="100" cy="24" r="6"/><circle class="wf" cx="100" cy="108" r="6"/>',
    km: '<path d="M58 124L94 28M142 124L106 28"/><path d="M65 108h70M71 91h58M77 76h46M82 63h36M87 51h26M91 41h18"/><path d="M160 116V72"/><rect class="w" x="146" y="54" width="32" height="18" rx="3"/><rect x="146" y="54" width="32" height="18" rx="3"/><path d="M154 63h16"/><path d="M18 116h40M142 116h40"/>',
    network: '<path class="c" d="M18 100L70 60h60l52-36" stroke-width="5"/><path d="M28 22l42 38 40 40 72 4" stroke-width="5" opacity=".5"/><path d="M130 60l22 50" stroke-width="5" opacity=".3"/><circle class="wf" cx="70" cy="60" r="8"/><circle class="wf" cx="130" cy="60" r="7"/><circle class="wf" cx="110" cy="100" r="6"/><circle class="wf" cx="18" cy="100" r="5"/><circle class="wf" cx="182" cy="24" r="5"/>',
    people: '<path d="M18 114h164"/><path d="M24 114V80h14v34M38 114V66h16v48M138 114V72h16v42M154 114V86h12v28M166 114V62h14v52" opacity=".5"/><circle cx="78" cy="60" r="8"/><path d="M78 68v24M78 76l-12 9M78 76l12 9M78 92l-9 18M78 92l9 18"/><circle class="w" cx="104" cy="52" r="9"/><circle cx="104" cy="52" r="9"/><path d="M104 61v30M104 70l-13 11M104 70l13 11M104 91l-10 19M104 91l10 19"/><circle cx="128" cy="64" r="7"/><path d="M128 71v21M128 78l-10 8M128 78l10 8M128 92l-8 18M128 92l8 18"/>',
    ride: '<path d="M14 100h172"/><rect class="w" x="22" y="30" width="156" height="52" rx="10"/><rect x="22" y="30" width="156" height="52" rx="10"/><path d="M36 42h22v20H36zM68 42h22v20H68zM110 42h22v20h-22zM142 42h22v20h-22z"/><path d="M99 36v42M22 72h156"/><circle cx="56" cy="106" r="4"/><path d="M56 110v12"/><circle cx="96" cy="104" r="4"/><path d="M96 108v14"/><circle cx="140" cy="106" r="4"/><path d="M140 110v12"/>',
    pie: '<circle cx="78" cy="66" r="40"/><path class="w" d="M78 66V26a40 40 0 0 1 38 28z"/><path d="M78 66V26M78 66l38-12"/><circle cx="150" cy="44" r="10"/><path d="M150 54v32M150 64l-16 13M150 64l16 13M150 86l-12 24M150 86l12 24"/>',
    pin: '<circle cx="100" cy="64" r="54" stroke-dasharray="5 7" opacity=".5"/><circle class="w" cx="100" cy="64" r="34"/><circle cx="100" cy="64" r="34" opacity=".6"/><path class="wf" d="M100 92c-14-16-22-26-22-38a22 22 0 0 1 44 0c0 12-8 22-22 38z"/><circle cx="100" cy="54" r="8"/>',
    tower: '<path d="M100 8v18M85 120L100 26l15 94M74 120h52M91 70h18M88 92h24M95 48h10"/><path class="w" d="M89 60h22v10H89z"/><path d="M28 120V92h20v28M152 120V84h22v36M16 120h168"/>',
    stadium: '<ellipse class="w" cx="100" cy="80" rx="78" ry="30"/><ellipse cx="100" cy="80" rx="78" ry="30"/><ellipse cx="100" cy="76" rx="52" ry="16"/><path d="M22 80v14c0 16 35 28 78 28s78-12 78-28V80"/><path d="M40 54V36M160 54V36M34 36h12M154 36h12"/>',
    station: '<path d="M18 112h164"/><rect class="w" x="34" y="58" width="132" height="54"/><rect x="34" y="58" width="132" height="54"/><path d="M24 60l76-36 76 36"/><circle cx="100" cy="44" r="9"/><path d="M100 39v5l3 2"/><path d="M54 78h18v34M90 78h20v34M128 78h18v34"/>',
    reclaim: '<path class="w" d="M66 84c12-16 42-24 72-20 20 3 36 10 46 20v20H66z"/><path d="M66 84c12-16 42-24 72-20 20 3 36 10 46 20"/><path d="' + WAVES(98) + '"/><path d="' + WAVES(114) + '"/><path d="M120 66V18M120 18h48M120 30l12-12M162 18v20M158 38h8M112 66h16"/>',
    news: '<rect class="w" x="40" y="20" width="120" height="94" rx="4"/><rect x="40" y="20" width="120" height="94" rx="4"/><path d="M52 34h96" stroke-width="5"/><path d="M52 50h42M52 60h42M52 70h42M52 82h96M52 92h96M52 102h68"/><rect x="104" y="46" width="44" height="28" rx="2"/><path d="M108 70l10-11 8 7 6-5 12 9"/>',
    road: '<path d="M18 100h164"/><path d="M78 100l20-60M122 100l-20-60"/><path d="M100 92v-7M100 78v-7M100 64v-6M100 52v-4"/><circle class="w" cx="152" cy="40" r="14"/><path d="M30 100c10-14 22-18 34-12M140 100c8-10 20-12 30-6" opacity=".5"/>',
  };
  function sketchKind(r) {
    const id = r.id || '';
    if (id === 'start') return 'city';
    if (id === 'inherit' || id === 'first-line') return 'train';
    if (id === 'first-xfer') return 'xfer';
    if (id === 'first-cross') return 'cross';
    if (id === 'first-loop') return 'loop';
    if (id === 'blank') return 'road';
    const pre = id.split('-')[0];
    if (pre === 'km') return 'km';
    if (pre === 'lines') return 'network';
    if (pre === 'pop') return 'people';
    if (pre === 'ride') return 'ride';
    if (pre === 'share') return 'pie';
    if (pre === 'cover') return 'pin';
    if (pre === 'reclaim') return 'reclaim';
    const t = r.title || '';
    if (pre === 'lm') {
      const lm = (CM.DATA.landmarks || []).find(function (l) { return 'lm-' + (l.id || '') === id; });
      const k = lm ? lm.kind : '';
      return k === 'stadium' ? 'stadium' : (k === 'rail' ? 'station' : 'tower');
    }
    if (/奥运|亚运|竞技|体育/.test(t)) return 'stadium';
    if (/站|新干线|铁路/.test(t)) return 'station';
    if (/塔|大厦|落成/.test(t)) return 'tower';
    if (/填海|海港|隧道/.test(t)) return 'cross';
    return 'news';
  }
  function sketch(r) { return '<svg class="sk" viewBox="0 0 200 130" aria-hidden="true"><g filter="url(#skf)">' + SK[sketchKind(r)] + '</g></svg>'; }

  function pageMilestones(g, el) {
    const MS = CM.Milestones; if (!MS) return;
    ensureSketchDefs();
    const CAT = MS.CAT, all = MS.state(g).list.slice();
    const list = all.filter(function (r) { return msFilter === 'all' || r.cat === msFilter; });
    const per = window.innerWidth < 820 ? 1 : 2;
    const real = all.filter(function (r) { return r.id !== 'start'; });
    const counts = {}; for (const r of all) counts[r.cat] = (counts[r.cat] || 0) + 1;
    const lastSpread = function () { return Math.max(0, Math.floor((list.length - 1) / per) * per); };
    if (msAt == null || msAt >= list.length) msAt = lastSpread();
    msAt = Math.floor(msAt / per) * per;
    // 顶部：书名、数量与分类筛选
    const chips = h('div', { class: 'fchips' }, [['all', '全部', null]].concat(Object.keys(CAT).map(function (k) { return [k, CAT[k].name, CAT[k].color]; })).map(function (o) {
      return h('button', { class: 'fchip' + (msFilter === o[0] ? ' on' : ''), 'data-silent': '1', onclick: function () { if (msFilter === o[0]) return; msFilter = o[0]; msAt = null; CM.Sound && CM.Sound.play('soft'); refresh(true); } },
        o[2] ? h('i', { style: { background: o[2] } }) : null, o[1], h('small', null, String(o[0] === 'all' ? all.length : (counts[o[0]] || 0))));
    }));
    el.appendChild(h('div', { class: 'ms-head2' },
      h('div', { class: 'ms-ttl' }, h('span', { class: 'badge b-gold' }, CM.icon('book')),
        h('div', null, h('h3', null, (CM.DATA.city || '城市') + '纪事'), h('small', null, real.length ? real.length + ' 个里程碑 · 最近：' + real[real.length - 1].title : '首条地铁开通、人口与客流跨越关口时，都会写进这本纪事'))),
      chips));
    if (!list.length) { el.appendChild(h('div', { class: 'empty-chart' }, '这一类还没有里程碑。')); return; }

    // 书：每页一个里程碑（宽屏两页一开），左右翻页
    const book = h('div', { class: 'book' + (per === 1 ? ' single' : '') });
    const prev = h('button', { class: 'book-nav', 'data-tip': '上一页', 'data-key': '←', 'aria-label': '上一页', onclick: function () { flip(-1); } }, CM.icon('arrowL'));
    const next = h('button', { class: 'book-nav', 'data-tip': '下一页', 'data-key': '→', 'aria-label': '下一页', onclick: function () { flip(1); } }, CM.icon('arrowR'));
    const tag = function (r) { return r.tag === '史实' ? h('span', { class: 'tag hist' }, '史实') : (r.tag === '模拟' ? h('span', { class: 'tag sim' }, '模拟') : null); };
    const pageEl = function (r, i) {
      const c = CAT[r.cat] || CAT.history;
      return h('article', { class: 'pg' + (r.big ? ' big' : ''), style: { '--mc': c.color } },
        h('div', { class: 'pg-top' }, h('span', { class: 'pg-date' }, r.y + ' 年 ' + r.m + ' 月'), h('span', { class: 'pg-cat' }, h('i'), c.name)),
        h('div', { class: 'pg-art', html: sketch(r) }),
        h('h3', { class: 'pg-title' }, r.title),
        r.desc ? h('p', { class: 'pg-desc' }, r.desc) : null,
        h('div', { class: 'pg-foot' }, tag(r), h('span', { class: 'grow' }), h('span', { class: 'pg-no' }, '— ' + (i + 1) + ' —')));
    };
    const blankEl = function () {
      const nx = MS.next(g);
      return h('article', { class: 'pg blank', style: { '--mc': CAT.metro.color } },
        h('div', { class: 'pg-top' }, h('span', { class: 'pg-date' }, '下一页'), h('span', { class: 'pg-cat' }, h('i'), '未完待续')),
        h('div', { class: 'pg-art', html: sketch({ id: 'blank' }) }),
        h('h3', { class: 'pg-title' }, '未完待续'),
        h('p', { class: 'pg-desc' }, '新的线路、人口与客流关口，都会写进这本纪事。'),
        nx.length ? h('div', { class: 'pg-goals' }, nx.slice(0, 3).map(function (o) {
          const f = U.clamp(o.cur / o.goal, 0, 1);
          return h('div', null, h('span', null, '下一个 · ' + o.label), h('b', null, o.text), h('div', { class: 'ms-bar' }, h('i', { style: { width: (f * 100).toFixed(1) + '%', background: o.color } })));
        })) : null);
    };
    // 翻页（v2.3）：真实的书页翻动——旧的一页绕书脊转过去，正面是旧页、背面是新页，下面露出新的一页；
    // 连续翻页时先把上一次翻页收尾。减少动态效果时直接换页
    let turning = null;
    const pagesAt = function (at) { const a = []; for (let k = 0; k < per; k++) { const i = at + k; a.push(i < list.length ? pageEl(list[i], i) : blankEl()); } return a; };
    const drawBook = function (dir, from) {
      if (turning) turning();
      prev.disabled = msAt <= 0; next.disabled = msAt + per >= list.length;
      const now = pagesAt(msAt);
      if (!dir || from == null || CM.Settings.reducedMotion()) { book.replaceChildren(h('div', { class: 'spread' }, now)); return; }
      const old = pagesAt(from), face = function (cls, pg) { return h('div', { class: 'face ' + cls }, pg || null); };
      const sp = h('div', { class: 'spread turning' });
      let leaf;
      if (per === 2) {
        if (dir > 0) { sp.append(old[0], now[1]); leaf = h('div', { class: 'leaf next' }, face('front', old[1]), face('back', now[0])); }
        else { sp.append(now[0], old[1]); leaf = h('div', { class: 'leaf prev' }, face('front', old[0]), face('back', now[1])); }
      } else { sp.append(now[0]); leaf = h('div', { class: 'leaf full ' + (dir > 0 ? 'next' : 'prev') }, face('front', old[0]), face('back')); }
      sp.appendChild(leaf);
      book.replaceChildren(sp);
      requestAnimationFrame(function () { requestAnimationFrame(function () { leaf.classList.add('go'); }); });
      let timer = 0;
      const finish = function () { clearTimeout(timer); if (turning === finish) turning = null; if (sp.isConnected) book.replaceChildren(h('div', { class: 'spread' }, pagesAt(msAt))); };
      timer = setTimeout(finish, 780);
      turning = finish;
    };
    // 时间轴：每个里程碑一个点（等间距），年份变化处标年份；当前一开的点高亮，点击跳到对应页
    const track = h('div', { class: 'tl-track' });
    const dots = [];
    let py = null;
    list.forEach(function (r, i) {
      const c = CAT[r.cat] || CAT.history;
      const b = h('button', { class: 'tl-dot' + (r.big ? ' big' : ''), role: 'tab', 'data-silent': '1', 'data-tip': r.y + '年' + r.m + '月 · ' + r.title, style: { '--mc': c.color }, onclick: function () { go2(Math.floor(i / per) * per); } }, h('i'));
      dots.push(b);
      track.appendChild(h('div', { class: 'tl-it' + (r.y !== py ? ' yr' : '') }, h('span', { class: 'tl-y' }, r.y !== py ? String(r.y) : ''), b));
      py = r.y;
    });
    const tlBox = h('div', { class: 'tl-box' }, track);
    const syncTl = function (smooth) {
      dots.forEach(function (d, i) { d.classList.toggle('on', i >= msAt && i < msAt + per); });
      const d = dots[msAt]; if (!d) return;
      const x = d.parentNode.offsetLeft - tlBox.clientWidth / 2 + 20;
      if (tlBox.scrollTo) tlBox.scrollTo({ left: Math.max(0, x), behavior: smooth ? 'smooth' : 'auto' }); else tlBox.scrollLeft = x;
    };
    const go2 = function (at) {
      at = U.clamp(at, 0, lastSpread());
      if (at === msAt) return;
      const dir = at > msAt ? 1 : -1, from = msAt;
      msAt = at; CM.Sound && CM.Sound.play('swoosh');
      drawBook(dir, from); syncTl(true);
    };
    const flip = function (dir) { go2(msAt + dir * per); };
    msFlip = flip;
    // 拖动 / 轻扫翻页
    let sx = null;
    book.addEventListener('pointerdown', function (e) { sx = e.clientX; });
    book.addEventListener('pointerup', function (e) { if (sx == null) return; const dx = e.clientX - sx; sx = null; if (Math.abs(dx) > 50) flip(dx < 0 ? 1 : -1); });
    el.appendChild(h('div', { class: 'book-area' }, prev, book, next));
    el.appendChild(h('div', { class: 'tl-wrap' }, h('div', { class: 'tl-h' }, CM.icon('calYear', 15), '时间轴', h('span', { class: 'tiny muted' }, '　点击跳到对应页；← → 或左右轻扫翻页')), tlBox));
    drawBook(0);
    requestAnimationFrame(function () { syncTl(false); });
  }
  // ---------- 城市特色：招牌大卡 → 特色线（小列车停在当前年份）→ 其余机制的图鉴。内容都由机制库生成 ----------
  let activeFind = null;
  function closeFind() {
    if (!activeFind) return;
    const {button, thumb} = activeFind;
    activeFind = null;
    button.classList.remove('live');
    button.setAttribute('aria-expanded', 'false');
    button.replaceChildren(thumb);
  }
  function findPreview(q, url) {
    const thumb = h('img', { src: url, alt: '' });
    const button = h('button', { class: 'tr-artifact', 'data-tip': '查看出土文物（示意模型）', 'aria-label': '查看出土文物', 'aria-expanded': 'false', onclick: function () {
      if (activeFind?.button === button) { closeFind(); return; }
      // 同时只展开一件文物，避免在移动端占用多个 WebGL 上下文。
      closeFind();
      button.replaceChildren();
      if (!CM.Artifact.mount(button, q.kind, q.id)) { button.appendChild(thumb); return; }
      activeFind = {button, thumb};
      button.classList.add('live');
      button.setAttribute('aria-expanded', 'true');
    } }, thumb);
    return button;
  }
  function pageTraits(g, el) {
    const T = CM.Traits, groups = T.view(g), seed = g.mapId, D = CM.DATA, mp = CM.curMap();
    const all = []; groups.forEach(function (m) { m.items.forEach(function (x) { x.mod = m; all.push(x); }); });
    const stamp = function (x) { return h('span', { class: 'tr-stamp ' + (x.state.cls || 'off') }, x.state.text); };
    const goBtn = function (x) {
      if (!x.place) return null;
      return h('button', { class: 'tr-go', 'data-tip': '在地图上看', 'aria-label': '在地图上看', onclick: function () {
        const p = x.place, u = ui; Stats.close();
        if (p.region) { const k = g.city.regions.findIndex(function (r) { return r.id === p.region; }); if (k >= 0) u.locateRegion(k); } else u.locatePoint(p.x, p.y, p.label, p.r);
      } }, CM.icon('pin', 13));
    };
    const hint = function (x) { return x.hint ? h('div', { class: 'tr-hint' + (x.hint.good ? ' good' : '') }, CM.icon(x.hint.good ? 'check' : 'clock', 12), h('span', null, x.hint.text)) : null; };
    const why = function (x) { return h('p', { class: 'tr-why' }, h('i', null, '史实'), h('span', null, x.why)); };
    // 抬头：城市与八个模块（本城没有的模块暗着，不是每座城市都要有）
    el.appendChild(h('div', { class: 'ms-head2' }, h('div', { class: 'ms-ttl' }, h('span', { class: 'badge b-violet' }, CM.icon('sparkle')),
      h('div', null, h('h3', null, (D.city || '城市') + '的城市特色'), h('small', null, mp.tagline || '')))));
    const mods = h('div', { class: 'tr-mods' });
    for (const k in T.MODULES) {
      const M = T.MODULES[k], m = groups.find(function (q) { return q.id === k; });
      mods.appendChild(h('button', { class: 'tr-mod' + (m ? ' on' : ''), disabled: m ? null : true, 'data-tip': m ? null : '这座城市没有选用这一类', 'data-silent': '1', onclick: function () {
        const t = el.querySelector('[data-mod="' + k + '"]'); if (!t) return;
        t.scrollIntoView({ behavior: CM.Settings.reducedMotion() ? 'auto' : 'smooth', block: 'center' }); t.classList.remove('flash'); void t.offsetWidth; t.classList.add('flash');
      } }, CM.icon(M.icon, 14), h('span', null, M.name), m ? h('b', null, String(m.items.length)) : null));
    }
    el.appendChild(mods);
    // 招牌
    const stars = all.filter(function (x) { return x.star; });
    if (stars.length) el.appendChild(h('div', { class: 'tr-stars n' + stars.length }, stars.map(function (x, i) {
      return h('article', { class: 'tr-star', 'data-mod': x.mod.id, style: { animationDelay: (i * 0.07) + 's' } },
        h('div', { class: 'tr-art', html: CM.Sketch.traitArt(x.use, seed + i) }), stamp(x),
        h('div', { class: 'tr-body' }, h('div', { class: 'tr-kind' }, CM.icon(x.mod.icon, 12), h('span', null, x.kind), goBtn(x)), h('h4', null, x.label), h('p', { class: 'tr-text' }, x.text), h('p', { class: 'tr-eff' }, x.effect), hint(x), why(x)));
    })));
    // 特色线：开局和史料末年是两端的终点站，中间是有年份的机制；已经过去的一段点亮，小列车停在现在
    const S = T.stops(), y0 = CM.CFG.START.y, end = Math.max((CM.CFG.growth && CM.CFG.growth.histEnd) || 2020, S.length ? S[S.length - 1].y : 0);
    if (S.length) {
      const nodes = [{ y: y0, m: 1, label: '开局', term: true }].concat(S, [{ y: end, m: 12, label: end > g.clock.y ? '史料截止' : '模拟未来', term: true }]);
      const now = g.year(), at = function (q) { return q.y + (q.m - 1) / 12; }, n = nodes.length;
      let idx = n - 1, frac = 0;
      for (let i = 0; i + 1 < n; i++) if (now < at(nodes[i + 1])) { idx = i; frac = U.clamp((now - at(nodes[i])) / Math.max(0.01, at(nodes[i + 1]) - at(nodes[i])), 0, 1); break; }
      const posOf = function (v) { return (v + 0.5) / n * 100; }, pos = posOf(idx + frac);
      const col = (D.lineColorsNice && D.lineColorsNice[0]) || '#2f7dd1';
      const line = h('div', { class: 'tr-line', style: { '--tr-c': col, minWidth: (n * 72) + 'px', gridTemplateColumns: 'repeat(' + n + ', 1fr)' } });
      line.appendChild(h('i', { class: 'tr-rail', style: { left: posOf(0) + '%', right: (100 - posOf(n - 1)) + '%' } }));
      line.appendChild(h('i', { class: 'tr-rail done', style: { left: posOf(0) + '%', width: Math.max(0, pos - posOf(0)) + '%' } }));
      nodes.forEach(function (q, i) {
        const past = i <= idx, st = q.t ? (q.use === 'foresight' ? (g.foresight && g.foresight[q.t.id] ? (g.foresight[q.t.id].hit ? 'hit' : 'miss') : '') : '') : '';
        line.appendChild(h('div', { class: 'tr-stop' + (i % 2 ? ' up' : ' down') + (past ? ' past' : '') + (q.term ? ' term' : '') + (st ? ' ' + st : ''), 'data-tip': q.t ? T.LIB[q.use].name + '：' + T.LIB[q.use].effect(q.t) : null },
          h('span', { class: 'tr-dot' }, q.t ? CM.icon(T.MODULES[T.LIB[q.use].mod].icon, 12) : null),
          h('div', { class: 'tr-lb' }, h('b', null, String(q.y)), h('span', null, q.label), q.sub ? h('small', null, q.sub) : null)));
      });
      line.appendChild(h('div', { class: 'tr-train', style: { left: pos + '%' } }, h('span', { class: 'tr-now' }, String(g.clock.y)), h('span', { class: 'tr-car', html: '<svg viewBox="0 0 44 18" width="44" height="18"><rect x="1" y="1" width="42" height="13" rx="5" fill="var(--tr-c)" stroke="#fff" stroke-width="1.2"/><rect x="6" y="4" width="7" height="5" rx="1" fill="#fff"/><rect x="17" y="4" width="7" height="5" rx="1" fill="#fff"/><rect x="28" y="4" width="10" height="5" rx="1.5" fill="#fff"/><circle cx="11" cy="15.5" r="2" fill="var(--ink,#334)"/><circle cx="33" cy="15.5" r="2" fill="var(--ink,#334)"/></svg>' })));
      el.appendChild(h('div', { class: 'tr-sec' }, h('b', null, '特色线'), h('small', null, '每一站是这座城市会遇到的一件大事，列车停在现在')));
      el.appendChild(h('div', { class: 'tr-linewrap' }, line));
    }
    // 考古发现（v3.0）：本局在保护区施工时的发现，按时间倒序；展示加成写明起止年份
    if (T.Arch && T.Arch.on()) {
      const F = (g.finds || []).slice().reverse(), now = g.year();
      el.appendChild(h('div', { class: 'tr-sec' }, h('b', null, '考古发现'), h('small', null, '在保护区确认地下工程时判定；发现后另付调查与保护费，工期不变')));
      const box = h('div', { class: 'tr-finds' });
      if (!F.length) box.appendChild(h('div', { class: 'tr-find-empty' }, '还没有发现。保护区内的地下车站和隧道在确认建设时判定，草案栏会提示概率。'));
      for (const q of F) {
        const st = !q.fac ? { cls: '', text: '已入藏' } : now < q.from ? { cls: 'info', text: Math.floor(q.from) + ' 年展出' } : now < q.to + 2 ? { cls: 'good', text: '展示中' } : { cls: '', text: '已结束' };
        // 文物缩略图（v3.0）：点开在原处转动查看
        const url = CM.Artifact ? CM.Artifact.thumb(q.kind, q.id, 64) : null;
        const drawing = !url && CM.Sketch ? CM.Sketch.traitArt('archaeo', q.id) : '';
        const pic = url ? findPreview(q, url)
          : drawing ? h('div', { class: 'tr-artifact still', html: drawing }) : h('span', { class: 'badge b-violet' }, CM.icon('search', 14));
        box.appendChild(h('article', { class: 'tr-find' + (url || drawing ? ' has-art' : '') }, pic,
          h('h4', null, h('span', null, q.site), ' · ', h('span', null, q.kind)),
          h('span', { class: 'tr-stamp ' + (st.cls || 'off') }, st.text),
          h('p', null, q.y + ' 年 ' + q.m + ' 月发现，调查与保护费 ' + U.fmtMoney(q.fee) + '。' + (q.fac ? '在' + q.facName + '展示：' + Math.floor(q.from) + '–' + Math.floor(q.to) + ' 年游客约多 ' + Math.round((q.k - 1) * 100) + '%，之后两年回落。' : '附近没有对外开放的景点，文物移交博物馆收藏。')),
          h('button', { class: 'tr-go', 'data-tip': '在地图上看', 'aria-label': '在地图上看', onclick: function () { Stats.close(); ui.locatePoint(q.x, q.yy, q.site, 1.2); } }, CM.icon('pin', 13))));
      }
      el.appendChild(box);
    }
    // 其余机制
    const rest = all.filter(function (x) { return !x.star; });
    if (rest.length) {
      el.appendChild(h('div', { class: 'tr-sec' }, h('b', null, '城市图鉴'), h('small', null, '这座城市还有这些不一样的地方')));
      const seen = {};
      el.appendChild(h('div', { class: 'tr-cards' }, rest.map(function (x, i) {
        const first = !seen[x.mod.id] && !el.querySelector('.tr-star[data-mod="' + x.mod.id + '"]'); seen[x.mod.id] = 1;
        return h('article', { class: 'tr-card', 'data-mod': first ? x.mod.id : null }, h('div', { class: 'tr-thumb', html: CM.Sketch.traitArt(x.use, seed + 't' + i) }),
          h('div', { class: 'tr-body' }, h('div', { class: 'tr-kind' }, CM.icon(x.mod.icon, 12), h('span', null, x.kind), goBtn(x), stamp(x)), h('h4', null, x.label), h('p', { class: 'tr-eff' }, x.effect), hint(x), why(x)));
      })));
    }
  }
  // ---------- 运营日报（v3.5 借用 CityRail DailyService 的日粒度快照思路，按 CM 口径重写） ----------
  function pageDaily(g, el) {
    const P = pal(), all = Array.isArray(g.dailyHistory) ? g.dailyHistory : [];
    if (!all.length) {
      el.appendChild(h('div', { class: 'chart-grid' }, hbarChart({ title: '运营日报', sub: '每天 24:00 日结成功后自动记录一条', icon: 'calYear', items: [], fmt: function (v) { return U.fmtPeople(v); }, empty: '还没有已结算的完整日。点底部播放键让时间走过一天（到 24:00 日结），这里就会出现日报。' })));
      return;
    }
    const H = all.slice(-dailyRange), cur = H[H.length - 1], prev = H.length > 1 ? H[H.length - 2] : null, free = g.econ.isFree();
    const dayLab = function (r) { return r.y + '年' + r.m + '月' + r.d + '日' + (r.dt === 'we' ? ' · 周末' : ' · 工作日'); };
    const dlt = function (key, better, fmt) {
      if (!prev || cur[key] == null || prev[key] == null) return null;
      const dv = cur[key] - prev[key]; if (Math.abs(dv) < 1e-9) return { text: '与前一日持平', cls: 'muted' };
      const good = better === 'up' ? dv > 0 : dv < 0;
      return { text: '较前一日 ' + (dv > 0 ? '▲ ' : '▼ ') + fmt(Math.abs(dv)), cls: good ? 'good' : 'bad' };
    };
    const grid = h('div', { class: 'kpi-grid' });
    grid.append(
      kpi({ icon: 'train', badge: 'b-teal', label: '地铁日客运量', value: U.fmtPeople(cur.riders), unit: '人次', vals: pick(H, 'riders'), delta: dlt('riders', 'up', function (v) { return U.fmtPeople(Math.round(v)); }) }),
      kpi({ icon: 'metro', badge: 'b-blue', label: '地铁分担率', value: U.fmtPct(cur.share, 1), vals: pick(H, 'share'), delta: dlt('share', 'up', function (v) { return (v * 100).toFixed(1) + ' 个百分点'; }) }),
      kpi({ icon: 'timer', badge: 'b-orange', label: '平均通勤', value: cur.commute == null ? '—' : cur.commute.toFixed(1), unit: '分钟', vals: pick(H, 'commute'), delta: dlt('commute', 'down', function (v) { return v.toFixed(1) + ' 分钟'; }) }),
      kpi({ icon: cur.sat >= 60 ? 'smile' : (cur.sat >= 40 ? 'meh' : 'frown'), badge: cur.sat >= 60 ? 'b-green' : (cur.sat >= 40 ? 'b-orange' : 'b-red'), label: '市民满意度', value: String(Math.round(cur.sat)), unit: '/ 100', vals: pick(H, 'sat') }),
      free ? kpi({ icon: 'station', badge: 'b-slate', label: '地铁覆盖率', value: U.fmtPct(cur.coverage, 0), vals: pick(H, 'coverage') })
           : kpi({ icon: 'coin', badge: 'b-gold', label: '当日票款', value: U.fmtMoney(cur.fare || 0), vals: pick(H, 'fare'), delta: dlt('fare', 'up', function (v) { return U.fmtMoney(v); }) }),
      free ? kpi({ icon: 'traffic', badge: 'b-slate', label: '道路拥堵指数', value: cur.cong == null ? '—' : cur.cong.toFixed(2), vals: pick(H, 'cong') })
           : kpi({ icon: 'coin', badge: 'b-orange', label: '当日经营净额', value: (cur.net >= 0 ? '+' : '−') + U.fmtMoney(Math.abs(cur.net || 0)), vals: pick(H, 'net'), delta: dlt('net', 'up', function (v) { return U.fmtMoney(Math.abs(v)); }) })
    );
    el.appendChild(grid);
    el.appendChild(h('div', { class: 'row', style: { display: 'flex', gap: '6px', flexWrap: 'wrap', margin: '4px 0 2px', alignItems: 'center' } },
      ...[7, 30, 90].map(function (n) { return h('button', { class: 'btn sm' + (dailyRange === n ? ' primary' : ''), type: 'button', onclick: function () { dailyRange = n; renderBody(g, true, true); } }, '近 ' + n + ' 天'); }),
      h('span', { class: 'tiny muted' }, '最近一日：' + dayLab(cur) + ' · 共 ' + all.length + ' 天记录')));
    const xs = H.map(function (r) { return (r.m < 10 ? '0' : '') + r.m + '/' + (r.d < 10 ? '0' : '') + r.d; });
    const tips = H.map(function (r) { return r.y + '年' + r.m + '月' + r.d + '日' + (r.dt === 'we' ? ' · 周末' : ' · 工作日'); });
    const cg = h('div', { class: 'chart-grid' });
    cg.append(
      lineChart({ title: '近 ' + H.length + ' 天 · 地铁日客运量', sub: '每天 24:00 日结后的当日模拟结果（按当日类型：工作日/周末）', labels: H, xs: xs, tips: tips, series: [{ name: '地铁日客运量', color: P[0], vals: pick(H, 'riders') }], fmt: peopleFmt, axisFmt: axisPeople, area: true, int: true, icon: 'train' }),
      lineChart({ title: '近 ' + H.length + ' 天 · 票款与运营成本', sub: free ? '自由建造模式不记账' : '当日结算：票款 / 运营成本（与月账同单位）', labels: H, xs: xs, tips: tips, series: [{ name: '票款', color: P[2], vals: pick(H, 'fare') }, { name: '运营成本', color: P[1], vals: pick(H, 'ops') }], fmt: fm, axisFmt: axisYi, icon: 'wallet', empty: free ? '自由建造模式不记账。' : '至少需要两天的记录。' })
    );
    el.appendChild(cg);
    const hb = h('div', { class: 'chart-grid' });
    hb.append(
      hbarChart({ title: '最近一日 · 线路客运量', sub: dayLab(cur) + ' · 上车人次', icon: 'route', items: (cur.topLines || []).map(function (x) { return { name: x.name, v: x.v, color: x.color || P[0] }; }), fmt: function (v) { return U.fmtPeople(v); }, empty: '当日暂无线路客流数据。' }),
      hbarChart({ title: '最近一日 · 客流最高车站', sub: '进站 + 出站 + 换乘', icon: 'station', items: (cur.topStations || []).map(function (x) { return { name: x.name, v: x.v, color: P[0] }; }), fmt: function (v) { return U.fmtPeople(v); }, empty: '当日暂无车站客流数据。' })
    );
    el.appendChild(hb);
  }

  // ---------- 换乘 A-B 对比（#4 剩余项）：复用 Journey.plan(g, A, B, {per}) 的只读出行查询 ----------
  function pageCompare(g, el) {
    const net = g.model && g.model.net, C = net && net.C, list = (C && C.stations) || [], J = CM.Journey;
    if (!J || typeof J.plan !== 'function' || list.length < 2) {
      el.appendChild(h('div', { class: 'chart-grid' }, hbarChart({ title: '换乘 A-B 对比', sub: '选择两座车站，比较地铁（含换乘）、开车、公交与步行', icon: 'route', items: [], fmt: function (v) { return String(v); }, empty: list.length < 2 ? '还没有可比较的车站：先建一条至少 2 站的线路。' : '当前版本没有 Journey 查询。' })));
      return;
    }
    const valid = function (v) { return v !== '' && list[+v] != null; };
    if (!valid(cmpA)) cmpA = '0';
    if (!valid(cmpB)) cmpB = list.length > 1 ? '1' : '0';
    const idxA = +cmpA, idxB = +cmpB;
    const selOpts = function (sel) { return list.map(function (s, i) { return h('option', { value: String(i), selected: i === +sel }, (s.name || s.id || ('站' + i))); }); };
    const row = h('div', { class: 'row', style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'flex-end', margin: '4px 0 8px' } },
      h('label', { class: 'field' }, h('span', { class: 'tiny muted' }, '起点 A'), h('select', { 'data-testid': 'cmp-a', onchange: function (e) { cmpA = e.target.value; renderBody(g, true, true); } }, selOpts(cmpA))),
      h('label', { class: 'field' }, h('span', { class: 'tiny muted' }, '终点 B'), h('select', { 'data-testid': 'cmp-b', onchange: function (e) { cmpB = e.target.value; renderBody(g, true, true); } }, selOpts(cmpB))),
      h('label', { class: 'field' }, h('span', { class: 'tiny muted' }, '时段'), h('select', { 'data-testid': 'cmp-period', onchange: function (e) { cmpPer = +e.target.value; renderBody(g, true, true); } }, [['早高峰', 0], ['平峰', 1], ['晚高峰', 2], ['夜间', 3]].map(function (o) { return h('option', { value: String(o[1]), selected: cmpPer === o[1] }, o[0]); }))),
      h('button', { class: 'btn sm', type: 'button', onclick: function () { const t = cmpA; cmpA = cmpB; cmpB = t; renderBody(g, true, true); } }, '⇄ 交换 A/B'));
    el.appendChild(row);
    const a = list[idxA], b = list[idxB];
    if (idxA === idxB) { el.appendChild(h('div', { class: 'callout' }, '起点和终点是同一座车站，请选择不同的两站。')); return; }
    let out = null;
    try { out = J.plan(g, { x: a.x, y: a.y }, { x: b.x, y: b.y }, { per: cmpPer }); } catch (e) { out = null; }
    if (!out || out.ok === false) { el.appendChild(h('div', { class: 'callout warn' }, '暂时无法计算：' + ((out && out.why) || '出行数据尚未就绪，请等交通模型完成后重试。'))); return; }
    const km = out.km || 0, m = out.metro, car = out.car, bus = out.bus, walk = out.walk;
    const card = function (icon, badge, label, value, unit, note) { return kpi({ icon: icon, badge: badge, label: label, value: value, unit: unit, vals: [], note: note }); };
    const grid = h('div', { class: 'kpi-grid' });
    grid.append(
      card('metro', m ? 'b-teal' : 'b-slate', '地铁（含换乘）', m ? U.fmtNum(m.min, 1) : '—', m ? '分钟' : '', m ? ('换乘 ' + Math.max(0, m.xfers) + ' 次 · 票价 ' + U.fmtNum(m.fare || 0, 1) + ' 元') : (out.why || '无地铁方案')),
      card('car', 'b-orange', '开车', car ? U.fmtNum(car.min, 1) : '—', car ? '分钟' : '', car ? ('行驶 ' + U.fmtNum(car.km, 1) + ' km · 成本 ' + U.fmtNum(car.cost || 0, 1) + ' 元') : ''),
      card('people', 'b-blue', '公交', bus ? U.fmtNum(bus.min, 1) : '—', bus ? '分钟' : '', bus ? (bus.name || '背景公交') : ''),
      card('station', 'b-slate', '步行', U.fmtNum(walk.min, 1), '分钟', '直线 ×1.3 / 步行速度')
    );
    el.appendChild(grid);
    el.appendChild(h('div', { class: 'small muted', style: { margin: '4px 0 2px' } }, 'A ' + (a.name || '') + ' → B ' + (b.name || '') + ' · 直线 ' + U.fmtNum(km, 1) + ' km · 当前时段 ' + ['早高峰', '平峰', '晚高峰', '夜间'][cmpPer] + (out.share != null ? ' · 估算地铁分担 ' + U.fmtPct(out.share, 0) : '')));
    if (m) {
      const legs = m.legs || [];
      const box = h('div', { class: 'chart-card' }, h('h3', null, '地铁方案 · 逐段行程'), h('div', { style: { padding: '4px 2px', lineHeight: '1.7' } }, legs.map(function (l) {
        if (l.k === 'ride') return h('div', null, '🚆 乘车 ' + (l.label || '') + '：' + (l.from || '') + ' → ' + (l.to || '') + ' · ' + U.fmtNum(l.min, 1) + ' 分钟 · ' + l.stops + ' 站 · ' + U.fmtNum(l.km, 1) + ' km');
        if (l.k === 'wait') return h('div', { class: 'muted' }, '⏱ 候车 ' + (l.st || '') + '：' + U.fmtNum(l.min, 1) + ' 分钟 · ' + (l.label || ''));
        if (l.k === 'xfer') return h('div', { class: 'muted' }, '🔁 换乘 ' + (l.st || '') + (l.to ? ' → ' + l.to : '') + '：' + U.fmtNum(l.min, 1) + ' 分钟' + (l.label ? ' · ' + l.label : ''));
        if (l.k === 'walk') return h('div', { class: 'muted' }, '🚶 步行 ' + (l.to ? '到 ' + l.to : '') + '：' + U.fmtNum(l.min, 1) + ' 分钟');
        if (l.k === 'delay') return h('div', { class: 'muted' }, '＋ ' + (l.label || '额外耗时') + '：' + U.fmtNum(l.min, 1) + ' 分钟');
        return null;
      }).filter(Boolean)));
      box.appendChild(h('div', { class: 'note' }, '地铁方案合计 ' + U.fmtNum(m.min, 1) + ' 分钟 = 步行 ' + U.fmtNum(m.walk, 1) + ' + 候车 ' + U.fmtNum(m.wait, 1) + ' + 乘车 ' + U.fmtNum(m.ride, 1) + ' + 换乘 ' + U.fmtNum(m.xfer, 1) + ' + 其他 ' + U.fmtNum(m.delay, 1) + ' 分钟；票价 ' + U.fmtNum(m.fare || 0, 1) + ' 元；换乘 ' + Math.max(0, m.xfers) + ' 次。'));
      el.appendChild(box);
    }
  }

  // ---------- 客流诊断（F1）：断面满载 + OD 流向榜 + 站厅瓶颈，复用宿主 model 数据只读 ----------
  // F12：OD 弦图（Canvas 纯像素，白底；节点弧长与弦宽按聚合流量比例，双向合并）。
  function drawOdChord(canvas, chord) {
    const ctx = canvas.getContext('2d'); if (!ctx) return;
    const W = canvas.width, H = canvas.height, cx = W / 2, cy = H / 2 + 4, R = Math.min(W, H) * 0.30;
    ctx.clearRect(0, 0, W, H); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
    const nodes = (chord && chord.nodes) || [], edges = (chord && chord.edges) || [], C = pal();
    let total = 0; for (const n of nodes) total += n.total;
    if (!(total > 0) || nodes.length < 2) return;
    const gap = 0.055, usable = Math.PI * 2 - gap * nodes.length;
    let ang = -Math.PI / 2; const arcs = [];
    for (let i = 0; i < nodes.length; i++) { const span = usable * nodes[i].total / total; arcs.push({ start: ang, end: ang + span, mid: ang + span / 2, color: C[i % C.length] }); ang += span + gap; }
    const maxV = Math.max.apply(null, edges.map(function (e) { return e.v; }).concat([1]));
    const FONT = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
    ctx.lineCap = 'round';
    for (const e of edges) {
      const A = arcs[e.a], B = arcs[e.b]; if (!A || !B) continue;
      const ax = cx + Math.cos(A.mid) * R, ay = cy + Math.sin(A.mid) * R, bx = cx + Math.cos(B.mid) * R, by = cy + Math.sin(B.mid) * R;
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(cx, cy, bx, by);
      ctx.globalAlpha = 0.36; ctx.strokeStyle = A.color; ctx.lineWidth = Math.max(1.6, Math.sqrt(e.v / maxV) * 14); ctx.stroke();
    }
    ctx.globalAlpha = 1; ctx.lineWidth = 18;
    for (const a of arcs) { ctx.beginPath(); ctx.arc(cx, cy, R, a.start + 0.01, Math.max(a.start + 0.011, a.end - 0.01)); ctx.strokeStyle = a.color; ctx.stroke(); }
    for (let i = 0; i < nodes.length; i++) {
      const a = arcs[i], ca = Math.cos(a.mid), sa = Math.sin(a.mid), lx = cx + ca * (R + 24), ly = cy + sa * (R + 24);
      ctx.textAlign = ca > 0.25 ? 'left' : (ca < -0.25 ? 'right' : 'center'); ctx.textBaseline = 'middle';
      ctx.fillStyle = '#17263d'; ctx.font = '600 13px ' + FONT; ctx.fillText(String(nodes[i].name || '').slice(0, 10), lx, ly - 8);
      ctx.fillStyle = '#5d6c82'; ctx.font = '11px ' + FONT; ctx.fillText(U.fmtPeople(Math.round(nodes[i].total)) + ' · ' + U.fmtPct(nodes[i].total / Math.max(1e-9, total * 2), 1), lx, ly + 8);
    }
  }

  function pageTrafficDiag(g, el) {
    const net = g.model && g.model.net, C = net && net.C, m = g.model;
    if (!C || !C.routes || !C.routes.length) {
      el.appendChild(h('div', { class: 'chart-grid' }, hbarChart({ title: '客流诊断', sub: '断面满载 / OD 流向 / 站厅瓶颈', icon: 'people', items: [], fmt: function (v) { return String(v); }, empty: '还没有运营中的线路：先建一条至少 2 站的线路并通车后，这里会出现断面与站厅诊断。' })));
      return;
    }
    const res = m.live || (typeof m.resultsFor === 'function' ? m.resultsFor(m.dayType) : null);
    const per = res && res.per;
    if (!per || !per[0] || !per[0].load) { el.appendChild(h('div', { class: 'callout warn' }, '交通模型尚未就绪：等客流数据计算完成后这里会显示诊断。')); return; }
    const routes = C.routes;
    const ri = (tdRoute !== '' && +tdRoute >= 0 && +tdRoute < routes.length) ? +tdRoute : 0;
    if (String(ri) !== tdRoute) tdRoute = String(ri);
    const rt = routes[ri], re = net.rideEdge && net.rideEdge[ri], nSt = rt.stIdx ? rt.stIdx.length : 0;
    if (!re || nSt < 2) { el.appendChild(h('div', { class: 'callout warn' }, '这条交路还没有可用的区间数据。')); return; }
    const lineName = (rt.line && rt.line.name) || rt.label || '';
    // --- summary ---
    let maxLf = 0, maxAt = '';
    for (let r = 0; r < routes.length; r++) {
      const rr = routes[r], rre = net.rideEdge && net.rideEdge[r]; if (!rre) continue;
      const cp = m.capOf ? m.capOf(r, net) : rr.cap;
      for (let p = 0; p < 4; p++) { const pp = per[p]; if (!pp || !pp.load) continue; for (let q = 0; q < rre.length; q++) { const e = rre[q]; const load = pp.load[e] || 0; if (!(load > 0)) continue; const ff = CM.Model.dirFreq ? (CM.Model.dirFreq(pp, net, r, rr.loop ? (q & 1) : 0) || 0) : (pp.freq && pp.freq[r]) || 0; const lf = load / Math.max(1, ff * cp); if (lf > maxLf) { maxLf = lf; const rn = rr.line && rr.line.name || rr.label || ''; maxAt = rn; } } } }
    const daily = (m.daily || {});
    const sd = m.dailyStale ? null : (m.stDailyWk || m.stDaily);
    let over = 0, stationCnt = 0;
    if (sd && sd.inn) { for (let i = 0; i < C.stations.length; i++) { const tot = (sd.inn[i] || 0) + (sd.out[i] || 0) + (sd.xfer[i] || 0); if (tot <= 0) continue; stationCnt++; const ratio = CM.Model.stRatio ? CM.Model.stRatio(sd, i, C) : 0; if (ratio >= 1) over++; } }
    const grid = h('div', { class: 'kpi-grid' });
    const card = function (icon, badge, label, value, unit, note) { return kpi({ icon: icon, badge: badge, label: label, value: value, unit: unit, vals: [], note: note }); };
    grid.append(
      card('people', 'b-teal', '地铁分担率', U.fmtPct(daily.metroShare || 0, 1), '', '日均地铁出行 ' + U.fmtPeople(Math.round(daily.metro || 0)) + ' / 总出行 ' + U.fmtPeople(Math.round(daily.trips || 0))),
      card('train', maxLf > 1 ? 'b-red' : (maxLf > 0.8 ? 'b-orange' : 'b-green'), '最大断面满载（全日/四时段）', U.fmtPct(maxLf, 0), '', maxAt ? ('出现在 ' + maxAt) : '暂无断面数据'),
      card('station', over > 0 ? 'b-red' : 'b-slate', '超负荷车站（≥100%）', String(over), '站', '运营车站 ' + stationCnt + ' / 共 ' + C.stations.length + ' 站'),
      card('route', 'b-blue', '线路 / 交路', String(new Set(routes.map(function (r) { return r.lineId; })).size) + ' 线', '', routes.length + ' 条交路 · 数据口径：' + (m.dayType === 'we' ? '周末' : '工作日') + '（模型结果）')
    );
    el.appendChild(grid);
    // --- route / period / direction controls ---
    const dirName = function (v) { return rt.loop ? (v ? '逆行' : '顺行') : (v ? '下行' : '上行'); };
    const selRoute = h('select', { 'data-testid': 'td-route', onchange: function (e) { tdRoute = e.target.value; renderBody(g, true, true); } }, routes.map(function (r, i) { return h('option', { value: String(i), selected: i === ri }, ((r.line && r.line.name) || r.label || ('交路 ' + i)) + (r.label && r.line && r.label !== r.line.name ? ' · ' + r.label : '')); }));
    const selPer = h('select', { 'data-testid': 'td-period', onchange: function (e) { tdPer = +e.target.value; renderBody(g, true, true); } }, [['早高峰', 0], ['平峰', 1], ['晚高峰', 2], ['夜间', 3]].map(function (o) { return h('option', { value: String(o[1]), selected: tdPer === o[1] }, o[0]); }));
    const selDir = h('select', { 'data-testid': 'td-dir', onchange: function (e) { tdDir = +e.target.value; renderBody(g, true, true); } }, [['0'], ['1']].map(function (o) { return h('option', { value: o[0], selected: tdDir === +o[0] }, dirName(+o[0])); }));
    el.appendChild(h('div', { class: 'row', style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'flex-end', margin: '6px 0 6px' } },
      h('label', { class: 'field' }, h('span', { class: 'tiny muted' }, '线路 / 交路'), selRoute),
      h('label', { class: 'field' }, h('span', { class: 'tiny muted' }, '时段'), selPer),
      h('label', { class: 'field' }, h('span', { class: 'tiny muted' }, '方向'), selDir),
      h('span', { class: 'tiny muted' }, lineName + ' · ' + ['早高峰', '平峰', '晚高峰', '夜间'][tdPer] + ' · ' + dirName(tdDir) + (rt.loop ? '（环线）' : ''))));
    // --- section loads for selected route/period/dir ---
    const P0 = per[tdPer];
    const f = CM.Model.dirFreq ? (CM.Model.dirFreq(P0, net, ri, rt.loop ? tdDir : 0) || 0) : ((P0 && P0.freq && P0.freq[ri]) || 0);
    const cap = m.capOf ? m.capOf(ri, net) : rt.cap;
    const segList = [];
    const nameAt = function (k) { const st = C.stations[rt.stIdx[k]] || {}; return st.name || st.id || ('站' + k); };
    if (rt.loop) {
      if (tdDir === 0) { for (let k = 0; k < nSt; k++) segList.push({ from: nameAt(k), to: nameAt((k + 1) % nSt), e: re[2 * k] }); }
      else { const order = [0]; for (let k = nSt - 1; k >= 1; k--) order.push(k); for (let j = 0; j < nSt; j++) { const fromI = order[j], toI = order[(j + 1) % nSt]; segList.push({ from: nameAt(fromI), to: nameAt(toI), e: re[2 * toI + 1] }); } }
    } else if (tdDir === 0) { for (let k = 0; k < nSt - 1; k++) segList.push({ from: nameAt(k), to: nameAt(k + 1), e: re[2 * k] }); }
    else { for (let k = nSt - 2; k >= 0; k--) segList.push({ from: nameAt(k + 1), to: nameAt(k), e: re[2 * k + 1] }); }
    const segTbl = h('table', { class: 'tbl fo-tbl', 'data-testid': 'td-sections' }, h('tr', null, ['区间', '断面客流(人/时)', '频率(列/时)', '单列定员(人)', '运能(人/时)', '满载率'].map(function (x) { return h('th', null, x); })));
    for (const sg of segList) {
      const load = (P0.load && P0.load[sg.e]) || 0, capH = f * cap, lf = load / Math.max(1, capH);
      segTbl.appendChild(h('tr', null, h('td', { class: 'tp-td-left' }, sg.from + ' → ' + sg.to), h('td', null, U.fmtInt(load)), h('td', null, U.fmtNum(f, 1)), h('td', null, U.fmtInt(cap)), h('td', null, U.fmtInt(capH)), h('td', { class: lf > 1 ? 'bad' : (lf > 0.8 ? 'warn' : '') }, U.fmtPct(lf, 0) + (lf > 1 ? ' 超载' : (lf > 0.8 ? ' 拥挤' : '')))));
    }
    el.appendChild(h('div', { class: 'chart-grid' }, h('div', { class: 'chart-card' }, h('h3', null, '区间断面满载 · ' + lineName + ' · ' + ['早高峰', '平峰', '晚高峰', '夜间'][tdPer] + ' · ' + dirName(tdDir)), h('div', { class: 'tbl-wrap' }, segTbl), h('div', { class: 'note' }, '断面客流 = 宿主 model.live.per[时段].load[边]（人/时）；频率 = 该方向发车频率；满载率 = 断面客流 ÷ 运能。' + (f > 0 ? '' : ' 当前方向停运（f=0）。')))));
    // --- OD flows (zone -> nearest station aggregation) ---
    let odTop = [], odTotal = 0, odPairCount = 0, odPurposes = [], odChord = null;
    try {
      const od = m.od;
      if (od && od.start && od.dest && od.t && m.zCx && m.zCy && C.stations.length) {
        const Z = Number(m.Z) || 0, cfg = (window.CFG || (CM && CM.CFG) || {});
        let WALK = 4.5; try { WALK = (Number(cfg.walk && cfg.walk.maxAccessM) || 750) / (Number(cfg.CELL_M) || 100); } catch (eW) {}
        const zoneStation = new Int16Array(Z);
        for (let z = 0; z < Z; z++) { const zx = Number(m.zCx[z]) || 0, zy = Number(m.zCy[z]) || 0; let best = WALK, bi = -1; for (let sj = 0; sj < C.stations.length; sj++) { const sst = C.stations[sj]; const dx = (Number(sst.x) || 0) - zx, dy = (Number(sst.y) || 0) - zy; const dist = Math.sqrt(dx * dx + dy * dy); if (dist < best) { best = dist; bi = sj; } } zoneStation[z] = bi >= 0 ? bi : -1; }
        // F12：小区级 OD → 站间聚合/六类目的/弦图数据走 js/od-analytics.js 纯函数（Node 单测同源）。
        const names = C.stations.map(function (s) { return s.name || ''; });
        const oa = CM.ODAnalytics && CM.ODAnalytics.aggregateStationFlows(od.t, od.start, od.dest, zoneStation, names, 8);
        if (oa) { odPurposes = oa.purposes; odTotal = oa.total; odPairCount = oa.pairCount; odChord = oa.chord; odTop = oa.pairs.slice(0, 15).map(function (x) { return { from: x.from, to: x.to, v: Math.round(x.v), share: x.share }; }); }
      }
    } catch (eOd) { odTop = []; odPurposes = []; odChord = null; }
    const odTbl = h('table', { class: 'tbl fo-tbl', 'data-testid': 'td-od' }, h('tr', null, ['#', '起点站', '终点站', '日出行需求(人次)', '占比'].map(function (x) { return h('th', null, x); })));
    if (!odTop.length) odTbl.appendChild(h('tr', null, h('td', { colspan: '5', class: 'tiny muted' }, '暂无 OD 数据（模型未就绪或车站附近没有小区）。')));
    odTop.forEach(function (x, i) { odTbl.appendChild(h('tr', null, h('td', null, String(i + 1)), h('td', null, x.from), h('td', null, x.to), h('td', null, U.fmtInt(x.v)), h('td', null, U.fmtPct(x.share, 1)))); });
    el.appendChild(h('div', { class: 'chart-grid' }, h('div', { class: 'chart-card' }, h('h3', null, 'OD 流向榜（前 15 · 小区→最近站聚合）'), h('div', { class: 'tbl-wrap' }, odTbl), h('div', { class: 'note' }, odTop.length ? ('共 ' + odPairCount + ' 对站间流向 · 需求合计 ' + U.fmtPeople(Math.round(odTotal)) + ' 人次/日。口径：宿主 model.od 的小区级出行（6 类目的合计）按「小区→步行范围内最近站点」聚合，是 mod/宿主展示用的聚合口径，不是精确站间 OD。') : '宿主 model.od 未提供可用小区 OD。'))));
    // F12：六类出行目的构成 + OD 弦图（数据与上表同源）
    const PCOL = pal(), PURP = (CM.ODAnalytics && CM.ODAnalytics.PURPOSES) || [];
    let pSum = 0; for (const v of odPurposes) pSum += Number(v) || 0;
    const pCard = h('div', { class: 'chart-card', 'data-testid': 'td-purpose-card' }, h('h3', null, '出行目的构成（模型 OD · 六类合计）'));
    if (!(pSum > 0)) pCard.appendChild(h('div', { class: 'note' }, '暂无目的构成数据（模型 OD 未就绪）。'));
    else PURP.forEach(function (p, i) {
      const v = Number(odPurposes[i]) || 0, sh = v / pSum;
      pCard.appendChild(h('div', { class: 'od-purp-row', 'data-purpose': p.key, style: { display: 'grid', gridTemplateColumns: '96px 1fr 116px', gap: '8px', alignItems: 'center', margin: '6px 0' } },
        h('span', { class: 'small' }, h('span', { class: 'dot', style: { background: PCOL[i % PCOL.length], marginRight: '6px' } }), p.name),
        h('span', { style: { height: '10px', borderRadius: '5px', background: '#eef3f8', overflow: 'hidden', display: 'block' } }, h('i', { style: { display: 'block', height: '100%', width: (sh * 100).toFixed(1) + '%', background: PCOL[i % PCOL.length], borderRadius: '5px' } })),
        h('span', { class: 'tiny muted', style: { textAlign: 'right' }, 'data-purpose-value': '1' }, U.fmtPeople(Math.round(v)) + ' · ' + U.fmtPct(sh, 1))));
    });
    pCard.appendChild(h('div', { class: 'note' }, '口径：宿主 model.od 的六类目的发生量（通勤/上学/购物与生活服务/医疗/旅游休闲/枢纽接驳）合计，是模型出行需求，不是地铁实际分担客运量。'));
    const chCard = h('div', { class: 'chart-card', 'data-testid': 'td-chord-card' }, h('h3', null, 'OD 弦图（双向合计 · 流量前 8 站）'));
    if (odChord && odChord.nodes.length >= 2 && odChord.edges.length) {
      const cv = h('canvas', { width: 860, height: 480, 'data-testid': 'td-chord', role: 'img', 'aria-label': 'OD 弦图：节点为流量前 8 站，弦宽为双向合计出行需求', style: { width: '100%', height: 'auto', display: 'block' } });
      chCard.appendChild(cv); drawOdChord(cv, odChord);
      chCard.appendChild(h('div', { class: 'note' }, '读图：外圈每段是一站，弧长按其关联流量占比；圈内每条弦连接两站，线宽为该对站双向需求合计；颜色取较小端点。仅展示流量前 8 站之间的弦，其余见左侧流向榜。'));
    } else chCard.appendChild(h('div', { class: 'note' }, '暂无足够的站间 OD 流，无法绘制弦图。'));
    el.appendChild(h('div', { class: 'chart-grid' }, pCard, chCard));
    // --- station hall bottlenecks ---
    const stRows = [];
    if (sd && sd.inn) for (let i = 0; i < C.stations.length; i++) {
      const inn = sd.inn[i] || 0, out = sd.out[i] || 0, xf = sd.xfer[i] || 0, tot = inn + out + xf; if (!(tot > 0)) continue;
      const ratio = CM.Model.stRatio ? (CM.Model.stRatio(sd, i, C) || 0) : 0;
      let worst = '';
      try { if (CM.Model.stBottleneck) { const bn = CM.Model.stBottleneck(sd, i, C); if (bn && bn.worst) worst = bn.worst.kind; } } catch (eB) {}
      if (!worst) { const gC = (C.capG && C.capG[i]) || 0, xC = (C.capX && C.capX[i]) || 0, pC = (C.capP && C.capP[i]) || 0; let rr = -1; if ((sd.gate && sd.gate[i] / Math.max(1, gC)) > rr) { rr = sd.gate[i] / Math.max(1, gC); worst = 'gate'; } if (sd.xp && (sd.xp[i] || 0) / Math.max(1, xC) > rr) { rr = (sd.xp[i] || 0) / Math.max(1, xC); worst = 'xfer'; } if (sd.plat && (sd.plat[i] || 0) / Math.max(1, pC) > rr) { rr = (sd.plat[i] || 0) / Math.max(1, pC); worst = 'plat'; } }
      const kindName = { gate: '进出站闸机', xfer: '换乘', plat: '站台' }[worst] || '—';
      const st = C.stations[i] || {}; let ln = ''; try { const lnMap = (g.net && g.net.lines) || (net.lines) || {}; ln = Array.from((C.stationLines && C.stationLines[i]) || []).map(function (lid) { return (lnMap[lid] && lnMap[lid].name) || lid; }).join(' / '); } catch (eS) {}
      stRows.push({ i: i, name: st.name || ('站' + i), lines: ln, inn: inn, out: out, xf: xf, tot: tot, peak: sd.peak ? (sd.peak[i] || 0) : 0, ratio: ratio, worst: kindName });
    }
    stRows.sort(function (a, b) { return b.ratio - a.ratio; });
    const stTbl = h('table', { class: 'tbl fo-tbl', 'data-testid': 'td-stations' }, h('tr', null, ['车站', '线路', '日进站', '日出站', '日换乘', '日合计', '高峰小时', '综合利用率', '最紧环节'].map(function (x) { return h('th', null, x); })));
    if (!stRows.length) stTbl.appendChild(h('tr', null, h('td', { colspan: '9', class: 'tiny muted' }, '暂无站厅数据（模型未就绪或无客流）。')));
    stRows.slice(0, 15).forEach(function (x) { stTbl.appendChild(h('tr', null, h('td', { class: 'tp-td-left' }, x.name), h('td', null, x.lines), h('td', null, U.fmtPeople(Math.round(x.inn))), h('td', null, U.fmtPeople(Math.round(x.out))), h('td', null, U.fmtPeople(Math.round(x.xf))), h('td', null, U.fmtPeople(Math.round(x.tot))), h('td', null, U.fmtInt(Math.round(x.peak))), h('td', { class: x.ratio > 1 ? 'bad' : (x.ratio > 0.8 ? 'warn' : '') }, U.fmtPct(x.ratio, 0)), h('td', null, x.worst))); });
    el.appendChild(h('div', { class: 'chart-grid' }, h('div', { class: 'chart-card' }, h('h3', null, '站厅瓶颈（按综合利用率·前 15 站）'), h('div', { class: 'tbl-wrap' }, stTbl), h('div', { class: 'note' }, '数据：宿主 stDailyWk（工作日常态日汇总）；综合利用率取 进出站 / 换乘 / 站台 三项里最紧的一项（CM.Model.stRatio / stBottleneck）；利用率分档为宿主展示口径，>80% 标黄、≥100% 标红。'))));
  }

  // ---------- F2 实测运行图：从 CM.TrainHistory（真实列车 1.5s 采样）绘制 时间×站序 散点连线 ----------
  function pageActualMap(g, el) {
    const TH = CM.TrainHistory, C = g.model && g.model.net && g.model.net.C;
    const samples = TH && TH.samples ? TH.samples() : [];
    const box = h('div', { class: 'chart-card' });
    if (!C || !C.routes || samples.length < 2) {
      box.appendChild(h('h3', null, '实测运行图（来自真实运行列车）'));
      box.appendChild(h('div', { class: 'note' }, '还没有足够的运行采样。点底部播放键让城市运行几秒（采样每 1.5 秒一次，至少 2 条样本才会绘图）；只记录本次会话内存，不写存档。'));
      el.appendChild(h('div', { class: 'chart-grid' }, box));
      return;
    }
    const present = new Set(); samples.forEach(function (s) { s.trains.forEach(function (tr) { present.add(tr[1]); }); });
    const routeIdxs = Array.from(present).filter(function (i) { return C.routes[i]; });
    if (!routeIdxs.length) { box.appendChild(h('div', { class: 'note' }, '采样里还没有可用交路。')); el.appendChild(h('div', { class: 'chart-grid' }, box)); return; }
    let ri = +thRoute; if (routeIdxs.indexOf(ri) < 0) { ri = routeIdxs[0]; thRoute = String(ri); }
    const rt = C.routes[ri], n = Math.max(2, rt.stIdx ? rt.stIdx.length : 2);
    const sel = h('select', { 'data-testid': 'th-route', onchange: function (e) { thRoute = e.target.value; renderBody(g, true, true); } }, routeIdxs.map(function (i) { const r = C.routes[i], ln = (r.line && r.line.name) || r.label || ('交路 ' + i); return h('option', { value: String(i), selected: i === ri }, ln + (r.label && r.line && r.label !== r.line.name ? ' · ' + r.label : '')); }));
    box.appendChild(h('div', { class: 'row', style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '6px' } }, h('b', null, '实测运行图'), h('span', { class: 'tiny muted' }, '线路 / 交路'), sel, h('span', { class: 'tiny muted' }, '样本 ' + samples.length + ' 条')));
    const W = 900, H = 340, pl = 56, pr = 14, pt = 12, pb = 28;
    const t0 = samples[0].absMin, t1 = samples[samples.length - 1].absMin;
    const cv = h('canvas', { width: W, height: H, 'data-testid': 'th-chart', style: { width: '100%', height: 'auto', display: 'block' } });
    box.appendChild(cv);
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#c8d6e5'; ctx.fillStyle = '#5a7188'; ctx.font = '11px system-ui,sans-serif';
    ctx.beginPath(); ctx.moveTo(pl, pt); ctx.lineTo(pl, H - pb); ctx.lineTo(W - pr, H - pb); ctx.stroke();
    for (let i = 0; i < n; i++) {
      const y = pt + (1 - i / (n - 1)) * (H - pt - pb);
      ctx.strokeStyle = i === 0 || i === n - 1 ? '#c8d6e5' : '#eef3f8';
      ctx.beginPath(); ctx.moveTo(pl, y); ctx.lineTo(W - pr, y); ctx.stroke();
      if (n <= 14 || i % Math.ceil(n / 10) === 0) { let nm = ''; try { nm = (C.stations[rt.stIdx[i]] || {}).name || ''; } catch (e) {} ctx.fillStyle = '#5a7188'; ctx.fillText(nm.slice(0, 8), 4, y + 4); }
    }
    for (let k = 0; k <= 6; k++) { const x = pl + (W - pl - pr) * k / 6; const v = t0 + (t1 - t0) * k / 6; const mm = Math.round(((v % 1440) + 1440) % 1440); ctx.fillStyle = '#5a7188'; ctx.fillText((mm < 10 ? '0' : '') + Math.floor(mm / 60) + ':' + (mm % 60 < 10 ? '0' : '') + (mm % 60), x - 16, H - 8); }
    const lineCol = (((g.net.lines[rt.lineId] || {}).color) || rt.color || '#2f6fa8');
    const lastPt = {};
    for (const s of samples) {
      const x = pl + (s.absMin - t0) / Math.max(1e-6, t1 - t0) * (W - pl - pr);
      for (const tr of s.trains) {
        if (tr[1] !== ri) continue;
        const k = tr[2], rev = tr[3], st = tr[4], prog = tr[5];
        let posFrac = rev ? (n - 1) - (k + prog) : (k + prog);
        posFrac = Math.max(0, Math.min(n - 1, posFrac));
        const y = pt + (1 - posFrac / (n - 1)) * (H - pt - pb);
        const id = tr[0], key = String(id);
        ctx.fillStyle = lineCol;
        if (lastPt[key]) { ctx.strokeStyle = lineCol; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(lastPt[key][0], lastPt[key][1]); ctx.lineTo(x, y); ctx.stroke(); }
        ctx.beginPath(); ctx.arc(x, y, 2.4, 0, Math.PI * 2); ctx.fill();
        lastPt[key] = [x, y];
      }
    }
    const ids = Object.keys(lastPt).length;
    box.appendChild(h('div', { class: 'note' }, '实测：来自宿主 CM.agents 正在仿真的列车（每 1.5 秒采样，仅本会话内存，不写存档）；横轴=时间，纵轴=沿「' + ((rt.line && rt.line.name) || rt.label || '') + '」的站序位置（自下而上）。已采 ' + samples.length + ' 条样本 · 覆盖 ' + U.fmtNum(Math.max(0, t1 - t0), 1) + ' 模拟分钟 · ' + ids + ' 列车有轨迹（当前交路 ' + n + ' 站）。'));
    el.appendChild(h('div', { class: 'chart-grid' }, box));
    // 最新快照简表
    const last = samples[samples.length - 1];
    const list = last.trains.filter(function (tr) { return tr[1] === ri; });
    const stName = function (k) { try { return (C.stations[rt.stIdx[k]] || {}).name || ''; } catch (e) { return ''; } };
    const snap = h('div', { class: 'note' }, list.length ? ('最新样本：' + list.length + ' 列在线 — ' + list.slice(0, 12).map(function (tr) { return '#' + tr[0] + ' ' + (tr[4] === 2 ? '候发' : (tr[4] === 1 ? '停靠 ' : '区间 ')) + stName(tr[2]) + (tr[4] === 0 ? '→' + stName(tr[2] + 1) : ''); }).join(' · ')) : '最新样本该交路暂无在线列车。');
    el.appendChild(snap);
  }

  // ---------- F10 ATS 推演记录 → 宿主本地方案台账（读 RailOps localStorage key，只读展示 / 导出 / 清空） ----------
  function pageAtsLedger(g, el) {
    const KEY = 'railops.ats.history.v1';
    let list = [];
    try { const raw = localStorage.getItem(KEY); const arr = raw ? JSON.parse(raw) : []; if (Array.isArray(arr)) list = arr.filter(function (x) { return x && typeof x === 'object'; }); } catch (e) { list = []; }
    const box = h('div', { class: 'chart-card' });
    box.appendChild(h('div', { class: 'row', style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '6px' } },
      h('b', null, 'ATS 本地方案台账'), h('span', { class: 'tiny muted', 'data-testid': 'ats-ledger-count' }, '共 ' + list.length + ' 条 · 最新在上 · 仅本机 localStorage'),
      h('span', { class: 'grow' }),
      h('button', { class: 'btn sm', type: 'button', 'data-testid': 'ats-ledger-export', onclick: function () {
        try {
          if (!CM.Export) { ui && ui.toast && ui.toast('导出组件未加载', 'bad'); return; }
          if (!list.length) { ui && ui.toast && ui.toast('台账为空，没有可导出的记录', 'warn'); return; }
          const rows = [['日期时间', '线路', '慢车交路', '快车/区间车交路', '方向·时段', '运营窗口', '待避线', '待避次数', '越行次数', '冲突次数', '双向占用冲突', '最大单次待避', '跨日']];
          list.slice().reverse().forEach(function (x) { rows.push([(x.date || '') + ' ' + (x.time || ''), x.line || '', x.base || '', x.exp || '', (x.dirText || '') + ' · ' + (x.periodLabel || ''), x.windowText || '', x.holdModeLabel || '', x.wait == null ? '' : x.wait, x.pass == null ? '' : x.pass, x.conflict == null ? '' : x.conflict, x.cross == null ? '' : x.cross, x.maxWait || '', x.crossDay ? '是' : '']); });
          CM.Export.download(CM.Export.fileName('城市与地铁-ATS方案台账', 'csv'), CM.Export.toCsv(rows), 'text/csv;charset=utf-8');
          ui && ui.toast && ui.toast('已导出 ATS 方案台账 CSV', 'good');
        } catch (e) { ui && ui.toast && ui.toast('导出失败：' + ((e && e.message) || e), 'bad'); }
      } }, '导出 CSV'),
      h('button', { class: 'btn sm ghost', type: 'button', 'data-testid': 'ats-ledger-clear', onclick: function () {
        const doClear = function () { try { localStorage.removeItem(KEY); } catch (e) {} ui && ui.toast && ui.toast('已清空 ATS 推演记录', 'info'); renderBody(g, false, true); };
        if (ui && ui.confirm) ui.confirm('清空 ATS 推演记录？', '只清空本机浏览器 localStorage 中 RailOps ATS 页的推演记录（' + KEY + '），不影响游戏存档；清空后不可恢复。', '清空', doClear, true, 'book'); else doClear();
      } }, '清空记录')));
    if (!list.length) {
      box.appendChild(h('div', { class: 'note' }, '还没有 ATS 推演记录：在右下角「运行图」浮层 →「ATS 越行待避」页做一次推演后，会自动留存在这里（最多 60 条）。'));
      el.appendChild(h('div', { class: 'chart-grid' }, box));
      return;
    }
    const tbl = h('table', { class: 'tbl fo-tbl', 'data-testid': 'ats-ledger-table' }, h('tr', null, ['日期时间', '线路', '慢车 → 快车交路', '方向 · 时段', '运营窗口', '待避线', '待避', '越行', '冲突', '最大单次待避'].map(function (x) { return h('th', null, x); })));
    list.slice().reverse().forEach(function (x) {
      tbl.appendChild(h('tr', null, h('td', null, (x.date || '') + ' ' + (x.time || '')), h('td', null, x.line || ''), h('td', { class: 'tp-td-left' }, (x.base || '') + ' → ' + (x.exp || '')), h('td', null, (x.dirText || '') + ' · ' + (x.periodLabel || '')), h('td', null, x.windowText || ''), h('td', null, x.holdModeLabel || ''), h('td', null, String(x.wait == null ? '' : x.wait)), h('td', null, String(x.pass == null ? '' : x.pass)), h('td', { class: x.conflict > 0 ? 'bad' : '' }, String(x.conflict == null ? '' : x.conflict) + (x.cross > 0 ? '（双向 ' + x.cross + '）' : '') + (x.crossDay ? ' · 次日' : '')), h('td', null, x.maxWait || '')));
    });
    box.appendChild(h('div', { class: 'tbl-wrap' }, tbl));
    el.appendChild(h('div', { class: 'chart-grid' }, box));
  }

  // ---------- 本地成就 / 奖章 / 熟练度（借鉴 MetroPlus 里程碑分档思路；阈值、单位与熟练度为宿主设计，仅 localStorage，不发奖励不改存档） ----------
  function pageAchievements(g, el) {
    const PC = CM.ProgressionCore;
    if (!PC) { el.appendChild(h('div', { class: 'callout warn' }, '成就核心未加载。')); return; }
    let storage = null; try { storage = window.localStorage; } catch (e) {}
    const snap = PC.snapshotFromGame(g);
    let state = PC.updateState(PC.loadState(storage), snap, Date.now());
    PC.saveState(storage, state);
    const ev = PC.evaluate(state.best);
    const top = h('div', { class: 'chart-card', 'data-testid': 'ach-summary' });
    top.appendChild(h('div', { class: 'row', style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
      h('span', { class: 'badge b-gold' }, CM.icon('trophy', 16)), h('b', null, '本地荣誉'), h('span', { class: 'tiny muted', 'data-testid': 'ach-total' }, '已解锁 ' + ev.totalUnlocked + ' / ' + ev.totalBadges + ' 枚奖章'),
      h('span', { class: 'grow' }),
      h('button', { class: 'btn sm ghost', type: 'button', 'data-testid': 'ach-reset', onclick: function () {
        const doReset = function () { PC.resetState(storage); ui && ui.toast && ui.toast('已重置本地成就与熟练度', 'info'); renderBody(g, false, true); };
        if (ui && ui.confirm) ui.confirm('重置本地成就与熟练度？', '只清除本机 localStorage 的 ' + PC.KEY + '，不影响游戏存档；当前仍达到的成就会按现有进度重新记录。', '重置', doReset, true, 'trophy'); else doReset();
      } }, '重置本地荣誉')));
    top.appendChild(h('div', { class: 'note', 'data-testid': 'ach-storage-note', style: { marginTop: '6px' } }, '仅在当前浏览器本地保存（key: ' + PC.KEY + '），不上传、不写游戏存档、不发资金或改变数值。指标取历史最高值；奖章分铜 / 银 / 金三档，熟练度 1 级起、每级所需经验 = 100 × (等级−1)²。'));
    el.appendChild(h('div', { class: 'chart-grid' }, top));
    const mg = h('div', { class: 'ach-grid', 'data-testid': 'ach-medals' });
    ev.medals.forEach(function (m) {
      const card = h('div', { class: 'chart-card ach-medal' + (m.highest ? ' is-on' : ''), 'data-medal': m.id, 'data-highest': String(m.highest) });
      card.appendChild(h('div', { class: 'row', style: { display: 'flex', gap: '8px', alignItems: 'center' } }, h('span', { class: 'badge ' + (m.highest >= 3 ? 'b-gold' : (m.highest ? 'b-blue' : 'b-slate')) }, CM.icon(m.icon, 16)), h('b', { class: 'grow' }, m.name), h('span', { class: 'tiny muted' }, m.display)));
      card.appendChild(h('div', { class: 'tiny muted', style: { margin: '4px 0 6px' } }, m.desc));
      const tiers = h('div', { class: 'ach-tiers', 'data-testid': 'ach-tiers' });
      m.tiers.forEach(function (t) {
        const targetTxt = m.metric === 'bestShare' ? t.target + '%' : (t.target + ' ' + m.unit);
        tiers.appendChild(h('span', { class: 'ach-tier' + (t.on ? ' on' : ''), 'data-tier': String(t.index), 'data-on': String(t.on), title: targetTxt }, t.name + ' ' + targetTxt + (t.on ? ' ✓' : '')));
      });
      card.appendChild(tiers);
      card.appendChild(h('div', { class: 'ach-bar', style: { marginTop: '7px' } }, h('i', { style: { width: (m.progress * 100).toFixed(1) + '%' } })));
      card.appendChild(h('div', { class: 'tiny muted', style: { marginTop: '3px' } }, m.nextTarget == null ? '三档奖章已全部达成' : ('下一档：' + m.nextDisplay)));
      mg.appendChild(card);
    });
    el.appendChild(mg);
    const pg = h('div', { class: 'chart-grid', 'data-testid': 'ach-profs' });
    ev.proficiencies.forEach(function (p) {
      const card = h('div', { class: 'chart-card ach-prof', 'data-prof': p.id });
      card.appendChild(h('div', { class: 'row', style: { display: 'flex', gap: '8px', alignItems: 'center' } }, h('span', { class: 'badge b-violet' }, CM.icon(p.icon, 16)), h('b', { class: 'grow' }, p.name), h('span', { class: 'tag', 'data-prof-level': String(p.level) }, 'Lv.' + p.level)));
      card.appendChild(h('div', { class: 'tiny muted', style: { margin: '4px 0 6px' } }, p.desc));
      card.appendChild(h('div', { class: 'ach-bar' }, h('i', { style: { width: (p.progress * 100).toFixed(1) + '%' } })));
      card.appendChild(h('div', { class: 'tiny muted', style: { marginTop: '4px' } }, p.level >= 99 ? '已满级' : (p.xp + ' XP · 下一级 ' + p.nextAt + ' XP（熟练度只升不降）')));
      pg.appendChild(card);
    });
    el.appendChild(pg);
  }

  const PAGES = { overview: pageOverview, traffic: pageTraffic, daily: pageDaily, compare: pageCompare, trafficDiag: pageTrafficDiag, actualMap: pageActualMap, achievements: pageAchievements, civic: function (g, el) { if (CM.Civic) CM.Civic.render(g, el); }, atsLedger: pageAtsLedger, econ: pageEcon, finance: pageFinance, milestones: pageMilestones, traits: pageTraits, review: function (g, el) { if (CM.Review) CM.Review.page(g, el); } };
  const NOTES = {
    review: '城市进入模拟阶段时自动生成一次，不影响游戏数值；评分是游戏设定。',
    milestones: '记录建设、客流与人口的关键节点和重大事件。',
    traits: '特色来自这座城市的真实情况；数值是游戏设定，不代表真实数据。',
    econ: '每年 1 月结算上一年；参考数据为全国或地区口径。',
    daily: '每天 24:00 日结成功后记录一条（客流为当日模拟结果，票款/运营成本为当日结算值；自由建造模式不记账）；最多保留 730 天。',
    compare: '基于当前线网的只读出行查询（Journey.plan）：时段影响班次与候车；方案为模型估算，不代表某个真实乘客的路径，不写存档。',
    trafficDiag: '只读诊断：断面 = 宿主 model.live.per[时段].load ÷ (方向频率 × 单列定员)；OD 为「小区→步行范围内最近站」聚合口径（非精确站间 OD）；站厅瓶颈取 stDailyWk 工作日常态日 + stRatio/stBottleneck，利用率分档为展示口径。',
    actualMap: '实测运行图：来自宿主 CM.agents 真实运行列车的 1.5 秒采样（仅本页会话内存，不写存档）；横轴时间，纵轴沿所选交路的站序位置；只记录本次打开城市后的运行片段，暂停/重开/切城会中断或清空。',
    achievements: '本地成就/奖章/熟练度：指标取本机历史最高快照（车站/线路/列车数、单日地铁客流峰值、满意度、盈利月数、地铁分担率），存 localStorage 的 ' + ((CM.ProgressionCore && CM.ProgressionCore.KEY) || 'citymetro.local.achievements.v1') + '；仅作荣誉展示，不发资金、不影响经营数值、不写游戏存档。借鉴 MetroPlus 规格里程碑分档思路，阈值/单位/熟练度为宿主重新设计。',
    civic: '#18 玩家营造：可出资赞助尚未到历史年份且场地已成陆的地标抢先落成；也可按最早待成陆批次出资提前填海（成本 900+180×提前年数+120×项目数 万元，复用宿主 city.applyReclaim 完整更新海域/用地/道路/地标保护）。两者都计建设支出、标准模式扣资金、自由模式只记支出，随后重算交通。仅支持地图自带历史填海项目，不凭空生成新填海多边形。',
    atsLedger: '本机浏览器 localStorage（RailOps ATS 推演记录 key: railops.ats.history.v1，最多 60 条·最新在上）的只读台账：做一次 ATS 越行待避推演后自动留存；清空只清这个 key，不影响游戏存档；清除浏览器站点数据会丢失。',
    _: '按月记录，客流为周平均日。悬停查看数值。',
  };

  // ---------- 外框：窗口与标签只建一次；切换标签或刷新数据只替换内容区（不重播入场动画，图表同步绘制，不闪动） ----------
  let win = null, tabBtns = {}, tabInd = null, pngBtn = null, surfaceGuard = null;
  function build() {
    const root = ui.statsEl;
    root.innerHTML = '';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', 'stats-title');
    tabBtns = {};
    const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': '统计分类' });
    tabInd = h('span', { class: 'tabs-ind' });
    tabs.appendChild(tabInd);
    for (const t of TABS) {
      const b = h('button', { role: 'tab', 'data-silent': '1', tabindex: '-1', onclick: function () { go(t[0]); } }, CM.icon(t[2]), h('span', null, t[1]));
      tabBtns[t[0]] = b; tabs.appendChild(b);
    }
    // 方向键 / Home / End 在可见页签间移动并切换（Tab 进入当前页签，见 syncTabs 的 roving tabindex）。
    tabs.addEventListener('keydown', function (e) {
      const k = e.key;
      if (k !== 'ArrowLeft' && k !== 'ArrowRight' && k !== 'Home' && k !== 'End') return;
      const keys = TABS.map(function (t) { return t[0]; }).filter(function (x) { return tabBtns[x] && tabBtns[x].style.display !== 'none'; });
      if (!keys.length) return;
      const cur = Math.max(0, keys.indexOf(tab));
      const ni = k === 'Home' ? 0 : (k === 'End' ? keys.length - 1 : (k === 'ArrowLeft' ? (cur - 1 + keys.length) % keys.length : (cur + 1) % keys.length));
      e.preventDefault(); e.stopPropagation();
      const nk = keys[ni];
      if (nk !== tab) go(nk);
      if (tabBtns[nk]) tabBtns[nk].focus();
    });
    pngBtn = h('button', { class: 'btn sm ghost', type: 'button', 'data-testid': 'stats-export-png', title: '导出实测运行图 PNG（含标题、样本口径与时间）', onclick: function () { exportPng(); } }, '导出 PNG');
    const head = h('div', { class: 'stats-head' }, h('span', { class: 'badge b-blue' }, CM.icon('chart')), h('h2', { id: 'stats-title' }, '城市统计'), tabs, h('div', { class: 'grow' }),
      h('button', { class: 'btn sm ghost', type: 'button', 'data-testid': 'stats-open-guide', title: '运营分析口径说明（实测/推演、断面、待避线、月账）', onclick: function () { openGuide(); } }, '口径说明'),
      pngBtn,
      h('button', { class: 'btn sm', type: 'button', 'data-testid': 'stats-export-csv', title: '导出当前页 CSV', onclick: function () { exportCsv(); } }, '导出 CSV'),
      h('button', { class: 'hbtn', 'data-tip': '关闭', 'data-key': 'Esc', onclick: function () { Stats.close(); } }, CM.icon('close')));
    body = h('div', { class: 'stats-body' });
    win = h('div', { class: 'stats-win', onclick: function (e) { e.stopPropagation(); } }, head, body);
    root.appendChild(win);
    root.onclick = function () { Stats.close(); };
  }
  function syncTabs(g, instant) {
    const free = g.econ.isFree(), eco = !!(g.macro && CM.Macro);
    const noTr = !CM.Traits || !CM.Traits.view(g).length;
    if ((tab === 'finance' && free) || (tab === 'econ' && !eco) || (tab === 'traits' && noTr)) tab = 'overview';
    for (const k in tabBtns) {
      const on = k === tab;
      tabBtns[k].style.display = (k === 'finance' && free) || (k === 'econ' && !eco) || (k === 'traits' && noTr) ? 'none' : '';
      tabBtns[k].classList.toggle('on', on); tabBtns[k].setAttribute('aria-selected', on ? 'true' : 'false');
      tabBtns[k].tabIndex = on ? 0 : -1;
    }
    const b = tabBtns[tab];
    if (!b || !b.offsetWidth) return;
    if (instant) tabInd.style.transition = 'none';
    tabInd.style.width = b.offsetWidth + 'px'; tabInd.style.transform = 'translateX(' + b.offsetLeft + 'px)';
    tabInd.classList.add('ready');
    if (instant) { void tabInd.offsetWidth; tabInd.style.transition = ''; }
  }
  function renderBody(g, swap, keepScroll) {
    closeFind();
    charts = [];
    if (!PAGES[tab]) tab = 'overview';
    const page = h('div', { class: 'stats-page' + (swap ? ' swap-in' : '') });
    PAGES[tab](g, page);
    page.appendChild(h('div', { class: 'tiny muted stats-note' }, NOTES[tab] || NOTES._));
    const st = keepScroll ? body.scrollTop : 0;
    body.replaceChildren(page);
    body.dataset.tab = tab;
    if (pngBtn) pngBtn.style.display = (tab === 'actualMap' && page.querySelector('canvas[data-testid="th-chart"]')) ? '' : 'none';
    redrawCharts();
    body.scrollTop = st;
    sig = signature(g);
  }
  function render() {
    const g = game(); if (!g || !ui) return;
    if (!win || !ui.statsEl.contains(win)) build();
    syncTabs(g, true);
    renderBody(g, false, true);
  }
  function go(t) {
    if (t === tab) return;
    const g = game(); if (!g) return;
    tab = t; CM.Sound && CM.Sound.play('soft');
    syncTabs(g, false);
    renderBody(g, true, false);
  }
  // 需要重画的条件：图表最后一点是“当前”值（标注到日）；纪事页只随里程碑与主题变化
  function signature(g) {
    const th = document.documentElement.dataset.theme + '|' + AX.flag(), n = g.milestones ? g.milestones.list.length : 0;
    if (tab === 'milestones') return 'ms|' + n + '|' + th + '|' + (window.innerWidth < 820 ? 1 : 2);
    if (tab === 'traits') return 'tr|' + g.clock.y + '-' + g.clock.m + '|' + (g.foresight ? Object.keys(g.foresight).length : 0) + '|' + g.netVersion + '|' + (g.finds ? g.finds.length : 0) + '|' + th;
    if (tab === 'review') return 'rev|' + (g.cityReview ? g.cityReview.when + '|' + (g.cityReview.thumb ? 1 : 0) : 0) + '|' + th;
    if (tab === 'econ') return 'ec|' + g.clock.y + '-' + g.clock.m + '|' + (g.macro ? g.macro.rec.length + '|' + g.macro.gv : '') + '|' + th;
    if (tab === 'daily') return 'dl|' + g.clock.y + '-' + g.clock.m + '-' + g.clock.d + '|' + (g.dailyHistory ? g.dailyHistory.length : 0) + '|' + dailyRange + '|' + th;
    if (tab === 'compare') return 'cmp|' + g.clock.y + '-' + g.clock.m + '-' + g.clock.d + '|' + g.netVersion + '|' + (g.model ? g.model.version : 0) + '|' + cmpA + '|' + cmpB + '|' + cmpPer + '|' + th;
    if (tab === 'trafficDiag') return 'td|' + g.clock.y + '-' + g.clock.m + '-' + g.clock.d + '|' + (g.model ? g.model.version : 0) + '|' + g.netVersion + '|' + tdRoute + '|' + tdPer + '|' + tdDir + '|' + (g.model.dailyStale ? 0 : 1) + '|' + th;
    if (tab === 'actualMap') return 'thm|' + g.netVersion + '|' + thRoute + '|' + (CM.TrainHistory ? CM.TrainHistory.count() : 0) + '|' + th;
    if (tab === 'achievements') { const sp = (CM.ProgressionCore && CM.ProgressionCore.snapshotFromGame) ? CM.ProgressionCore.snapshotFromGame(g) : null; return 'ach|' + (sp ? Object.keys(sp).map(function (k) { return sp[k]; }).join(',') : '') + '|' + th; }
    if (tab === 'civic') return 'civ|' + g.clock.y + '-' + g.clock.m + '-' + g.clock.d + '|' + g.city.version + '|' + (g.city.geoVer || 0) + '|' + (g.econ ? Math.round(g.econ.funds || 0) : 0) + '|' + th;
    if (tab === 'atsLedger') { let raw = ''; try { raw = localStorage.getItem('railops.ats.history.v1') || ''; } catch (e) {} return 'atl|' + raw.length + '|' + raw.slice(-40) + '|' + th; }
    return g.clock.y + '-' + g.clock.m + '-' + g.clock.d + '|' + (g.model.dailyStale ? 0 : 1) + '|' + g.history.length + '|' + g.econ.ledger.length + '|' + g.netVersion + '|' + th + '|' + n;
  }
  function redrawCharts() { for (const d of charts) d(); }
  let rT = null;
  window.addEventListener('resize', function () {
    if (!isOpen) return;
    clearTimeout(rT);
    rT = setTimeout(function () { const g = game(); if (!g) return; if (signature(g) !== sig) renderBody(g, false, true); else redrawCharts(); syncTabs(g, true); }, 120);
  });
  // 纪事页：← → 翻页（统计面板打开时优先于地图平移）
  window.addEventListener('keydown', function (e) {
    if (!isOpen || tab !== 'milestones' || !msFlip || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    e.preventDefault(); e.stopPropagation();
    msFlip(e.key === 'ArrowRight' ? 1 : -1);
  }, true);
  function refresh(swap) { const g = game(); if (g && isOpen) renderBody(g, !!swap, false); }

  // ---------- F11：统计页直达「操作说明 → 运营分析与导出 · 口径说明」 ----------
  function openGuide() {
    Stats.close();
    if (ui && ui.openPage) ui.openPage('help', 'analytics', { root: true });
  }

  // ---------- F5：实测运行图 → PNG 合成（标题 + 采样口径 + Canvas 像素，不画悬停层） ----------
  function exportPng() {
    const g = game(); if (!g) return;
    const toast = function (msg, kind) { ui && ui.toast && ui.toast(msg, kind); };
    const E = CM.Export;
    if (!E || typeof E.download !== 'function' || typeof E.fileName !== 'function') { toast('导出组件未加载', 'bad'); return; }
    if (tab !== 'actualMap') { toast('当前页没有可导出的图形：PNG 仅用于实测运行图', 'warn'); return; }
    const pageEl = body && body.querySelector('.stats-page');
    const src = pageEl && pageEl.querySelector('canvas[data-testid="th-chart"]');
    if (!src || !src.width || !src.height) { toast('还没有足够的运行采样：让城市运行几秒（至少 2 条样本）再导出', 'warn'); return; }
    const TH = CM.TrainHistory, samples = TH && TH.samples ? TH.samples() : [];
    const C = g.model && g.model.net && g.model.net.C, routes = (C && C.routes) || [];
    const rt = routes[+thRoute] || routes[0];
    if (!rt || samples.length < 2) { toast('还没有足够的运行采样，暂时不能合成 PNG', 'warn'); return; }
    const lineName = (rt.line && rt.line.name) || rt.label || '线路';
    const routeLabel = rt.label && rt.label !== lineName ? rt.label : '';
    const cityName = (g.city && (g.city.name || g.city.cityName)) || g.mapId || '';
    const pad2 = function (n) { n = Math.floor(Number(n) || 0); return n < 10 ? '0' + n : '' + n; };
    const clk = g.clock || {}, minute = Number(clk.minute) || 0;
    const gameTime = (clk.y || '') + '-' + pad2(clk.m) + '-' + pad2(clk.d) + ' ' + pad2(minute / 60) + ':' + pad2(minute % 60);
    const t0 = Number(samples[0].absMin) || 0, t1 = Number(samples[samples.length - 1].absMin) || 0;
    const span = Math.max(0, t1 - t0);
    const seen = {};
    let trainCount = 0;
    for (const s of samples) for (const tr of (s.trains || [])) { if (tr[1] === (+thRoute) && !seen[tr[0]]) { seen[tr[0]] = 1; trainCount++; } }
    // 纯像素合成：不截图、不读 DOM 样式；900×340 Canvas 以 1:1 放入 932 宽卡片，离线 WebView 可直接 toBlob。
    const pad = 16, headH = 86, footH = 34;
    const bodyW = Math.max(src.width, 900);
    const W = bodyW + pad * 2, H = headH + src.height + footH;
    const out = document.createElement('canvas');
    out.width = W; out.height = H;
    const ctx = out.getContext('2d');
    if (!ctx) { toast('当前设备不支持 Canvas，无法导出 PNG', 'bad'); return; }
    const FONT = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    const title = '城市与地铁 · 实测运行图 · ' + lineName + (routeLabel ? ' · ' + routeLabel : '');
    ctx.fillStyle = '#17263d'; ctx.font = '600 16px ' + FONT;
    ctx.fillText(title, pad, 13);
    ctx.fillStyle = '#5d6c82'; ctx.font = '12px ' + FONT;
    ctx.fillText('城市 ' + (cityName || '—') + ' · 游戏时间 ' + gameTime + ' · 样本 ' + samples.length + ' 条 · 覆盖 ' + U.fmtNum(span, 1) + ' 模拟分钟 · ' + trainCount + ' 列有轨迹', pad, 39);
    ctx.fillText('只读实测：宿主 CM.agents 每 1.5 秒采样（仅本次会话内存，不写存档）· 导出于 ' + new Date().toLocaleString(), pad, 60);
    // 图表上方细线，保持白底打印/分享清晰
    ctx.strokeStyle = '#d9e3ee'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(pad, headH - 4); ctx.lineTo(W - pad, headH - 4); ctx.stroke();
    ctx.drawImage(src, pad, headH);
    ctx.fillStyle = '#8b9bab'; ctx.font = '11.5px ' + FONT; ctx.textBaseline = 'middle';
    ctx.fillText('横轴=游戏时间 · 纵轴=沿「' + lineName + '」的站序位置（自下而上）· 实测来自真实运行列车，不是时刻表推演', pad, headH + src.height + footH / 2);
    const filename = E.fileName('城市与地铁-' + (cityName ? cityName + '-' : '') + '实测运行图-' + lineName + (routeLabel ? '-' + routeLabel : ''), 'png', new Date());
    const finish = function (blob) {
      if (!blob || !blob.size) { toast('PNG 合成失败：没有生成图像数据', 'bad'); return; }
      try { E.download(filename, blob, 'image/png'); toast('已导出 ' + filename + '（' + Math.max(1, Math.round(blob.size / 1024)) + ' KB）', 'good'); }
      catch (err) { toast('PNG 导出失败：' + ((err && err.message) || err), 'bad'); }
    };
    try {
      if (out.toBlob) out.toBlob(function (blob) { finish(blob); }, 'image/png');
      else {
        // 极旧 WebView 没有 toBlob：把 dataURL 的 base64 解码为真正的 PNG 字节再走同一下载桥。
        const data = out.toDataURL('image/png'), bin = atob(data.slice(data.indexOf(',') + 1)), bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        finish(new Blob([bytes], { type: 'image/png' }));
      }
    } catch (err) { toast('PNG 合成失败：' + ((err && err.message) || err), 'bad'); }
  }

  // ---------- 导出当前页 CSV（#F5 导出中心） ----------
  function exportCsv() {
    const g = game(); if (!g) return;
    const E = CM.Export; if (!E) { ui && ui.toast && ui.toast('导出组件未加载', 'bad'); return; }
    const pad2 = function (n) { n = Number(n) || 0; return n < 10 ? '0' + n : '' + n; };
    let rows = [], name = '城市与地铁-' + tab, emptyMsg = '当前页没有可导出的数据';
    if (tab === 'daily') {
      const all = Array.isArray(g.dailyHistory) ? g.dailyHistory : [];
      if (!all.length) { ui && ui.toast && ui.toast('还没有已结算的完整日，先日结一天再导出', 'warn'); return; }
      const H = all.slice(-dailyRange);
      rows.push(['日期', '日类型', '地铁日客运量(人次)', '总出行(人次)', '地铁分担率', '票款(万元)', '运营成本(万元)', '经营净额(万元)', '满意度', '平均通勤(分)', '道路拥堵指数', '地铁覆盖率', '拥挤客公里占比', '车公里', '线路客运量排行', '客流最高车站排行']);
      for (const r of H) rows.push([
        r.y + '-' + pad2(r.m) + '-' + pad2(r.d), r.dt === 'we' ? '周末' : '工作日', r.riders, r.trips, r.share,
        r.fare == null ? '' : r.fare, r.ops == null ? '' : r.ops, r.net == null ? '' : r.net, r.sat, r.commute, r.cong, r.coverage, r.crowd, r.carKm,
        (r.topLines || []).map(function (x) { return x.name + ':' + x.v; }).join(' / '), (r.topStations || []).map(function (x) { return x.name + ':' + x.v; }).join(' / ')
      ]);
      name = '城市与地铁-运营日报';
    } else if (tab === 'compare') {
      const C = g.model && g.model.net && g.model.net.C, list = (C && C.stations) || [], J = CM.Journey;
      if (!J || list.length < 2 || !list[+cmpA] || !list[+cmpB] || cmpA === cmpB) { ui && ui.toast && ui.toast('换乘对比还没有有效的 A/B 两站', 'warn'); return; }
      const a = list[+cmpA], b = list[+cmpB]; let out = null;
      try { out = J.plan(g, { x: a.x, y: a.y }, { x: b.x, y: b.y }, { per: cmpPer }); } catch (e) { out = null; }
      if (!out || out.ok === false || !out.car) { ui && ui.toast && ui.toast('出行数据尚未就绪，暂时不能导出', 'warn'); return; }
      const m = out.metro, perLabel = ['早高峰', '平峰', '晚高峰', '夜间'][cmpPer] || '';
      rows.push(['项目', '值']);
      rows.push(['起点 A', a.name || '']); rows.push(['终点 B', b.name || '']); rows.push(['时段', perLabel]); rows.push(['直线距离(km)', out.km]);
      if (out.share != null) rows.push(['估算地铁分担', out.share]);
      if (m) {
        rows.push(['地铁-合计(分)', m.min]); rows.push(['地铁-换乘次数', Math.max(0, m.xfers)]); rows.push(['地铁-票价(元)', m.fare]); rows.push(['地铁-步行(分)', m.walk]); rows.push(['地铁-候车(分)', m.wait]); rows.push(['地铁-乘车(分)', m.ride]); rows.push(['地铁-换乘(分)', m.xfer]); rows.push(['地铁-其他(分)', m.delay]);
        for (const l of (m.legs || [])) {
          if (l.k === 'ride') rows.push(['行程-乘车', (l.label || '') + ' ' + (l.from || '') + '→' + (l.to || '') + ' ' + l.min + '分 ' + l.stops + '站 ' + l.km + 'km']);
          else if (l.k === 'wait') rows.push(['行程-候车', (l.st || '') + ' ' + l.min + '分 ' + (l.label || '')]);
          else if (l.k === 'xfer') rows.push(['行程-换乘', (l.st || '') + (l.to ? '→' + l.to : '') + ' ' + l.min + '分 ' + (l.label || '')]);
          else if (l.k === 'walk') rows.push(['行程-步行', (l.to ? '到 ' + l.to + ' ' : '') + l.min + '分']);
          else if (l.k === 'delay') rows.push(['行程-额外耗时', (l.label || '') + ' ' + l.min + '分']);
        }
      } else rows.push(['地铁', out.why || '无方案']);
      if (out.car) { rows.push(['开车(分)', out.car.min]); rows.push(['开车-里程(km)', out.car.km]); rows.push(['开车-成本(元)', out.car.cost]); }
      if (out.bus) { rows.push(['公交(分)', out.bus.min]); rows.push(['公交-名称', out.bus.name || '']); }
      if (out.walk) rows.push(['步行(分)', out.walk.min]);
      name = '城市与地铁-换乘对比';
    } else if (tab === 'finance' || tab === 'econ') {
      const E2 = g.econ || {}; const led = Array.isArray(E2.ledger) ? E2.ledger.slice() : [];
      if (E2.cur) led.push(E2.cur);
      if (E2.isFree && E2.isFree()) { ui && ui.toast && ui.toast('自由建造模式没有月账可导出', 'warn'); return; }
      if (!led.length) { ui && ui.toast && ui.toast('还没有月账记录', 'warn'); return; }
      rows.push(['年', '月', '票款(万元)', '财政拨款', '商业开发', '其他收入(奖励+合同+售车)', '运营成本', '商业运营维护', '建设支出', '月末资金', '进行中']);
      for (const r of led) rows.push([r.y, r.m, r.fare || 0, r.grant || 0, r.commerce || 0, (r.reward || 0) + (r.ppp || 0) + (r.fleetSale || 0), r.ops || 0, r.todCost || 0, r.build || 0, r.funds == null ? '' : r.funds, r.closed ? '' : '进行中']);
      name = '城市与地铁-月账';
    } else {
      const H = Array.isArray(g.history) ? g.history : [];
      if (!H.length) { ui && ui.toast && ui.toast('还没有月度历史可导出', 'warn'); return; }
      rows.push(['年', '月', '人口', '岗位', '地铁分担率', '道路拥堵指数', '平均通勤(分)', '地铁日客运量', '市民满意度', '可用资金', '地铁覆盖率', '车站数', '总出行', '拥挤占比']);
      for (const r of H) rows.push([r.y, r.m, r.pop, r.jobs, r.share, r.cong, r.commute, r.riders, r.sat, r.funds == null ? '' : r.funds, r.coverage, r.stations, r.trips, r.crowd]);
      name = '城市与地铁-月度历史';
    }
    if (!rows.length) { ui && ui.toast && ui.toast(emptyMsg, 'warn'); return; }
    try {
      const csv = E.toCsv(rows);
      E.download(E.fileName(name, 'csv'), csv, 'text/csv;charset=utf-8');
      ui && ui.toast && ui.toast('已导出 ' + name + '.csv（' + (rows.length - 1) + ' 行）', 'good');
    } catch (err) { ui && ui.toast && ui.toast('导出失败：' + ((err && err.message) || err), 'bad'); }
  }

  const Stats = {
    open: function (u, t) {
      ui = u; if (t) { tab = t; if (t === 'milestones') msAt = null; } isOpen = true;
      ui.statsEl.classList.remove('hidden'); build(); render();
      if (!surfaceGuard && CM.ModalSurface) surfaceGuard = CM.ModalSurface.guard(ui.statsEl);
      if (surfaceGuard) surfaceGuard.open();
    },
    close: function () {
      if (!isOpen) return;
      closeFind(); isOpen = false;
      if (surfaceGuard) surfaceGuard.close();
      if (ui) { ui.statsEl.classList.add('hidden'); CM.Sound && CM.Sound.play('close'); }
    },
    isOpen: function () { return isOpen; },
    redraw: function () { if (isOpen) render(); },
    tick: function () { const g = game(); if (!isOpen || !g) return; if (signature(g) !== sig) renderBody(g, false, true); },
    exportCsv: exportCsv,
    exportPng: exportPng,
  };
  CM.Stats = Stats;
})(window.CM);
