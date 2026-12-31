import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {marketKey,refreshMarket} from '../lib/market.js';
import {catalog} from '../lib/gift-catalog.js';

test('126 fixed Telegram Stars prices match local art and client without external requests',async t=>{
 const items=catalog.filter(g=>g.withdrawOnly);
 const client=JSON.parse(readFileSync('index.html','utf8').match(/const marketData=(\[.*?\]);/)[1]);
 assert.equal(items.length,126);
 assert.equal(client.length,126);
 const saved=globalThis.fetch;
 t.after(()=>globalThis.fetch=saved);
 globalThis.fetch=()=>assert.fail('unexpected external market');
 let raw;
 const redis=async ([op,key,data,flag])=>{
   assert.equal(key,marketKey);
   if(op==='GET')return raw;
   assert.equal(op,'SET');
   assert.equal(flag,'NX');
   raw=data;
 };
 const state=await refreshMarket(redis);
 assert.equal(state.count,126);
 assert.equal(state.prices['nft-instant-ramen'].price,624);
 assert.equal(state.prices['nft-plush-pepe'].price,684699);
 assert.equal(Object.values(state.prices).filter(p=>p.via==='Lion Gift').length,8);
 for(const g of items){
   assert.equal(g.price,Math.ceil(g.baseStars*105/100));
   const slug=g.key.slice(4);
   assert.equal(readFileSync('nft/'+slug+'.webp').toString('ascii',8,12),'WEBP');
   assert.equal(state.prices[g.key].price,g.price);
   assert.equal(state.prices[g.key].fixed,true);
   assert.equal(client.find(c=>c.slug===slug).stars,g.price);
 }
 assert.deepEqual((await refreshMarket(redis)).prices,state.prices);
});
