import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {createHash,createHmac} from 'node:crypto';

// Run with fakeredis[lua] installed. All calls stay inside this test.
test('moderation, ledger, payments and gift review',async t=>{
  const db=spawn('python',['-X','utf8','-u','-c',`
import json,sys,fakeredis
r=fakeredis.FakeRedis(decode_responses=True)
for row in sys.stdin:
    try: print(json.dumps({"result":r.execute_command(*json.loads(row))}))
    except Exception as exc: print(json.dumps({"error":str(exc)}))
`],{stdio:['pipe','pipe','inherit']});
  t.after(()=>db.kill());
  const lines=createInterface({input:db.stdout})[Symbol.asyncIterator]();
  async function cmd(...args){
    db.stdin.write(JSON.stringify(args)+'\n');
    const data=JSON.parse((await lines.next()).value);
    if (data.error) throw Error(data.error);
    return data.result;
  }
  Object.assign(process.env,{TELEGRAM_BOT_TOKEN:'test',ADMIN_TELEGRAM_ID:'42',KV_REST_API_URL:'https://redis.invalid',KV_REST_API_TOKEN:'test',VERCEL_PROJECT_PRODUCTION_URL:'example.invalid'});
  const api=(await import('../api/index.js')).default;
  const messages=[];
  globalThis.fetch=async(url,opts)=>{
    const body=JSON.parse(opts.body);
    if(url==='https://redis.invalid'){
      try{return Response.json({result:await cmd(...body)})}
      catch(e){console.error(e.message);throw e}
    }
    messages.push(body);
    return Response.json({ok:true,result:{id:'demo'}});
  };
  const hook=createHash('sha256').update('lion-webhook:test').digest('hex');
  let n=0;
  const user=JSON.stringify({id:7});
  const auth_date=Math.floor(Date.now()/1000);
  const key=createHmac('sha256','WebAppData').update('test').digest();
  const hash=createHmac('sha256',key).update('auth_date='+auth_date+'\nuser='+user).digest('hex');
  const authorization='tma '+new URLSearchParams({user,auth_date,hash});
  async function call(action,body={},status=200,auth=authorization){
    const res=await api.fetch(new Request('https://example.invalid/api/index?action='+action,{
      method:'POST',headers:{authorization:auth,'x-telegram-bot-api-secret-token':hook},body:JSON.stringify(body)}));
    const result=await res.json();
    assert.equal(res.status,status,action+' '+JSON.stringify(result));
    return result;
  }
  const update=body=>call('webhook',{update_id:++n,...body});
  const message=(id,text)=>update({message:{from:{id},chat:{id,type:'private'},text}});
  const click=(data,id=42)=>update({callback_query:{from:{id},id:String(n),data,message:{chat:{id,type:'private'},message_id:1}}});
  const u='lion:user:7';
  for(const id of [7,42]){
    const user=JSON.stringify({id,first_name:'Tester'});
    const hash=createHmac('sha256',key).update('auth_date='+auth_date+'\nuser='+user).digest('hex');
    const headers={authorization:'tma '+new URLSearchParams({user,auth_date,hash})};
    const res=await api.fetch(new Request('https://example.invalid/api/index?action=state',{headers}));
    assert.equal(res.status,200);
    const data=await res.json();
    assert.equal(data.arcadeBeta?.funds,id===42?1000000:undefined);
    if(id===42)assert.match(data.cowBeta.room,/id="cowRoom"/);
    else assert.ok(!('cowBeta' in data));
  }
  await update({message:{from:{id:42},chat:{id:-123,type:'group'},text:'/admin'}});
  await message(7,'/admin');
  assert.equal(messages.length,0);
  await message(42,'/admin');
  assert.match(messages.at(-1).text,/Управление/);
  await click('mod:ban:7',7);
  assert.equal(await cmd('EXISTS',u+':ban'),0);
  await click('mod:ban:7');
  await call('open-case',{},403);
  await click('mod:free:7');
  for(let i=0;i<3;i++){
    await cmd('SET','lion:rate:write:7','40','EX',10);
    await call('open-case',{},i===2?403:429);
  }
  assert.equal(await cmd('GET',u+':ban'),'auto');
  assert.ok(await cmd('TTL',u+':ban')>890);
  assert.ok(messages.some(x=>x.text?.includes('Автоблокировка')));
  const payment={message:{from:{id:7},successful_payment:{currency:'XTR',total_amount:10,telegram_payment_charge_id:'test1',invoice_payload:'lion:7:10:0123456789abcdef'}}};
  await update(payment);
  await update(payment);
  assert.equal(await cmd('HGET',u,'balance'),'10');
  assert.equal(await cmd('LLEN',u+':history'),1);
  await click('mod:free:7');
  await call('claim-share-task',{},409);
  await call('prepare-share-task');
  const share=await call('claim-share-task');
  assert.equal(share.reward,2);
  assert.equal(share.balance,12);
  await call('claim-share-task',{},409);
  assert.equal(await cmd('HGET',u,'balance'),'12');
  await click('mod:history:7');
  assert.match(messages.at(-1).text,/Пополнение/);
  const gift={id:'0123456789abcdef',price:15,name:'Gift'};
  await cmd('HSET',u,'inventory',JSON.stringify([gift,{...gift,id:'1123456789abcdef'}]));
  const request=async()=>{await call('withdraw-gift',{id:gift.id});return JSON.parse(await cmd('HGET',u,'withdrawals'))[0].id};
  const id=await request();
  assert.equal((await call('withdraw-gift',{id:'1123456789abcdef'},409)).error,'WITHDRAW_PENDING');
  await click('wd:review:'+id);
  const confirm=messages.at(-1).reply_markup.inline_keyboard[0][0].callback_data;
  await click('mod:ban:7');
  await click(confirm);
  assert.match(messages.at(-1).text,/запрещён/);
  await click('mod:free:7');
  await click('wd:reject:'+id);
  await click(confirm);
  assert.equal(JSON.parse(await cmd('HGET',u,'inventory')).length,2);
  const second=await request();
  await click('wd:review:'+second);
  const stale=messages.at(-1).reply_markup.inline_keyboard[0][0].callback_data;
  await cmd('DEL','lion:withdrawal:'+second+':review');
  await click(stale);
  assert.match(messages.at(-1).text,/истёк/);
  await click('wd:review:'+second);
  await click(messages.at(-1).reply_markup.inline_keyboard[0][0].callback_data);
  await click('wd:reject:'+second);
  assert.equal(JSON.parse(await cmd('HGET',u,'withdrawals'))[0].status,'done');
  assert.equal(JSON.parse(await cmd('HGET',u,'inventory')).length,1);
  await cmd('HSET',u,'inventory',JSON.stringify([gift,gift]));
  await call('sell-inventory',{id:gift.id},409);
  await call('withdraw-gift',{id:gift.id},409);
  await cmd('HSET',u,'inventory',JSON.stringify([{...gift,id:'1123456789abcdef'}]));
  await cmd('HSET',u,'balance','-1');
  await call('withdraw-gift',{id:'1123456789abcdef'},409);
  await cmd('HSET',u,'balance','80');
  const status=await api.fetch(new Request('https://example.invalid/api/index?action=rocket-status',{headers:{authorization}}));
  assert.equal(status.status,200);
  const snapshot=await status.json();
  assert.equal(snapshot.rocket.status,'waiting');
  assert.equal(snapshot.rocket.startedAt-snapshot.rocket.serverNow,5000);
  const wager={roundId:snapshot.rocket.id,bet:10,autoCents:200};
  const joined=await call('rocket-start',wager);
  assert.equal(joined.balance,70);
  assert.equal(joined.rocket.target,200);
  assert.equal(joined.rocket.players[0].target,undefined);
  await call('rocket-start',wager,409);
  await call('rocket-cashout',{roundId:wager.roundId},409);
  assert.equal(await cmd('HGET',u,'balance'),'70');
  const before=messages.length;
  await update({message:{from:{id:7},chat:{id:-1,type:'group'},text:'/start'}});
  assert.equal(messages.length,before);
  await message(7,'/start');
  assert.equal(messages.length,before+2);
  assert.equal(messages[before].chat_id,42);
  assert.match(messages[before].text,/Новый игрок.*ID 7.*start/s);
  const greeting=messages.at(-1);
  assert.equal(greeting.chat_id,7);
  assert.equal(greeting.video,'https://example.invalid/lion-banner-6s.mp4');
  const rows=greeting.reply_markup.inline_keyboard;
  assert.equal(rows[0][0].web_app.url,'https://example.invalid/');
  assert.deepEqual(rows[1].map(x=>x.url),['https://t.me/Liongiftchat','https://t.me/Liongiftsnews']);
  await call('webhook',{update_id:n,message:{from:{id:7},chat:{id:7,type:'private'},text:'/start'}});
  assert.equal(messages.length,before+2);
  const mock=globalThis.fetch;
  globalThis.fetch=(url,opts)=>url.endsWith('/sendVideo')?Response.json({ok:false}):mock(url,opts);
  await message(7,'/start@Lion_app_bot invite');
  assert.equal(messages.at(-1).text,greeting.caption);
  assert.deepEqual(messages.at(-1).reply_markup,greeting.reply_markup);
  globalThis.fetch=mock;
  assert.equal(rows[2][0].callback_data,'tiktok_rates');
  await message(7,'/ttrates fake');
  await click('tiktok_rates',7);
  assert.equal(messages.at(-1).chat_id,7);
  assert.match(messages.at(-1).text,/1 000 просмотров ролика с геймплеем Lion Gift.*1 доллара США в криптовалюте GRAM/);
  await message(42,'/ttrates Test price');
  await click('tiktok_rates',7);
  assert.match(messages.at(-1).text,/Test price/);
  assert.match(messages.at(-1).text,/Выплаты авторам за просмотры/);
  const shown=messages.length;
  await call('webhook',{update_id:n,callback_query:{data:'tiktok_rates',id:String(n),from:{id:7},message:{chat:{id:7,type:'private'}}}});
  assert.equal(messages.length,shown+1);
  assert.equal(messages.at(-1).callback_query_id,String(n));
  globalThis.fetch=async(url,opts)=>{
    if(!url.endsWith('/getUserGifts'))return mock(url,opts);
    const params=JSON.parse(opts.body);
    assert.equal(params.user_id,7);
    assert.equal(params.offset,'abc');
    return Response.json({ok:true,result:{gifts:[
      {type:'regular'},{type:'unique',gift:{base_name:'Lunar Snake',name:'LunarSnake-24',number:24},
      last_resale_currency:'XTR',last_resale_amount:590,sender_user:{id:777}}],next_offset:'next'}});
  };
  const owned=await call('my-collectibles',{user_id:42,offset:'abc'});
  assert.deepEqual(owned,{gifts:[{title:'Lunar Snake',number:24,name:'LunarSnake-24',key:'nft-lunar-snake',estimate:557,paid:590}],next:'next'});
  globalThis.fetch=mock;
  {
    const event={message_id:501,date:Math.floor(Date.now()/1000),from:{id:7},chat:{id:7,type:'private'},
      unique_gift:{origin:'transfer',gift:{name:'HolidayDrink-30192',number:30192,base_name:'Holiday Drink'}}};
    const existing=await cmd('HMGET',u,'balance','inventory');
    const send=extra=>update({message:{...event,...extra}});
    await send({forward_origin:{type:'user'}});
    await send({chat:{type:'group',id:7}});
    await send({unique_gift:{...event.unique_gift,origin:'upgrade'}});
    assert.equal(await cmd('HGET',u,'directGifts'),null);
    globalThis.fetch=async(url,opts)=>{
      if(url.endsWith('/getMe'))return Response.json({ok:true,result:{id:999}});
      if(!url.endsWith('/getUserGifts'))return mock(url,opts);
      assert.equal(JSON.parse(opts.body).user_id,999);
      return Response.json({ok:true,result:{gifts:[{type:'unique',gift:event.unique_gift.gift,sender_user:{id:7},send_date:event.date}]}});
    };
    await send({});
    await send({});
    const records=JSON.parse(await cmd('HGET',u,'directGifts'));
    assert.equal(records.length,1);
    assert.equal(records[0].verified,true);
    await send({message_id:502,unique_gift:{origin:'transfer',gift:{name:'LunarSnake-24',base_name:'Lunar Snake',number:24}}});
    assert.equal(JSON.parse(await cmd('HGET',u,'directGifts'))[0].verified,false);
    const delayed={name:'LunarSnake-24',base_name:'Lunar Snake',number:24};
    event.unique_gift.gift=delayed;
    const reopened=await api.fetch(new Request('https://example.invalid/api/index?action=state',{headers:{authorization,'x-lion-launch':'1'}}));
    assert.equal((await reopened.json()).directGifts[0].verified,true);
    assert.deepEqual(await cmd('HMGET',u,'balance','inventory'),existing);
    globalThis.fetch=mock;
  }
  const {upgrade}=await import('../lib/upgrade.js');
  const {catalog}=await import('../lib/gift-catalog.js');
  assert.equal(catalog.filter(g=>g.withdrawOnly).length,126);
  const {marketKey}=await import('../lib/market.js');
  await cmd('SET',marketKey,JSON.stringify({prices:{'nft-lol-pop':{price:331,at:Date.now()}}}));
  const source={id:'aabbccdd00112233',price:15,key:'bear',name:'Мишка'};
  const input={id:source.id,inputPrice:15,targetPrice:331,target:'nft-lol-pop'};
  const seed=()=>cmd('HSET',u,'inventory',JSON.stringify([source]));
  const force=roll=>command=>{if(command[0]==="EVAL"){command[8]=roll;command.push(Date.now())}return cmd(...command)};
  await seed();
  await call('upgrade-gift',{...input,targetPrice:1},409);
  await call('upgrade-gift',{...input,inputPrice:330},409);
  await call('upgrade-gift',{...input,target:'fake'},409);
  assert.equal((await upgrade(force(15),u,input)).won,false);
  assert.equal(await cmd('HGET',u,'inventory'),'[]');
  await seed();
  assert.equal((await upgrade(force(14),u,input)).won,true);
  const nft=JSON.parse(await cmd('HGET',u,'inventory'))[0];
  assert.equal(nft.name,'Lol Pop');
  assert.equal(nft.withdrawOnly,true);
  await call('upgrade-gift',input,409);
  await call('sell-inventory',{id:nft.id},409);
  await call('upgrade-gift',{id:nft.id,inputPrice:331,target:'nft-plush-pepe',targetPrice:709557},409);
  await call('withdraw-gift',{id:nft.id});
  assert.equal(JSON.parse(await cmd('HGET',u,'withdrawals'))[0].gift.name,'Lol Pop');
  await seed();
  const upgraded=await call('upgrade-gift',{...input,target:'cake',targetPrice:50,attemptId:'ff0123456789abcd'});
  assert.equal(upgraded.upgradeLog[0].attemptId,'ff0123456789abcd');
  assert.equal(upgraded.upgradeLog[0].won,upgraded.upgrade.won);
  assert.equal(upgraded.upgrade.won,upgraded.upgrade.roll<0.3);
  assert.equal(upgraded.upgradeLog.length,3);
  assert.equal(upgraded.inventory.length,upgraded.upgrade.won?1:0);
  assert.equal(upgraded.balance,70);

  const cash={mode:'balance',inputPrice:10,target:'cake',targetPrice:50,id:'0123012301230123'};
  await call('upgrade-gift',{...cash,inputPrice:0},409);
  await call('upgrade-gift',{...cash,inputPrice:1.5},409);
  await call('upgrade-gift',{...cash,inputPrice:71,target:'ring',targetPrice:100},409);
  const result=await call('upgrade-gift',cash);
  assert.equal(result.upgradeLog[0].attemptId,cash.id);
  assert.equal(result.balance,60);
  await call('upgrade-gift',cash,409);
  assert.equal(await cmd('HGET',u,'balance'),'60');

  await cmd('SET',marketKey,JSON.stringify({prices:{'nft-lol-pop':{price:500,at:Date.now()}}}));
  const stalePrice=await call('upgrade-gift',{...input,mode:'balance'},409);
  assert.equal(stalePrice.error,'PRICE_CHANGED');
  assert.equal(await cmd('HGET',u,'balance'),'60');
  const ok=await call('upgrade-gift',{...input,mode:'balance',targetPrice:500});
  assert.equal(ok.balance,45);
  assert.equal(ok.upgradeLog[0].cost,500);
  const nextGift={...nft,id:'bbccdd0011223344'};
  await cmd('HSET',u,'inventory',JSON.stringify([nextGift]));
  await cmd('SET',marketKey,JSON.stringify({prices:{[nft.key]:{price:373,at:Date.now()}}}));
  await call('sell-inventory',{id:nextGift.id,expected:331},409);
  assert.equal(await cmd('HGET',u,'balance'),'45');
  const paid=await call('sell-inventory',{id:nextGift.id,expected:373});
  assert.equal(paid.balance,418);
  assert.equal(paid.inventory.length,0);
  await call('sell-inventory',{id:nextGift.id,expected:373},404);
  await call('sell-inventory',{id:nft.id,expected:373},404);
  assert.equal(await cmd('HGET',u,'balance'),'418');
  const random={key:'premium-nft',id:'ccdd001122334455',price:0,source:'premium-roulette',name:'Random NFT',withdrawOnly:true};
  await cmd('HSET',u,'inventory',JSON.stringify([random]),'withdrawals','[]');
  await call('sell-inventory',{id:random.id,expected:373},409);
  await call('withdraw-gift',{id:random.id});
  assert.equal(JSON.parse(await cmd('HGET',u,'withdrawals'))[0].gift.name,'Random NFT');
  assert.equal(await cmd('HGET',u,'balance'),'418');

  const held={...nft,id:'eedd001122334455'};
  const nftWager={id:held.id,target:'nft-plush-pepe',inputPrice:373,targetPrice:1000};
  const quotes={'nft-lol-pop':{price:373,at:Date.now()},'nft-plush-pepe':{price:1000,at:Date.now()}};
  await cmd('SET',marketKey,JSON.stringify({prices:quotes}));
  await cmd('HSET',u,'inventory',JSON.stringify([held]));
  assert.equal(await upgrade(force(0),u,{...nftWager,inputPrice:331}),'PRICE_CHANGED');
  assert.equal(await upgrade(force(0),u,{...nftWager,targetPrice:1100}),'PRICE_CHANGED');
  assert.equal(await upgrade(force(0),u,{...nftWager,target:'nft-lol-pop',targetPrice:373}),'INVALID');
  const won=await upgrade(force(372),u,nftWager);
  assert.equal(won.won,true);
  const prize=JSON.parse(await cmd('HGET',u,'inventory'))[0];
  assert.equal(prize.price,1000);
  assert.equal(prize.key,'nft-plush-pepe');
  assert.equal(await upgrade(force(0),u,nftWager),'MISSING');
  await call('sell-inventory',{id:held.id,expected:373},404);
  await call('sell-inventory',{id:prize.id,expected:1100},409);
  assert.equal((await call('sell-inventory',{id:prize.id,expected:1000})).balance,1418);
  await cmd('HSET',u,'inventory',JSON.stringify([{...held,id:'eeff001122334455'}]));
  assert.equal((await upgrade(force(373),u,{...nftWager,id:'eeff001122334455'})).won,false);
  assert.equal(await cmd('HGET',u,'inventory'),'[]');

  await cmd('HSET',u,'balance','398','withdrawals','[]','pending','');
  const glow={caseId:'glow',cost:1178};
  await call('nft-case',{caseId:'glow',cost:399},409);
  await call('nft-case',glow,402);
  await cmd('HSET',u,'balance','2500');
  const draw=await call('nft-case',glow);
  assert.equal(draw.balance,2500-glow.cost);
  assert.match(draw.prize.key,/^nft-/);
  assert.equal(draw.prize.withdrawOnly,true);
  await call('nft-case',glow,409);
  await call('sell-pending',{},409);
  await call('keep');
  await call('withdraw-gift',{id:draw.prize.id});
  assert.equal(JSON.parse(await cmd('HGET',u,'withdrawals'))[0].gift.key,draw.prize.key);
  const oracle=await call('oracle-case');
  assert.equal(oracle.balance,2430-glow.cost);
  assert.equal(oracle.prize.source,'oracle-case');

  await cmd('FLUSHDB'); // Isolate this scenario in the in-memory test database.
  const caseGift={...draw.prize,id:'aabbccdd00112233'};
  const quoteCase=async at=>cmd('SET',marketKey,JSON.stringify({prices:{
    [caseGift.key]:{price:373,at},'nft-plush-pepe':{price:1000,at:Date.now()}
  }}));
  const offer={id:caseGift.id,expected:373};
  await cmd('HSET',u,'pending',JSON.stringify(caseGift),'balance','0','inventory','[]');
  await quoteCase(Date.now()-90000000);
  await call('sell-pending',offer,409);
  await quoteCase(Date.now());
  await call('sell-pending',{...offer,expected:374},409);
  await call('sell-pending',{...offer,id:draw.prize.id},409);
  assert.equal((await call('sell-pending',offer)).balance,373);
  assert.equal((await call('sell-pending',offer)).balance,373);
  const secondCase={...caseGift,id:'bbccdd0011223344'};
  await cmd('HSET',u,'inventory',JSON.stringify([caseGift,secondCase]));
  await call('sell-inventory',{...offer,expected:374},409);
  const soldCase=await call('sell-inventory',offer);
  assert.equal(soldCase.balance,746);
  assert.equal(soldCase.inventory[0].id,secondCase.id);
  await call('sell-inventory',offer,404);
  assert.equal((await upgrade(force(0),u,{...nftWager,id:secondCase.id})).won,true);
  assert.equal(await upgrade(force(0),u,{...nftWager,id:secondCase.id}),'MISSING');

  // At 80% the upgrade is valid. Above it no balance or items may be spent.
  const limit={...cash,id:'1234000011112222',target:'ring',targetPrice:100};
  const priorFunds=Number(await cmd('HGET',u,'balance'));
  assert.equal(await upgrade(force(0),u,{...limit,inputPrice:81}),'CHANCE_LIMIT');
  assert.equal(Number(await cmd('HGET',u,'balance')),priorFunds);
  assert.equal((await upgrade(force(79),u,{...limit,inputPrice:80})).won,true);
  const group=[caseGift,...[1,2,3,4].map(n=>({...source,id:String(n).repeat(16)}))];
  const ids=group.slice(0,4).map(g=>g.id);
  const multi={...nftWager,id:ids[0],ids,inputPrice:418};
  const put=()=>cmd('HSET',u,'inventory',JSON.stringify(group));
  await put();
  const near={...multi,target:'nft-plush-pepe',targetPrice:474};
  await cmd('SET',marketKey,JSON.stringify({prices:{[caseGift.key]:{price:373,at:Date.now()},'nft-plush-pepe':{price:474,at:Date.now()}}}));
  assert.equal(await upgrade(force(0),u,near),'CHANCE_LIMIT');
  assert.deepEqual(JSON.parse(await cmd('HGET',u,'inventory')),group);
  await quoteCase(Date.now());
  for(const bad of [[],[ids[0],ids[0]],group.map(g=>g.id)]){
    assert.equal(await upgrade(force(0),u,{...multi,ids:bad}),'INVALID');
  }
  assert.equal(await upgrade(force(0),u,{...multi,inputPrice:419}),'PRICE_CHANGED');
  assert.equal(await upgrade(force(0),u,{...multi,ids:[ids[0],'abababababababab']}),'MISSING');
  assert.deepEqual(JSON.parse(await cmd('HGET',u,'inventory')),group);
  assert.equal((await upgrade(force(417),u,multi)).won,true);
  const after=JSON.parse(await cmd('HGET',u,'inventory'));
  assert.equal(after.length,2);
  assert.equal(after[0].id,group[4].id);
  assert.equal(after[1].key,multi.target);
  assert.equal(await upgrade(force(0),u,multi),'MISSING');
  await put();
  assert.equal((await upgrade(force(418),u,multi)).won,false);
  assert.deepEqual(JSON.parse(await cmd('HGET',u,'inventory')),[group[4]]);
  for(const [caseId,cost] of [['dessert',901],['orbit',1503],['lux',3360],['frost',1256],['magic',1312],['knight',2640]]){
    await cmd('HSET',u,'balance','8000','pending','');
    const result=await call('nft-case',{caseId,cost});
    assert.equal(result.balance,8000-cost);
    assert.equal(result.prize.caseId,caseId);
    assert.match(result.prize.key,/^nft-/);
    assert.equal(result.prize.source,'nft-case');
  }

  await cmd('FLUSHDB');
  await quoteCase(Date.now());
  for(const count of [2,3,4]){
    await put();
    const selected=[ids[1],ids[0],...ids.slice(2,count)];
    const attemptId=String(count).repeat(16);
    const order={mode:'real',ids:selected,attemptId,target:'nft-plush-pepe',inputPrice:373+15*(count-1),targetPrice:1000};
    if(count===2)order.id=selected[0];
    if(count===3)order.id=selected[1];
    const settled=await call('upgrade-gift',order);
    assert.equal(settled.upgradeLog[0].attemptId,attemptId);
    assert.equal(settled.upgradeLog[0].price,order.inputPrice);
    assert.equal(settled.upgradeLog[0].won,settled.upgrade.won);
    assert.ok(settled.inventory.every(g=>!selected.includes(g.id)));
    assert.equal(settled.inventory.length,5-count+Number(settled.upgrade.won));
    await call('upgrade-gift',order,409);
    assert.equal(JSON.parse(await cmd('HGET',u,'upgradeLog')).length,count-1);
    console.log('API upgrade confirmed',count);
  }
  for(const [caseId,cost,key] of [['cup',72,'trophy'],['snake',209,'nft-lunar-snake'],['skull',469,'nft-electric-skull'],['locket',1837,'nft-heart-locket'],['pepe',4891,'nft-plush-pepe']]){
    await cmd('HSET',u,'balance','8000','pending','');
    await call('nft-case',{caseId,cost:cost-1},409);
    const result=await call('nft-case',{caseId,cost});
    assert.equal(result.balance,8000-cost);
    assert.equal(result.prize.key,result.prize.nothing?'none':key);
    const held=await cmd('HGET',u,'pending');
    if(result.prize.nothing)assert.equal(held,null);
    else assert.equal(JSON.parse(held).id,result.prize.id);
  }
  await cmd('FLUSHDB');
  const batch={kind:'nft-case',caseId:'glow',total:glow.cost*3,attempt:'a'.repeat(32)};
  await cmd('HSET',u,'balance',batch.total-1);
  await call('triple-case',batch,402);
  await cmd('HSET',u,'balance','5000');
  await call('triple-case',{...batch,total:glow.cost},409);
  const three=await call('triple-case',batch);
  assert.equal(three.balance,5000-batch.total);
  assert.equal(new Set(three.prizes.map(g=>g.id)).size,3);
  await call('triple-case',batch,409);
  assert.deepEqual(JSON.parse(await cmd('HGET',u,'inventory')),three.prizes);
  assert.equal(await cmd('HGET',u,'opened'),'3');
  await call('triple-case',{kind:'open-case',total:90,attempt:'b'.repeat(32)});
  assert.equal(await cmd('HGET',u,'balance'),String(4910-batch.total));
  const flightGift={...three.prizes[0],source:'rocket'};
  await cmd('HSET',u,'inventory',JSON.stringify([flightGift]));
  const saleRocket=await call('sell-inventory',{id:flightGift.id,expected:flightGift.price});
  assert.equal(saleRocket.balance,4910-batch.total+flightGift.price);
  const batchSale={ids:[source.id,flightGift.id],expected:source.price+flightGift.price};
  await cmd('HSET',u,'inventory',JSON.stringify([source,flightGift,random]),'sold','0');
  await call('sell-all',{...batchSale,expected:1},409);
  await call('sell-all',{...batchSale,ids:[source.id,source.id]},400);
  await call('sell-all',{...batchSale,ids:[source.id,'1234567890123456']},409);
  await cmd('HSET',u,'withdrawals',JSON.stringify([{gift:flightGift,status:'pending'}]));
  await call('sell-all',batchSale,409);
  assert.equal(JSON.parse(await cmd('HGET',u,'inventory')).length,3);
  await cmd('HDEL',u,'withdrawals');
  const soldAll=await call('sell-all',batchSale);
  assert.equal(soldAll.balance,saleRocket.balance+batchSale.expected);
  assert.equal(soldAll.sold,2);
  assert.deepEqual(soldAll.inventory,[random]);
  await call('sell-all',batchSale,409);
  assert.equal(Number(await cmd('HGET',u,'balance')),soldAll.balance);
  await cmd('FLUSHDB');
  await cmd('HSET',u,'balance',50000);
  await call('mines-start',{bet:50001},402);
  assert.equal((await call('mines-start',{bet:25000})).balance,25000);
  await cmd('SET',marketKey,JSON.stringify({prices:{'nft-plush-pepe':{price:684699,at:Date.now()}}}));
  const high={...cash,id:'9876543210abcdef',target:'nft-plush-pepe',targetPrice:684699,inputPrice:25000};
  assert.equal((await call('upgrade-gift',high)).balance,0);
  await cmd('FLUSHDB');
  await cmd('HSET',u,'balance',200000);
  const peak=await call('triple-case',{kind:'nft-case',caseId:'apex',total:195600,attempt:'d'.repeat(32)});
  assert.equal(peak.balance,4400);
  assert.equal(peak.prizes.length,3);
  const firstCase=await call('nft-case',{caseId:'start',cost:500});
  assert.equal(firstCase.balance,3900);
  assert.ok(firstCase.prize.key==='trophy'||firstCase.prize.withdrawOnly);
  { // Simulate Telegram refusing the admin notification, using only the fake DB.
  await cmd('FLUSHDB');
  await cmd('HSET',u,'inventory',JSON.stringify([caseGift]));
  const mock=globalThis.fetch;
  globalThis.fetch=async(url,opts)=>url.endsWith('/sendMessage')?
    Response.json({ok:false,description:'test failure'}):mock(url,opts);
  const fail=await call('withdraw-gift',{id:caseGift.id},503);
  assert.equal(fail.error,'WITHDRAW_RETURNED');
  assert.deepEqual(JSON.parse(await cmd('HGET',u,'inventory')),[caseGift]);
  assert.equal(JSON.parse(await cmd('HGET',u,'withdrawals'))[0].status,'rejected');
  globalThis.fetch=mock;
  const retried=await call('withdraw-gift',{id:caseGift.id});
  assert.equal(retried.withdrawals[0].status,'pending');
  assert.deepEqual(retried.inventory,[]);
  }
  await cmd('FLUSHDB');
  const adminUser=JSON.stringify({id:42});
  const adminHash=createHmac('sha256',key).update('auth_date='+auth_date+'\nuser='+adminUser).digest('hex');
  const adminAuth='tma '+new URLSearchParams({user:adminUser,auth_date,hash:adminHash});
  {
  assert.equal((await call('admin-rtp',{game:'all',value:20},403)).error,'FORBIDDEN');
  await call('admin-rtp',{game:'all',value:30},400,adminAuth);
  const high=await call('admin-rtp',{game:'all',value:20},200,adminAuth);
  assert.deepEqual(Object.values(high.rates),Array(6).fill(20));
  const low=await call('admin-rtp',{game:'cases',value:-10},200,adminAuth);
  assert.equal(low.rates.cases,-10);
  assert.equal(low.rates.plinko,20);
  await call('open-case',{},409);
  await call('admin-rtp',{game:'all',value:0},200,adminAuth);
    await cmd('DEL','lion:rate:admin:42');
  }
  const code='TEN_MILLION_TEST';
  for(const reward of [0,1.5,10000001]){
    assert.equal((await call('admin-create-promo',{code,reward},400,adminAuth)).error,'BAD_PROMO_REWARD');
  }
  await call('admin-create-promo',{code,reward:10000000,limit:2},200,adminAuth);
  const redeemed=await call('activate-promo',{code});
  assert.equal(redeemed.promoReward,10000000);
  assert.equal(redeemed.balance,10000000);
  await call('activate-promo',{code},409);
  assert.equal(await cmd('HGET',u,'balance'),'10000000');

  await call('admin-visitors',{},403);
  const visitors=async()=>call('admin-visitors',{},200,adminAuth);
  assert.deepEqual((await visitors()).rows,[]);
  await message(7,'/start');
  const started=(await visitors()).rows[0];
  assert.ok(started.start>0);
  assert.equal(started.first,0);
  assert.equal(started.balance,10000000);
  async function visit(launch,id=7){
    const user=JSON.stringify({id,first_name:'Test',username:'lion_test'});
    const hash=createHmac('sha256',key).update('auth_date='+auth_date+'\nuser='+user).digest('hex');
    const headers={authorization:'tma '+new URLSearchParams({user,auth_date,hash})};
    if(launch)headers['X-Lion-Launch']='1';
    const response=await api.fetch(new Request('https://example.invalid/api/index?action=state',{headers}));
    assert.equal(response.status,200);
    return Number(await cmd('HGET','lion:visitor:7','last'));
  }
  const notices=()=>messages.filter(m=>m.chat_id===42&&m.text?.includes('Новый игрок')).length;
  const prior=notices();
  const first=await visit(true);
  assert.ok(first>0);
  assert.equal(await visit(false),first);
  await new Promise(resolve=>setTimeout(resolve,10));
  const last=await visit(true);
  assert.ok(last>first);
  await cmd('HSET',u,'balance','300');
  const list=await visitors();
  assert.equal(list.total,1);
  assert.deepEqual(list.rows[0],{...started,name:'Test',username:'lion_test',first,last,balance:300});

  assert.equal(notices(),prior);
  await Promise.all([visit(true,83),visit(true,83)]);
  assert.equal(notices(),prior+1);
  assert.match(messages.at(-1).text,/@lion_test.*ID 83.*мини-приложение/s);
  await message(83,'/start');
  assert.equal(notices(),prior+1);
  const ballBatch={id:'a'.repeat(32),stake:30,count:10};
  await call('plinko',{...ballBatch,count:11},400);
  await call('plinko',{...ballBatch,stake:0.5},400);
  await call('plinko',{...ballBatch,stake:31},402);
  const ballRound=await call('plinko',ballBatch);
  assert.equal(ballRound.drops.length,10);
  assert.equal(ballRound.row.bet,300);
  assert.equal(ballRound.balance,ballRound.drops.reduce((sum,d)=>sum+d.amount,0));
  assert.deepEqual(await call('plinko',ballBatch),ballRound);
  assert.equal(Number(await cmd('HGET',u,'balance')),ballRound.balance);
  const plinkoHistory=JSON.parse(await cmd('HGET',u,'betHistory'));
  assert.equal(plinkoHistory.filter(r=>r.id===ballBatch.id).length,1);
  assert.equal(plinkoHistory[0].game,'plinko');

  await cmd('FLUSHDB');
  let wallet=5000000;
  await cmd('HSET',u,'balance',wallet);
  for(const [amount,x] of [[1,2],[37,3],[50,4],[107,5],[900001,8],[311,10]]){
    const order={mode:'balance',id:String(amount).padStart(16,'0'),inputPrice:amount,target:'stars',multiplier:x,targetPrice:amount*x};
    const r=await call('upgrade-gift',order);
    assert.equal(r.upgrade.won,r.upgrade.roll<1/x);
    wallet+=r.upgrade.won?amount*(x-1):-amount;
    assert.equal(r.balance,wallet);
    assert.equal(r.inventory.length,0);
    assert.equal(r.upgradeLog[0].cost,amount*x);
    await call('upgrade-gift',order,409);
  }
  await call('upgrade-gift',{...cash,target:'stars',multiplier:3,targetPrice:31},409);
  await call('upgrade-gift',{...cash,target:'stars',multiplier:1,targetPrice:10},409);
  assert.equal(Number(await cmd('HGET',u,'balance')),wallet);
  await cmd('FLUSHDB');
  const nftItems=Array.from({length:5},(_,i)=>({key:'nft-instant-ramen',id:String(i+1).padStart(16,'0'),source:'nft-case',withdrawOnly:true}));
  const refs=nftItems.map(({id,key})=>({id,key}));
  await cmd('HSET',u,'balance','0','inventory',JSON.stringify(nftItems));
  const nftPlay={id:'b'.repeat(32),stakeGift:refs.slice(0,2),bet:1248,count:10};
  await call('plinko',{...nftPlay,bet:1249},400);
  await call('plinko',{...nftPlay,stakeGift:[refs[0],refs[0]]},400);
  await call('plinko',{...nftPlay,stakeGift:refs,bet:3120},400);
  await cmd('HSET',u,'withdrawals',JSON.stringify([{gift:nftItems[0],status:'pending'}]));
  assert.equal((await call('plinko',nftPlay,400)).error,'NFT_UNAVAILABLE');
  await cmd('HSET',u,'withdrawals','[]');
  const pl=await call('plinko',nftPlay);
  assert.equal(pl.balance,pl.row.payout);
  assert.equal(pl.row.bet,1248);
  assert.deepEqual(await call('plinko',nftPlay),pl);
  assert.equal((await call('mines-start',{bet:624,stakeGift:[refs[0]]},409)).error,'NFT_UNAVAILABLE');
  const mineNft=await call('mines-start',{bet:624,stakeGift:[refs[2]]});
  assert.equal(mineNft.balance,pl.balance);
  assert.equal(mineNft.mines.bet,624);
  await call('mines-start',{bet:624,stakeGift:[refs[3]]},409);
  await cmd('HSET','lion:arena:v1:reserve','balance','100');
  const arenaNft=await (await api.fetch(new Request('https://example.invalid/api/index?action=arena-status',{headers:{authorization}}))).json();
  const entry={roundId:arenaNft.arena.id,rules:2,stakeGift:refs.slice(3),bet:1248};
  const seated=await call('arena-join',entry);
  assert.equal(seated.balance,pl.balance);
  assert.equal(seated.arena.players[1].bet,1248);
  assert.deepEqual(JSON.parse(await cmd('HGET',u,'inventory')),[]);
  await call('arena-join',entry,409);
  await cmd('FLUSHDB');
  await call('admin-relay-check',{},403);
  const relayCheck=()=>call('admin-relay-check',{},200,adminAuth);
  assert.equal((await relayCheck()).connected,false);
  const connection={id:'relay',user:{username:'Lion_Ralayer'},is_enabled:true,rights:{can_view_gifts_and_stars:true}};
  await update({business_connection:connection});
  const previousFetch=globalThis.fetch;
  globalThis.fetch=async(url,opts)=>url.endsWith('/getBusinessConnection')?Response.json({ok:true,result:connection}):
    url.endsWith('/getBusinessAccountGifts')?Response.json({ok:true,result:{total_count:2}}):previousFetch(url,opts);
  assert.equal((await relayCheck()).count,2);
  connection.is_enabled=false;
  assert.equal((await relayCheck()).connected,false);
  globalThis.fetch=previousFetch;
  await cmd('FLUSHDB');
  {
   const id='b'.repeat(32);
   const news=(mode,expected=200)=>call('admin-broadcast',{mode,id,text:'Test news',count:2},expected,adminAuth);
   await call('admin-broadcast',{mode:'start'},403);
   await cmd('ZADD','lion:visitors',1,7,2,9);
   await cmd('HSET','lion:visitor:7','start',123);
   await cmd('HSET','lion:visitor:9','last',456);
   await message(8,'/start');
   await message(8,'/start example');
   assert.ok(!messages.at(-1).reply_markup.inline_keyboard.flat().some(b=>b.callback_data==='news:off'));
   assert.equal((await news('status')).count,2);
   assert.equal((await news('start')).left,2);
   await click('news:off',8);
   assert.equal((await news('batch')).sent,'1');
   await news('batch');
   await news('start',409);
   assert.deepEqual(messages.filter(m=>m.text==='Test news\n\nОтписаться — /unsubscribe'&&!m.reply_markup).map(m=>m.chat_id),[7]);
   await message(7,'/unsubscribe');
   await message(7,'/start');
   assert.equal(messages.at(-1).reply_markup.inline_keyboard.at(-1)[0].callback_data,'news:on');
   await cmd('DEL','lion:news:starts:v1');
   assert.equal((await news('status')).count,0);
   await click('news:on',8);
   assert.equal((await news('status')).count,1);
   await cmd('FLUSHDB');
  }
  const lookup=()=>call('admin-last-topup',{userId:'7'},200,adminAuth);
  const deposit=amount=>update({message:{from:{id:7},successful_payment:{
    currency:'XTR',total_amount:amount,telegram_payment_charge_id:'pay'+amount,
    invoice_payload:'lion:7:'+amount+':0123456789abcdef'}}});
  await call('admin-last-topup',{userId:'7'},403);
  await call('admin-refund-last',{userId:'7'},403);
  await call('admin-last-topup',{userId:'7'},409,adminAuth);
  await deposit(10);
  await cmd('HDEL',u,'lastTopup');
  const previous=await lookup();
  assert.equal(previous.amount,10);
  await cmd('DEL','lion:rate:admin:42');
  const percent={code:'EXTRA10',kind:'percent',reward:10,limit:3};
  await call('admin-create-promo',{...percent,reward:101},400,adminAuth);
  await call('admin-create-promo',percent,200,adminAuth);
  const activeBonus=await call('activate-promo',{code:percent.code});
  assert.equal(activeBonus.balance,10);
  assert.equal(activeBonus.nextBonus,10);
  await call('admin-create-promo',{...percent,code:'EXTRA20',reward:20},200,adminAuth);
  assert.equal((await call('activate-promo',{code:'EXTRA20'},409)).error,'BONUS_PENDING');
  await deposit(50);
  await deposit(50);
  assert.equal(await cmd('HGET',u,'balance'),'65');
  assert.equal(await cmd('HGET',u,'nextBonus'),null);
  const refundLast=(p,status)=>call('admin-refund-last',{userId:'7',...p},status,adminAuth);
  assert.equal((await refundLast(previous,409)).error,'TOPUP_CHANGED');
  const lastPayment=await lookup();
  assert.equal(lastPayment.chargeId,'pay50');
  assert.equal(lastPayment.bonus,5);
  assert.equal((await refundLast(lastPayment,200)).balance,10);
  assert.equal((await refundLast(lastPayment,409)).error,'ALREADY_REFUNDED');
  assert.equal((await call('admin-last-topup',{userId:'7'},409,adminAuth)).error,'ALREADY_REFUNDED');
  assert.equal(messages.filter(m=>m.telegram_payment_charge_id==='pay50').length,1);
  await cmd('DEL','lion:rate:admin:42');
  await call('admin-finance',{},403);
  const report=await call('admin-finance',{},200,adminAuth);
  assert.equal(report.days.length,30);
  const totals=key=>report.days.reduce((n,d)=>n+d[key],0);
  assert.deepEqual(['income','refund','payments','refunds','rewards','reversed'].map(totals),[60,50,2,1,5,5]);
  await cmd('FLUSHDB');
  {
   const mine='lion:user:42';
   await cmd('HSET',mine,'balance',321,'opened',8,'sold',6,'betHistory','[{}]','upgradeLog','[{}]','inventory','[{"id":"demo"}]');
   await cmd('HSET',u,'sold',22);
   await call('admin-reset-my-stats',{confirm:true},403);
   await call('admin-reset-my-stats',{confirm:true,userId:7},400,adminAuth);
   const cleared=await call('admin-reset-my-stats',{confirm:true},200,adminAuth);
   assert.deepEqual([cleared.balance,cleared.opened,cleared.sold,cleared.betHistory,cleared.upgradeLog,cleared.inventory],[321,0,0,[],[],[{id:'demo'}]]);
   assert.equal(await cmd('HGET',u,'sold'),'22');
   for(let k=101;k<=111;k++)await deposit(k);
   const recent=()=>call('admin-recent-topups',{userId:7},200,adminAuth);
   const ten=await recent();
   assert.deepEqual(ten.payments.map(x=>x.amount),[111,110,109,108,107,106,105,104,103,102]);
   const selected={userId:7,...ten.payments[8]};
   await call('admin-refund-selected',{...selected,amount:49},409,adminAuth);
   await call('admin-refund-selected',{...selected,chargeId:'pay101',amount:101},409,adminAuth);
   const paidBack=await call('admin-refund-selected',selected,200,adminAuth);
   assert.equal(paidBack.amount,103);
   assert.equal(paidBack.balance,1063);
   assert.equal((await recent()).payments[8].refunded,true);
   await cmd('DEL','lion:rate:admin:42');
   await call('admin-refund-selected',selected,409,adminAuth);
   assert.equal(messages.filter(m=>m.telegram_payment_charge_id==='pay103').length,1);
   await cmd('DEL',u+':topups',u+':paymentIndex:v1','lion:payments');
   await cmd('HDEL',u,'lastTopup');
   const foreign={userId:8,amount:999,chargeId:'foreign',currency:'XTR',createdAt:Date.now()+5000};
   await cmd('SET','lion:payment:foreign',JSON.stringify(foreign));
   await cmd('LPUSH','lion:payments','foreign');
   const restored=await recent();
   assert.equal(restored.userId,'7');
   assert.deepEqual(restored.payments.map(p=>p.amount),[111,110,109,108,107,106,105,104,103,102]);
   const other=await call('admin-recent-topups',{userId:'8'},200,adminAuth);
   assert.deepEqual(other.payments.map(p=>p.amount),[999]);
   await call('admin-refund-selected',{userId:7,...other.payments[0]},409,adminAuth);
   await deposit(112);
   assert.equal((await recent()).payments[0].amount,112);
   await cmd('FLUSHDB');
  }
  const stakeGift={id:'abcdabcdabcdabcd',key:'nft-instant-ramen',price:624,source:'nft-case',name:'Instant Ramen',withdrawOnly:true};
  await cmd('HSET',u,'balance',500,'inventory',JSON.stringify([stakeGift]));
  const startStake=(id,amount,extra={},status=200)=>call('staking-start',{id:id.repeat(32),amount,...extra},status);
  const collect=(id,early=false,status=200)=>call('staking-close',{id:id.repeat(32),early},status);
  async function advance(days){
    const ps=JSON.parse(await cmd('HGET',u,'staking'));
    for(const p of ps)p.at-=days*86400000;
    await cmd('HSET',u,'staking',JSON.stringify(ps));
  }
  await startStake('a',-1,{},409);
  assert.equal((await startStake('a',500)).balance,0);
  await startStake('a',500,{},409);
  await startStake('b',1,{},409);
  assert.equal((await collect('a',false,409)).error,'EARLY');
  await advance(2.5);
  assert.equal((await collect('a')).balance,520);
  await collect('a',true,409);
  const ref={giftId:stakeGift.id,giftKey:stakeGift.key};
  await startStake('c',625,ref,409);
  assert.equal((await startStake('c',624,ref)).inventory.length,0);
  await startStake('d',624,ref,409);
  await advance(1);
  const closed=await collect('c');
  assert.deepEqual(closed.inventory,[stakeGift]);
  assert.equal(closed.stakingCarry,24);
  assert.equal(closed.balance,532);
  await startStake('d',26);
  await advance(1);
  assert.equal((await collect('d')).balance,533);
  await startStake('e',500);
  assert.equal((await collect('e',true)).balance,533);


});

test('Plinko expected return over every path and rounding threshold',async()=>{
  const {factors}=await import('../lib/plinko.js');
  for(const stake of [1,7,20,100,1001]){
    let sum=0;
    for(let path=0;path<256;path++){
      const slot=path.toString(2).split('1').length-1;
      const cents=factors[slot]*stake;
      for(let r=0;r<100;r++)sum+=Math.floor(cents/100)+Number(r<cents%100);
    }
    assert.equal(sum,256*70*stake);
  }
});
