import {randomBytes, randomInt} from 'node:crypto';
import {catalog} from './gift-catalog.js';
import {ledger} from './control.js';
import {marketKey,readMarket} from './market.js';
export const nftEnabled=true;

// ARGV[1] is the number of items. ARGV[9..12] hold the validated IDs.
const script=ledger+`
local key=KEYS[1]
local inv=cjson.decode(redis.call('HGET',key,'inventory') or '[]')
local prize=cjson.decode(ARGV[2])
local stake=tonumber(ARGV[5])
local cash=ARGV[6]=='balance'
local balance=tonumber(redis.call('HGET',key,'balance') or '0')
if balance<0 or redis.call('EXISTS',key..':ban')==1 then return 'BLOCKED' end
local prices=nil
local function quote(id)
  if not prices then
    local raw=redis.call('GET',KEYS[2])
    if not raw then return nil end
    prices=cjson.decode(raw).prices
  end
  local p=prices[id]
  if not p or not p.at or (not p.fixed and tonumber(ARGV[4])-p.at>86400000) then return nil end
  return p.price
end
if prize.withdrawOnly and quote(prize.key)~=prize.price then return 'PRICE_CHANGED' end
local remaining={}
local name='Баланс'
if cash then
  if redis.call('EXISTS',KEYS[3])==1 then return 'DUPLICATE' end
  if balance<stake then return 'INSUFFICIENT_BALANCE' end
else
  local count=tonumber(ARGV[1])
  local wanted={}
  for i=1,count do wanted[ARGV[8+i]]=true end
  local matched=0
  name=''
  local total=0
  for _,g in ipairs(inv) do
    if wanted[g.id] then
      if wanted[g.id]=='used' then return 'CONFLICT' end
      wanted[g.id]='used'
      local value=g.price
      if g.withdrawOnly then
        if (g.source~='upgrade' and g.source~='nft-case' and g.source~='rocket') or string.sub(g.key or '',1,4)~='nft-' then return 'INVALID' end
        value=quote(g.key)
        if not value then return 'PRICE_CHANGED' end
      end
      if not value or value<=0 then return 'INVALID' end
      total=total+value
      local label=g.name or g.key or 'Подарок'
      if matched>0 then name=name..' + ' end
      name=name..label
      matched=matched+1
    else table.insert(remaining,g) end
  end
  if matched~=count then return 'MISSING' end
  if total~=stake then return 'PRICE_CHANGED' end
  for _,w in ipairs(cjson.decode(redis.call('HGET',key,'withdrawals') or '[]')) do
    if w.gift and wanted[w.gift.id] and w.status~='rejected' then return 'CONFLICT' end
  end
  inv=remaining
end
local won=tonumber(ARGV[3])<stake
if won and not prize.creditOnly then table.insert(inv,prize) end
local history=cjson.decode(redis.call('HGET',key,'upgradeLog') or '[]')
table.insert(history,1,{attemptId=ARGV[8],at=tonumber(ARGV[4]),input=name,target=prize.name,won=won,price=stake,cost=tonumber(ARGV[7]),market=prize.price})
while #history>20 do table.remove(history) end
local rawInv=#inv==0 and '[]' or cjson.encode(inv)
local rawHist=cjson.encode(history)
if cash then
  redis.call('SET',KEYS[3],'1','EX',86400)
  change(key,-stake,'upgrade')
end
if won and prize.creditOnly then change(key,tonumber(ARGV[7]),'upgradeWin') end
redis.call('HSET',key,'inventory',rawInv,'upgradeLog',rawHist)
return won and 'WIN' or 'LOSS'
`;

export async function upgrade(redis,key,body,pct=0){
 const stars=body.target==='stars';
 const x=body.multiplier;
 if(stars&&(![2,3,4,5,8,10].includes(x)||!Number.isSafeInteger(body.inputPrice)||
   !Number.isSafeInteger(body.inputPrice*x)))return 'INVALID';
 const target=stars?{key:'stars',name:'Звёзды ×'+x,creditOnly:true,price:body.inputPrice*x}
   :catalog.find(g=>g.key===body.target);
 const cash=body.mode==='balance';
 const validId=id=>typeof id==='string'&&/^[a-f0-9]{16}$/.test(id);
 if(!target||!Number.isSafeInteger(body.inputPrice)||body.inputPrice<1||
   (cash&&!validId(body.id)))return 'INVALID';
 // An older client may send only a single id. For batches the array is authoritative.
 const ids=cash?[]:(body.ids===undefined?[body.id]:body.ids);
 if(!cash&&(!Array.isArray(ids)||!ids.length||ids.length>4||new Set(ids).size!==ids.length||
   !ids.every(validId)))return 'INVALID';
 const attemptId=cash?body.id:(body.attemptId??randomBytes(8).toString('hex'));
 if(!validId(attemptId))return 'INVALID';
 const price=target.withdrawOnly?(await readMarket(redis)).prices[target.key]?.price:target.price;
 if(!Number.isSafeInteger(price)||price<1)return 'PRICE_CHANGED';
 const cost=price;
 if(cost!==body.targetPrice)return 'PRICE_CHANGED';
 if(body.inputPrice>=price)return 'INVALID';
 if(body.inputPrice*5>cost*4)return 'CHANCE_LIMIT';
 const prize={...target,price,id:randomBytes(8).toString('hex'),source:'upgrade'};
 // For exact multipliers a fixed-size draw avoids randomInt's maximum range.
 const range=stars?x*1000000:cost*100;
 const roll=randomInt(range);
 const threshold=Math.min(range*.8,(stars?1000000:body.inputPrice*100)*(1+pct/100));
 const draw=roll<Math.round(threshold)?0:body.inputPrice;
 const code=await redis(['EVAL',script,3,key,marketKey,key+':upgrade:'+attemptId,ids.length,JSON.stringify(prize),draw,Date.now(),body.inputPrice,cash?'balance':'gift',cost,attemptId,...ids]);
 if(code!=='WIN'&&code!=='LOSS')return code;
 return {attemptId,won:code==='WIN',roll:(roll+.5)/range};
}
