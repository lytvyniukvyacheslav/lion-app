import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {catalog} from '../lib/gift-catalog.js';

test('NFT cases use identical prices, weights and gifts on the server and in the reel',()=>{
  const load=file=>JSON.parse(readFileSync(new URL('../'+file,import.meta.url),'utf8').match(/const nftCases=(\[[\s\S]*?\]);/)[1]);
  const cases=load('api/index.js');
  assert.deepEqual(load('index.html'),cases);
  for(const c of cases){
    const weighted=c.gifts.reduce((sum,[slug,w])=>sum+w*catalog.find(g=>g.key===(slug==='trophy'?slug:'nft-'+slug)).price,0);
    assert.equal(c.cost,Math.ceil(weighted/70),c.id);
  }
  assert.equal(new Set(cases.map(c=>c.id)).size,58);
  const fresh=cases.filter(c=>c.fresh);
  assert.equal(fresh.length,40);
  assert.equal(new Set(fresh.map(c=>c.cost)).size,40);
  assert.equal(Math.min(...fresh.map(c=>c.cost)),500);
  assert.equal(fresh.filter(c=>c.gifts.some(([k])=>k==='trophy')).length,4);
  for(const c of fresh){
    assert.equal(new Set(c.gifts.map(([k])=>k)).size,5);
    assert.ok(c.gifts.some(([k])=>k===c.cover));
    assert.ok(c.gifts.some(([k])=>catalog.find(g=>g.key==='nft-'+k)?.price>c.cost));
  }
  assert.deepEqual(cases.find(c=>c.id==='cup-nft').gifts[0],['trophy',70]);
  for(const c of cases){
    assert.equal(c.gifts.reduce((sum,[,weight])=>sum+weight,0),100);
    for(const [slug,weight] of c.gifts){
      assert.ok(weight>0);
      if(slug==='trophy')assert.ok(catalog.some(g=>g.key==='trophy' && g.price===100));
      else assert.ok(catalog.some(g=>g.key==='nft-'+slug && g.withdrawOnly));
    }
  }
});

test('all or nothing cases have one prize and one empty outcome',async()=>{
  const api=readFileSync(new URL('../api/index.js',import.meta.url),'utf8');
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const parse=text=>JSON.parse(text.match(/const binaryCases=(\[[^]*?\]);/)[1]);
  assert.deepEqual(parse(api),parse(html));
  const {runInNewContext}=await import('node:vm');
  const pool=runInNewContext('('+api.match(/function casePool[^]*?\n}/)[0]+')',{catalog});
  assert.equal(parse(api).length,5);
  for(const c of parse(api)){
    const [item,empty]=pool(c);
    assert.equal(c.cost,Math.ceil(item.price*100/(70*c.oneIn)));
    assert.equal(item.chance,100/c.oneIn);
    assert.equal(Boolean(item.withdrawOnly),c.id!=='cup');
    assert.equal(empty.nothing,true);
    assert.equal(item.chance+empty.chance,100);
  }
});
