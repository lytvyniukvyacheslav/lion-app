import {randomBytes, randomInt} from 'node:crypto';

import {catalog} from './gift-catalog.js';
export const nftEnabled = true;
const gifts = catalog.filter(g=>!g.withdrawOnly||nftEnabled);

// Check ownership and replace the input in the same Redis operation.
const script=`
local key=KEYS[1]
local inv=cjson.decode(redis.call('HGET',key,'inventory') or '[]')
local prize=cjson.decode(ARGV[2])
local pos=nil
for i,g in ipairs(inv) do
  if g.id==ARGV[1] then
    if pos then return 'CONFLICT' end
    pos=i
  end
end
if not pos then return 'MISSING' end
local g=inv[pos]
if tonumber(ARGV[5])~=g.price or g.withdrawOnly or not tonumber(g.price) or g.price<=0 or g.price>=prize.price then return 'INVALID' end
if tonumber(redis.call('HGET',key,'balance') or '0')<0 or redis.call('EXISTS',key..':ban')==1 then return 'BLOCKED' end
for _,w in ipairs(cjson.decode(redis.call('HGET',key,'withdrawals') or '[]')) do
  if w.gift and w.gift.id==g.id and w.status~='rejected' then return 'CONFLICT' end
end
local won=tonumber(ARGV[3])<g.price
if won then inv[pos]=prize else table.remove(inv,pos) end
local history=cjson.decode(redis.call('HGET',key,'upgradeLog') or '[]')
table.insert(history,1,{at=tonumber(ARGV[4]),input=g.name,target=prize.name,won=won,price=g.price,cost=prize.price})
while #history>20 do table.remove(history) end
redis.call('HSET',key,'inventory',#inv==0 and '[]' or cjson.encode(inv),'upgradeLog',cjson.encode(history))
return won and 'WIN' or 'LOSS'
`;

export async function upgrade(redis,key,body){
  const target=gifts.find(g=>g.key===body.target);
  if(!target||target.price!==body.targetPrice||!Number.isSafeInteger(body.inputPrice)||typeof body.id!=='string'||!/^[a-f0-9]{16}$/.test(body.id))return 'INVALID';
  const prize={...target,id:randomBytes(8).toString('hex'),source:'upgrade'};
  const roll=randomInt(target.price);
  const code=await redis(['EVAL',script,1,key,body.id,JSON.stringify(prize),roll,Date.now(),body.inputPrice]);
  if(code!=='WIN'&&code!=='LOSS')return 'INVALID';
  return {won:code==='WIN',roll:(roll+.5)/target.price};
}
