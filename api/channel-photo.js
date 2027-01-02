import {createHash} from 'node:crypto';
const hash=v=>createHash('sha256').update(v).digest('hex');
const expected=["c7acafd0b2315912946eaf9a19dec94faef62879e1545f0ecf9b4daeb2a4f0bb","4d9979bf19f9423904bde02cbae0672856bcb5b5967832a1ac81c4e93de4768c"];
export default {async fetch(req){
 if(req.method!=='POST'||hash(req.headers.get('authorization')||'')!=='9c416d93c5e5b01f931a1874c8c07f2d40fd19402b7db58af26ab471417a4f42'||Date.now()>1798863023881)return new Response('',{status:404});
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
