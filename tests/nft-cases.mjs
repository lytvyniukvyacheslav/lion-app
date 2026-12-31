import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {catalog} from '../lib/gift-catalog.js';

test('NFT cases use identical prices, weights and gifts on the server and in the reel',()=>{
  const load=file=>JSON.parse(readFileSync(new URL('../'+file,import.meta.url),'utf8').match(/const nftCases=(\[[\s\S]*?\]);/)[1]);
  const cases=load('api/index.js');
  assert.deepEqual(load('index.html'),cases);
  assert.deepEqual(cases.map(c=>c.cost),[649,449,849,1999,619,749,1499]);
  assert.equal(new Set(cases.map(c=>c.id)).size,7);
  for(const c of cases){
    assert.equal(c.gifts.reduce((sum,[,weight])=>sum+weight,0),100);
    for(const [slug,weight] of c.gifts){
      assert.ok(weight>0);
      assert.ok(catalog.some(g=>g.key==='nft-'+slug && g.withdrawOnly));
    }
  }
});
