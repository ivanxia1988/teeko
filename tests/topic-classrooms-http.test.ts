import test from 'node:test';
import assert from 'node:assert/strict';
import {TOPIC_CATALOG,encodeTopicHistoryCursor} from '../lib/topic-learning';
import {createClassroomHandler,isClassroomApi} from '../lib/server/classroom-http';

test('topic catalogue is public while history is authenticated even before profile completion',async()=>{
 let signedIn=false,authenticationCalls=0;const historyCalls:unknown[][]=[];
 const handler=createClassroomHandler({origin:'http://localhost',authenticate:async()=>{authenticationCalls++;return signedIn?{id:'owner',profileComplete:false}:null;},providers:()=>[],limit:async()=>{},service:{
  topics:async()=>TOPIC_CATALOG,topicHistory:async(...args:unknown[])=>{historyCalls.push(args);return{records:[],nextCursor:null,activeClassroom:null};},
 } as never});
 const get=(path:string)=>new Request(`http://localhost/api/v1${path}`);
 assert(isClassroomApi('/api/v1/topics'));assert(isClassroomApi('/api/v1/topics/history'));
 const catalog=await handler(get('/topics'));assert.equal(catalog.status,200);assert.equal(authenticationCalls,0);
 const data=await catalog.json() as {topics:unknown};
 assert.deepEqual(data.topics,TOPIC_CATALOG);assert.match(catalog.headers.get('cache-control')??'',/no-store/);
 assert.equal((await handler(get('/topics/history'))).status,401);
 signedIn=true;const response=await handler(get('/topics/history?pageSize=6'));assert.equal(response.status,200);
 assert.deepEqual(historyCalls,[['owner',{pageSize:'6'}]]);assert.match(response.headers.get('cache-control')??'',/no-store/);
 assert.equal((await handler(get('/classrooms'))).status,409);
});

test('topic history accepts only bounded canonical pagination and no client ownership',async()=>{
 const calls:unknown[][]=[];
 const handler=createClassroomHandler({origin:'http://localhost',authenticate:async()=>({id:'owner',profileComplete:true}),providers:()=>[],limit:async()=>{},service:{topics:async()=>[],topicHistory:async(...args:unknown[])=>{calls.push(args);return{records:[],nextCursor:null,activeClassroom:null};}} as never});
 const url='http://localhost/api/v1/topics/history';
 for(const query of ['?cursor=bad','?pageSize=0','?pageSize=21','?pageSize=1&pageSize=2','?accountId=someone','?offset=2'])assert.equal((await handler(new Request(url+query))).status,400);
 const cursor=encodeTopicHistoryCursor({endedAt:'2026-11-21T00:00:00.000Z',id:'00000000-0000-4000-8000-000000000001'});
 assert.equal((await handler(new Request(`${url}?pageSize=2&cursor=${cursor}`))).status,200);assert.equal(calls.length,1);
 assert.equal((await handler(new Request(url,{method:'POST',headers:{Origin:'http://localhost'},body:'{}'}))).status,405);
 assert.equal((await handler(new Request('http://localhost/api/v1/topics?accountId=someone'))).status,400);
});

test('topic letter evidence is a private read for the signed-in account and exact classroom',async()=>{
 const calls:unknown[][]=[];let signedIn=false;
 const id='00000000-0000-4000-8000-000000000001';
 const origin='http://localhost',url=origin+'/api/v1/classrooms/'+id+'/topic-letter';
 const evidence={classroomId:id,courseVersion:'topic-robot:1',turns:[{stepId:'hello',term:'machine',kind:'reply'}]};
 const handler=createClassroomHandler({
  origin,authenticate:async()=>signedIn?{id:'owner',profileComplete:true}:null,providers:()=>[],limit:async()=>{},
  service:{topicLetterEvidence:async(...args:unknown[])=>{calls.push(args);return evidence;}} as never,
 });
 assert.equal((await handler(new Request(url))).status,401);
 signedIn=true;
 assert.equal((await handler(new Request(url+'?accountId=another'))).status,400);
 assert.equal((await handler(new Request(url,{method:'POST',headers:{Origin:origin},body:'{}'}))).status,405);
 const response=await handler(new Request(url));
 assert.equal(response.status,200);
 assert.match(response.headers.get('cache-control')??'',/no-store/);
 assert.deepEqual(await response.json(),{ok:true,...evidence});
 assert.deepEqual(calls,[['owner',id]]);
});

test('only end can carry a departure connection epoch on the authenticated actions route',async()=>{
 const id='00000000-0000-4000-8000-000000000001',origin='http://localhost',calls:unknown[][]=[];
 const handler=createClassroomHandler({origin,authenticate:async()=>({id:'owner',profileComplete:true}),providers:()=>[],limit:async()=>{},service:{action:async(...args:unknown[])=>{calls.push(args);return{};}} as never});
 const send=(type:string,epoch:number)=>handler(new Request(origin+'/api/v1/classrooms/'+id+'/actions',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({eventId:id,expectedRevision:1,type,expectedConnectionEpoch:epoch})}));
 assert.equal((await send('pause',1)).status,400);assert.equal((await send('end',-1)).status,400);
 assert.equal((await send('end',1)).status,200);assert.deepEqual(calls,[['owner',id,{eventId:id,expectedRevision:1,type:'end',expectedConnectionEpoch:1}]]);
});
