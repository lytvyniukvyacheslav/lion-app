import {catalog} from './gift-catalog.js';

const at=Date.parse('2026-12-31T23:42:00Z');
export const marketKey='lion:market:fixed:5:'+at;
const manual=new Set(["nft-mood-pack","nft-timeless-book","nft-surge-board","nft-fine-pen","nft-durov-s-glasses","nft-resistance-dog","nft-heart-locket","nft-plush-pepe"]);
const prices=Object.fromEntries(catalog.filter(g=>g.withdrawOnly).map(g=>[
  g.key,{price:g.price,baseStars:g.baseStars,at,fixed:true,via:manual.has(g.key)?'Lion Gift':'Telegram Market'}
]));
const snapshot={prices,count:Object.keys(prices).length,at};
export async function readMarket(redis){
  const raw=await redis(['GET',marketKey]);
  if(raw)return JSON.parse(raw);
  await redis(['SET',marketKey,JSON.stringify(snapshot),'NX']);
  return snapshot;
}
export async function refreshMarket(redis){
  return {...await readMarket(redis),checked:Date.now()};
}
