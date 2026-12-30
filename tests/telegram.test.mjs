import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,createHash} from 'node:crypto';
Object.assign(process.env,{TELEGRAM_BOT_TOKEN:'test',ADMIN_TELEGRAM_ID:'42',REFUND_ADMIN_SECRET:'dummy',KV_REST_API_URL:'https://redis.invalid',KV_REST_API_TOKEN:'test'});
const api=(await import('../api/index.js')).default;
const refund=(await import('../api/refund-stars.js')).default;
const root=(await import('../index.js')).default;
const hook=createHash('sha256').update('lion-webhook:test').digest('hex');
function auth(id=7,age=0){
  const date=Math.floor(Date.now()/1000)-age;
  const user=JSON.stringify({id});
  const key=createHmac('sha256','WebAppData').update('test').digest();
  const hash=createHmac('sha256',key).update('auth_date='+date+'\nuser='+user).digest('hex');
  return 'tma '+new URLSearchParams({auth_date:date,user,hash});
}
function call(action,authorization='',body,secret='',handler=api){
  return handler.fetch(new Request('https://example.invalid/api/index?action='+action,{
    method:body===undefined?'GET':'POST',headers:{authorization,'x-telegram-bot-api-secret-token':secret},
    body:body===undefined?undefined:JSON.stringify(body)
  }));
}
let count=1, payment=null, locked=false;
const telegram=[];
globalThis.fetch=async(url,options)=>{
  const cmd=JSON.parse(options.body);
  if(url==='https://redis.invalid'){
    let result=null;
    if(cmd[0]==='EVAL') result=cmd[3].startsWith('lion:rate:')?count:JSON.stringify({code:'OK',balance:0});
    if(cmd[0]==='GET' && cmd[1]==='lion:payment:abc') result=payment;
    if(cmd[0]==='SET' && cmd[1].startsWith('lion:refund-lock:') && !locked){locked=true;result='OK'}
    return Response.json({result});
  }
  telegram.push([url.split('/').pop(),cmd]);
  return Response.json({ok:true,result:true});
};
for(const handler of [api,root]){
  test(handler===api?'API access':'root access',async()=>{
    const send=(a,t,b,s)=>call(a,t,b,s,handler);
    assert.equal((await send('state','')).status,401);
    assert.equal((await send('state',auth()+'fe')).status,401);
    assert.equal((await send('state',auth()+'&user=x')).status,401);
    assert.equal((await send('state',auth(7,90000))).status,401);
    assert.equal((await send('state',auth(7,-600))).status,401);
    assert.equal((await send('admin-list-promos',auth())).status,403);
    assert.equal((await send('open-case',auth())).status,405);
    assert.equal((await send('webhook','',{},'wrong')).status,403);
    assert.equal((await send('webhook','',{update_id:1},hook)).status,200);
    for(const amount of [9,10001,10.5,'137',null,[137]]){
      assert.equal((await send('create-invoice',auth(),{amount})).status,400);
    }
    assert.equal((await send('create-invoice',auth(),{amount:10})).status,500);
    assert.equal(telegram.length,0);
    count=41;
    assert.equal((await send('open-case',auth(),{})).status,429);
    count=1;
  });
}
test('pre-checkout amount and identity',async()=>{
  for(const [amount,id,ok] of [[10,7,true],[50,7,false],[10,8,false]]){
    const q={id:'q',currency:'XTR',invoice_payload:'lion:7:10:0123456789abcdef',from:{id},total_amount:amount};
    await call('webhook','',{update_id:2,pre_checkout_query:q},hook);
    assert.deepEqual(telegram.at(-1).slice(0,1),['answerPreCheckoutQuery']);
    assert.equal(telegram.at(-1)[1].ok,ok);
  }
});
test('refund controls',async()=>{
  const send=(secret='dummy')=>call('','',{secret,user_id:7,telegram_payment_charge_id:'abc'},'',refund);
  assert.equal((await send('bad')).status,401);
  assert.equal((await send('x'.repeat(17000))).status,413);
  assert.equal((await send()).status,409);
  const stored={chargeId:'abc',currency:'XTR',amount:10,userId:8};
  payment=JSON.stringify(stored);
  assert.equal((await send()).status,409);
  payment=JSON.stringify({...stored,userId:7});
  const responses=await Promise.all([send(),send()]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  assert.equal(telegram.filter(t=>t[0]==='refundStarPayment').length,1);
});

test('custom Stars top-ups at checkout',async()=>{
  for(const handler of [api,root]){
    for(const [value,ok] of [[9,false],[10,true],[137,true],[1000,true],[1001,true],[9999,true],[10000,true],[10001,false],[15.5,false]]){
      const q={id:'custom',currency:'XTR',invoice_payload:'lion:7:'+value+':0123456789abcdef',from:{id:7},total_amount:value};
      await call('webhook','',{update_id:100+value,pre_checkout_query:q},hook,handler);
      assert.equal(telegram.at(-1)[1].ok,ok);
    }
  }
});
