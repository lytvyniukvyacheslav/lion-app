import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

test('Oracle reel matches server and reduces expected payouts by 10% at unchanged NFT cost',()=>{
  const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
  const api=read('api/index.js'), html=read('index.html');
  const extract=(src,pattern)=>src.match(pattern)[0];
  const pool=(src,base,name)=>Array.from(runInNewContext(
    base+'\n'+extract(src,/function oraclePool\(base\)\{[^]*?\n\}/)+'\n'+
    extract(src,new RegExp('const '+name+'=.*;'))+'\n'+name
  ));
  const server=pool(api,extract(api,/const PREMIUM_PRIZES = \[[^]*?\];/),'ORACLE_PRIZES');
  const reel=pool(html,extract(html,/const goldReel=.*;/),'oracleReel');
  const odds=server.map(g=>g.chance);
  assert.deepEqual(odds,[19.8,19.8,19.8,20.8,9,9,1.8]);
  assert.deepEqual(reel.map(g=>g.chance),odds);
  assert.equal(server.find(g=>g.nothing).chance,20.8);
  for(const nft of [0,400,850,1500]){
    const avg=server.reduce((a,g)=>a+g.chance*(g.withdrawOnly?nft:g.price)/100,0);
    assert.ok(Math.abs(avg-0.9*(53+0.02*nft))<1e-8);
  }
});
