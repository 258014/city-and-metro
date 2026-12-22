'use strict';
/* MetroPlus 2.1.6 规格书参考纯函数（仅作口径校验/Node 单测；不接入宿主经济，不替换宿主票制）
 * 规格来源：8.1 fareFor/fareFactor/fareLevel、6.6 crowdPenalty、4.2 platformCap、lineVeff。
 * 单位提醒：票价返回整数日元、平台容量按每站台 len×110 人；宿主用元/万元与自己的站台模型，运行时不调用本文件。
 */
(function (CM) {
  'use strict';
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
  /** 8.1：默认 base=180 円、perKm=25 円；3 km 内 180，6 km 255，10 km 360；四舍五入到 10 円。 */
  function fareFor(km, base, perKm) {
    base = num(base, 180); perKm = num(perKm, 25);
    return Math.round((base + perKm * Math.max(0, num(km, 0) - 3)) / 10) * 10;
  }
  /** 8.1：6 km 参考票价（默认 330 円），用于 fareFactor 与 fareLevel。 */
  function fareLevel(base, perKm) { return num(base, 180) + num(perKm, 25) * 6; }
  /** 8.1：需求总量对票价的弹性系数，clamp 到 .4..1.4。 */
  function fareFactor(cur, ref) { ref = num(ref, 330); return clamp(1 + (ref - num(cur, ref)) / ref * 0.6, 0.4, 1.4); }
  /** 6.6：车内拥挤惩罚；f=车内人数/定员。 */
  function crowdPenalty(f) {
    f = num(f, 0);
    if (f <= 1) return 0;
    if (f <= 1.5) return (f - 1) * 0.2;
    if (f <= 1.8) return 0.1 + (f - 1.5) * 0.4;
    if (f <= 2) return 0.22 + (f - 1.8) * 0.65;
    return 0.35;
  }
  /** 4.2：站台容量 = 站台 P 数量 × (len||8) × 110 人。layout 是 T/P 字符串。 */
  function platformCap(layout, len) {
    var s = String(layout || 'TPT'), p = 0; for (var i = 0; i < s.length; i++) if (s.charAt(i) === 'P') p++;
    return p * num(len, 8) * 110;
  }
  /** 7.2：线路平均旅行速度估计 m/s。 */
  function lineVeff(vmaxKmh) { return num(vmaxKmh, 0) / 3.6 * 0.62; }
  CM.MetroPlusRef = { fareFor: fareFor, fareLevel: fareLevel, fareFactor: fareFactor, crowdPenalty: crowdPenalty, platformCap: platformCap, lineVeff: lineVeff };
})(window.CM = window.CM || {});
