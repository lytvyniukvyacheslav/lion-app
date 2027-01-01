import {catalog} from './gift-catalog.js';

export function nftStake(refs,bet){
  if(refs===undefined)return {encoded:''};
  const invalid={error:'NFT_UNAVAILABLE'};
  if(!Array.isArray(refs)||!refs.length||refs.length>4)return invalid;
  const items=[];
  for(const ref of refs){
    if(typeof ref?.id!=='string'||!/^[a-f0-9]{16}$/.test(ref.id)||items.some(g=>g.id===ref.id))return invalid;
    const gift=catalog.find(g=>g.withdrawOnly&&g.key===ref.key);
    if(!gift)return invalid;
    items.push({id:ref.id,key:gift.key,name:gift.name,price:gift.price});
  }
  if(bet!==items.reduce((total,g)=>total+g.price,0))return {error:'PRICE_CHANGED'};
  return {encoded:JSON.stringify(items),name:items.map(g=>g.name).join(' + ')};
}

// Run inside the same Redis script as the round, after all other checks.
export const takeStake=`
local function takeStake(account,encoded)
  local wanted={}
  local items=cjson.decode(encoded)
  for _,ref in ipairs(items) do wanted[ref.id]=ref.key end
  local remaining={}
  local count=0
  for _,g in ipairs(cjson.decode(redis.call('HGET',account,'inventory') or '[]')) do
    if wanted[g.id] then
      if g.key~=wanted[g.id] or g.withdrawOnly~=true or
        (g.source~='upgrade' and g.source~='nft-case' and g.source~='rocket') then return false end
      wanted[g.id]=true
      count=count+1
    else table.insert(remaining,g) end
  end
  if count~=#items then return false end
  for _,w in ipairs(cjson.decode(redis.call('HGET',account,'withdrawals') or '[]')) do
    if w.gift and wanted[w.gift.id] and w.status~='rejected' then return false end
  end
  redis.call('HSET',account,'inventory',#remaining>0 and cjson.encode(remaining) or '[]')
  return true
end
`;
