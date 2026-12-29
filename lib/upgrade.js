import {randomBytes, randomInt} from 'node:crypto';
import {catalog} from './gift-catalog.js';
import {ledger} from './control.js';
import {marketKey,readMarket} from './market.js';
export const nftEnabled=true;

// ARGV[1] is the gift ID or a client nonce for a balance attempt.
const script=ledger+`
local key=KEYS[1]
local inv=cjson.decode(redis.call('HGET',key,'inventory') or '[]')
local prize=cjson.decode(ARGV[2])
local stake=tonumber(ARGV[5])
local cash=ARGV[6]=='balance'
local balance=tonumber(redis.call('HGET',key,'balance') or '0')
if balance<0 or redis.call('EXISTS',key..':ban')==1 then return 'BLOCKED' end
if prize.withdrawOnly then
  local raw=redis.call('GET',KEYS[2])
  if raw and cjson.decode(raw).prices[prize.key].price~=prize.price then return 'PRICE_CHANGED' end
end
local pos=nil
local name='Баланс'
if cash then
  if redis.call('EXISTS',KEYS[3])==1 then return 'DUPLICATE' end
  if balance<stake then return 'INSUFFICIENT_BALANCE' end
else
  for i,g in ipairs(inv) do
    if g.id==ARGV[1] then
      if pos then return 'CONFLICT' end
      pos=i
    end
  end
  if not pos then return 'MISSING' end
  local g=inv[pos]
  if stake~=g.price or g.withdrawOnly then return 'INVALID' end
  name=g.name
  for _,w in ipairs(cjson.decode(redis.call('HGET',key,'withdrawals') or '[]')) do
    if w.gift and w.gift.id==g.id and w.status~='rejected' then return 'CONFLICT' end
  end
end
local won=tonumber(ARGV[3])<stake
if cash then
  if won then table.insert(inv,prize) end
elseif won then inv[pos]=prize else table.remove(inv,pos) end
local history=cjson.decode(redis.call('HGET',key,'upgradeLog') or '[]')
table.insert(history,1,{at=tonumber(ARGV[4]),input=name,target=prize.name,won=won,price=stake,cost=prize.price})
while #history>20 do table.remove(history) end
local rawInv=#inv==0 and '[]' or cjson.encode(inv)
local rawHist=cjson.encode(history)
if cash then
  redis.call('SET',KEYS[3],'1','EX',86400)
  change(key,-stake,'upgrade')
end
redis.call('HSET',key,'inventory',rawInv,'upgradeLog',rawHist)
return won and 'WIN' or 'LOSS'
`;

export async function upgrade(redis,key,body){
 const target=catalog.find(g=>g.key===body.target);
 const cash=body.mode==='balance';
 if(!target||!Number.isSafeInteger(body.inputPrice)||body.inputPrice<1||
   (cash&&body.inputPrice>10000)||typeof body.id!=='string'||!/^[a-f0-9]{16}$/.test(body.id))return 'INVALID';
 const price=target.withdrawOnly?(await readMarket(redis)).prices[target.key].price:target.price;
 if(price!==body.targetPrice)return 'PRICE_CHANGED';
 if(body.inputPrice>=price)return 'INVALID';
 const prize={...target,price,id:randomBytes(8).toString('hex'),source:'upgrade'};
 const roll=randomInt(price);
 const code=await redis(['EVAL',script,3,key,marketKey,key+':upgrade:'+body.id,body.id,JSON.stringify(prize),roll,Date.now(),body.inputPrice,cash?'balance':'gift']);
 if(code!=='WIN'&&code!=='LOSS')return code;
 return {won:code==='WIN',roll:(roll+.5)/price};
}
