/*
 * RailOps · 客流 / 断面只读看板纯函数核心（UMD）
 * 无 DOM、无宿主依赖：浏览器页（window.RailOpsTraffic）与 Node 单测（module.exports）共用。
 *
 * 口径：全部数据来自宿主 model（只读），本模块只做整理、分档与格式化：
 * - OD：宿主 model.od 为小区级出行需求，按「小区 → 步行范围内最近站点」聚合为站间流向（mod 侧聚合口径，非精确站间 OD）；
 * - 断面：宿主 model.live.per[时段].load（每边客流，人/时）÷（频率 × 单列定员）得到区间满载率；
 * - 站厅瓶颈：宿主 model.stDailyWk（工作日常态日）的闸机 / 换乘 / 站台高峰与能力，及 CM.Model.stRatio / stBottleneck。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.RailOpsTraffic = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var PERIODS = [
    { id: 'am', label: '早高峰', idx: 0 },
    { id: 'off', label: '平峰', idx: 1 },
    { id: 'pm', label: '晚高峰', idx: 2 },
    { id: 'night', label: '夜间', idx: 3 }
  ];

  function num(v, dflt) { var n = Number(v); return isFinite(n) ? n : dflt; }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  function formatInt(n) {
    return String(Math.round(num(n, 0))).replace(/\B(?=(?:\d{3})+(?!\d))/g, ',');
  }
  function formatTrips(n) {
    var v = Math.round(num(n, 0));
    if (Math.abs(v) >= 100000000) return (v / 100000000).toFixed(2).replace(/\.?0+$/, '') + ' 亿';
    if (Math.abs(v) >= 10000) return (v / 10000).toFixed(1).replace(/\.0$/, '') + ' 万';
    return formatInt(v);
  }
  function formatPct(r, digits) {
    var v = num(r, 0) * 100;
    var d = digits == null ? 1 : digits;
    var s = v.toFixed(d);
    if (d > 0) s = s.replace(/\.?0+$/, '');
    return s + '%';
  }
  function formatLf(lf) {
    if (!isFinite(lf)) return '—';
    if (lf >= 9) return '无运力';
    return formatPct(lf, 0);
  }
  function formatFreq(f) {
    var v = Math.round(num(f, 0) * 100) / 100;
    return (v === Math.round(v) ? String(Math.round(v)) : v.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')) + ' 列/时';
  }
  function formatHeadwayFromFreq(f) {
    var v = num(f, 0);
    if (!(v > 0)) return '—';
    var min = 60 / v;
    var r = Math.round(min * 10) / 10;
    return (r === Math.round(r) ? String(Math.round(r)) : r.toFixed(1)) + ' 分';
  }

  /** 断面满载率分档：low <60% · mid 60–85% · high 85–100% · over ≥100%。 */
  function levelOf(lf) {
    var v = num(lf, 0);
    if (v >= 1) return 'over';
    if (v >= 0.85) return 'high';
    if (v >= 0.6) return 'mid';
    return 'low';
  }
  function levelText(level) {
    if (level === 'over') return '超载';
    if (level === 'high') return '拥挤';
    if (level === 'mid') return '较高';
    return '宽松';
  }
  function stationLevel(ratio) {
    var v = num(ratio, 0);
    if (v >= 1) return 'over';
    if (v >= 0.85) return 'high';
    if (v >= 0.6) return 'mid';
    return 'low';
  }
  function worstText(kind) {
    if (kind === 'xfer') return '换乘通道';
    if (kind === 'plat') return '站台';
    return '进出站闸机';
  }
  function dayTypeText(dt) {
    if (dt === 'we') return '周末';
    if (dt === 'wd') return '工作日';
    return '—';
  }

  function getSection(sections, lineId) {
    var arr = Array.isArray(sections) ? sections : [];
    for (var i = 0; i < arr.length; i++) if (arr[i] && arr[i].lineId === lineId) return arr[i];
    return arr.length ? arr[0] : null;
  }
  function getDir(section, key) {
    if (!section || !Array.isArray(section.dirs)) return null;
    for (var i = 0; i < section.dirs.length; i++) if (section.dirs[i] && section.dirs[i].key === key) return section.dirs[i];
    return section.dirs[0] || null;
  }
  function getSegments(dir, periodIdx) {
    if (!dir || !Array.isArray(dir.segments)) return [];
    var p = Math.round(clamp(num(periodIdx, 0), 0, PERIODS.length - 1));
    var segs = dir.segments[p] || [];
    return segs;
  }
  /** 某方向某时段区间列表的峰值（满载率最大的一段）。 */
  function segmentPeak(segs) {
    var out = null;
    var arr = Array.isArray(segs) ? segs : [];
    for (var i = 0; i < arr.length; i++) {
      var s = arr[i];
      if (!s) continue;
      if (!out || num(s.lf, 0) > num(out.lf, 0)) out = s;
    }
    return out;
  }

  /** 汇总摘要：日客流、地铁分担、最大断面满载与超负荷站数。 */
  function summarizeTraffic(traffic) {
    var t = traffic || {};
    var d = t.daily || null;
    var s = {
      present: !!t.present,
      ready: !!t.ready,
      stale: !!t.stale,
      dayType: t.dayType || '',
      dayTypeText: dayTypeText(t.dayType),
      trips: d ? num(d.trips, 0) : 0,
      metro: d ? num(d.metro, 0) : 0,
      metroShare: d ? num(d.metroShare, 0) : 0,
      lineCount: Array.isArray(t.sections) ? t.sections.length : 0,
      stationCount: num(t.stationCount, Array.isArray(t.stations) ? t.stations.length : 0),
      odAvailable: !!t.odAvailable,
      odTotal: num(t.odTotal, 0),
      odPairCount: num(t.odPairCount, 0),
      peakLf: null,
      overStations: 0,
      maxStation: null
    };
    var sections = Array.isArray(t.sections) ? t.sections : [];
    for (var i = 0; i < sections.length; i++) {
      var sec = sections[i];
      var dirs = Array.isArray(sec.dirs) ? sec.dirs : [];
      for (var di = 0; di < dirs.length; di++) {
        var dir = dirs[di];
        for (var p = 0; p < PERIODS.length; p++) {
          var segs = getSegments(dir, p);
          for (var k = 0; k < segs.length; k++) {
            var sg = segs[k];
            if (!sg) continue;
            var lf = num(sg.lf, 0);
            if (!s.peakLf || lf > num(s.peakLf.lf, 0)) {
              s.peakLf = {
                lf: lf, lineName: sec.lineName || '', from: sg.from || '', to: sg.to || '',
                periodLabel: PERIODS[p].label, dirText: dir.text || ''
              };
            }
          }
        }
      }
    }
    var stations = Array.isArray(t.stations) ? t.stations : [];
    for (var si = 0; si < stations.length; si++) {
      var st = stations[si];
      if (!st) continue;
      if (num(st.ratio, 0) >= 1) s.overStations++;
      if (!s.maxStation || num(st.ratio, 0) > num(s.maxStation.ratio, 0)) {
        s.maxStation = { name: st.name || '', ratio: num(st.ratio, 0), worst: st.worst || 'gate' };
      }
    }
    return s;
  }

  /** 站点筛选与排序：filter { onlyOver }，sort 'ratio' | 'total' | 'peak' | 'name'。 */
  function filterStations(stations, opts) {
    opts = opts || {};
    var arr = (Array.isArray(stations) ? stations : []).filter(function (s) {
      if (!s) return false;
      if (opts.onlyOver && !(num(s.ratio, 0) >= 1)) return false;
      return true;
    });
    return sortStations(arr, opts.sort || 'ratio');
  }
  function sortStations(stations, key) {
    var arr = (Array.isArray(stations) ? stations : []).slice();
    var k = key || 'ratio';
    arr.sort(function (a, b) {
      if (k === 'total') return (num(b.dailyTotal, 0) - num(a.dailyTotal, 0)) || (num(b.ratio, 0) - num(a.ratio, 0)) || String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN');
      if (k === 'peak') return (num(b.peak, 0) - num(a.peak, 0)) || (num(b.ratio, 0) - num(a.ratio, 0)) || String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN');
      if (k === 'name') return String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN');
      return (num(b.ratio, 0) - num(a.ratio, 0)) || (num(b.dailyTotal, 0) - num(a.dailyTotal, 0)) || String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN');
    });
    return arr;
  }

  /** OD 流向榜：按需求排序，返回前 n 条；无数据返回空数组。 */
  function topOdFlows(od, n) {
    var arr = (Array.isArray(od) ? od : []).filter(function (x) { return x && num(x.trips, 0) > 0; });
    arr.sort(function (a, b) { return (num(b.trips, 0) - num(a.trips, 0)) || String(a.from || '').localeCompare(String(b.from || ''), 'zh-CN'); });
    return arr.slice(0, n == null ? 20 : Math.max(1, Math.round(n)));
  }

  /** 区间表格式化辅助：满载率徽章档位 + 文本。 */
  function segmentBadge(seg) {
    var lf = num(seg && seg.lf, 0);
    var lv = levelOf(lf);
    return { level: lv, text: levelText(lv), lfText: formatLf(lf) };
  }

  return {
    PERIODS: PERIODS,
    formatInt: formatInt,
    formatTrips: formatTrips,
    formatPct: formatPct,
    formatLf: formatLf,
    formatFreq: formatFreq,
    formatHeadwayFromFreq: formatHeadwayFromFreq,
    levelOf: levelOf,
    levelText: levelText,
    stationLevel: stationLevel,
    worstText: worstText,
    dayTypeText: dayTypeText,
    getSection: getSection,
    getDir: getDir,
    getSegments: getSegments,
    segmentPeak: segmentPeak,
    summarizeTraffic: summarizeTraffic,
    filterStations: filterStations,
    sortStations: sortStations,
    topOdFlows: topOdFlows,
    segmentBadge: segmentBadge
  };
});
