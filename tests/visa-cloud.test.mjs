import {test} from 'node:test';
import assert from 'node:assert/strict';
import {caseMark,deriveAccess,mergeHistory,normaliseWords,randomWords,seal,unseal} from '../lib/visa-cloud.mjs';
import {handleVisa,makeVisaStore,redisFrom} from '../server/visa-store.mjs';
import {fakeRedis} from './fake-redis.mjs';

const entry={status:'Refused',caseNumber:'AA00TEST01',created:'2026-11-25',updated:'2026-11-30',message:'m',firstSeen:'2026-12-01T00:00:00.000Z',lastSeen:'2026-12-02T00:00:00.000Z',checks:2};

test('four words are random, forgiving to type and the only way to read a record',async()=>{
 const words=await randomWords();
 assert.match(words,/^[a-z]+( [a-z]+){3}$/);assert.notEqual(words,await randomWords());
 assert.equal(normaliseWords('  Correct-horse\nBATTERY  staple '),'correct horse battery staple');
 const access=await deriveAccess(words),data=await seal(access,{history:[entry],mask:'AA••••••01'});
 assert.equal((await deriveAccess(` ${words.toUpperCase()} `)).id,access.id);
 const record=await unseal(access,data);
 assert.equal(record.history[0].status,'Refused');assert.equal(JSON.stringify(record).includes('AA00TEST01'),false);
 await assert.rejects(unseal(await deriveAccess('wrong words right here'),data));
});
test('the store never overwrites on create, never revives a deleted record and keeps no readable data',async()=>{
 const redis=fakeRedis(),store=makeVisaStore(redis,'secret'),who='b'.repeat(64),access=await deriveAccess('one two three four');
 const data=await seal(access,{history:[entry],mask:'x'}),call=(op,d)=>store({op,id:access.id,data:d,who},'1.1.1.1');
 await assert.rejects(call('read'),{status:404});
 await assert.rejects(call('write',data),{status:404});
 await call('create',data);
 await assert.rejects(call('create',data),{status:409});
 assert.equal((await call('read')).data,data);
 assert.doesNotMatch(JSON.stringify([...redis.data]),new RegExp(`Refused|${access.id}|${who}|1\\.1\\.1\\.1`));
 await call('delete');
 await assert.rejects(call('write',data),{status:404});
 await assert.rejects(call('write','{"plain":1}'),{status:400});
 await assert.rejects(store({op:'toString',id:access.id},'1.1.1.1'),{status:400});
});
test('an application has one record, and only its full details count as the same application',async()=>{
 const redis=fakeRedis(),store=makeVisaStore(redis,'secret'),data=`${'A'.repeat(16)}.AAAA`;
 const mine=await caseMark({caseNumber:'AA00TEST01',passport:'E12345678'}),other=await caseMark({caseNumber:'AA00TEST01',passport:'E00000000'});
 const [a,b,c]=['a','b','c'].map(x=>x.repeat(64)),call=(op,id,who)=>store({op,id,who,data},'1.1.1.1');
 await call('create',a,mine);
 await assert.rejects(call('create',b,mine),{status:409});
 await call('create',c,other);
 assert.doesNotMatch(JSON.stringify([...redis.data]),new RegExp(`${mine}|AA00TEST01|E12345678`));
 await call('replace',b,mine);
 await assert.rejects(call('read',a),{status:404});await call('read',b);await call('read',c);
 await call('delete',b);
 await call('create',a,mine);
 await assert.rejects(store({op:'create',id:b,data},'2.2.2.2'),{status:400});
});
test('guessing is cut off per address',async()=>{
 const store=makeVisaStore(fakeRedis(),'secret'),guess=a=>store({op:'read',id:'a'.repeat(64)},a);
 for(let i=0;i<30;i++)await assert.rejects(guess('1.1.1.1'),{status:404});
 await assert.rejects(guess('1.1.1.1'),{status:429});
 await assert.rejects(guess('2.2.2.2'),{status:404});
});
test('without credentials the page is told the feature is off',async()=>{
 assert.equal(redisFrom({}),null);
 const res={setHeader(){},status(c){this.code=c;return this;},json(b){this.body=b;return this;}};
 await handleVisa({method:'GET',headers:{}},res,null);
 assert.deepEqual(res.body,{enabled:false});
});
test('two devices join into one history, newest first',()=>{
 const later={...entry,lastSeen:'2026-12-05T00:00:00.000Z',checks:5},issued={...entry,status:'Issued',updated:'2026-12-20',firstSeen:'2026-12-20T00:00:00.000Z',lastSeen:'2026-12-20T00:00:00.000Z',checks:1};
 const merged=mergeHistory([entry],[issued,later]);
 assert.deepEqual(merged.map(e=>[e.status,e.checks]),[['Issued',1],['Refused',5]]);
 assert.equal(merged[1].lastSeen,later.lastSeen);
});
