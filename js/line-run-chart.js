'use strict';
/* F9：线路页内嵌「实测运行图」（MetroPlus 增量移植批次；只读宿主真实列车样本）
 * CM.LineRunChart.mount(container, g, lineId) → 只显示该线路交路的 CM.TrainHistory 轨迹。
 * 数据仍为 1.5s 真实列车采样（本会话内存，不写存档）；不涉及 MetroPlus 的逐秒股道/闭塞仿真。
 */
(function (CM) {
  'use strict';
  function mount(container, g, lid) {
    var U = CM.U, h = U.h, TH = CM.TrainHistory, pref = null;
    if (!container || !g) return null;
    function render() {
      container.innerHTML = '';
      var samples = TH && TH.samples ? TH.samples() : [];
      var C = g.model && g.model.net && g.model.net.C, routes = (C && C.routes) || [];
      var present = {};
      for (var si = 0; si < samples.length; si++) for (var ti = 0; ti < samples[si].trains.length; ti++) {
        var ridx = samples[si].trains[ti][1], r = routes[ridx];
        if (r && r.lineId === lid) present[ridx] = 1;
      }
      var routeIdxs = Object.keys(present).map(Number).sort(function (a, b) { return a - b; });
      if (!C || samples.length < 2 || !routeIdxs.length) {
        container.appendChild(h('div', { class: 'note', 'data-testid': 'line-run-empty' }, '本线还没有足够的实测样本。让城市继续运行几秒（列车每 1.5 秒采样一次，至少 2 条样本且本线列车在线）；采样仅本会话内存、不写存档。'));
        return;
      }
      if (pref == null || routeIdxs.indexOf(+pref) < 0) pref = routeIdxs[0];
      var ri = +pref, rt = C.routes[ri], n = Math.max(2, rt.stIdx ? rt.stIdx.length : 2);
      var sel = h('select', { 'data-testid': 'line-run-route', 'aria-label': '选择本线交路', onchange: function (e) { pref = e.target.value; render(); } }, routeIdxs.map(function (i) {
        var r = routes[i], ln = (r.line && r.line.name) || r.label || ('交路 ' + i);
        return h('option', { value: String(i), selected: i === ri }, ln + (r.label && r.line && r.label !== r.line.name ? ' · ' + r.label : ''));
      }));
      var refresh = h('button', { class: 'btn sm ghost', type: 'button', 'data-testid': 'line-run-refresh', title: '重新读取本会话最新样本', onclick: function () { render(); } }, '刷新样本');
      container.appendChild(h('div', { class: 'row', style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '6px' } },
        h('b', null, '实测运行图 · 本线'), h('span', { class: 'tiny muted' }, '交路'), sel, h('span', { class: 'tiny muted', 'data-testid': 'line-run-count' }, '本会话样本 ' + samples.length + ' 条'), refresh));
      var W = 900, H = 340, pl = 56, pr = 14, pt = 12, pb = 28;
      var t0 = samples[0].absMin, t1 = samples[samples.length - 1].absMin;
      var cv = h('canvas', { width: W, height: H, 'data-testid': 'line-run-chart', role: 'img', 'aria-label': '实测运行图：横轴游戏时间，纵轴沿' + ((rt.line && rt.line.name) || rt.label || '本线') + '站序位置', style: { width: '100%', height: 'auto', display: 'block' } });
      container.appendChild(cv);
      var ctx = cv.getContext('2d');
      ctx.clearRect(0, 0, W, H); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = '#c8d6e5'; ctx.fillStyle = '#5a7188'; ctx.font = '11px system-ui,sans-serif';
      ctx.beginPath(); ctx.moveTo(pl, pt); ctx.lineTo(pl, H - pb); ctx.lineTo(W - pr, H - pb); ctx.stroke();
      for (var i = 0; i < n; i++) {
        var y = pt + (1 - i / (n - 1)) * (H - pt - pb);
        ctx.strokeStyle = i === 0 || i === n - 1 ? '#c8d6e5' : '#eef3f8';
        ctx.beginPath(); ctx.moveTo(pl, y); ctx.lineTo(W - pr, y); ctx.stroke();
        if (n <= 14 || i % Math.ceil(n / 10) === 0) {
          var nm = ''; try { nm = (C.stations[rt.stIdx[i]] || {}).name || ''; } catch (e) {}
          ctx.fillStyle = '#5a7188'; ctx.fillText(nm.slice(0, 8), 4, y + 4);
        }
      }
      for (var k = 0; k <= 6; k++) {
        var x = pl + (W - pl - pr) * k / 6, v = t0 + (t1 - t0) * k / 6, mm = Math.round(((v % 1440) + 1440) % 1440);
        var hh = Math.floor(mm / 60), mi = mm % 60;
        ctx.fillStyle = '#5a7188'; ctx.fillText((hh < 10 ? '0' : '') + hh + ':' + (mi < 10 ? '0' : '') + mi, x - 16, H - 8);
      }
      var lineCol = (((g.net.lines[rt.lineId] || {}).color) || rt.color || '#2f6fa8'), lastPt = {};
      for (var s2 = 0; s2 < samples.length; s2++) {
        var smp = samples[s2], xp = pl + (smp.absMin - t0) / Math.max(1e-6, t1 - t0) * (W - pl - pr);
        for (var tj = 0; tj < smp.trains.length; tj++) {
          var tr = smp.trains[tj]; if (tr[1] !== ri) continue;
          var kk = tr[2], rev = tr[3], prog = tr[5];
          var pf = rev ? (n - 1) - (kk + prog) : (kk + prog); pf = Math.max(0, Math.min(n - 1, pf));
          var yp = pt + (1 - pf / (n - 1)) * (H - pt - pb), key = String(tr[0]);
          ctx.fillStyle = lineCol;
          if (lastPt[key]) { ctx.strokeStyle = lineCol; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(lastPt[key][0], lastPt[key][1]); ctx.lineTo(xp, yp); ctx.stroke(); }
          ctx.beginPath(); ctx.arc(xp, yp, 2.4, 0, Math.PI * 2); ctx.fill(); lastPt[key] = [xp, yp];
        }
      }
      var ids = Object.keys(lastPt).length, lineName = (rt.line && rt.line.name) || rt.label || '';
      container.appendChild(h('div', { class: 'note', 'data-testid': 'line-run-note' }, '只读实测：来自宿主 CM.agents 正在仿真的本线列车（每 1.5 秒采样，仅本会话内存，不写存档）；横轴=游戏时间，纵轴=沿「' + lineName + '」的站序位置（自下而上）。已采 ' + samples.length + ' 条样本 · 覆盖 ' + U.fmtNum(Math.max(0, t1 - t0), 1) + ' 模拟分钟 · ' + ids + ' 列车有轨迹（当前交路 ' + n + ' 站）。'));
    }
    render();
    return { refresh: render };
  }
  CM.LineRunChart = { mount: mount };
})(window.CM);
