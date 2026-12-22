'use strict';
/* 本地真实线网 CSV/JSON 导入器（离线；不联网、不内置未授权数据）
 * CSV 表头：line,station,x,y[,size,type]；x/y 为当前地图网格坐标（格），同一 station 名称跨线自动共站换乘。
 * JSON：{lines:[{name,stops:[{name,x,y,size?,type?}]}]}。解析纯函数可单测；apply 才写当前游戏网络。
 */
(function (CM) {
  'use strict';
  function parseCsv(text) {
    var rows = [], row = [], cell = '', q = false;
    text = String(text || '').replace(/^\uFEFF/, '');
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some(function (x) { return String(x).trim(); })) rows.push(row); row = []; }
      else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); if (row.some(function (x) { return String(x).trim(); })) rows.push(row); }
    return rows;
  }
  var SIZES = ['S', 'M', 'L', 'XL'], TYPES = ['underground', 'surface', 'elevated'];
  function normalizeStop(o) {
    var name = String(o && o.name != null ? o.name : (o && o.station) || '').trim();
    var x = Number(o && o.x), y = Number(o && o.y), size = String((o && o.size) || 'M').toUpperCase(), type = String((o && o.type) || 'underground').toLowerCase();
    if (!name) throw new Error('站点缺少名称');
    if (!isFinite(x) || !isFinite(y)) throw new Error('站点「' + name + '」缺少有效数值坐标 x/y');
    if (SIZES.indexOf(size) < 0) size = 'M'; if (TYPES.indexOf(type) < 0) type = 'underground';
    return { name: name, x: x, y: y, size: size, type: type };
  }
  function finish(raw) {
    var lines = [], byName = {};
    raw.forEach(function (ln) {
      var name = String(ln.name || '').trim() || '未命名线路', stops = [];
      (ln.stops || []).forEach(function (st) {
        var s = normalizeStop(st);
        if (!byName[s.name]) byName[s.name] = { name: s.name, x: s.x, y: s.y, size: s.size, type: s.type };
        if (!stops.length || stops[stops.length - 1].name !== s.name) stops.push({ name: s.name });
      });
      if (stops.length >= 2) lines.push({ name: name, stops: stops });
    });
    if (!lines.length) throw new Error('没有可导入的线路：每条线至少需要 2 个不同的连续站点');
    var stations = Object.keys(byName).map(function (k) { return byName[k]; });
    return { lines: lines, stations: stations, warnings: [] };
  }
  function parseText(text) {
    var t = String(text || '').replace(/^\uFEFF/, '').trim(); if (!t) throw new Error('文件为空');
    if (t[0] === '{' || t[0] === '[') {
      var j = JSON.parse(t), arr = Array.isArray(j) ? j : (j.lines || (j.network && j.network.lines));
      if (!Array.isArray(arr) || !arr.length) throw new Error('JSON 需要 {lines:[{name,stops:[{name,x,y}]}]}');
      return finish(arr.map(function (l) { return { name: l.name || l.line, stops: (l.stops || l.stations || []).map(function (s) { return normalizeStop(s); }) }; }));
    }
    var rows = parseCsv(t).filter(function (r) { return !/^\s*#/.test(r[0] || '') && !/^\s*\/\//.test(r[0] || ''); });
    var head = rows.shift().map(function (s) { return String(s).trim().toLowerCase(); });
    var idx = { line: head.indexOf('line'), station: head.indexOf('station'), x: head.indexOf('x'), y: head.indexOf('y'), size: head.indexOf('size'), type: head.indexOf('type') };
    if (idx.line < 0 || idx.station < 0 || idx.x < 0 || idx.y < 0) throw new Error('CSV 表头需要 line,station,x,y（可选 size,type）');
    if (rows.length < 2) throw new Error('CSV 至少需要表头 + 2 个站点行');
    var raw = [], curName = null, cur = null;
    rows.forEach(function (r, ri) {
      var name = String(r[idx.line] || '').trim(); if (!name) return;
      var stop = normalizeStop({ name: r[idx.station], x: r[idx.x], y: r[idx.y], size: idx.size >= 0 ? r[idx.size] : '', type: idx.type >= 0 ? r[idx.type] : '' });
      if (name !== curName) { if (cur) raw.push(cur); cur = { name: name, stops: [] }; curName = name; }
      cur.stops.push(stop);
    });
    if (cur) raw.push(cur);
    return finish(raw);
  }
  function apply(g, plan) {
    var M = CM.Metro; if (!g || !g.net || !M) throw new Error('请先进入一座城市再导入线网');
    if (!plan || !plan.lines || !plan.lines.length) throw new Error('导入计划为空');
    var out = { stationsAdded: 0, linesAdded: 0, segmentsAdded: 0, reusedStations: 0, warnings: [] };
    var net = g.net, byName = {};
    Object.keys(net.stations || {}).forEach(function (id) { var s = net.stations[id]; if (s && s.name && !byName[s.name]) byName[s.name] = id; });
    var sid = {};
    plan.stations.forEach(function (s) {
      if (byName[s.name]) { sid[s.name] = byName[s.name]; out.reusedStations++; return; }
      var id = M.addStation(net, s.x, s.y, { size: s.size, type: s.type }, g.city); net.stations[id].name = s.name; byName[s.name] = id; sid[s.name] = id; out.stationsAdded++;
    });
    plan.lines.forEach(function (ln) {
      var lid = null; Object.keys(net.lines || {}).forEach(function (id) { if (!lid && net.lines[id] && net.lines[id].name === ln.name) lid = id; });
      if (!lid) { lid = M.newLine(net, ln.name); out.linesAdded++; }
      for (var i = 1; i < ln.stops.length; i++) {
        var a = sid[ln.stops[i - 1].name], b = sid[ln.stops[i].name]; if (!a || !b || a === b) continue;
        var type = 'underground'; plan.stations.forEach(function (s) { if (s.name === ln.stops[i].name) type = s.type; });
        var r = M.addSegment(net, lid, a, b, [], type);
        if (r && r.error) out.warnings.push(ln.name + '：' + r.error); else out.segmentsAdded++;
      }
    });
    g.netVersion = (g.netVersion || 0) + 1;
    try { g.compiled = M.compile(net, g.city); } catch (e) { out.warnings.push('线网编译：' + (e && e.message || e)); }
    try { if (g.model && g.model.setNetwork && g.compiled) g.model.setNetwork(g.compiled); } catch (e2) { /* 下次求解前由宿主自行刷新 */ }
    if (g.refreshOperations) { try { g.refreshOperations(); } catch (e3) {} }
    if (CM.ui) { try { CM.ui.markUnsaved && CM.ui.markUnsaved(); CM.ui.scheduleAutosave && CM.ui.scheduleAutosave(); CM.ui.rerenderPage && CM.ui.rerenderPage(); } catch (e4) {} }
    return out;
  }
  function summary(plan) { return plan.lines.length + ' 条线路 · ' + plan.stations.length + ' 座站（同名共站）· ' + plan.lines.map(function (l) { return l.name + ' ' + l.stops.length + ' 站'; }).join(' / '); }
  CM.NetworkImport = { parseCsv: parseCsv, parseText: parseText, summary: summary, apply: apply };

  // 设置 → 存档/数据 页入口（仅本地 FileReader 文本；不上传、不联网）
  function registerUI() {
    var UI = CM.UI, h = CM.U && CM.U.h; if (!UI || !UI.settingsExtra || !h) return;
    UI.settingsExtra.data.push(function () {
      var fileIn = h('input', { type: 'file', accept: '.csv,.json,.geojson,text/csv,application/json', 'data-testid': 'ne-file', style: { display: 'none' }, onchange: function (e) { var f = e.target.files[0]; e.target.value = ''; if (f) doFile(f); } });
      var btn = h('button', { class: 'btn sm', type: 'button', 'data-testid': 'ne-import-btn', onclick: function () { var ui = CM.ui, g = ui && ui.g && ui.g(); if (!g) { ui && ui.toast && ui.toast('请先进入城市后再导入线网', 'warn'); return; } fileIn.click(); } }, '选择 CSV/JSON 文件');
      function doFile(f) {
        var ui = CM.ui, g = ui && ui.g && ui.g(), reader = new FileReader();
        reader.onload = function () {
          var plan; try { plan = parseText(String(reader.result || '')); } catch (err) { ui && ui.toast && ui.toast('线网导入失败：' + (err && err.message || err), 'bad'); return; }
          var go = function () { try { var r = apply(g, plan); ui && ui.toast && ui.toast('已导入 ' + r.linesAdded + ' 线 / ' + r.stationsAdded + ' 站 / ' + r.segmentsAdded + ' 区间' + (r.warnings.length ? '；' + r.warnings.length + ' 条提示' : ''), r.warnings.length ? 'warn' : 'good'); } catch (err2) { ui && ui.toast && ui.toast('线网导入失败：' + (err2 && err2.message || err2), 'bad'); } };
          if (ui && ui.confirm) ui.confirm('导入线网到当前城市？', summary(plan) + '。同名站复用为换乘站；此操作立即写入当前进度并标为未保存，请先导出存档备份。', '导入', go, true, 'route'); else go();
        };
        reader.onerror = function () { ui && ui.toast && ui.toast('读取文件失败', 'bad'); };
        reader.readAsText(f, 'utf-8');
      }
      return h('div', { class: 'set-row', 'data-testid': 'ne-settings-row' }, h('span', { class: 'set-ico' }, CM.icon('route', 18)), h('div', { class: 'grow' }, h('div', { class: 'set-t' }, '导入真实线网（本地 CSV / JSON）'), h('div', { class: 'set-d' }, 'CSV 表头 line,station,x,y[,size,type]；x/y 为当前地图网格坐标（格），可在外部用经纬度底图换算。同一站名跨线自动共站；仅本地读取不上传，不内置任何真实线网数据。举例：1号线,新站,20,20,M,underground。')), btn, fileIn);
    });
  }
  if (CM.UI) registerUI(); else window.addEventListener('DOMContentLoaded', registerUI);
})(window.CM = window.CM || {});
