'use strict';
/* 实测运行图数据源（F2，宿主直改，只读）
 * 每隔 SAMPLE_MS 从宿主 CM.agents 正在仿真的列车采样一次：车号、交路索引、方向、区段 k、状态、区间进度。
 * 只存内存环形缓冲（最多 MAX 条样本），不写存档、不写 localStorage；切换城市/重开一局自动清空。
 * 页面用 CM.TrainHistory.samples() 读取；count()/version()/clear() 供统计签名与界面使用。
 */
(function (CM) {
  if (!CM || CM.TrainHistory) return;
  var SAMPLE_MS = 1500, MAX = 400;
  var buf = [], sig = '', enabled = true;
  function clear() { buf.length = 0; sig = ''; }
  CM.TrainHistory = {
    MAX: MAX, SAMPLE_MS: SAMPLE_MS,
    samples: function () { return buf; },
    count: function () { return buf.length; },
    version: function () { return buf.length ? buf[buf.length - 1].id : 0; },
    clear: clear
  };
  var seq = 0;
  function tick() {
    try {
      if (!enabled) return;
      var g = CM.game, A = CM.agents;
      if (!g || !g.clock || !A || !Array.isArray(A.trains)) return;
      if (g.jumping || g.pending) return;
      if (!(Number(g.speed) > 0)) return;          // 暂停时不再新增重复样本
      var C = A.netRef && A.netRef.C; if (!C || !Array.isArray(C.routes)) return;
      var mapId = g.mapId || '';
      if (sig !== mapId) { clear(); sig = mapId; }
      var c = g.clock, absMin = ((c.y * 372 + c.m * 31 + c.d) * 1440) + (Number(c.minute) || 0);
      var list = [];
      for (var i = 0; i < A.trains.length; i++) {
        var t = A.trains[i]; if (!t || t.dying || !t.g || !t.g.rt) continue;
        var gr = t.g, rt = gr.rt, legs = gr.legs || [];
        var li = Math.max(0, Math.min(legs.length - 1, Number(t.leg) || 0)), L = legs[li]; if (!L) continue;
        var k = Number(L.k) || 0, rev = !!L.rev, T = Number(L.T) || 0, tt = Number(t.t) || 0;
        var st = tt < 0 ? 2 : (tt >= T ? 1 : 0); // 0 run / 1 dwell / 2 hold
        var prog = st === 2 ? 0 : (st === 1 ? 1 : (T > 0 ? Math.max(0, Math.min(1, tt / T)) : 0));
        list.push([t.id != null ? Number(t.id) || 0 : 0, Number(gr.r) || 0, k, rev ? 1 : 0, st, Math.round(prog * 100) / 100]);
      }
      buf.push({ id: ++seq, absMin: absMin, dayMin: Number(c.minute) || 0, y: c.y, m: c.m, d: c.d, ts: Date.now(), trains: list });
      if (buf.length > MAX) buf.shift();
    } catch (e) { /* 采样失败不影响主循环 */ }
  }
  window.setInterval(tick, SAMPLE_MS);
})(window.CM);
