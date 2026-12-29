import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {quotes,refreshMarket} from '../lib/market.js';
import {catalog} from '../lib/gift-catalog.js';
test('126 local NFT illustrations, Telegram Stars only, refresh lock and last known prices',async t=>{
 const items=catalog.filter(g=>g.withdrawOnly);
 assert.equal(items.length,126);
 for(const g of items)assert.equal(readFileSync('nft/'+g.key.slice(4)+'.webp').toString('ascii',8,12),'WEBP');
 const data={gifts:[{name:'Lol Pop',offers:[{market:'telegram',currency:'GRAM',price:7},{market:'telegram',currency:'STARS',price:352,updated_at:new Date().toISOString()}]}]};
 assert.equal(quotes(data)['nft-lol-pop'].price,352);
 const saved=globalThis.fetch;
 t.after(()=>globalThis.fetch=saved);
 let calls=0,locked=false,raw;
 const redis=async ([op,...args])=>{
  if(op==='GET')return raw;
  if(op==='SET'){if(locked)return null;locked=true;return 'OK'}
  if(op==='EVAL')raw=args.at(-1);
 };
 globalThis.fetch=async url=>{
  calls++;
  return url.includes('starprice.me')?Response.json(data):new Response('maintenance',{status:503})
 };
 const state=await refreshMarket(redis);
 assert.equal(state.prices['nft-lol-pop'].price,352);
 assert.equal(state.prices['nft-plush-pepe'].price,709557);
 const before=calls;
 await refreshMarket(redis);
 assert.equal(calls,before);
});
