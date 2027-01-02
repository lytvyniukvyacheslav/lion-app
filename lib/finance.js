const kyiv=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit'});
export const financeDay=at=>kyiv.format(at);
const fields=['payment','payments','refund','refunds','box','premium','plinko','mines','rocket','upgrade','arena',
 'plinkoWin','minesWin','rocketWin','upgradeWin','arenaWin','sale','daily','share','task','promo','topupBonus','stakingReward','bonusReversal'];
export async function financeReport(redis,now=Date.now()){
 const today=Date.parse(financeDay(now)+'T00:00:00Z');
 const dates=Array.from({length:30},(_,i)=>new Date(today-(29-i)*86400000).toISOString().slice(0,10));
 const raw=await redis(['EVAL',`
 local rows={}
 for i=2,#KEYS do
   if redis.call('EXISTS',KEYS[i])==1 then
     rows[tostring(i)]=redis.call('HMGET',KEYS[i],unpack(ARGV))
   end
 end
 return cjson.encode({since=redis.call('GET',KEYS[1]),rows=rows})
 `,31,'lion:finance:since',...dates.map(d=>'lion:finance:'+d),...fields]);
 const data=JSON.parse(raw);
 return {now,since:Number(data.since)||null,days:dates.map((date,i)=>{
   const row=data.rows[i+2]||[];
   const values=Object.fromEntries(fields.map((k,n)=>[k,Math.abs(Number(row[n]||0))]));
   const sum=(...keys)=>keys.reduce((s,k)=>s+values[k],0);
   return {date,income:values.payment,refund:values.refund,payments:values.payments,refunds:values.refunds,
     bets:sum('box','premium','plinko','mines','rocket','upgrade','arena'),
     wins:sum('plinkoWin','minesWin','rocketWin','upgradeWin','arenaWin'),sales:values.sale,
     rewards:sum('daily','share','task','promo','topupBonus'),staking:values.stakingReward,reversed:values.bonusReversal};
 })};
}
