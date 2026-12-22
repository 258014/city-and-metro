'use strict';
/* 宿主 OD 聚合纯函数核心（F12；无 DOM / 无全局状态，Node 回归见 scripts/test-host-od.mjs）
 * 输入 = 宿主 model.od 的小区级有向流；输出 = 站间聚合（小区→最近站）、六类目的合计与弦图数据。
 * 口径：这是「小区→步行范围内最近站」的展示聚合，不是闸机精确站间 OD，也不是个人轨迹。
 */
(function (CM) {
  'use strict';
  var PURPOSES = [
    { key: 'hw', name: '通勤' }, { key: 'sc', name: '上学' }, { key: 'sh', name: '购物与生活服务' },
    { key: 'md', name: '医疗' }, { key: 'lz', name: '旅游休闲' }, { key: 'hb', name: '枢纽接驳' }
  ];
  function num(v) { v = Number(v); return isFinite(v) ? v : 0; }

  /** 把小区级 OD 聚合成站间有向流、六类目的合计、以及无向弦图节点/边。 */
  function aggregateStationFlows(odT, start, dest, zoneStation, stationNames, maxNodes) {
    var out = { total: 0, pairCount: 0, purposes: [], pairs: [], chord: { nodes: [], edges: [] } };
    if (!Array.isArray(odT) || !start || !dest || !zoneStation) return out;
    var NQ = odT.length, names = stationNames || [], Z = zoneStation.length, S = names.length;
    for (var q0 = 0; q0 < NQ; q0++) out.purposes.push(0);
    var pairMap = {};
    for (var oz = 0; oz < Z; oz++) {
      var so = zoneStation[oz]; if (!(so >= 0 && so < S)) continue;
      var k0 = num(start[oz]), k1 = num(start[oz + 1]);
      if (k0 < 0) k0 = 0; if (k1 > dest.length) k1 = dest.length;
      for (var kk = k0; kk < k1; kk++) {
        var dz = Number(dest[kk]); if (!(dz >= 0 && dz < Z)) continue;
        var sdz = zoneStation[dz]; if (!(sdz >= 0 && sdz < S) || sdz === so) continue;
        var v = 0;
        for (var q = 0; q < NQ; q++) {
          var arr = odT[q], vq = arr ? num(arr[kk]) : 0;
          if (vq > 0) { out.purposes[q] += vq; v += vq; }
        }
        if (!(v > 0)) continue;
        var key = so + '|' + sdz;
        if (!pairMap[key]) { pairMap[key] = { f: so, t: sdz, v: 0 }; out.pairCount++; }
        pairMap[key].v += v; out.total += v;
      }
    }
    var directed = Object.keys(pairMap).map(function (k) { return pairMap[k]; });
    directed.sort(function (a, b) { return b.v - a.v; });
    out.pairs = directed.map(function (x) {
      return { f: x.f, t: x.t, from: names[x.f] || ('站' + x.f), to: names[x.t] || ('站' + x.t), v: x.v, share: out.total > 0 ? x.v / out.total : 0 };
    });
    // 弦图边：同一对站双向合并；节点按关联流量取前 N，弧长与边宽按流量比例。
    var und = {}, nodeTot = {};
    for (var i = 0; i < directed.length; i++) {
      var e = directed[i], a = Math.min(e.f, e.t), b = Math.max(e.f, e.t), uk = a + '|' + b;
      if (!und[uk]) und[uk] = { a: a, b: b, v: 0 };
      und[uk].v += e.v; nodeTot[a] = (nodeTot[a] || 0) + e.v; nodeTot[b] = (nodeTot[b] || 0) + e.v;
    }
    var top = Object.keys(nodeTot).map(Number).sort(function (a, b) { return nodeTot[b] - nodeTot[a] || a - b; });
    top = top.slice(0, Math.max(2, Number(maxNodes) || 8));
    var local = {}; top.forEach(function (idx, k) { local[idx] = k; out.chord.nodes.push({ idx: idx, name: names[idx] || ('站' + idx), total: nodeTot[idx] }); });
    Object.keys(und).map(function (k) { return und[k]; }).sort(function (a, b) { return b.v - a.v; }).forEach(function (e) {
      if (local[e.a] != null && local[e.b] != null) out.chord.edges.push({ a: local[e.a], b: local[e.b], v: e.v });
    });
    return out;
  }
  CM.ODAnalytics = { PURPOSES: PURPOSES, aggregateStationFlows: aggregateStationFlows };
})(window.CM = window.CM || {});
