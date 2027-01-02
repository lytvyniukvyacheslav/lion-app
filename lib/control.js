export const ledger = `
local function change(key, amount, reason)
  local balance = redis.call('HINCRBY', key, 'balance', amount)
  local history = key .. ':history'
  redis.call('LPUSH', history, cjson.encode({at=tonumber(ARGV[#ARGV]),reason=reason,delta=tonumber(amount),balance=balance}))
  redis.call('LTRIM', history, 0, 199)
  -- Keep the UTC timestamp last. The preceding day is supplied by the API in Kyiv time.
  local day=ARGV[#ARGV-1]
  if day and string.match(day,'^%d%d%d%d%-%d%d%-%d%d$') and string.match(key,'^lion:user:%d+$')
     and reason~='stakingStart' and reason~='stakingReturn' and reason~='arenaFund' then
    local bucket='lion:finance:'..day
    redis.call('SET','lion:finance:since',ARGV[#ARGV],'NX')
    redis.call('HINCRBY',bucket,reason,amount)
    if reason=='payment' or reason=='refund' then redis.call('HINCRBY',bucket,reason..'s',1) end
  end
  return balance
end
`;

// One strike per overloaded write window. Reads never trigger an automatic ban.
const limitScript = `
local ttl = redis.call('TTL', KEYS[2])
if ttl ~= -2 and ARGV[2] == '1' then return -2 end
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], 10) end
if n == tonumber(ARGV[1])+1 and ARGV[2] == '1' then
  local hits = redis.call('INCR', KEYS[3])
  if hits == 1 then redis.call('EXPIRE', KEYS[3], 300) end
  if hits >= 3 then
    redis.call('SET', KEYS[2], 'auto', 'EX', 900)
    redis.call('DEL', KEYS[3])
    return -3
  end
  if hits == 1 then return -1 end
end
return n
`;

const button = (text, callback_data) => ({text,callback_data});
const reasons = {
  plinko:'Плинко', plinkoWin:'Выплата за Плинко',
  upgrade:'Апгрейд с баланса', upgradeWin:'Выигрыш в апгрейде',
  arena:'Арена', arenaFee:'Отчисление в резерв арены', arenaWin:'Победа на арене', arenaFund:'Резерв арены',
  mines:'Мины', minesWin:'Выплата за мины', rocket:'Ракета', rocketWin:'Выплата за ракету',
  task:'Задание', share:'Поделиться', payment:'Пополнение', refund:'Возврат Stars',
  promo:'Промокод', box:'Кейс', daily:'Ежедневная награда', sale:'Продажа', premium:'Рулетка',
  request:'Заявка на вывод', rejected:'Подарок возвращён', done:'Вывод отмечен отправленным'
};
function date(ms) {
  return new Date(ms).toISOString().slice(5,16).replace('T',' ');
}
export function controls(redis, telegram, admin) {
  const send = (text, rows=[]) => telegram('sendMessage',{
    chat_id:admin,text,...(rows.length ? {reply_markup:{inline_keyboard:rows}} : {})
  });
  const user = id => 'lion:user:'+id;
  const ban = id => user(id)+':ban';
  const strikes = id => user(id)+':strikes';
  async function alert(id, message) {
    try {
      if (!await redis(['SET','lion:notice:'+id+':'+message,'1','NX','EX',300])) return;
      await redis(['LPUSH','lion:alerts',JSON.stringify({id,message,at:Date.now()})]);
      await redis(['LTRIM','lion:alerts',0,49]);
      const count = await redis(['EVAL',"local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],60) end; return n",1,'lion:notice:rate']);
      if (count <= 5) await send('⚠️ '+message+'\nID '+id,[[button('Проверить','mod:view:'+id)]]);
    } catch { console.error('Moderation alert failed'); }
  }
  async function check(id,bucket,limit) {
    const guarded = bucket==='write' && id!==admin;
    const result=await redis(['EVAL',limitScript,3,'lion:rate:'+bucket+':'+id,ban(id),strikes(id),limit,guarded?1:0]);
    if (result===-1) await alert(id,'Превышен лимит действий');
    if (result===-3) await alert(id,'Автоблокировка на 15 минут за три превышения лимита');
    if (result===-2 || result===-3) return 'BLOCKED';
    if (!Number.isSafeInteger(result) || result<1 || result>limit) return 'RATE_LIMIT';
    return null;
  }
  async function panel(id,mode='view') {
    if (!id) {
      const rows=(await redis(['LRANGE','lion:alerts',0,7]) || []).map(x=>JSON.parse(x));
      return send(['🦁 Управление Lion','/admin 123456 — карточка по Telegram ID','Последние события, UTC',
        ...rows.map(x=>date(x.at)+' · '+x.id+' · '+x.message)].join('\n'),
        [...new Set(rows.map(x=>x.id))].map(n=>[button('ID '+n,'mod:view:'+n)]));
    }
    if (!Number.isSafeInteger(id) || id<1) return send('Укажи числовой Telegram ID.');
    const key=user(id);
    if (mode.startsWith('history')) {
      const page=Number(mode.slice(7)||0);
      const records=(await redis(['LRANGE',key+':history',page*20,page*20+20]) || []).map(x=>JSON.parse(x));
      return send(['Последние операции · '+id+' · UTC',...records.slice(0,20).map(r=>date(r.at)+' '+(reasons[r.reason]||r.reason)+
        (r.delta===undefined?' #'+r.ref:' '+(r.delta>0?'+':'')+r.delta+' → '+r.balance))].join('\n'),
        [[...(page?[button('Новее','mod:history'+(page-1)+':'+id)]:[]),
          ...(records.length>20?[button('Раньше','mod:history'+(page+1)+':'+id)]:[]),
          button('Карточка','mod:view:'+id)]]);
    }
    if (mode==='ban' && id!==admin) await redis(['SET',ban(id),'manual','EX',3600]);
    if (mode==='free') await redis(['DEL',ban(id),strikes(id),'lion:rate:write:'+id]);
    const [balance,ttl,withdrawals]=await Promise.all([redis(['HGET',key,'balance']),redis(['TTL',ban(id)]),redis(['HGET',key,'withdrawals'])]);
    const pending=Object.values(JSON.parse(withdrawals||'[]')).filter(x=>x.status==='pending');
    const rows=[[button('История','mod:history:'+id)]];
    if (id!==admin) rows.push([ttl>=0?button('Снять блокировку','mod:free:'+id):button('Блокировать на час','mod:ban:'+id)]);
    for (const x of pending.slice(0,5)) rows.push([button('Вывод #'+x.id,'wd:review:'+x.id)]);
    return send(['ID '+id,'Баланс '+(balance??'нет записи'),'В ожидании '+pending.length,
      ttl>=0?'Действия заблокированы ещё '+ttl+' с':'Блокировки нет'].join('\n'),rows);
  }
  async function message(m,updateId) {
    if (m?.from?.id!==admin || m.chat?.id!==admin || m.chat.type!=='private') return;
    const match=/^\/admin(?:@\w+)?(?:\s+(\d{1,16}))?$/.exec(m.text?.trim()||'');
    if (!match || !await once(updateId)) return;
    await panel(match[1]?Number(match[1]):undefined);
  }
  const once = id=>redis(['SET','lion:admin-update:'+id,'1','NX','EX',86400]);
  async function callback(q,updateId) {
    const answer=text=>telegram('answerCallbackQuery',{callback_query_id:q.id,text});
    if (q.from?.id!==admin || q.message?.chat?.id!==admin || q.message.chat.type!=='private') {
      await answer('Нет доступа');
      return true;
    }
    const match=/^mod:(ban|free|view|history[0-9]?):(\d{1,16})$/.exec(q.data||'');
    if (!match) return false;
    if (await once(updateId)) {
      await answer('Проверяю').catch(()=>{});
      await panel(Number(match[2]),match[1]);
    }
    return true;
  }
  return {check,alert,message,callback,send};
}
