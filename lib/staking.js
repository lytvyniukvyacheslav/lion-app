import {ledger} from './control.js';
import {catalog} from './gift-catalog.js';

// Each position holds its original asset, separate from spendable inventory.
// Carry is in fiftieths of a Star. No interest on unclaimed earnings.
const script=ledger+`
local key=KEYS[1]
local action,id,amount,ref=ARGV[1],ARGV[2],tonumber(ARGV[3]),ARGV[4]
local nowRaw=redis.call('TIME')
local now=tonumber(nowRaw[1])*1000+math.floor(tonumber(nowRaw[2])/1000)
local positions=cjson.decode(redis.call('HGET',key,'staking') or '[]')
local function fail(code) return cjson.encode({error=code}) end
local function store()
 redis.call('HSET',key,'staking',#positions>0 and cjson.encode(positions) or '[]')
end
local function inventory()
 return cjson.decode(redis.call('HGET',key,'inventory') or '[]')
end
if action=='staking-start' then
 if redis.call('EXISTS',KEYS[2])==1 then return fail('DUPLICATE') end
 for _,existing in ipairs(positions) do if existing.id==id then return fail('DUPLICATE') end end
 if #positions>=100 then return fail('FULL') end
 local p={id=id,amount=amount,at=now}
 if ref~='' then
  local inv=inventory()
  local found=nil
  for i,g in ipairs(inv) do
   if g.id==ref then
    if found then return fail('UNAVAILABLE') end
    found=i
    if g.withdrawOnly then
     if (g.source~='upgrade' and g.source~='nft-case' and g.source~='rocket') or
       g.key~=ARGV[5] or amount~=tonumber(ARGV[6]) then return fail('PRICE_CHANGED') end
    elseif tonumber(g.price)~=amount then return fail('PRICE_CHANGED') end
    p.gift=g
   end
  end
  if not found then return fail('UNAVAILABLE') end
  for _,w in ipairs(cjson.decode(redis.call('HGET',key,'withdrawals') or '[]')) do
   if w.gift and w.gift.id==ref and w.status~='rejected' then return fail('UNAVAILABLE') end
  end
  table.remove(inv,found)
  redis.call('HSET',key,'inventory',#inv>0 and cjson.encode(inv) or '[]')
 else
  if tonumber(redis.call('HGET',key,'balance') or '0')<amount then return fail('INSUFFICIENT_BALANCE') end
  change(key,-amount,'stakingStart')
 end
 table.insert(positions,p)
 store()
 redis.call('SET',KEYS[2],'1','EX',604800)
 return cjson.encode({started=true})
end
for i,p in ipairs(positions) do
 if p.id==id then
  local days=math.max(0,math.floor((now-p.at)/86400000))
  if days==0 and ARGV[7]~='1' then return fail('EARLY') end
  local carry=tonumber(redis.call('HGET',key,'stakingCarry') or '0')
  local units=days*p.amount+carry
  local reward=math.floor(units/50)
  if p.gift then
   local inv=inventory()
   for _,g in ipairs(inv) do if g.id==p.gift.id then return fail('UNAVAILABLE') end end
   table.insert(inv,p.gift)
   redis.call('HSET',key,'inventory',cjson.encode(inv))
  else
   change(key,p.amount,'stakingReturn')
  end
  if reward>0 then change(key,reward,'stakingReward') end
  redis.call('HSET',key,'stakingCarry',units%50)
  table.remove(positions,i)
  store()
  return cjson.encode({reward=reward,days=days})
 end
end
return fail('CLOSED')
`;

export async function staking(redis,key,action,body){
 const {id,amount=0,giftId=''}=body;
 if(typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id))return {error:'INVALID'};
 if(action==='staking-start'&&(!Number.isSafeInteger(amount)||amount<1||amount>1e11||
   typeof giftId!=='string'||(giftId&&!/^[a-f0-9]{16}$/.test(giftId))))return {error:'INVALID'};
 const nft=giftId&&catalog.find(g=>g.withdrawOnly&&g.key===body.giftKey);
 return JSON.parse(await redis(['EVAL',script,2,key,key+':staking:'+id,action,id,
  action==='staking-start'?amount:0,action==='staking-start'?giftId:'',nft?.key||'',nft?.price||0,body.early===true?'1':'0']));
}
