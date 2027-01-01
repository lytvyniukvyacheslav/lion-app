export const levels=[-20,-10,0,10,20];
export const games=['cases','plinko','upgrade','mines','rocket','arena'];
export function settings(raw){
 const data=JSON.parse(raw||'{}');
 return Object.fromEntries(games.map(g=>[g,levels.includes(data[g])?data[g]:0]));
}
// Move a fraction of the probability mass to the extreme outcome.
// Preserve unpriced NFT odds, and never add a prize outside the case.
export function adjust(pool,pct){
 if(!pct)return pool;
 const eligible=p=>!(p.withdrawOnly&&!p.price);
 const rows=pool.filter(eligible);
 const mass=rows.reduce((a,p)=>a+p.chance,0);
 const mean=rows.reduce((a,p)=>a+p.price*p.chance,0)/mass;
 const edge=(pct>0?Math.max:Math.min)(...rows.map(p=>p.price));
 if(!mass||edge===mean)return pool;
 const mix=Math.min(1,mean*pct/100/(edge-mean));
 const weight=rows.filter(p=>p.price===edge).reduce((a,p)=>a+p.chance,0);
 return pool.map(p=>eligible(p)?{...p,chance:p.chance*(1-mix+(p.price===edge?mix*mass/weight:0))}:p);
}
