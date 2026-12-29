import {randomBytes,randomInt} from 'node:crypto';
import {ledger} from './control.js';

const script=ledger+`
local clock=redis.call('TIME')
local now = tonumber(clock[1])*1000+math.floor(tonumber(clock[2])/1000)
local account,room,reserve=KEYS[1],KEYS[2],KEYS[3]
local action,id,amount,name=ARGV[1],ARGV[2],tonumber(ARGV[3]),ARGV[4]
local function funds(k) return tonumber(redis.call('HGET',k,'balance') or '0') end
local function fail(e) return cjson.encode({error=e}) end
if action=='fund' then
  if funds(account)<amount then return fail('INSUFFICIENT_BALANCE') end
  if not redis.call('SET',room..':deposit:'..id,1,'NX','EX',86400) then return fail('DUPLICATE') end
  change(account,-amount,'arenaFund')
  change(reserve,amount,'arenaFund')
end
local raw=redis.call('GET',room)
local r=raw and cjson.decode(raw)
if r and r.start and now>=r.start and not r.winner then
  -- Reject the incomplete last block to give every star exactly one equal ticket.
  local n=tonumber(ARGV[7])
  if n>=math.floor(70368744177664/r.pot)*r.pot then return fail('RETRY') end
  local ticket=n%r.pot
  for i,p in ipairs(r.players) do
    ticket=ticket-p.bet
    if ticket<0 then r.winner=i; break end
  end
  redis.call('SET',room,cjson.encode(r))
end
if r and r.winner and now>=r.finish and not r.paid then
  for i,key in ipairs(r.keys) do
    local payout=i==r.winner and r.pot or 0
    if i>1 then
      local ok,h=pcall(cjson.decode,redis.call('HGET',key,'betHistory') or '[]')
      if not ok or type(h)~='table' or (#h>0 and not h[1]) then h={} end
      local bet=r.players[i].bet
      table.insert(h,1,{game='arena',bet=bet,payout=payout,profit=payout-bet,pot=r.pot,
        outcome=payout>0 and 'win' or 'loss',finishedAt=r.finish})
      while #h>50 do table.remove(h) end
      redis.call('HSET',key,'betHistory',cjson.encode(h))
    end
  end
  change(r.keys[r.winner],r.pot,'arenaWin')
  r.paid=true
  redis.call('SET',room,cjson.encode(r))
end
if r and r.paid and now>=r.finish+4000 then
  redis.call('DEL',room)
  r=nil
end
if not r and funds(reserve)>=10 then
  local stake=10+math.floor(tonumber(ARGV[6])*(math.min(funds(reserve),100)-9)/70368744177664)
  r={id=ARGV[5],players={{name='Lion · БОТ',bet=stake}},keys={reserve},pot=stake}
  change(reserve,-stake,'arena')
  redis.call('SET',room,cjson.encode(r))
end
local me=0
if r then
  for i,k in ipairs(r.keys) do if k==account then me=i end end
end
if action=='join' then
  if not r or r.id~=id then return fail('ROUND_MISMATCH') end
  if r.start and now>=r.start then return fail('BETTING_CLOSED') end
  if me>0 then return fail('ALREADY_BET') end
  if funds(account)<amount then return fail('INSUFFICIENT_BALANCE') end
  if not r.start then r.start=now+10000; r.finish=r.start+6500 end
  me=#r.players+1
  r.keys[me]=account
  r.players[me]={name=name~='' and name or 'Игрок '..(me-1),bet=amount}
  r.pot=r.pot+amount
  change(account,-amount,'arena')
  redis.call('SET',room,cjson.encode(r))
end
if r then r.keys=nil end
local out={arena=r or false,me=me,serverNow=now,balance=funds(account)}
if ARGV[8]=='1' then out.reserve=funds(reserve) end
return cjson.encode(out)
`;

export async function sharedArena(redis,user,action,body={},admin=false){
  if(action==='fund'&&!admin)return {error:'FORBIDDEN'};
  if(!['status','join','fund'].includes(action))return {error:'BAD_ACTION'};
  if(action!=='status'){
    if(!Number.isInteger(body.bet)||body.bet<1||body.bet>10000)return {error:'BAD_BET'};
    if(typeof body.roundId!=='string'||!/^[a-f0-9]{16}$/.test(body.roundId))return {error:'ROUND_MISMATCH'};
  }
  const name=/^[a-zA-Z0-9_]{1,32}$/.test(user.username||'')?'@'+user.username:'';
  const prefix='lion:arena:v1:';
  return JSON.parse(await redis(['EVAL',script,3,'lion:user:'+user.id,prefix+'room',prefix+'reserve',
    action,body.roundId||'',body.bet||0,name,randomBytes(8).toString('hex'),randomInt(2**46),randomInt(2**46),admin?'1':'0']));
}
