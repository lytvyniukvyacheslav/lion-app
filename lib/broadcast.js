const base='lion:news:',users=base+'users',job=base+'job',queue=base+'queue';
export async function subscription(redis,telegram,u){
 const q=u.callback_query,m=q?.message||u.message,id=(q||m)?.from?.id;
 if(!id||m?.chat?.type!=='private'||m.chat.id!==id)return false;
 const choice=q?q.data:({'/subscribe':'news:on','/unsubscribe':'news:off'})[m.text?.trim().toLowerCase()];
 if(!['news:on','news:off'].includes(choice))return false;
 const on=choice==='news:on';
 const applied=await redis(['EVAL',`
  if not redis.call('SET',KEYS[3],1,'NX','EX',86400) then return 0 end
  if ARGV[2]=='on' then redis.call('SREM',KEYS[4],ARGV[1]);redis.call('SADD',KEYS[1],ARGV[1])
  else redis.call('SADD',KEYS[4],ARGV[1]);redis.call('SREM',KEYS[1],ARGV[1]);redis.call('SREM',KEYS[2],ARGV[1]) end
  return 1
 `,4,users,queue,base+'update:'+u.update_id,base+'off',id,on?'on':'off']);
 if(!applied)return true;
 const text=on?'Подписка на новости включена.':'Подписка на новости отключена.';
 if(q)await telegram('answerCallbackQuery',{callback_query_id:q.id,text}).catch(()=>{});
 const keyboard={inline_keyboard:[[{text:on?'Отключить новости':'Подписаться на новости',callback_data:on?'news:off':'news:on'}]]};
 await telegram('sendMessage',{chat_id:id,text,reply_markup:keyboard}).catch(()=>{});
 return true;
}

// Backfill only recorded private starts, never Mini App visits.
async function importStarts(redis){
 for(let n=0;n<12;n++){
  const done=await redis(['EVAL',`
    local cursor=redis.call('GET',KEYS[1]) or '0'
    if cursor=='done' then return 1 end
    local page=redis.call('ZSCAN',KEYS[2],cursor,'COUNT',500)
    for i=1,#page[2],2 do
      local id=page[2][i]
      if redis.call('HEXISTS','lion:visitor:'..id,'start')==1 and redis.call('SISMEMBER',KEYS[4],id)==0 then
        redis.call('SADD',KEYS[3],id)
      end
    end
    local finished=tostring(page[1])=='0'
    redis.call('SET',KEYS[1],finished and 'done' or page[1])
    return finished and 1 or 0
  `,4,base+'starts:v1','lion:visitors',users,base+'off']);
  if(Number(done))return true;
 }
 return false;
}

const queueScript=`
local job,queue,users=KEYS[1],KEYS[2],KEYS[3]
local mode,id=ARGV[1],ARGV[2]
local size=redis.call('SCARD',users)
local function fail(code) return cjson.encode({error=code}) end
if mode=='start' then
 if redis.call('EXISTS',KEYS[4])==1 then return fail('DUPLICATE') end
 if redis.call('SCARD',queue)>0 or redis.call('EXISTS',KEYS[5])==1 then return fail('BUSY') end
 if size==0 or size~=tonumber(ARGV[4]) then return fail('COUNT_CHANGED') end
 redis.call('SUNIONSTORE',queue,users)
 redis.call('SET',KEYS[4],1,'EX',604800)
 redis.call('DEL',job)
 redis.call('HSET',job,'id',id,'text',ARGV[3],'total',size,'sent',0,'failed',0,'at',ARGV[5])
elseif mode~='status' and redis.call('HGET',job,'id')~=id then return fail('STALE') end
local batch={}
if mode=='batch' and redis.call('SCARD',queue)>0 then
 if not redis.call('SET',KEYS[5],id,'NX','EX',60) then return fail('BUSY') end
 for i=1,12 do
  local user=redis.call('SPOP',queue)
  if not user then break end
  table.insert(batch,user)
 end
elseif mode=='cancel' then
 redis.call('DEL',queue)
 redis.call('HSET',job,'cancelled',1)
end
local fields=redis.call('HGETALL',job)
local data={count=size,left=redis.call('SCARD',queue),batch=batch}
for i=1,#fields,2 do data[fields[i]]=fields[i+1] end
return cjson.encode(data)
`;

export async function broadcast(redis,telegram,body){
 const {mode,id='',text='',count=0}=body;
 if(!['status','start','batch','cancel'].includes(mode)||typeof id!=='string'||
   (mode!=='status'&&!/^[a-f0-9]{32}$/.test(id))||typeof text!=='string'||text.length>3500||
   (mode==='start'&&!text.trim())||!Number.isSafeInteger(count))return {error:'INVALID'};
 if((mode==='status'||mode==='start')&&!await importStarts(redis))return {error:'IMPORTING'};
 const lock=base+'lock';
 const read=async op=>JSON.parse(await redis(['EVAL',queueScript,5,job,queue,users,base+'used:'+id,lock,op,id,text.trim(),count,Date.now()]));
 let result=await read(mode);
 if(result.batch?.length){
  const outcomes=await Promise.all(result.batch.map(async user=>{
   try{
    await telegram('sendMessage',{chat_id:Number(user),text:result.text,
     reply_markup:{inline_keyboard:[[{text:'Отписаться от новостей',callback_data:'news:off'}]]}});
    return 1;
   }catch(e){
    if(e.status===403)await redis(['SREM',users,user]).catch(()=>{});
    if(e.status===429)return 2;
    return 0;
   }
  }));
  const retry=result.batch.filter((_,i)=>outcomes[i]===2);
  const sent=outcomes.filter(v=>v===1).length;
  await redis(['EVAL',`
   if redis.call('HGET',KEYS[1],'id')~=ARGV[1] then return 0 end
   redis.call('HINCRBY',KEYS[1],'sent',ARGV[2])
   redis.call('HINCRBY',KEYS[1],'failed',ARGV[3])
   if not redis.call('HGET',KEYS[1],'cancelled') then
    for i=4,#ARGV do if redis.call('SISMEMBER',KEYS[3],ARGV[i])==1 then redis.call('SADD',KEYS[2],ARGV[i]) end end
   end
   redis.call('DEL',KEYS[4])
   return 1
  `,4,job,queue,users,lock,id,sent,outcomes.length-sent-retry.length,...retry]);
  result=await read('status');
  if(retry.length)result.limited=true;
 }
 delete result.batch;
 return result;
}
