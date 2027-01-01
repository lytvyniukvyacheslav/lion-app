import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {adjust,levels} from '../lib/rtp.js';
import {catalog} from '../lib/gift-catalog.js';
const source=readFileSync(new URL('../api/index.js',import.meta.url),'utf8');
test('RTP preserves case outcomes, mass and achievable values',()=>{
 const pools=Function('catalog',source.slice(source.indexOf('const binaryCases='),source.indexOf('// Oracle pays'))+';return [...nftCases,...binaryCases].map(casePool)')(catalog);
 for(const pool of pools)for(const level of levels){
  const changed=adjust(pool,level);
  const mean=p=>p.reduce((s,g)=>s+g.price*g.chance/100,0);
  const prices=pool.map(p=>p.price);
  assert.ok(changed.every(g=>g.chance>=0));
  assert.ok(Math.abs(changed.reduce((s,g)=>s+g.chance,0)-100)<1e-7);
  assert.ok(Math.abs(mean(changed)-Math.max(Math.min(...prices),Math.min(Math.max(...prices),mean(pool)*(1+level/100))))<1e-6);
 }
});
test('Crash survival at 2x follows each setting',()=>{
 let u;
 const draw=Function('secureRandom',source.slice(source.indexOf('function generateCrashAt('),source.indexOf('function currentRocketMultiplier('))+';return generateCrashAt')(()=>u);
 for(const pct of levels){
  let hits=0;
  for(let i=0;i<10000;i++){u=(i+.5)/10000;if(draw(pct)>2)hits++}
  assert.ok(Math.abs(hits-10000*.92*.97*(1+pct/100)/2.01)<1);
 }
});
