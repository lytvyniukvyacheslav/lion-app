(()=>{
 const el=id=>document.getElementById(id);
 const more=el('ownedMore'),list=el('ownedList'),status=el('ownedStatus');
 let next='',loaded=false;
 const seen=new Set();
 async function load(){
  if(more.disabled)return;
  more.disabled=true;
  status.textContent='Запрашиваем подарки в Telegram…';
  try{
   const page=await api('my-collectibles','POST',{offset:next});
   if(!next){list.replaceChildren();seen.clear()}
   for(const g of page.gifts){
    if(seen.has(g.name))continue;
    const row=document.createElement('a'),art=document.createElement('span');
    const label=document.createElement('b'),price=document.createElement('small');
    const url='https://t.me/nft/'+encodeURIComponent(g.name);
    row.href=url;row.target='_blank';row.rel='noopener noreferrer';
    row.onclick=e=>{if(tg?.openTelegramLink){e.preventDefault();tg.openTelegramLink(url)}};
    if(g.key)renderGiftArt(art,{key:g.key,withdrawOnly:true});
    else art.textContent='🎁';
    label.textContent=g.title+' #'+g.number;
    price.textContent=(g.estimate?'Оценка '+g.estimate+' ⭐':'Нет оценки')+(g.paid?' · Куплено за '+g.paid+' ⭐':'');
    label.append(price);row.append(art,label);list.append(row);seen.add(g.name);
   }
   next=page.next;loaded=true;
   status.textContent=seen.size?'Показано подарков — '+seen.size:'Нет доступных подарков';
   more.textContent=next?'Показать ещё':'Обновить';
  }catch{
   status.textContent='Не удалось получить подарки. Откройте приложение в Telegram и повторите попытку.';
   more.textContent='Повторить';
  }finally{more.disabled=false}
 }
 more.onclick=load;
 el('myCollectibles').ontoggle=e=>{if(e.target.open&&!loaded)load()};

 const info=el('tonInfo'),note=el('tonStatus'),amount=el('tonAmount'),address=el('tonAddress');
 let ui,loading=false,request;
 async function display(wallet){
  request?.abort();
  info.hidden=true;address.textContent='';amount.textContent='';note.textContent='';
  if(!wallet)return;
  const account=wallet.account;
  if(String(account.chain)!=='-239'||! /^(0|-1):[\da-f]{64}$/i.test(account.address)){
   note.textContent='Выберите основную сеть TON в кошельке.';return;
  }
  const raw=account.address;
  address.textContent=window.TON_CONNECT_UI.toUserFriendlyAddress?.(raw)||raw;
  info.hidden=false;amount.textContent='Загрузка…';
  const controller=request=new AbortController();
  const timer=setTimeout(()=>controller.abort(),10000);
  try{
   const response=await fetch('https://toncenter.com/api/v2/getAddressBalance?address='+encodeURIComponent(raw),
    {signal:controller.signal,referrerPolicy:'no-referrer',cache:'no-store'});
   const data=await response.json();
   if(!response.ok||!data.ok||!/^\d+$/.test(data.result))throw Error();
   if(controller!==request)return;
   const n=BigInt(data.result);
   const fraction=String(n%1000000000n).padStart(9,'0').replace(/0+$/,'');
   amount.textContent=String(n/1000000000n)+(fraction?','+fraction:'')+' TON';
  }catch{if(controller===request)amount.textContent='Баланс недоступен'}
  finally{clearTimeout(timer)}
 }
 el('tonRefresh').onclick=()=>display(ui.wallet);
 el('tonCopy').onclick=async()=>{
  try{await navigator.clipboard.writeText(address.textContent);note.textContent='Адрес скопирован'}
  catch{note.textContent='Выделите адрес и скопируйте вручную.'}
 };
 el('myTon').ontoggle=async e=>{
  if(!e.target.open||loading)return;
  if(ui)return display(ui.wallet);
  loading=true;note.textContent='Загрузка TON Connect…';
  try{
   if(!window.TON_CONNECT_UI)await new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='/vendor/tonconnect/tonconnect-ui.min.js?v=6.2.2';
    script.onload=resolve;script.onerror=reject;document.head.append(script);
   });
   ui=new window.TON_CONNECT_UI.TonConnectUI({
    manifestUrl:location.origin+'/tonconnect-manifest.json',buttonRootId:'tonButton',language:'ru'
   });
   note.textContent='';
   ui.onStatusChange(display,()=>{note.textContent='Не удалось подключить кошелёк.'});
   if(ui.wallet)display(ui.wallet);
  }catch{note.textContent='Не удалось загрузить TON Connect. Закройте и откройте раздел снова.'}
  finally{loading=false}
 };
})();
