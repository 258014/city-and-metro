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
    box.appendChild(h('div', { class: 'note' }, '地图自带地标按历史年份自动落成。现在你可以从「城市营造」出资赞助尚未落成、且场地已成陆的地标：成本 = 600 + 120 × 提前年数（万元，按 10 万取整），计入建设支出。落成后对应景点/设施立即生效并触发客流模型重算。下方填海工程可出资提前下一批成陆。'));
    if (!future.length) { box.appendChild(h('div', { class: 'note' }, '当前没有可赞助的未来地标（可能已全部落成，或未来地标场地尚未成陆）。')); } else {
    var tbl = h('table', { class: 'tbl fo-tbl', 'data-testid': 'civic-landmark-table' }, h('tr', null, ['地标', '历史年份', '提前', '赞助费用', '状态', '操作'].map(function (x) { return h('th', null, x); })));
    future.slice(0, 30).forEach(function (x) {
      tbl.appendChild(h('tr', { 'data-landmark': x.id }, h('td', { class: 'tp-td-left' }, x.name), h('td', null, String(x.year)), h('td', null, Math.max(0, x.year - g.clock.y) + ' 年'), h('td', null, x.cost + ' 万元'), h('td', null, x.landOK ? '可赞助' : '待成陆'), h('td', null, h('button', { class: 'btn sm', type: 'button', disabled: x.landOK ? null : true, 'data-testid': 'civic-sponsor', onclick: function () {
        var r = sponsor(g, x.k); if (CM.ui && CM.ui.toast) CM.ui.toast(r.ok ? '已赞助「' + r.name + '」提前落成（' + r.cost + ' 万元）' : r.error, r.ok ? 'good' : 'bad'); if (r.ok) { if (CM.ui.rerenderPage) CM.ui.rerenderPage(); var Stats = CM.Stats; if (Stats && Stats.isOpen && Stats.isOpen()) { try { Stats.redraw(); } catch (e) {} } }
      } }, '赞助落成'))));
    });
    box.appendChild(h('div', { class: 'tbl-wrap' }, tbl)); }
    // 玩家发起填海：把宿主下一批历史填海提前成陆（复用 city.applyReclaim，全部地形/保护由宿主完成）
    var phases = reclaimPhases(g), rc = h('div', { class: 'chart-card', 'data-testid': 'civic-reclaim', style: { marginTop: '10px' } });
    rc.appendChild(h('h3', null, '填海工程 · 出资提前下一批成陆'));
    rc.appendChild(h('div', { class: 'note' }, '当前地图的历史填海项目由 terrainYear 推进。玩家可出资把最早一批待成陆项目提前到当前年份：成本 = 900 + 180 × 提前年数 + 120 × 项目数（万元，按 10 万取整），计入建设支出；调用宿主 applyReclaim 完整更新海域/陆地/用地/道路/地标保护，随后重算交通模型。'));
    if (!phases.length) rc.appendChild(h('div', { class: 'note' }, '当前没有待成陆的填海批次（教程等无历史填海的 map，或已全部成陆）。'));
    else { var p = phases[0]; rc.appendChild(h('div', { class: 'row', style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }, 'data-phase-year': String(p.year) },
      h('b', null, p.year + ' 年批次'), h('span', { class: 'tiny muted' }, p.items.map(function (r) { return r.name; }).join('、') + ' · 共 ' + p.items.length + ' 项'),
      h('span', { class: 'tag', 'data-testid': 'civic-reclaim-cost' }, '赞助 ' + p.cost + ' 万元'),
      h('button', { class: 'btn sm', type: 'button', 'data-testid': 'civic-reclaim-btn', onclick: function () {
        var r = accelerateReclaim(g, p.year); if (CM.ui && CM.ui.toast) CM.ui.toast(r.ok ? '已出资 ' + r.cost + ' 万元，提前成陆：' + r.names.join('、') : r.error, r.ok ? 'good' : 'bad');
        if (r.ok) { if (CM.ui.rerenderPage) CM.ui.rerenderPage(); var St = CM.Stats; if (St && St.isOpen && St.isOpen()) { try { St.redraw(); } catch (e) {} } }
      } }, '提前成陆'))); }
    box.appendChild(rc); el.appendChild(h('div', { class: 'chart-grid' }, box));
  }
  function reclaimPhases(g) {
    var F = CM.Fac, city = g && g.city, D = F && F.data ? F.data() : null; if (!city || !D || !D.reclaim) return [];
    var by = {};
    D.reclaim.forEach(function (r) { if (!(r.year > city.terrainYear)) return; (by[r.year] = by[r.year] || []).push(r); });
    return Object.keys(by).map(Number).sort(function (a, b) { return a - b; }).map(function (y) { return { year: y, items: by[y], cost: reclaimCost(y, g.clock.y, by[y].length) }; });
  }
  function reclaimCost(year, now, count) { return Math.round((900 + 180 * Math.max(0, Number(year) - Number(now)) + 120 * Math.max(0, Number(count) || 0)) / 10) * 10; }
  function accelerateReclaim(g, targetYear) {
    var phases = reclaimPhases(g); if (!phases.length) return { ok: false, error: '没有待成陆的填海批次' };
    var p = phases[0]; if (Number(targetYear) !== p.year) return { ok: false, error: '只能按顺序提前最早一批填海（' + p.year + ' 年）' };
    var econ = g.econ, city = g.city; if (!econ || !econ.isFree && !econ.isFree()) { if (econ && !econ.isFree() && econ.funds < p.cost) return { ok: false, error: '资金不足：需要 ' + p.cost + ' 万元' }; }
    if (!econ || !econ.spend) return { ok: false, error: '经济系统未就绪' };
    if (!econ.isFree() && econ.funds < p.cost) return { ok: false, error: '资金不足：需要 ' + p.cost + ' 万元' };
    econ.spend('construction', p.cost);
    var done = city.applyReclaim(p.year) || [];
    done.forEach(function (r) { try { if (g.logEvent) g.logEvent({ tag: r.tag || '营造', title: '提前填海：' + r.name, desc: r.desc || '玩家出资提前成陆。' }); } catch (e) {} try { if (g.emit) g.emit('toast', { kind: 'info', text: '提前填海成陆：' + r.name }); } catch (e2) {} try { if (CM.Milestones && CM.Milestones.onReclaim) CM.Milestones.onReclaim(g, r); } catch (e3) {} });
    if (g.model && g.model.wake) { g.model.wake(4); g.model.version++; }
    if (g.refreshTrafficImpact) { try { g.refreshTrafficImpact(); } catch (e4) {} }
    if (CM.ui) { try { CM.ui.markUnsaved && CM.ui.markUnsaved(); CM.ui.scheduleAutosave && CM.ui.scheduleAutosave(); } catch (e5) {} }
    return { ok: true, cost: p.cost, names: done.map(function (r) { return r.name; }), year: p.year };
  }
  CM.CivicCore = { sponsorCost: sponsorCost, list: list, sponsor: sponsor, reclaimPhases: reclaimPhases, reclaimCost: reclaimCost, accelerateReclaim: accelerateReclaim };
  CM.Civic = { render: render, sponsor: sponsor, list: list, reclaimPhases: reclaimPhases, accelerateReclaim: accelerateReclaim };
})(window.CM = window.CM || {});
