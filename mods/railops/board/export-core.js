/*
 * RailOps · 导出纯函数核心（CSV / 文件名 / 下载）
 * 无宿主依赖：浏览器页（window.RailOpsExport）与 Node 单测（module.exports）共用。
 * 仅做本地文件生成（下载），不向宿主写回任何数据。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.RailOpsExport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /** CSV 单元格转义：含逗号 / 引号 / 换行的值加双引号，内部引号双写。 */
  function csvCell(v) {
    if (v == null) return '';
    var s = String(v);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  /** 二维数组 → CSV 文本（UTF-8 BOM + CRLF，Excel 可直接打开中文）。 */
  function toCsv(rows) {
    var lines = (rows || []).map(function (r) { return (r || []).map(csvCell).join(','); });
    return '\ufeff' + lines.join('\r\n') + (lines.length ? '\r\n' : '');
  }

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  /** 时间戳：YYYYMMDD-HHmm（本地时间）。 */
  function stamp(d) {
    d = d || new Date();
    return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes());
  }

  /** 文件名安全化：去掉路径分隔符与空白，限制长度；空串回退 railops。 */
  function safeName(s) {
    var t = String(s == null ? '' : s).replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
    return t || 'railops';
  }

  /** 生成带时间戳的文件名：prefix-YYYYMMDD-HHmm.ext。 */
  function fileName(prefix, ext, d) {
    return safeName(prefix) + '-' + stamp(d) + '.' + String(ext || 'txt').replace(/^\./, '');
  }

  /** 触发浏览器下载（仅浏览器环境；Node 单测不调用）。content 可为字符串或 Blob。 */
  function download(filename, content, mime) {
    if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') return false;
    try {
      var blob = (typeof Blob !== 'undefined' && content instanceof Blob)
        ? content
        : new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.style.display = 'none';
      (document.body || document.documentElement).appendChild(a);
      a.click();
      setTimeout(function () {
        try { a.remove(); URL.revokeObjectURL(url); } catch (e) { /* 忽略 */ }
      }, 1500);
      return true;
    } catch (e) { return false; }
  }

  return { csvCell: csvCell, toCsv: toCsv, stamp: stamp, safeName: safeName, fileName: fileName, download: download };
});
