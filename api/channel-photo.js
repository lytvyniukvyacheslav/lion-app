import {createHash} from 'node:crypto';
const hash=v=>createHash('sha256').update(v).digest('hex');
const expected=["5cc701e21804bea5213793d6758b4774e3f692d2d8879f1bdbcb319d291f0ab4","5cc701e21804bea5213793d6758b4774e3f692d2d8879f1bdbcb319d291f0ab4"];
export default {async fetch(req){
 if(req.method!=='POST'||hash(req.headers.get('authorization')||'')!=='166db471caaf714743ae0bcb7ac44d9fc0e755a7e4ab267a09cba7ba047afed6'||Date.now()>1798863107149)return new Response('',{status:404});
 const pictures=await req.json();
 const api=async(method,params)=>{
  const form=new FormData();
  for(const [k,v] of Object.entries(params))form.append(k,v);
  const r=await fetch('https://api.telegram.org/bot'+process.env.TELEGRAM_BOT_TOKEN+'/'+method,{method:'POST',body:form});
  return r.json()
 };
 const out=[];
 for(const [i,chat_id] of ['@Liongiftchat','@Liongiftsnews'].entries()){
  try{
   const before=await api('getChat',{chat_id});
   if(!before.ok){out.push([chat_id,before.description]);continue}
   const c=before.result;
   if(c.type!==['supergroup','channel'][i]||('@'+c.username).toLowerCase()!==chat_id.toLowerCase()){out.push([chat_id,c.title,c.type,'mismatch']);continue}
   const bytes=Buffer.from(pictures[i]||'','base64');
   if(hash(bytes)!==expected[i]){out.push([chat_id,'skipped']);continue}
   const set=await api('setChatPhoto',{chat_id:c.id,photo:new File([bytes],'lion.png',{type:'image/png'})});
   if(!set.ok){out.push([chat_id,c.title,set.description]);continue}
   const after=await api('getChat',{chat_id:c.id});
   out.push([chat_id,c.title,'set',!!after.result?.photo&&after.result.photo.big_file_unique_id!==c.photo?.big_file_unique_id]);
  }catch{out.push([chat_id,'failed'])}
 }
 return Response.json(out);
}};
