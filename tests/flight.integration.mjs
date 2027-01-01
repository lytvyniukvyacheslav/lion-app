import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {sharedRocket} from '../lib/flight.js';

// Run with fakeredis[lua] installed. All calls stay inside this test.
test('one shared flight, locked stakes, manual and automatic cashout',async t=>{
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
    command.push(time);
    if(time)command[1]=command[1].replace(/local now = .*/, 'local now = '+time);
    return cmd(...command);
  }
  const call=(id,action='status',body={})=>sharedRocket(redis,{id,username:id===2?'':'pilot_'+id},action,body,.18,3);
  for(const id of [1,2,3,4,5])await cmd('HSET','lion:user:'+id,'balance',100);
  const first=(await call(1)).rocket;
  assert.equal(first.startedAt-first.serverNow,5000);
  assert.equal(first.status,'waiting');
  assert.deepEqual(first.players,[]);
  const roundId=first.id,bet=10;
  const stake=(n,autoCents=0)=>call(n,'start',{roundId,bet,autoCents});
  const take=n=>call(n,'cashout',{roundId});
  assert.equal((await stake(1,100)).error,'BAD_AUTO');
  assert.equal((await stake(1,250)).balance,90);
  assert.equal((await stake(1)).error,'ALREADY_BET');
  assert.equal((await stake(2,150)).balance,90);
  assert.equal((await stake(3,300)).balance,90);
  assert.equal((await stake(4,200)).balance,90);
  assert.equal((await take(1)).error,'NOT_RUNNING');
  assert.equal((await stake(9)).error,'INSUFFICIENT_BALANCE');
  const guest=(await call(5)).rocket;
  assert.equal(guest.id,roundId);
  assert.equal(guest.players.length,4);
  assert.equal(guest.players[1].name,'Игрок 2');
  assert.equal(guest.crashAt,undefined);
  assert.equal(guest.players[0].target,undefined);
  assert.equal(guest.players[0].id,undefined);
  await cmd('HSET','lion:user:6','balance',500);
  await call(6,'start',{roundId,bet:500});
  await cmd('HSET','lion:user:7','balance',10);
  await call(7,'start',{roundId,bet:10});
  const gift={key:'nft-instant-ramen',id:'abcd1234abcd1234',source:'nft-case',withdrawOnly:true,price:357};
  const order={roundId,bet:624,stakeGift:{id:gift.id,key:gift.key}};
  const key='lion:user:8';
  await cmd('HSET',key,'balance',0,'inventory',JSON.stringify([gift]));
  assert.equal((await call(8,'start',{...order,bet:357})).error,'PRICE_CHANGED');
  assert.equal((await call(8,'start',{...order,stakeGift:null})).error,'NFT_UNAVAILABLE');
  assert.equal((await call(10,'start',order)).error,'NFT_UNAVAILABLE');
  await cmd('HSET',key,'withdrawals',JSON.stringify([{gift,status:'pending'}]));
  assert.equal((await call(8,'start',order)).error,'NFT_UNAVAILABLE');
  assert.deepEqual(JSON.parse(await cmd('HGET',key,'inventory')),[gift]);
  await cmd('HDEL',key,'withdrawals');
  const accepted=await call(8,'start',order);
  assert.equal(accepted.balance,0);
  assert.equal(accepted.rocket.stakeId,gift.id);
  assert.equal(accepted.rocket.bet,624);
  assert.equal((await call(8,'start',order)).error,'ALREADY_BET');
  assert.equal(await cmd('HGET',key,'inventory'),'[]');
  assert.equal((await call(1)).rocket.players.at(-1).stakeId,undefined);
  for(const id of [11,12]){
    await cmd('HSET','lion:user:'+id,'balance',25,'inventory',JSON.stringify([gift]));
    await call(id,'start',{...order,autoCents:id===11?150:0});
  }
  const four=[1,2,3,4].map(i=>({...gift,id:String(i).repeat(16)}));
  const batch={roundId,bet:2496,stakeGift:four.map(({id,key})=>({id,key}))};
  const owner='lion:user:13';
  await cmd('HSET',owner,'balance',123,'inventory',JSON.stringify(four));
  for(const bad of [[],[four[0],four[0]],[...four,gift],[...four.slice(0,3),gift]]){
    assert.equal((await call(13,'start',{...batch,stakeGift:bad})).error,'NFT_UNAVAILABLE');
    assert.deepEqual(JSON.parse(await cmd('HGET',owner,'inventory')),four)
  }
  const fourResult=await call(13,'start',batch);
  assert.equal(fourResult.rocket.stakes.length,4);
  assert.equal(fourResult.rocket.bet,2496);
  assert.equal(fourResult.balance,123);
  assert.equal(await cmd('HGET',owner,'inventory'),'[]');
  assert.equal((await call(1)).rocket.players.at(-1).stakes,undefined);
  time+=5000;
  assert.equal((await stake(5)).error,'BETTING_CLOSED');
  assert.equal((await take(5)).error,'NO_BET');
  time+=1500;
  const nftOut=await call(6,'cashout',{roundId,nft:true});
  assert.equal(nftOut.rocket.payout,650);
  assert.equal(nftOut.balance+nftOut.rocket.gift.price,650);
  assert.equal(nftOut.rocket.stars,nftOut.balance);
  assert.equal(nftOut.rocket.gift.source,'rocket');
  assert.equal((await call(6,'cashout',{roundId,nft:true})).error,'ALREADY_COLLECTED');
  assert.deepEqual(JSON.parse(await cmd('HGET','lion:user:6','inventory')),[nftOut.rocket.gift]);
  assert.equal((await call(7,'cashout',{roundId,nft:true})).balance,13);
  assert.equal(await cmd('HGET','lion:user:7','inventory'),null);
  const fromItem=await call(8,'cashout',{roundId,nft:true});
  assert.equal(fromItem.balance+fromItem.rocket.gift.price,811);
  assert.equal(JSON.parse(await cmd('HGET',key,'betHistory'))[0].stakeName,'Instant Ramen');
  const result=await take(1);
  assert.equal(result.balance,103);
  assert.equal(result.rocket.status,'running');
  assert.equal((await take(1)).error,'ALREADY_COLLECTED');
  time+=1200;
  const later=(await call(5)).rocket;
  assert.ok(later.current>result.rocket.current);
  assert.equal(later.players[0].multiplier,1.30);
  assert.equal(later.players[1].multiplier,1.50);
  assert.equal((await take(2)).error,'ALREADY_COLLECTED');
  assert.equal((await call(2)).balance,105);
  time+=4000;
  const end=(await call(3));
  assert.equal(end.rocket.status,'crashed');
  assert.equal(end.rocket.crashAt,3);
  assert.equal(end.balance,90);
  assert.equal((await call(11)).balance,25+936);
  assert.equal((await call(12)).balance,25);
  assert.equal(await cmd('HGET','lion:user:12','inventory'),'[]');
  assert.equal((await call(4)).balance,110);
  assert.equal((await call(1)).balance,103);
  assert.equal((await take(3)).error,'ROCKET_CRASHED');
  time+=2600;
  const next=(await call(1)).rocket;
  assert.notEqual(next.id,roundId);
  assert.equal(next.status,'waiting');
  assert.deepEqual(next.recent,['3']);
  assert.equal((await stake(1)).error,'ROUND_MISMATCH');
  for(const n of [1,2,3,4])assert.equal(JSON.parse(await cmd('HGET','lion:user:'+n,'betHistory')).length,1);
  await call(2,'start',{roundId:next.id,bet,autoCents:140});
  await cmd('HSET','lion:user:14','balance',25000);
  const large={roundId:next.id,bet:25000,autoCents:140};
  assert.equal((await call(14,'start',{...large,bet:25001})).error,'INSUFFICIENT_BALANCE');
  assert.equal((await call(14,'start',large)).balance,0);
  const pepe={...gift,key:'nft-plush-pepe'};
  await cmd('HSET','lion:user:15','inventory',JSON.stringify([pepe]));
  assert.equal((await call(15,'start',{...large,stakeGift:[pepe],bet:684699})).rocket.bet,684699);
  time+=50000;
  assert.equal((await call(14)).balance,35000);
  assert.equal((await call(2)).balance,109);
  time=0;
  assert.ok((await call(5)).rocket.serverNow>1000000000000);
});
