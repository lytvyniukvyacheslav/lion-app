import {nftStake,takeStake} from './nft-stake.js';
import {randomInt} from 'node:crypto';
import {ledger} from './control.js';

// Fair left/right decisions, 256 equally likely paths. Multipliers in hundredths.
export const factors=[1200,200,100,50,16,50,100,200,1200];
// The base mean is 70 cents. Mix in paths worth 16 or 1200 cents.
const center=Array.from({length:256},(_,i)=>i).filter(i=>i.toString(2).split('1').length===5);
export function drawBall(stake,pct=0){
  let bits=randomInt(256);
  if(pct && randomInt((pct>0?1130:54)*100)<70*Math.abs(pct))
    bits=pct>0?randomInt(2)*255:center[randomInt(center.length)];
  const path=Array.from({length:8},(_,i)=>(bits>>i)&1);
  const slot=path.reduce((a,b)=>a+b,0);
  const cents=stake*factors[slot];
  // Unbiased rounding preserves expected return even at one Star.
  const amount=Math.floor(cents/100)+Number(randomInt(100)<cents%100);
  return {path,slot,amount};
}

export async function playPlinko(redis,key,{stake,count,id,stakeGift,bet:total},pct=0){
  const nft=nftStake(stakeGift,total);
  if(nft.error)return nft;
  if(nft.encoded)stake=Math.floor(total/count);
  if(!Number.isSafeInteger(stake)||stake<1||!Number.isInteger(count)||count<1||count>10||
    !Number.isSafeInteger(stake*count*1200)||typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id)){
    return {error:'BAD_BET'};
  }
  const bet=nft.encoded?total:stake*count;
  const drops=Array.from({length:count},(_,i)=>drawBall(stake+Number(i<bet%count),pct));
  const payout=drops.reduce((n,d)=>n+d.amount,0);
  const row={game:'plinko',stakeName:nft.name,id,bet,stake,count,payout,finishedAt:Date.now(),
    outcome:payout>bet?'win':payout===bet?'draw':'loss',slots:drops.map(d=>d.slot)};
  const raw=await redis(['EVAL',ledger+`
    local cached=redis.call('GET',KEYS[2])
    if cached then return cached end
    local bal=tonumber(redis.call('HGET',KEYS[1],'balance') or '0')
    local row=cjson.decode(ARGV[1])
    if ARGV[3]=='' and bal<row.bet then return cjson.encode({error='INSUFFICIENT_BALANCE',balance=bal}) end
    local hist=cjson.decode(redis.call('HGET',KEYS[1],'betHistory') or '[]')
    table.insert(hist,1,row)
    if #hist>50 then table.remove(hist) end
    ${takeStake}
    local after=bal
    if ARGV[3]~='' then
      if not takeStake(KEYS[1],ARGV[3]) then return cjson.encode({error='NFT_UNAVAILABLE'}) end
    else after=change(KEYS[1],-row.bet,'plinko') end
    if row.payout>0 then after=change(KEYS[1],row.payout,'plinkoWin') end
    redis.call('HSET',KEYS[1],'betHistory',cjson.encode(hist))
    local result=cjson.encode({balance=after,row=row,drops=cjson.decode(ARGV[2])})
    redis.call('SET',KEYS[2],result,'EX',86400)
    return result
  `,2,key,key+':plinko:'+id,JSON.stringify(row),JSON.stringify(drops),nft.encoded]);
  return JSON.parse(raw);
}
