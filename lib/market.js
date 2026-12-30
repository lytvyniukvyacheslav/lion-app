import {catalog} from './gift-catalog.js';

export const marketKey='lion:market:stars:v1';
const nft=catalog.filter(g=>g.withdrawOnly);
const norm=s=>String(s).toLowerCase().replace(/[^a-z0-9]/g,'');
const seed=Object.fromEntries(nft.map(g=>[g.key,{price:g.price,at:Date.parse('2026-12-30T04:40:25.819Z'),via:'StarPrice'}]));
export async function readMarket(redis){
  const raw=await redis(['GET',marketKey]);
  return raw?JSON.parse(raw):{prices:seed,checked:0};
}
export function quotes(data){
 const rows=Array.isArray(data)?data:data.gifts||data.data?.gifts||data.data;
 const result={};
 if(Array.isArray(rows))for(const row of rows){
  const g=nft.find(g=>norm(g.name)===norm(row.name));
  const offer=row.offers?.find(o=>o.market==='telegram'&&o.currency==='STARS');
  if(g&&offer)result[g.key]={price:Number(offer.price),at:Date.parse(offer.updated_at),via:'StarPrice'};
 }
 return result
}
async function get(url,ms){
 const r=await fetch(url,{signal:AbortSignal.timeout(ms),cache:'no-store'});
 if(!r.ok)throw Error('MARKET_HTTP');
 return r
}
export async function refreshMarket(redis){
 const now=Date.now(),slot=Math.floor(now/900000);
 if(!await redis(['SET',marketKey+':lock:'+seed[nft[0].key].at+':'+slot,'1','NX','EX',1000]))return readMarket(redis);
 const state=await readMarket(redis);
 const prices=structuredClone(state.prices);
 for(const [key,p] of Object.entries(seed))if(!prices[key]||prices[key].at<p.at)prices[key]=p;
 const valid=p=>p&&Number.isSafeInteger(p.price)&&p.price>0&&p.price<1e9&&p.at>0&&p.at<=Date.now()+300000;
 let offers={},count=0;
 try{offers=quotes(await (await get('https://starprice.me/api/v1/gifts',5000)).json())}catch{}
 const queue=nft.filter(g=>{
  const p=offers[g.key];
  if(!valid(p)||p.at<prices[g.key].at)return true;
  prices[g.key]=p;count++;return false
 });
 async function worker(){
  while(queue.length&&Date.now()-now<44000){
   const gift=queue.shift(),key=gift.key;
   try{
    const html=await (await get('https://fawristars.com/en/telegram-gift-price/'+key.slice(4)+'/',4500)).text();
    const amount=html.match(/Telegram market<\/span><b><bdi dir="ltr">([0-9, ]+) ⭐/);
    const stamp=html.match(/(\d{4}-\d\d-\d\d) (\d\d:\d\d) UTC/);
    const p={price:Number(amount?.[1].replace(/[, ]/g,'')),at:stamp?Date.parse(stamp[1]+'T'+stamp[2]+'Z'):0,via:'Fawri Stars'};
    if(valid(p)&&p.at>=prices[key].at){prices[key]=p;count++}
   }catch{}
  }
 }
 await Promise.all(Array.from({length:6},worker));
 const next={prices,checked:Date.now(),count};
 await redis(['EVAL',"local old=redis.call('GET',KEYS[1]); if not old or cjson.decode(old).checked<tonumber(ARGV[1]) then return redis.call('SET',KEYS[1],ARGV[2]) end return 0",1,marketKey,now,JSON.stringify(next)]);
 return readMarket(redis)
}
