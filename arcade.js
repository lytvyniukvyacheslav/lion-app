// Owner sandbox. Never call the balance, withdrawal or inventory APIs.
window.lionArcade=(()=>{
 const root=$('arcade'), games={
   battle:['Битва кейсов','heroic-helmet','#ebad61','#673c44'],
   plinko:['Плинко','ion-gem','#6ff2f0','#184e72'],
   dragon:['Дракон','chill-flame','#a6ef83','#235646'],
   merge:['NFT Merge','magic-potion','#d5abff','#56368c'],
   vault:['Таинственный сейф','input-key','#ffdc7b','#67462c']
 };
 const catalog=new Map(marketData.map(g=>[g.slug,g]));
 const ordered=[...catalog.values()].sort((a,b)=>a.stars-b.stars);
 const cases=nftCases.filter(c=>c.gifts.every(([k])=>catalog.has(k))).sort((a,b)=>a.cost-b.cost);
 const storeKey='lion:owner:arcade:v1';
 const initial=window.arcadeOwner;
 const fresh=()=>({funds:initial.funds,items:{...initial.items},dragon:null,log:{}});
 let state=fresh(),mounted=false,mode='',revision=0,locked=false,storageOK=true;
 let balls=1,stake=100,players=2,box=cases[0],chosen='instant-ramen',vaultIndex=0;
 const targets=initial.targets.map(k=>catalog.get(k));
 const {mult,levels}=initial;
 const fmt=n=>n.toLocaleString('ru-RU');
 const art=k=>nftMarkup({slug:k});
 const random=n=>{
   const a=new Uint32Array(1),limit=2**32-(2**32%n);
   do{crypto.getRandomValues(a)}while(a[0]>=limit);
   return a[0]%n
 };
 const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 const delay=ms=>new Promise(done=>setTimeout(done,matchMedia('(prefers-reduced-motion: reduce)').matches?0:ms));
 const grant=slug=>{state.items[slug]=(state.items[slug]||0)+1};
 function save(message){
   if(message)state.log[mode]=message;
   try{localStorage.setItem(storeKey,JSON.stringify(state));storageOK=true}catch{storageOK=false}
 }
 function mount(){
   if(mounted||!window.arcadeOwner)return;
   mounted=true;
   try{
     const data=JSON.parse(localStorage.getItem(storeKey));
     if(data?.items&&data.log&&Number.isSafeInteger(data.funds))state=data
   }catch{storageOK=false}
   for(const [key,[name,image,,shade]] of Object.entries(games)){
     const button=document.createElement('button');
     button.dataset.arcade=key;button.style.setProperty('--glow',shade);
     button.innerHTML=`${name}<span>Бета ↗</span><img src="nft/${image}.webp" alt="">`;
     if(key==='vault')button.style.gridColumn='1/-1';
     button.onclick=()=>{
       close();mode=key;
       $('home').classList.remove('active');$('games').classList.add('active');
       enterGameFocus('arcade',name);render()
     };
     $('hub').append(button)
   }
 }
 function close(){revision++;root.inert=false;locked=false;mode='';root.replaceChildren()}
 function wager(label,title='Ставка ⭐'){
   return `<div class="field"><label for="labBet">${title}</label><input type="number" min="1" step="1" inputmode="numeric" id="labBet" value="${stake}"></div><button class="go" data-play="start">${label}</button>`
 }
 function result(text){root.querySelector('.notice').textContent=text}
 function spin(){
   let r=random(100);
   return catalog.get(box.gifts.find(([,w])=>(r-=w)<0)[0])
 }
 function battleView(){
   return `<div class="stage">${art(box.cover)}<strong class="caption">${box.name} · ${fmt(box.cost)} ⭐</strong>
     <select id="labBox" aria-label="Кейс">${cases.map(c=>`<option value="${c.id}" ${c===box?'selected':''}>${c.name} · ${fmt(c.cost)} ⭐</option>`).join('')}</select>
     <div class="choices">${[2,3,4].map(n=>`<button data-play="size" data-value="${n}" class="${players===n?'chosen':''}">${n} игрока</button>`).join('')}</div>
     <div class="choices" id="duel" style="--n:${players===3?3:2}">${Array.from({length:players},(_,i)=>`<div class="card">${i?'Бот '+i:'Ты'}<span class="big">🎁</span></div>`).join('')}</div></div>
     <p>У всех одинаковые кейсы. Ты играешь против ботов. Все NFT получает участник с самым дорогим призом. При равенстве — жеребьёвка среди лидеров.</p>
     <button class="go" data-play="start">Начать битву · ${fmt(box.cost)} ⭐</button>`
 }
 function launchLabel(amount){
   const count=balls===1?'шар':balls<5?'шара':'шаров';
   return Number.isSafeInteger(amount)&&amount>0?'Бросить '+balls+' '+count+' · '+fmt(amount*balls)+' ⭐':'Введи целую ставку'
 }
 function plinkoView(){
   const pins=Array.from({length:8},(_,i)=>Array.from({length:i+1},(_,j)=>`<circle cx="${180+20*(2*j-i)}" cy="${30+30*i}" r="4" fill="#d8f9ff"/>`).join('')).join('');
   return `<div class="stage"><svg class="board" viewBox="0 0 360 278" aria-label="Плинко, восемь рядов"><defs><radialGradient id="spark" cx=".3" cy=".3" r=".7"><stop stop-color="#fff"/><stop offset="1" stop-color="#ff9550"/></radialGradient></defs>${pins}<circle id="labBall" cx="180" cy="9" r="9" fill="url(#spark)"/></svg>
   <div class="slots">${mult.map(m=>`<b>${m}×</b>`).join('')}</div></div>
   <p>Каждый шар падает независимо. Выплату за каждый шар округляем вниз.</p>
   <div class="field"><label for="ballCount">Шариков</label><select id="ballCount">${Array.from({length:10},(_,i)=>'<option '+(balls===i+1?'selected':'')+'>'+(i+1)+'</option>').join('')}</select></div>
   ${wager(launchLabel(stake),'За шар ⭐')}`
 }
 function dragonView(){
   const d=state.dragon,step=d?.step||0;
   return `<div class="stage"><span class="big" id="wyrm">🐲</span><strong class="caption">Этаж ${step+1} из 8 · ×${levels[step]}</strong>
   <div class="choices" style="--n:4">${[0,1,2,3].map(i=>`<button class="tile" aria-label="Сундук ${i+1}" data-play="chest" data-value="${i}" ${d?'':'disabled'}>🧰</button>`).join('')}</div>
   <div class="choices" style="--n:4">${levels.map((x,i)=>`<div class="card ${i<step?'win':''}">×${x}</div>`).join('')}</div></div>
   <p>На каждом этаже один из четырёх сундуков будит дракона и обнуляет выигрыш. После безопасного сундука можно забрать звёзды. На восьмом этаже выплата автоматическая.</p>
   ${d?`<strong>Ставка ${fmt(d.bet)} ⭐</strong><button class="go" data-play="take" ${step?'':'disabled'}>${step?'Забрать '+fmt(Math.floor(d.bet*levels[step-1]))+' ⭐':'Выбери сундук'}</button>`:wager('Войти в пещеру')}`
 }
 function nextGift(g){return ordered.find(n=>n.stars>=g.stars*1.5)||ordered.find(n=>n.stars>g.stars)}
 function mergeView(){
   const items=Object.entries(state.items).filter(([k,n])=>n>0&&catalog.has(k)).sort((a,b)=>b[1]-a[1]);
   if(!state.items[chosen])chosen=items[0]?.[0];
   const g=catalog.get(chosen),target=g&&nextGift(g);
   return `<div class="stage"><div class="choices" id="fusion">${g?`<div class="card">${art(g.slug)}${g.name}</div><div class="card">${art(g.slug)}${g.name}</div><div class="card win">${target?art(target.slug)+target.name:'Максимум'}</div>`:''}</div>
   <strong class="caption">${target?'2 × '+fmt(g.stars)+' → '+fmt(target.stars)+' ⭐':'Нет следующего уровня'}</strong></div>
   <p>Выбери два одинаковых тестовых NFT из одной коллекции. Они заменятся одним указанным подарком без доплаты. Одиночные предметы остаются в коллекции.</p>
   <div class="rack">${items.map(([k,n])=>`<button class="${chosen===k?'chosen':''}" data-play="pick" data-value="${k}">${art(k)}${catalog.get(k).name} · ${n}</button>`).join('')}</div>
   <button class="go" data-play="combine" ${target&&state.items[chosen]>=2?'':'disabled'}>Объединить два NFT</button>`
 }
 function vaultView(){
   const prize=targets[vaultIndex],cost=Math.ceil(prize.stars/3.5);
   return `<div class="stage"><div id="lock">${art(prize.slug)}</div><strong class="caption">${prize.name} · ${fmt(prize.stars)} ⭐</strong>
   <select id="safeChoice" aria-label="Приз сейфа">${targets.map((g,i)=>`<option value="${i}" ${i===vaultIndex?'selected':''}>${g.name} · ${fmt(Math.ceil(g.stars/3.5))} ⭐ за ключ</option>`).join('')}</select>
   <div class="choices" style="--n:5">${Array.from({length:5},(_,i)=>`<button class="tile" data-play="key" data-value="${i}">🔑<small class="hint">${i+1}</small></button>`).join('')}</div></div>
   <p>Нажатие на ключ стоит ${fmt(cost)} тестовых ⭐. Один из пяти ключей открывает сейф с NFT. После каждой попытки замок меняется.</p>`
 }
 const views={battle:battleView,plinko:plinkoView,dragon:dragonView,merge:mergeView,vault:vaultView};
 function render(){
   const [, ,accent,shade]=games[mode];
   root.style.setProperty('--accent',accent);root.style.setProperty('--shade',shade);
   root.innerHTML=`<div class="track"><b>Бета · тест</b><strong>${fmt(state.funds)} ⭐</strong><span>${Object.values(state.items).reduce((a,b)=>a+b,0)} NFT</span></div>
   ${views[mode]()}<div class="notice" role="status">${escape(state.log[mode]||'')}</div>
   <p>Только для теста. Звёзды и NFT хранятся отдельно на этом устройстве, без вывода.${storageOK?'':' Не удалось сохранить прогресс.'}</p><button data-play="reset">Сбросить тестовый баланс и NFT</button>`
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
 function pay(n){
   if(!Number.isSafeInteger(n)||n<1||n>state.funds)throw Error('Проверь сумму ставки и тестовый баланс.');
   state.funds-=n
 }
 async function play(action,value){
   const rev=revision;
   let message='',won=false,wait=600;
   if(action==='reset'){
     if(confirm('Сбросить все пять тестовых игр, включая незавершённый раунд?')){
       state=fresh();chosen='instant-ramen';balls=1;stake=100;save();render()
     }
     return
   }
   if(action==='size'){players=Number(value);render();return}
   if(action==='pick'){chosen=value;render();return}
   if($('labBet'))stake=Number($('labBet').value);
   if(mode==='battle'){
     pay(box.cost);
     const drops=Array.from({length:players},spin),max=Math.max(...drops.map(g=>g.stars));
     const leaders=drops.map((g,i)=>g.stars===max?i:-1).filter(i=>i>=0);
     const winner=leaders[random(leaders.length)];
     won=winner===0;
     if(won)drops.forEach(g=>grant(g.slug));
     message=(won?'Ты забрал все NFT':'Бот '+winner+' забрал все NFT')+(leaders.length>1?' после жеребьёвки':'')+'. '+drops.map(g=>g.name+' · '+fmt(g.stars)+' ⭐').join(', ');
     save(message);
     for(const [i,g] of drops.entries()){
       await delay(340);if(rev!==revision)return;
       const tile=$('duel').children[i];
       tile.innerHTML=`${i?'Бот '+i:'Ты'}${art(g.slug)}${g.name}<br>${fmt(g.stars)} ⭐`;
       tile.classList.add('turn');lionSound.fx('tile')
     }
     $('duel').children[winner].classList.add('win');wait=1300
   }else if(mode==='plinko'){
     if(!Number.isSafeInteger(stake)||stake<1||!Number.isInteger(balls)||balls<1||balls>10)throw Error('Проверь ставку и количество шаров.');
     const cost=stake*balls;
     pay(cost);
     const drops=Array.from({length:balls},()=>{
       const path=Array.from({length:8},()=>random(2));
       const slot=path.reduce((a,b)=>a+b,0);
       return {path,slot,amount:Math.floor(stake*Math.round(mult[slot]*10)/10)}
     });
     const payout=drops.reduce((sum,d)=>sum+d.amount,0);
     state.funds+=payout;won=payout>=cost;
     message=drops.map(d=>'×'+mult[d.slot]).join(' · ')+' — выплата '+fmt(payout)+' ⭐';
     save(message);
     const template=$('labBall');
     template.remove();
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
     wait=650
   }else if(mode==='dragon'){
     const d=state.dragon;
     if(!d&&action==='start'){
       pay(stake);state.dragon={bet:stake,step:0};save('Выбери первый сундук.');return
     }
     if(!d)return;
     if(action==='take'&&d.step){
       const amount=Math.floor(d.bet*levels[d.step-1]);state.funds+=amount;
       state.dragon=null;message='Забрано '+fmt(amount)+' ⭐';won=true
     }else if(action==='chest'){
       const trap=random(4);won=trap!==Number(value);
       root.querySelectorAll('.tile').forEach((el,i)=>{el.textContent=i===trap?'🔥':'💰';if(i===Number(value))el.classList.add('chosen')});
       animate($('wyrm'),[{transform:'scale(1)'},{transform:'scale(1.28) rotate(8deg)'},{transform:'scale(1)'}]);
       if(!won){state.dragon=null;message='Дракон проснулся. Раунд окончен.'}
       else{
         d.step++;message='Этаж пройден! Можно забрать выигрыш.';
         if(d.step===levels.length){
           const payout=Math.floor(d.bet*levels.at(-1));state.funds+=payout;state.dragon=null;message='Пещера пройдена! +'+fmt(payout)+' ⭐'
         }
       }
     }else return
   }else if(mode==='merge'){
     const target=nextGift(catalog.get(chosen));
     if(!target||state.items[chosen]<2)return;
     state.items[chosen]-=2;grant(target.slug);won=true;
     message='Получен '+target.name+' · '+fmt(target.stars)+' ⭐';
     Array.from($('fusion').children).forEach((tile,i)=>animate(tile,i===2?[{opacity:0},{opacity:1}]:[{transform:'translateX(0)'},{transform:'translateX('+((2-i)*100)+'%)',opacity:0}],600))
   }else if(mode==='vault'){
     const g=targets[vaultIndex];pay(Math.ceil(g.stars/3.5));
     const key=random(5);won=key===Number(value);
     if(won)grant(g.slug);
     message=won?'Сейф открыт! Получен '+g.name:'Не подошёл. Верный ключ был №'+(key+1)+'.';
     root.querySelectorAll('.tile').forEach((el,i)=>{el.textContent=i===key?'🔓':'🔒';if(i===Number(value))el.classList.add('chosen')});
     animate($('lock'),[{transform:'rotate(-8deg)'},{transform:'rotate(10deg)'},{transform:'rotate(0deg)'}]);wait=1100
   }
   save(message);result(message);lionSound.fx(won?'prize':'miss');await delay(wait)
 }
 root.oninput=e=>{
   if(locked||mode!=='plinko')return;
   balls=Number($('ballCount').value);
   root.querySelector('.go').textContent=launchLabel(Number($('labBet').value))
 };
 root.onchange=e=>{
   if(locked)return;
   if(e.target.id==='labBox'){box=cases.find(c=>c.id===e.target.value);render()}
   if(e.target.id==='safeChoice'){vaultIndex=Number(e.target.value);render()}
 };
 root.onclick=async e=>{
   const button=e.target.closest('button[data-play]');
   if(!button||button.disabled||locked||!mode)return;
   const rev=revision;
   locked=true;root.inert=true;
   try{await play(button.dataset.play,button.dataset.value)}
   catch(err){state.log[mode]=err.message}
   finally{if(rev===revision){locked=false;root.inert=false;render()}}
 };
 return {mount,close}
})();
if(window.arcadeOwner)window.lionArcade.mount();
