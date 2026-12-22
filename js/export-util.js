'use strict';
/* 宿主导出工具（#F5 导出中心，宿主直改）
 * 纯函数 + 一个 download 触发；不依赖 mods/ 下的文件。
 * - CSV：UTF-8 BOM + CRLF（Excel 直接打开中文）
 * - 文件名：<prefix>-<YYYYMMDD-HHmmss>.csv，去掉路径分隔符/非法字符/空白
 * - 下载：Blob + <a download> 点击（离线 APK 的 citymetro-native.js 会拦截 blob 下载写入「下载/城市与地铁/」）
 */
(function (CM) {
  'use strict';
  function csvCell(v) {
    if (v == null) return '';
    let s = String(v);
    if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function toCsv(rows) {
    return '\uFEFF' + (rows || []).map(function (r) { return r.map(csvCell).join(','); }).join('\r\n') + '\r\n';
  }
  function pad2(n) { n = Number(n) || 0; return n < 10 ? '0' + n : '' + n; }
  function stamp(d) {
    d = d || new Date();
    return '' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
  }
  function safeName(s) {
    return String(s == null ? 'export' : s).trim().replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 90) || 'export';
  }
  function fileName(prefix, ext, d) {
    return safeName(prefix) + '-' + stamp(d) + '.' + safeName(ext || 'csv');
  }
  function download(name, content, mime) {
    const blob = (content instanceof Blob) ? content : new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.style.display = 'none';
    (document.body || document.documentElement).appendChild(a);
    a.click();
    // 与 RailOps export-core 一致：点击后短暂保留隐藏锚点再移除/回收，避免个别 WebView 取消尚在排队的 blob 下载。
    setTimeout(function () { try { a.remove(); URL.revokeObjectURL(url); } catch (e) { /* 忽略 */ } }, 1500);
  }
  CM.Export = { csvCell: csvCell, toCsv: toCsv, stamp: stamp, safeName: safeName, fileName: fileName, download: download };
})(window.CM);
