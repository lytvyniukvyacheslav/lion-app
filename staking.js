(()=>{
 const root=$('earn'),source=$('earnSource'),sum=$('earnSum'),start=$('earnStart'),rows=$('earnRows'),notice=$('earnNotice');
 const day=86400000,fmt=n=>n.toLocaleString('ru-RU',{maximumFractionDigits:2});
 let positions=[],carry=0,delta=0,working=false;
 const now=()=>Date.now()+delta;
 const age=p=>Math.max(0,now()-p.at);
 const gift=()=>saleList().find(g=>g.id===source.value);
 function preview(){
  const g=gift();
  sum.hidden=!!source.value;
  const n=source.value?(g?resale(g):0):Number(sum.value);
  const valid=Number.isSafeInteger(n)&&n>0&&n<=1e11&&(source.value?!!g:/^[1-9][0-9]*$/.test(sum.value));
  const insufficient=!source.value&&n>balance;
  start.disabled=working||!valid||insufficient;
  source.disabled=sum.disabled=working;
  $('earnPreview').textContent=(valid?'За сутки +'+fmt(n/50)+' ⭐'+(insufficient?' · Недостаточно звёзд':''):'Доступно '+fmt(balance)+' ⭐')+
   (carry?' · Сохранено '+fmt(carry/50)+' ⭐':'');
 }
 function choices(){
  const old=source.value;
  source.replaceChildren(new Option('Баланс · '+fmt(balance)+' ⭐',''));
  for(const g of saleList())source.add(new Option(g.name+' · '+fmt(resale(g))+' ⭐',g.id));
  source.value=old;
  if(source.selectedIndex<0){source.selectedIndex=0;sum.value=''}
  preview();
 }
 function tick(){
  if(!root.open)return;
  for(const [i,p] of positions.entries()){
   const elapsed=age(p),days=Math.floor(elapsed/day),secs=Math.ceil((day-elapsed%day)/1000);
   const time=[Math.floor(secs/3600),Math.floor(secs/60)%60,secs%60].map(n=>String(n).padStart(2,'0')).join(':');
   const row=rows.children[i];
   row.querySelector('p').textContent='Начислено '+fmt(days*p.amount/50)+' ⭐ · До +'+fmt(p.amount/50)+' ⭐ — '+time;
   row.querySelector('button').textContent=days?'Забрать · награда '+fmt(Math.floor((days*p.amount+carry)/50))+' ⭐':'Забрать без награды';
  }
 }
 function draw(){
  rows.replaceChildren();
  for(const p of positions){
   const row=document.createElement('article'),head=document.createElement('b'),btn=document.createElement('button');
   if(p.gift){const art=document.createElement('span');renderGiftArt(art,p.gift);head.append(art)}
   head.append((p.gift?p.gift.name+' · ':'Вклад · ')+fmt(p.amount)+' ⭐');
   btn.disabled=working;
   btn.onclick=()=>{
    const early=age(p)<day;
    if(early&&!confirm('Вернуть вклад сейчас? Первые 24 часа ещё не прошли. Награды не будет.'))return;
    run('staking-close',{id:p.id,early});
   };
   row.append(head,document.createElement('p'),btn);rows.append(row);
  }
  tick();
 }
 window.syncStaking=s=>{
  if(!Array.isArray(s.staking))return;
  positions=s.staking;carry=s.stakingCarry||0;delta=s.stakingNow-Date.now();
  choices();draw();
 };
 async function run(action,body){
  if(working)return;
  working=true;notice.textContent='Обрабатываем…';preview();draw();
  try{
   const s=await api(action,'POST',body);
   applyState(s);
   const result=s.stakingResult;
   if(result.started){sum.value='';notice.textContent='Вклад открыт. Первое начисление через 24 часа.'}
   else notice.textContent='Вклад возвращён. На баланс начислено '+fmt(result.reward)+' ⭐ награды.';
  }catch(e){
   notice.textContent=({FULL:'Уже открыто 100 вкладов.',CLOSED:'Вклад уже закрыт.',EARLY:'Первые сутки ещё не прошли.',UNAVAILABLE:'Подарок недоступен.',PRICE_CHANGED:'Цена изменилась. Проверьте вклад.',INSUFFICIENT_BALANCE:'Недостаточно звёзд.'})[e.message]||'Проверьте список вкладов перед повторной попыткой.';
   await refreshState();
  }finally{working=false;choices();draw()}
 }
 source.onchange=preview;sum.oninput=preview;
 start.onclick=()=>{
  preview();if(start.disabled)return;
  const g=gift();
  const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
  run('staking-start',{id,amount:g?resale(g):Number(sum.value),giftId:g?.id,giftKey:g?.key});
 };
 root.ontoggle=()=>{if(root.open){choices();draw();if(!working)refreshState()}};
 setInterval(tick,1000);
})();
