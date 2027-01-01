import { randomBytes } from 'node:crypto';
import { ledger } from './control.js';

import {catalog} from './gift-catalog.js';
const rewards=JSON.stringify(catalog.filter(g=>g.withdrawOnly).sort((a,b)=>b.price-a.price||a.key.localeCompare(b.key))
  .map(({name,key,price,emoji})=>({name,key,price,emoji,withdrawOnly:true,source:'rocket'})));

// One atomic transition per request. The shared clock and the round secret stay in Redis.
const script = ledger + `
local clock = redis.call('TIME')
local now = tonumber(clock[1])*1000 + math.floor(tonumber(clock[2])/1000)
local action, expected, name = ARGV[1], ARGV[2], ARGV[3]
local stake, growth = tonumber(ARGV[4]), tonumber(ARGV[5])
local account, room, seats, recent = KEYS[1], KEYS[2], KEYS[3], KEYS[4]
local autos=KEYS[5]
local auto=tonumber(ARGV[8])
local function fail(message) return cjson.encode({error=message}) end
local function history(key, entry, start, finish, mult)
  local ok, list = pcall(cjson.decode,redis.call('HGET',key,'betHistory') or '[]')
  if not ok or type(list)~='table' then list={} end
  local paid=entry.payout or 0
  table.insert(list,1,{game='rocket',outcome=paid>0 and 'win' or 'loss',bet=entry.bet,
    stakeName=entry.stakeName,gift=entry.gift,stars=entry.stars,multiplier=mult,payout=paid,profit=paid-entry.bet,startedAt=start,finishedAt=finish})
  while #list>50 do table.remove(list) end
  redis.call('HSET',key,'betHistory',cjson.encode(list))
end
local raw=redis.call('GET',room)
local r=raw and cjson.decode(raw) or nil
-- Settle targets before closing a round, including after a gap without polling.
-- Integer hundredths keep the crash boundary and the credit calculation consistent.
if r and not r.closed and now>=r.start then
  local maxCents=math.floor(r.limit*100+0.5)-1
  if now<r.finish then
    maxCents=math.min(maxCents,math.floor(math.exp((now-r.start)*growth/1000)*100))
  end
  for _,key in ipairs(redis.call('ZRANGEBYSCORE',autos,'-inf',maxCents)) do
    local entry=cjson.decode(redis.call('HGET',seats,key))
    if not entry.multiplier then
      entry.multiplier=entry.target/100
      entry.payout=math.floor(entry.bet*entry.target/100)
      entry.automatic=true
      change(key,entry.payout,'rocketWin')
      redis.call('HSET',seats,key,cjson.encode(entry))
      history(key,entry,r.start,r.start+math.ceil(math.log(entry.multiplier)*1000/growth),entry.multiplier)
    end
    redis.call('ZREM',autos,key)
  end
end
if r and now>=r.finish and not r.closed then
  -- Close once, even if the first visitor after a crash is a spectator.
  local entries=redis.call('HGETALL',seats)
  for i=1,#entries,2 do
    local entry=cjson.decode(entries[i+1])
    if not entry.multiplier then history(entries[i],entry,r.start,r.finish,r.limit) end
  end
  redis.call('LPUSH',recent,tostring(r.limit))
  redis.call('LTRIM',recent,0,9)
  r.closed=true
  redis.call('SET',room,cjson.encode(r))
end
if not r or now>=r.finish+2500 then
  local start=now+5000
  local limit=tonumber(ARGV[7])
  r={id=ARGV[6],start=start,limit=limit,rate=tonumber(ARGV[13]),finish=start+math.ceil(math.log(limit)*1000/growth)}
  redis.call('DEL',seats,autos)
  redis.call('SET',room,cjson.encode(r))
end
local state=r.closed and 'crashed' or now<r.start and 'waiting' or 'running'
local cents=math.floor(math.exp(math.max(0,now-r.start)*growth/1000)*100)
local bal=tonumber(redis.call('HGET',account,'balance') or '0')
local own=redis.call('HGET',seats,account)
local me=own and cjson.decode(own) or nil
if action~='status' and expected~=r.id then return fail('ROUND_MISMATCH') end
if action=='start' then
  if state~='waiting' then return fail('BETTING_CLOSED') end
  if me then return fail('ALREADY_BET') end
  local items=ARGV[11]~='' and cjson.decode(ARGV[11]) or nil
  local remaining={}
  if items then
    local wanted={}
    for _,ref in ipairs(items) do wanted[ref.id]=ref.key end
    local count=0
    for _,g in ipairs(cjson.decode(redis.call('HGET',account,'inventory') or '[]')) do
      if wanted[g.id] then
        if g.key~=wanted[g.id] or not g.withdrawOnly or
          (g.source~='upgrade' and g.source~='nft-case' and g.source~='rocket') then return fail('NFT_UNAVAILABLE') end
        wanted[g.id]=true
        count=count+1
      else table.insert(remaining,g) end
    end
    if count~=#items then return fail('NFT_UNAVAILABLE') end
    for _,w in ipairs(cjson.decode(redis.call('HGET',account,'withdrawals') or '[]')) do
      if w.gift and wanted[w.gift.id] and w.status~='rejected' then return fail('NFT_UNAVAILABLE') end
    end
  elseif bal<stake then return fail('INSUFFICIENT_BALANCE') end
  local index=redis.call('HLEN',seats)+1
  me={bet=stake,position=index,name=name~='' and name or 'Игрок '..index}
  if auto>0 then me.target=auto end
  if items then
    me.stakes=items
    me.stakeName=ARGV[12]
    me.stakeId=items[1].id
    me.stakeKey=items[1].key
    redis.call('HSET',account,'inventory',#remaining>0 and cjson.encode(remaining) or '[]')
  else
    bal=change(account,-stake,'rocket')
  end
  if auto>0 then redis.call('ZADD',autos,auto,account) end
  redis.call('HSET',seats,account,cjson.encode(me))
elseif action=='cashout' then
  if not me then return fail('NO_BET') end
  if me.multiplier then return fail('ALREADY_COLLECTED') end
  if state=='crashed' then return fail('ROCKET_CRASHED') end
  if state~='running' then return fail('NOT_RUNNING') end
  me.multiplier=cents/100
  me.payout=math.floor(me.bet*cents/100)
  me.stars=me.payout
  if ARGV[9]~='' then
    for _,gift in ipairs(cjson.decode(ARGV[9])) do
      if gift.price<=me.payout then
        gift.id=ARGV[10]
        local inv=cjson.decode(redis.call('HGET',account,'inventory') or '[]')
        table.insert(inv,gift)
        redis.call('HSET',account,'inventory',cjson.encode(inv))
        me.gift=gift
        me.stars=me.payout-gift.price
        break
      end
    end
  end
  bal=change(account,me.stars,'rocketWin')
  redis.call('ZREM',autos,account)
  redis.call('HSET',seats,account,cjson.encode(me))
  history(account,me,r.start,now,me.multiplier)
end
local players={}
for _,value in ipairs(redis.call('HVALS',seats)) do
  local row=cjson.decode(value)
  row.target=nil; row.gift=nil; row.stakes=nil; row.stakeId=nil; row.stakeKey=nil; row.stakeName=nil
  players[row.position]=row
end
local out={rate=r.rate or 0,id=r.id,status=state,startedAt=r.start,serverNow=now,current=r.closed and r.limit or cents/100,
  players=players,recent=redis.call('LRANGE',recent,0,9),bet=me and me.bet or 0}
if r.closed then out.crashAt=r.limit end
if me then out.stakes=me.stakes; out.stakeId=me.stakeId; out.stakeKey=me.stakeKey; out.stakeName=me.stakeName; out.gift=me.gift; out.stars=me.stars; out.automatic=me.automatic; out.target=me.target; out.position=me.position; out.cashoutMultiplier=me.multiplier; out.payout=me.payout end
return cjson.encode({rocket=out,balance=bal})
`;

export async function sharedRocket(redis, user, action, body, growth, limit, pct=0) {
  if(action==='start'&&(!Number.isSafeInteger(body.bet)||body.bet<1))return {error:'BAD_BET'};
  const items=[];
  if(action==='start'&&body.stakeGift!==undefined){
    const refs=Array.isArray(body.stakeGift)?body.stakeGift:[body.stakeGift];
    if(!refs.length||refs.length>4)return {error:'NFT_UNAVAILABLE'};
    for(const ref of refs){
      if(typeof ref?.id!=='string'||!/^[a-f0-9]{16}$/.test(ref.id)||items.some(g=>g.id===ref.id))return {error:'NFT_UNAVAILABLE'};
      const gift=catalog.find(g=>g.withdrawOnly&&g.key===ref.key);
      if(!gift)return {error:'NFT_UNAVAILABLE'};
      items.push({id:ref.id,key:gift.key,name:gift.name,price:gift.price});
    }
    if(body.bet!==items.reduce((sum,g)=>sum+g.price,0))return {error:'PRICE_CHANGED'};
  }
  const auto=action==='start'?(body.autoCents??0):0;
  if(!Number.isInteger(auto)||(auto!==0&&(auto<101||auto>9999)))return {error:'BAD_AUTO'};
  const username = /^[a-zA-Z0-9_]{1,32}$/.test(user.username || '') ? '@'+user.username : '';
  const prefix = 'lion:flight:v1:';
  const result = JSON.parse(await redis(['EVAL',script,5,'lion:user:'+user.id,
    prefix+'round',prefix+'seats',prefix+'recent',prefix+'auto',action,body.roundId || '',username,
    action==='start'?body.bet:0,growth,randomBytes(8).toString('hex'),limit,auto,
    action==='cashout'&&body.nft===true?rewards:'',action==='cashout'?randomBytes(8).toString('hex'):'',
    items.length?JSON.stringify(items):'',items.map(g=>g.name).join(' + '),pct]));
  if (result.rocket) {
    for (const key of ['players','recent']) {
      if (!Array.isArray(result.rocket[key])) result.rocket[key]=[];
    }
  }
  return result;
}
