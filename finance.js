(()=>{
 const panel=$('finance'),tabs=$('finTabs'),body=$('finBody'),reload=$('finReload'),status=$('finStatus');
 let period=7,data;
 const fmt=n=>n.toLocaleString('ru-RU')+' ⭐';
 const date=d=>d.slice(8)+'.'+d.slice(5,7);
 const time=ms=>new Date(ms).toLocaleString('ru-RU',{timeZone:'Europe/Kyiv',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
 function draw(){
  for(const tab of tabs.children)tab.setAttribute('aria-pressed',String(Number(tab.dataset.days)===period));
  body.replaceChildren();
  if(!data)return;
  const days=data.days.slice(-period);
  const sum=k=>days.reduce((n,d)=>n+d[k],0);
  const add=(tag,text,cls='')=>{
   const el=document.createElement(tag);el.textContent=text;el.className=cls;body.append(el);return el;
  };
  const row=(label,n,cls='')=>{
   const b=document.createElement('b');b.textContent=fmt(n);b.className=cls;add('div',label).append(b);
  };
  const net=sum('income')-sum('refund');
  add('p',date(days[0].date)+' — '+date(days.at(-1).date)+' · Пополнения за вычетом возвратов');
  add('strong',(net>0?'+':'')+fmt(net),net<0?'neg':'pos');
  row('Пополнения · '+sum('payments'),sum('income'),'pos');
  row('Возвраты · '+sum('refunds'),sum('refund'),'neg');
  if(period>1){
   const max=Math.max(1,...days.flatMap(d=>[d.income,d.refund]));
   const bars=add('div','','chart');
   const info=add('p','Нажмите на день, чтобы увидеть суммы');
   for(const d of days){
    const bar=document.createElement('i');
    const text=date(d.date)+' · внесено '+fmt(d.income)+' · возвраты '+fmt(d.refund);
    bar.title=text;bar.onclick=()=>info.textContent=text;
    for(const [v,color] of [[d.income,'#74e6bc'],[d.refund,'#ff9d9d']]){
     const e=document.createElement('em');e.style.background=v?color:'#414a63';
     e.style.height=v?Math.max(5,100*v/max)+'%':'2px';bar.append(e);
    }
    bars.append(bar);
   }
  }
  add('h4','Внутри игры · звёзды');
  row('Ставки и кейсы',sum('bets'));
  row('Выигрыши на баланс',sum('wins'));
  row('Продажи подарков',sum('sales'));
  row('Бонусы и задания',sum('rewards'));
  row('Списано бонусов',sum('reversed'));
  row('Награды стейкинга',sum('staking'));
  add('p','Итог не равен прибыли. Комиссии, стоимость выданных подарков и внешние расходы не учтены. Вклады и возврат тела вклада исключены.');
  status.textContent=(data.since?'Учёт с '+time(data.since):'С момента запуска операций ещё нет')+' · Обновлено '+time(data.now)+' · Киев';
 }
 async function load(){
  if(reload.disabled||!panel.open||!isAdmin)return;
  reload.disabled=true;status.textContent='Загрузка…';
  try{
   const result=await api('admin-finance','POST',{});
   if(panel.open){data=result;draw()}
  }catch{status.textContent='Не удалось обновить отчёт. Повторите попытку.'}
  finally{reload.disabled=false}
 }
 tabs.onclick=e=>{if(e.target.dataset.days){period=Number(e.target.dataset.days);draw()}};
 panel.ontoggle=()=>{if(panel.open){draw();load()}else{data=null;body.replaceChildren()}};
 $('adminClose').addEventListener('click',()=>panel.open=false);
 reload.onclick=load;
})();
