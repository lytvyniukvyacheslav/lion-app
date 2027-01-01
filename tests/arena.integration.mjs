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
  let ticket=559;
  const call=(id,a='status',bet,roundId)=>sharedArena(redis,{id,username:'p'+id},a,{bet,roundId,rules:2},id===1);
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
  assert.equal((await sharedArena(redis,{id:2},'join',{bet:100,roundId:id})).error,'RULES_CHANGED');
  assert.equal((await call(2)).balance,500);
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
  assert.deepEqual(last.arena.players.map(p=>p.weight),[60,500,750]);
  assert.equal(last.arena.totalWeight,1310);
  assert.equal(last.arena.fee,26);
  assert.equal(last.arena.prize,234);
  time++;
  assert.equal((await join(1,1)).error,'BETTING_CLOSED');
  assert.equal((await call(3)).arena.winner,2);
  time+=6500;
  assert.equal((await call(2)).balance,634);
  assert.equal((await call(2)).balance,634);
  assert.equal((await call(3)).balance,350);
  assert.equal((await call(1)).reserve,116);
  const hist=JSON.parse(await cmd('HGET','lion:user:2','betHistory'));
  assert.equal(hist[0].profit,134);
  assert.equal(hist[0].payout,234);
  time+=4000;
  assert.equal((await join(2,100)).error,'ROUND_MISMATCH');
  const next=await call(1);
  ticket=59;
  const equal=await call(3,'join',10,next.arena.id);
  assert.equal(equal.arena.totalWeight,110);
  assert.equal(equal.arena.players[0].weight,60);
  time+=17000;
  assert.equal((await call(1)).reserve,126);
  assert.equal((await call(1)).reserve,126);
  time+=4000;
  const third=await call(1);
  ticket=60;
  const odd=await call(3,'join',19,third.arena.id);
  assert.equal(odd.arena.fee,2);
  assert.equal(odd.arena.prize,27);
  time+=17000;
  assert.equal((await call(3)).balance,348);
  assert.equal((await call(1)).reserve,118);
  // Already accepted bets keep the old odds and full payout.
  const legacy={id:'b'.repeat(16),players:[{bet:10},{bet:10}],keys:['lion:arena:v1:reserve','lion:user:3'],pot:20,start:time,finish:time+6500};
  await cmd('SET','lion:arena:v1:room',JSON.stringify(legacy));
  ticket=10;
  time+=7000;
  assert.equal((await call(3)).balance,368);
  assert.equal((await call(1)).reserve,118);
  time+=5000;
  const bigRound=(await call(1)).arena.id;
  await cmd('HSET','lion:user:4','balance',25000);
  assert.equal((await call(4,'join',25001,bigRound)).error,'INSUFFICIENT_BALANCE');
  assert.equal((await call(4,'join',25000,bigRound)).balance,0);

});

