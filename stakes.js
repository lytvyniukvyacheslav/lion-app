/* One picker per game. The server validates IDs, ownership and total on acceptance. */
function nftPicker(host,changed){
 let active=false,ids=[];
 const options=()=>saleList().filter(g=>g.withdrawOnly&&/^[a-f0-9]{16}$/.test(g.id)).map(stakeGift).filter(Boolean);
 const picks=()=>options().filter(g=>ids.includes(g.id));
 const total=()=>picks().reduce((sum,g)=>sum+g.price,0);
 function draw(){
   const goods=active?options():[];
   host.className='giftStake';
   host.innerHTML='<div class="stakeTabs"><button type="button">⭐ Звёзды</button><button type="button">💎 NFT</button></div>';
   host.querySelectorAll('button').forEach((b,i)=>{
     b.setAttribute('aria-pressed',String(active===!!i));
     b.onclick=()=>{active=!!i;ids=[];draw();changed()}
   });
   if(!active)return;
   const list=document.createElement('div');
   list.className='stakeOptions';
   for(const g of goods){
     const btn=document.createElement('button');
     btn.type='button';
     const selected=ids.includes(g.id);
     btn.setAttribute('aria-pressed',String(selected));
     btn.disabled=!selected&&ids.length>=4;
     const img=document.createElement('img');
     img.src='nft/'+g.slug+'.webp';img.alt='';
     const text=document.createElement('span');
     text.textContent=g.name+' · '+g.price+' ⭐';
     btn.append(img,text);
     btn.onclick=()=>{
       const scroll=list.scrollLeft;
       ids=selected?ids.filter(id=>id!==g.id):[...ids,g.id];
       draw();host.querySelector('.stakeOptions').scrollLeft=scroll;changed()
     };
     list.append(btn)
   }
   const info=document.createElement('div');
   info.textContent=goods.length?'Выбрано '+ids.length+'/4 · '+total()+' ⭐. NFT списываются при ставке. Выплата в ⭐.':'В инвентаре нет доступных NFT';
   host.append(list,info)
 }
 draw();
 return {
   get active(){return active},total,
   lock(value){host.inert=value;host.style.opacity=value?'.55':''},
   reset(){ids=[];draw();changed()},
   payload(){
     if(!active)return {};
     const items=picks();
     if(!ids.length||items.length!==ids.length){ids=[];draw();changed();return null}
     return {bet:total(),stakeGift:items.map(({id,key})=>({id,key}))}
   }
 }
}
function acceptNFT(body){
 if(!body?.stakeGift)return;
 const used=new Set(body.stakeGift.map(g=>g.id));
 inventory=inventory.filter(g=>!used.has(g.id));
 update()
}
const nftError=e=>e.message==='NFT_UNAVAILABLE'||e.message==='PRICE_CHANGED';
const nftWarning='NFT или его цена изменились. Обнови инвентарь и выбери заново.';
