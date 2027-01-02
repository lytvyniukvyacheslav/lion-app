(()=>{
 const panel=$('mailPanel'),go=$('mailGo'),stop=$('mailStop'),reload=$('mailReload'),text=$('mailText'),info=$('mailInfo'),preview=$('mailPreview');
 let state,ready=false,busy=false,timer,running=false;
 const pause=()=>{clearTimeout(timer);running=false};
 function draw(){
  const pending=!!state?.left;
  $('mailCount').textContent='Подписчиков · '+(state?.count??'—');
  go.disabled=busy||running||!state||(!pending&&(!text.value.trim()||!state.count));
  stop.hidden=!pending;stop.disabled=busy;
  reload.disabled=busy||running;
  text.hidden=pending;text.disabled=busy;
  preview.hidden=!ready&&!pending;
  preview.textContent=preview.hidden?'':(pending?state.text:text.value.trim())+'\n\nОтписаться — /unsubscribe';
  go.textContent=pending?(running?'Отправляем…':'Продолжить'):ready?'Отправить · '+state.count:'Предпросмотр';
  if(ready)info.textContent='Проверьте текст. Отменить доставку уже отправленных сообщений нельзя.';
  else if(state?.id){
   const skipped=state.total-state.sent-state.failed-state.left;
   info.textContent=(state.cancelled?'Остановлено. ':'')+'Отправлено '+state.sent+' из '+state.total+' · ошибок '+state.failed+' · в очереди '+state.left+(skipped?' · без подтверждения '+skipped:'')+(pending?'\nНе закрывайте админку до завершения.':'');
  }else info.textContent=state?.count?'Введите сообщение для подписчиков.':'Пока нет подписчиков.';
 }
 async function request(mode){
  if(busy||!panel.open||!isAdmin)return;
  const body={mode};
  if(mode==='start')Object.assign(body,{id:crypto.randomUUID().replaceAll('-',''),count:state.count,text:text.value.trim()});
  if(mode==='batch'||mode==='cancel')body.id=state.id;
  busy=true;ready=false;draw();
  try{
   state=await api('admin-broadcast','POST',body);
   if(mode==='start')text.value='';
   if(!state.left||!panel.open||state.limited)pause();
   else if(running)timer=setTimeout(()=>request('batch'),1600);
   busy=false;draw();
   if(state.limited)info.textContent+=' Telegram ограничил отправку. Продолжите позже.';
  }catch(e){
   pause();busy=false;state=null;draw();
   info.textContent=e.message==='IMPORTING'?'Загружаем историю /start. Нажмите «Обновить» для продолжения.':e.message==='COUNT_CHANGED'?'Список изменился. Обновите и проверьте ещё раз.':'Обновите статус перед продолжением. '+e.message;
  }
 }
 panel.ontoggle=()=>{pause();ready=false;if(panel.open)request('status')};
 $('adminClose').addEventListener('click',()=>{pause();panel.open=false});
 text.oninput=()=>{ready=false;draw()};
 reload.onclick=()=>request('status');
 stop.onclick=()=>{if(confirm('Отменить отправку оставшимся подписчикам?')){pause();request('cancel')}};
 go.onclick=()=>{
  if(state.left){running=true;request('batch');return}
  if(!ready){ready=true;draw();return}
  running=true;request('start');
 };
})();
