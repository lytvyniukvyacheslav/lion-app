(()=>{
 const root=$('plinkoRoom'),mult=[12,2,1,.5,.16,.5,1,2,12];
 let picker;
 let balls=1,stake=10,locked=false,revision=0,message='';
 const fmt=n=>n.toLocaleString('ru-RU');
  const delay=ms=>new Promise(done=>setTimeout(done,matchMedia('(prefers-reduced-motion: reduce)').matches?0:ms));
  function wager(label,title='Ставка ⭐'){
   return `<div class="field"><label for="plinkoStake">${title}</label><input type="number" min="1" step="1" inputmode="numeric" id="plinkoStake" value="${stake}"></div><button class="go" data-play="start">${label}</button>`
 }

  function launchLabel(amount){
   const count=balls===1?'шар':balls<5?'шара':'шаров';
   return Number.isSafeInteger(amount)&&amount>0?'Бросить '+balls+' '+count+' · '+fmt(amount*balls)+' ⭐':'Введи целую ставку'
 }
 function plinkoView(){
   const pins=Array.from({length:8},(_,i)=>Array.from({length:i+1},(_,j)=>`<circle cx="${180+20*(2*j-i)}" cy="${30+30*i}" r="4" fill="#d8f9ff"/>`).join('')).join('');
   return `<div class="stage"><svg class="board" viewBox="0 0 360 278" aria-label="Плинко, восемь рядов"><defs><radialGradient id="spark" cx=".3" cy=".3" r=".7"><stop stop-color="#fff"/><stop offset="1" stop-color="#ff9550"/></radialGradient></defs>${pins}<circle id="labBall" cx="180" cy="9" r="9" fill="url(#spark)"/></svg>
   <div class="slots">${mult.map(m=>`<b>${m}×</b>`).join('')}</div></div>
   <p>Каждый шар падает независимо. Средняя выплата — 70% на длинной дистанции. Дробная часть выплаты за шар — шанс получить ещё 1 ⭐.</p>
   <div id="ballStake"></div><div id="ballSplit"></div>
   <div class="field"><label for="ballCount">Шариков</label><select id="ballCount">${Array.from({length:10},(_,i)=>'<option '+(balls===i+1?'selected':'')+'>'+(i+1)+'</option>').join('')}</select></div>
   ${wager(launchLabel(stake),'За шар ⭐')}`
 }

  function animate(el,frames,duration=450){
   if(el&&el.animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches)el.animate(frames,{duration,easing:'ease-in-out'})
 }
 function fall(path,ball){
   const frames=[];
   let x=180;
   for(let i=0;i<8;i++){
     const dx=path[i]?20:-20,y=17+30*i;
     for(let f=0;f<12;f++){
       const t=f/12;
       frames.push({transform:`translate(${x-180+dx*t}px,${y-9+30*t-42*t*(1-t)}px)`})
     }
     x+=dx
   }
   const end=`translate(${x-180}px,257px)`;
   frames.push({transform:end});ball.style.transform=end;
   animate(ball,frames,1800)
 }

 function choose(){
   const nft=picker.active;
   const total=picker.total();
   $('plinkoStake').parentElement.style.display=nft?'none':'';
   const each=Math.floor(total/balls),extra=total%balls;
   $('ballSplit').textContent=nft&&total?'На шар '+each+' ⭐'+(extra?' · первые '+extra+' по '+(each+1)+' ⭐':''):'';
   const go=root.querySelector('.go');
   go.disabled=locked||(nft&&!total);
   go.textContent=nft?(total?'Бросить за NFT · '+fmt(total)+' ⭐':'Выбери NFT'):launchLabel(Number($('plinkoStake').value))
 }
 function render(){
   root.innerHTML='<div class="track"><b>Баланс</b><strong>'+fmt(balance)+' ⭐</strong></div>'+plinkoView()+'<div class="notice" role="status"></div>';
   result(message);
   picker=nftPicker($('ballStake'),choose);choose();
 }
 function result(text){root.querySelector('.notice').textContent=text}
 function showPayout(payout,cost){
   const net=payout-cost;
   const card=document.createElement('button');
   card.type='button';
   card.className='plinkoPayout';
   card.dataset.outcome=net>0?'win':net<0?'loss':'draw';
   card.innerHTML='<span></span><strong></strong><small></small><i aria-hidden="true">×</i>';
   card.querySelector('span').textContent=net>0?'Твой выигрыш':net===0?'Ставка вернулась':'Выплата за раунд';
   card.querySelector('strong').textContent=fmt(payout)+' ⭐';
   card.querySelector('small').textContent='Итог со ставкой '+(net>0?'+':'')+fmt(net)+' ⭐';
   card.title='Скрыть результат';
   card.onclick=()=>card.remove();
   root.querySelector('.stage').append(card);
   animate(card,[{opacity:0,transform:'scale(.8)'},{opacity:1,transform:'scale(1.03)'},{transform:'scale(1)'}],320);
 }
 $('plinkoOpen').onclick=()=>{
   $('home').classList.remove('active');$('games').classList.add('active');
   enterGameFocus('plinko','Плинко');render()
 };
 window.closePlinko=()=>{revision++;root.replaceChildren()};
 root.oninput=()=>{
   balls=Number($('ballCount').value);
   choose()
 };
 root.onclick=async e=>{
   if(!e.target.closest('.go')||locked)return;
   root.querySelector('.plinkoPayout')?.remove();
   stake=Number($('plinkoStake').value);
   balls=Number($('ballCount').value);
   const gift=picker.payload();
   if(!gift)return result('Выбери доступный NFT');
   const cost=gift.bet??stake*balls;
   if(!gift.stakeGift&&(!Number.isSafeInteger(stake)||stake<1||!Number.isSafeInteger(cost*1200)))return result('Проверь ставку.');
   if(!gift.stakeGift&&cost>balance)return result('Недостаточно звёзд для запуска.');
   locked=true;
   const rev=revision,id=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
   root.querySelectorAll('button,input,select').forEach(x=>x.disabled=true);
   result('Запуск…');
   try{
     const data=await api('plinko','POST',{stake,count:balls,id,...gift});
     const {drops,row}=data;
     if(rev!==revision){await refreshState();return}
     const payout=row.payout;
     acceptNFT(gift);
     balance=data.balance;betHistory=[row,...betHistory.filter(r=>r.id!==id)].slice(0,50);
     update();
     message=drops.map(d=>'×'+mult[d.slot]).join(' · ')+' — выплата '+fmt(payout)+' ⭐';
     root.querySelectorAll('.lit').forEach(el=>el.classList.remove('lit'));
     const template=$('labBall').cloneNode();
     $('labBall').style.visibility='hidden';
     template.style.visibility='visible';
     lionSound.fx('tile');
     result('В игре '+fmt(cost)+' ⭐');
     await Promise.all(drops.map(async({path,slot},i)=>{
       if(i)await delay(i*105);
       if(rev!==revision)return;
       const ball=template.cloneNode();
       ball.removeAttribute('id');
       root.querySelector('.board').append(ball);
       fall(path,ball);
       await delay(1800);
       if(rev!==revision)return;
       root.querySelector('.slots').children[slot].classList.add('lit');
       ball.remove()
     }));
     if(rev!==revision)return;

     result(message);
     showPayout(payout,cost);
     root.querySelector('.track strong').textContent=fmt(balance)+' ⭐';
     lionSound.fx(payout>=cost?'prize':'miss')
   }catch(err){
     message=nftError(err)?nftWarning:err.message==='INSUFFICIENT_BALANCE'?'Недостаточно звёзд.':'Проверь историю в профиле перед повтором.';
     await refreshState();
     if(rev===revision)render()
   }finally{
     locked=false;
     root.querySelectorAll('button,input,select').forEach(x=>x.disabled=false);
     if(root.querySelector('.track strong')){
       root.querySelector('.track strong').textContent=fmt(balance)+' ⭐';
       if(gift.stakeGift)picker.reset();
       else choose()
     }
   }
 }
})();
