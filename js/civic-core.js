'use strict';
/* #18 地标玩家化（先做基础版）：玩家可出资「赞助抢先落成」尚未到年份、且场地已成陆的地标。
 * 纯函数成本：600 + 120 × 提前年数（万元，按 10 万取整）；标准/专业模式扣 econ.construction，自由模式只记支出。
 * 效果：激活 city.landmarkOn[k] + protectLandmark，对应设施按宿主 Fac.active 立即生效并触发模型重算。不移植 MetroPlus 美术。
 */
(function (CM) {
  'use strict';
  function sponsorCost(lmYear, nowYear) { var years = Math.max(0, Math.ceil(Number(lmYear) - Number(nowYear))); return Math.round((600 + 120 * years) / 10) * 10; }
  function list(g) {
    var F = CM.Fac, city = g && g.city, D = F && F.data ? F.data() : null; if (!city || !D || !D.landmarks) return [];
    var out = [];
    for (var k = 0; k < D.landmarks.length; k++) {
      var lm = D.landmarks[k]; if (!lm) continue;
      var c0 = city.cellAt ? city.cellAt(lm.x, lm.y) : -1, landOK = c0 < 0 || city.landFrac[c0] >= 0.5 || !!lm.shore;
      out.push({ k: k, id: lm.id, name: lm.name, year: lm.year, on: !!city.landmarkOn[k], future: lm.year > g.clock.y, landOK: landOK, cost: sponsorCost(lm.year, g.clock.y) });
    }
    return out;
  }
  function sponsor(g, k) {
    var F = CM.Fac, city = g && g.city, econ = g && g.econ, D = F && F.data ? F.data() : null, lm = D && D.landmarks && D.landmarks[k];
    if (!lm || !city || !econ) return { ok: false, error: '地标不存在或尚未进入城市' };
    if (city.landmarkOn[k]) return { ok: false, error: '「' + lm.name + '」已经落成' };
    if (!(lm.year > g.clock.y)) return { ok: false, error: '该地标已到历史年份，无需赞助' };
    var c0 = city.cellAt ? city.cellAt(lm.x, lm.y) : -1; if (c0 >= 0 && city.landFrac[c0] < 0.5 && !lm.shore) return { ok: false, error: '地标场地还是水面：需等对应填海成陆后才能赞助' };
    var cost = sponsorCost(lm.year, g.clock.y); if (!econ.isFree() && econ.funds < cost) return { ok: false, error: '资金不足：需要 ' + cost + ' 万元' };
    econ.spend('construction', cost);
    city.landmarkOn[k] = 1; try { if (city.protectLandmark) city.protectLandmark(k, null); } catch (e) {}
    city.version++; city.geoVer++;
    if (g.model && g.model.wake) { g.model.wake(4); g.model.version++; }
    if (g.refreshTrafficImpact) { try { g.refreshTrafficImpact(); } catch (e2) {} }
    if (CM.ui) { try { CM.ui.markUnsaved && CM.ui.markUnsaved(); CM.ui.scheduleAutosave && CM.ui.scheduleAutosave(); } catch (e3) {} }
    return { ok: true, cost: cost, name: lm.name };
  }
  function render(g, el) {
    var h = CM.U.h, all = list(g), future = all.filter(function (x) { return !x.on && x.future; }).sort(function (a, b) { return a.year - b.year; });
    var box = h('div', { class: 'chart-card', 'data-testid': 'civic-landmarks' });
    box.appendChild(h('h3', null, '地标玩家化 · 赞助抢先落成'));
    box.appendChild(h('div', { class: 'note' }, '地图自带地标按历史年份自动落成。现在你可以从「城市营造」出资赞助尚未落成、且场地已成陆的地标：成本 = 600 + 120 × 提前年数（万元，按 10 万取整），计入建设支出。落成后对应景点/设施立即生效并触发客流模型重算。填海仍按历史年份自动成陆；玩家发起填海工程暂未实现。'));
    if (!future.length) { box.appendChild(h('div', { class: 'note' }, '当前没有可赞助的未来地标（可能已全部落成，或未来地标场地尚未成陆）。')); el.appendChild(h('div', { class: 'chart-grid' }, box)); return; }
    var tbl = h('table', { class: 'tbl fo-tbl', 'data-testid': 'civic-landmark-table' }, h('tr', null, ['地标', '历史年份', '提前', '赞助费用', '状态', '操作'].map(function (x) { return h('th', null, x); })));
    future.slice(0, 30).forEach(function (x) {
      tbl.appendChild(h('tr', { 'data-landmark': x.id }, h('td', { class: 'tp-td-left' }, x.name), h('td', null, String(x.year)), h('td', null, Math.max(0, x.year - g.clock.y) + ' 年'), h('td', null, x.cost + ' 万元'), h('td', null, x.landOK ? '可赞助' : '待成陆'), h('td', null, h('button', { class: 'btn sm', type: 'button', disabled: x.landOK ? null : true, 'data-testid': 'civic-sponsor', onclick: function () {
        var r = sponsor(g, x.k); if (CM.ui && CM.ui.toast) CM.ui.toast(r.ok ? '已赞助「' + r.name + '」提前落成（' + r.cost + ' 万元）' : r.error, r.ok ? 'good' : 'bad'); if (r.ok) { if (CM.ui.rerenderPage) CM.ui.rerenderPage(); var Stats = CM.Stats; if (Stats && Stats.isOpen && Stats.isOpen()) { try { Stats.redraw(); } catch (e) {} } }
      } }, '赞助落成'))));
    });
    box.appendChild(h('div', { class: 'tbl-wrap' }, tbl)); el.appendChild(h('div', { class: 'chart-grid' }, box));
  }
  CM.CivicCore = { sponsorCost: sponsorCost, list: list, sponsor: sponsor };
  CM.Civic = { render: render, sponsor: sponsor, list: list };
})(window.CM = window.CM || {});
