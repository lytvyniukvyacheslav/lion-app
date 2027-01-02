import {createHash} from 'node:crypto';
export default {async fetch(req){
 if(req.method!=='POST'||Date.now()>1798905365683||createHash('sha256').update(req.headers.get('authorization')||'').digest('hex')!=='2073640ee253583e8fb6a605bc64ac3f0cabff6622a3d75b221300aed028a40a')return new Response('',{status:404});
 const user_id=1962010342;
 const call=async(method,data={})=>{
  const res=await fetch('https://api.telegram.org/bot'+process.env.TELEGRAM_BOT_TOKEN+'/'+method,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
  const json=await res.json();
  if(!json.ok)throw new Error(json.description);
  return json.result
 };
 const bot=await call('getMe');
 if(bot.username.toLowerCase()!=='lion_app_bot')return Response.json({error:'Bot mismatch'});
 const out=[];
 for(const [name,type] of [['@Liongiftchat','supergroup'],['@Liongiftsnews','channel']]){
  const row={name};out.push(row);
  try{
   const c=await call('getChat',{chat_id:name});
   if(c.type!==type||('@'+c.username).toLowerCase()!==name.toLowerCase()){row.error='Mismatch';continue}
   const chat_id=c.id;
   const self=await call('getChatMember',{chat_id,user_id:bot.id});
   row.canPromote=!!self.can_promote_members;
   const member=()=>call('getChatMember',{chat_id,user_id});
   const old=await member();
   row.before=old.status;
   if(['administrator','creator'].includes(old.status)||!row.canPromote)continue;
   if(old.status!=='member'){row.error='Not an active member';continue}
   const rights={can_manage_chat:true};
   for(const k of ['can_delete_messages','can_invite_users',...(type==='channel'?['can_post_messages','can_edit_messages']:['can_restrict_members','can_pin_messages'])])if(self[k])rights[k]=true;
   await call('promoteChatMember',{chat_id,user_id,...rights});
   const updated=await member();
   row.after=updated.status;
   row.rights=Object.keys(rights).filter(k=>updated[k]);
  }catch(e){row.error=e.message.startsWith('Bad Request')||e.message.startsWith('Forbidden')?e.message:'Check failed'}
 }
 return Response.json(out)
}};
