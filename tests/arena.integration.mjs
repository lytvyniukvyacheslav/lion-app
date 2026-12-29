import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {sharedArena} from '../lib/arena.js';

// Run with fakeredis[lua] installed. All calls stay inside this test.
test('public weighted arena with a funded bot',async t=>{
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

  let time=100000;
  async function redis(command){
    command.push(time); command[11]=0; command[12]=ticket;
    if(time)command[1]=command[1].replace(/local now = .*/, 'local now = '+time);
    return cmd(...command);
  }
  let ticket=109;
  const call=(id,a='status',bet,roundId)=>sharedArena(redis,{id,username:'p'+id},a,{bet,roundId},id===1);
  for(const id of [1,2,3])await cmd('HSET','lion:user:'+id,'balance',500);
  assert.equal((await call(2)).arena,false);
  const nonce='a'.repeat(16);
  assert.equal((await call(2,'fund',100,nonce)).error,'FORBIDDEN');
  const first=await call(1,'fund',100,nonce);
  assert.equal(first.reserve,90);
  assert.equal(first.balance,400);
  assert.equal((await call(1,'fund',100,nonce)).error,'DUPLICATE');
  const id=first.arena.id;
  time+=50000;
  assert.deepEqual((await call(2)).arena,first.arena);
  const join=(u,b)=>call(u,'join',b,id);
  assert.equal((await join(2,501)).error,'INSUFFICIENT_BALANCE');
  assert.equal((await join(2,-1)).error,'BAD_BET');
  assert.equal((await join(2,100)).arena.start,time+10000);
  assert.equal((await join(2,100)).error,'ALREADY_BET');
  time+=9999;
  const last=await join(3,150);
  assert.equal(last.arena.pot,260);
  assert.equal(last.arena.keys,undefined);
  assert.equal(last.reserve,undefined);
  assert.equal(last.arena.winner,undefined);
  time++;
  assert.equal((await join(1,1)).error,'BETTING_CLOSED');
  assert.equal((await call(3)).arena.winner,2);
  time+=6500;
  assert.equal((await call(2)).balance,660);
  assert.equal((await call(2)).balance,660);
  assert.equal((await call(3)).balance,350);
  time+=4000;
  assert.equal((await join(2,100)).error,'ROUND_MISMATCH');
  const next=await call(1);
  ticket=9;
  await call(3,'join',100,next.arena.id);
  time+=17000;
  assert.equal((await call(1)).reserve,190);
});

