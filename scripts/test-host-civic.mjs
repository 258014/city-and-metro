// Landmark sponsorship pure core regression. Run: node scripts/test-host-civic.mjs
import { readFileSync } from 'node:fs';import vm from 'node:vm';import assert from 'node:assert/strict';
const sandbox={window:{CM:{}}};vm.runInNewContext(readFileSync(new URL('../js/civic-core.js',import.meta.url),'utf8'),sandbox);const C=sandbox.window.CM.CivicCore;let pass=0;function test(n,f){f();pass++;console.log('ok - '+n);}
test('赞助成本：600+120×提前年数，按10万取整；已到年份/非法输入为0提前',()=>{assert.equal(C.sponsorCost(2032,2022),1800);assert.equal(C.sponsorCost(2023,2022),720);assert.equal(C.sponsorCost(2010,2022),600);assert.equal(C.sponsorCost('2033.6',2022),600+120*12);});
test('列表：未来未落成标记、已落成/过去排除，场地水面不可赞助，费用随年数',()=>{
  const lms=[{id:'a',name:'甲',x:1,y:1,year:2030},{id:'b',name:'乙',x:2,y:2,year:2020},{id:'c',name:'丙',x:3,y:3,year:2032}];
  const city={landmarkOn:Uint8Array.from([0,1,0]),cellAt:(x)=>x-1,landFrac:Float32Array.from([1,1,0.2]),protectLandmark(){},version:0,geoVer:0};sandbox.window.CM.Fac={data:()=>({landmarks:lms})};sandbox.window.CM.game=null;
  const g={city,clock:{y:2022},econ:{isFree:()=>false,funds:5000,spend(k,a){this.last=[k,a];}},model:{wake(){},version:0}};
  const L=C.list(g);assert.equal(L.length,3);assert.equal(L[0].future,true);assert.equal(L[1].on,true);assert.equal(L[2].landOK,false);assert.equal(L[0].cost,600+120*8);
  const bad=C.sponsor(g,2);assert.equal(bad.ok,false);assert.ok(bad.error.includes('水面'));
  const ok=C.sponsor(g,0);assert.equal(ok.ok,true);assert.equal(ok.cost,1560);assert.deepEqual(g.econ.last,['construction',1560]);assert.equal(city.landmarkOn[0],1);assert.equal(g.model.version,1);assert.equal(C.sponsor(g,0).ok,false);
});
test('资金不足拒绝；自由模式也记支出但不检查余额；有效落成触发保护',()=>{
  const lms=[{id:'a',name:'甲',x:1,y:1,year:2030}];sandbox.window.CM.Fac={data:()=>({landmarks:lms})};let protectedK=-1;
  const city={landmarkOn:Uint8Array.from([0]),cellAt:()=>0,landFrac:Float32Array.from([1]),protectLandmark(k){protectedK=k;},version:0,geoVer:0};
  const g={city,clock:{y:2022},econ:{isFree:()=>false,funds:100,spend(){throw new Error('should not spend')}},model:{wake(){},version:0}};
  const r=C.sponsor(g,0);assert.equal(r.ok,false);assert.ok(r.error.includes('资金不足'));assert.equal(city.landmarkOn[0],0);
  g.econ={isFree:()=>true,funds:0,spend(k,a){this.last=[k,a];}};const r2=C.sponsor(g,0);assert.equal(r2.ok,true);assert.deepEqual(g.econ.last,['construction',1560]);assert.equal(protectedK,0);
});
test('玩家填海：只列最早待成陆批次，成本随提前年数与项目数，按序提前并调用 applyReclaim',()=>{
  let spent=null,called=null;
  const city={terrainYear:2022,applyReclaim(y){called=y;city.terrainYear=y;return [{name:'甲片区',desc:'x'}];},version:0};let woke=0;
  sandbox.window.CM.Fac={data:()=>({landmarks:[],reclaim:[{name:'旧',year:2020},{name:'甲片区',year:2030},{name:'乙片区',year:2030},{name:'丙片区',year:2035}]})};
  const g={city,clock:{y:2026},econ:{isFree:()=>false,funds:5000,spend(k,a){spent=[k,a];this.funds-=a;}},model:{wake(){woke++;},version:0},logEvent(){},emit(){}};
  const ph=C.reclaimPhases(g);assert.equal(ph.length,2);assert.equal(ph[0].year,2030);assert.equal(ph[0].items.length,2);assert.equal(ph[0].cost,C.reclaimCost(2030,2026,2));assert.equal(ph[0].cost,900+180*4+120*2);
  assert.equal(C.accelerateReclaim(g,2035).ok,false);
  const r=C.accelerateReclaim(g,2030);assert.equal(r.ok,true);assert.deepEqual(Array.from(r.names),['甲片区']);assert.equal(called,2030);assert.deepEqual(spent,['construction',1860]);assert.equal(woke,1);assert.equal(g.model.version,1);
  g.econ.funds=10;const bad=C.accelerateReclaim(g,2035);assert.equal(bad.ok,false);assert.ok(bad.error.includes('资金不足'));
});
console.log('\n'+pass+' host civic tests passed');
