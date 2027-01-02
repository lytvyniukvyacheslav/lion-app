// Called only after verifying the Telegram webhook secret. A receipt is
// deliberately separate from spendable inventory and the Stars ledger.
export async function recordDirectGift(redis,telegram,m,admin){
  const id=m.from?.id,info=m.unique_gift,g=info?.gift;
  if(m.chat?.type!=='private'||m.chat.id!==id||!Number.isSafeInteger(id)||id<=0||
    m.from.is_bot||m.sender_chat||m.forward_origin||m.business_connection_id||
    !Number.isSafeInteger(m.message_id)||m.message_id<1||!Number.isSafeInteger(m.date)||
    info?.origin!=='transfer'||info.owned_gift_id||typeof g?.base_name!=='string'||
    typeof g.name!=='string'||! /^[a-z0-9_]+-[0-9]+$/i.test(g.name)||
    !Number.isSafeInteger(g.number)||!g.name.endsWith('-'+g.number))return;
  const key='lion:direct-gift:'+g.name.toLowerCase();
  if(await redis(['EXISTS',key]))return;
  const verified=await verifies(telegram,id,g.name,m.date);
  const receipt={title:g.base_name,number:g.number,slug:g.name,at:m.date*1000,verified};
  const added=await redis(['EVAL',`
    if redis.call('EXISTS',KEYS[1])==1 then return 0 end
    local rows=cjson.decode(redis.call('HGET',KEYS[2],'directGifts') or '[]')
    table.insert(rows,1,cjson.decode(ARGV[1]))
    if #rows>30 then table.remove(rows) end
    redis.call('HSET',KEYS[2],'directGifts',cjson.encode(rows))
    redis.call('SET',KEYS[1],ARGV[2])
    return 1
  `,2,key,'lion:user:'+id,JSON.stringify(receipt),JSON.stringify({...receipt,id,messageId:m.message_id})]);
  if(!Number(added))return;
  const status=verified?'Получение подтверждено':'Требуется проверка';
  const text=g.base_name+' #'+g.number+' · '+status;
  await Promise.allSettled([
    telegram('sendMessage',{chat_id:id,text:text+'. Запись в разделе «Мои подарки → Переводы боту». Игровой баланс не изменился.'}),
    telegram('sendMessage',{chat_id:admin,text:'Перевод NFT от ID '+id+'\n'+text+'\nhttps://t.me/nft/'+g.name})
  ]);
}

async function verifies(telegram,id,slug,date){
  try{
    const bot=await telegram('getMe');
    const page=await telegram('getUserGifts',{user_id:bot.id,limit:100,exclude_unlimited:true,
      exclude_limited_upgradable:true,exclude_limited_non_upgradable:true});
    return page.gifts.some(item=>item.type==='unique'&&item.gift?.name===slug&&
      item.sender_user?.id===id&&item.send_date===date);
  }catch{return false}
}

export async function recheckDirectGift(redis,telegram,id,rows){
  const pending=rows.find(r=>!r.verified&&Date.now()-r.at<86400000);
  if(!pending||!await redis(['SET','lion:recheck:'+id,'1','NX','EX',60]))return;
  if(!await verifies(telegram,id,pending.slug,pending.at/1000))return;
  const ok=await redis(['EVAL',`
    local rows=cjson.decode(redis.call('HGET',KEYS[1],'directGifts') or '[]')
    local raw=redis.call('GET',KEYS[2])
    if not raw then return 0 end
    local record=cjson.decode(raw)
    if record.id~=tonumber(ARGV[1]) then return 0 end
    for _,row in ipairs(rows) do
      if row.slug==record.slug and row.at==record.at then
        record.verified=true
        row.verified=true
        redis.call('HSET',KEYS[1],'directGifts',cjson.encode(rows))
        redis.call('SET',KEYS[2],cjson.encode(record))
        return 1
      end
    end
    return 0
  `,2,'lion:user:'+id,'lion:direct-gift:'+pending.slug.toLowerCase(),id]);
  if(Number(ok))pending.verified=true;
}
