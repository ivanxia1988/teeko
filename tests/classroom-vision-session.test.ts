import test from 'node:test';
import assert from 'node:assert/strict';
import {ClassroomVisionSession,decodeClassroomVisionJpeg} from '../lib/server/classroom-vision-session.ts';
import {cameraVisionStatusText,ClassroomVisionError,isClassroomVisionErrorCode,type ClassroomVisionErrorCode,type ClassroomVisionState} from '../lib/classroom-vision';
const image=Buffer.from([255,216,255,192,0,11,8,0,240,1,64,1,1,17,0,255,217]).toString('base64');
const frame=(generation=1,sequence=1)=>({type:'vision.frame',generation,sequence,image});

function cameraObserverFixture(source?:'board') {
 let now=10000, sequence=0, generation=1, authorized=true, calls=0, invalidations=0;
 const states:ClassroomVisionState[]=[], observations:string[]=[];
 let error:ClassroomVisionErrorCode|null=null;
 const session=new ClassroomVisionSession({
  provider:'openai',source,now:()=>now,context:()=>({key:'camera-scope',objective:'Describe a visible object.'}),
  authorize:async()=>authorized,canSendQwen:()=>false,sendQwen:()=>false,
  status:value=>states.push(value),sharingChanged:()=>{},invalidated:()=>{invalidations++;},
  observed:value=>observations.push(value.description),observe:async()=>{
   calls++;
   if(error)throw new ClassroomVisionError(error);
   return {visible:true,description:'A book.'};
  },
 });
 return {
  session,states,observations,get calls(){return calls;},get invalidations(){return invalidations;},
  start:()=>session.handle({type:'vision.start',generation}),
  restart:()=>session.handle({type:'vision.start',generation:++generation}),
  stop:()=>session.handle({type:'vision.stop',generation}),
  revoke(){authorized=false;},
  async next(failure:ClassroomVisionErrorCode|null=null,ms=3000){
   error=failure;now+=ms;
   await session.handle(frame(generation,++sequence));await new Promise(resolve=>setImmediate(resolve));
  },
 };
}

test('one lost observation on an established camera discards its reference and waits for a new authorized frame',async t=>{
 const f=cameraObserverFixture();t.after(()=>f.session.close());await f.start();await f.next();
 const previouslyInvalidated=f.invalidations;
 await f.next('vision_timeout');
 assert.deepEqual(f.states.at(-1),{status:'starting',generation:1,errorCode:'vision_timeout'});
 assert.equal(f.session.sharing,true);assert.equal(f.invalidations,previouslyInvalidated+1);
 assert.deepEqual(f.observations,['A book.']);
 await f.next(null,1000);assert.equal(f.calls,2,'Do not replay the old frame or retry early');
 await f.next(null,2000);assert.equal(f.states.at(-1)?.status,'sharing');
 await f.next('vision_timeout');assert.equal(f.states.at(-1)?.status,'starting');
 await f.next('vision_transport');assert.equal(f.states.at(-1)?.errorCode,'vision_transport');
 assert.equal(f.states.at(-1)?.status,'error');assert.equal(f.session.sharing,false);
 await f.next();assert.equal(f.calls,5);
 await f.restart();await f.next();assert.equal(f.states.at(-1)?.status,'sharing');
});

test('camera observation filtering is silent across initial, repeated and established frames',async t=>{
 const f=cameraObserverFixture();t.after(()=>f.session.close());await f.start();
 const before=f.states.slice();
 for(const code of ['vision_result_rejected','vision_result_invalid','vision_result_rejected'] as const){
  await f.next(code);
  assert.equal(f.session.sharing,true);assert.deepEqual(f.states,before);assert.deepEqual(f.observations,[]);
 }
 await f.next(null,1000);assert.equal(f.calls,3);
 await f.next(null,2000);assert.deepEqual(f.observations,['A book.']);
 const established=f.states.slice(),invalidations=f.invalidations;
 await f.next('vision_result_rejected');await f.next('vision_result_rejected');
 assert.deepEqual(f.states,established);assert.deepEqual(f.observations,['A book.']);
 assert.equal(f.invalidations,invalidations+1,'Revoke the previous reference just once.');
 await f.next();assert.deepEqual(f.observations,['A book.','A book.']);
 await f.stop();await f.next();assert.equal(f.calls,7);assert.equal(f.session.sharing,false);
});

test('camera recovery still requires frame authorization and an enabled generation',async t=>{
 for(const action of ['stop','revoke'] as const){
  const f=cameraObserverFixture();t.after(()=>f.session.close());await f.start();await f.next();await f.next('vision_provider_unavailable');
  if(action==='stop')await f.stop();else f.revoke();
  await f.next();assert.equal(f.calls,2);assert.equal(f.states.at(-1)?.status,'off');
 }
});

test('provider authentication and initial sharing failure stop immediately, and textbook failures stay independent',async t=>{
 for(const mode of ['auth','initial','board'] as const){
  const f=cameraObserverFixture(mode==='board'?'board':undefined);t.after(()=>f.session.close());await f.start();
  if(mode!=='initial')await f.next();
  await f.next(mode==='auth'?'vision_authentication':'vision_timeout');
  assert.equal(f.states.at(-1)?.status,'error');assert.equal(f.session.sharing,false);
 }
 assert.equal(isClassroomVisionErrorCode('PRIVATE PROVIDER ERROR'),false);
 assert.equal(isClassroomVisionErrorCode('vision_timeout'),true);
 assert.match(cameraVisionStatusText('error','vision_timeout'),/超时/);
 assert.match(cameraVisionStatusText('starting','vision_timeout'),/下一帧/);
});
function fixture(provider:'qwen'|'openai'='qwen'){
 let now=10000,key='class:1:0',audio=true,observations=0,resolve!:(value:{visible:boolean;description:string})=>void;
 const statuses:unknown[]=[],images:string[]=[],notes:string[]=[];
 const session=new ClassroomVisionSession({provider,now:()=>now,context:()=>({key,objective:'Find the apple.'}),authorize:async()=>true,canSendQwen:()=>audio,sendQwen:image=>{images.push(image);return true;},status:state=>statuses.push(state),sharingChanged:()=>{},observed:value=>notes.push(value.description),observe:async(_input,signal)=>{observations++;return new Promise((r,j)=>{resolve=r;signal.addEventListener('abort',()=>j(new Error('cancelled')),{once:true});});}});
 return{session,statuses,images,notes,get observations(){return observations;},resolve:(description='A person is holding a banana.')=>resolve({visible:true,description}),advance:(ms:number)=>{now+=ms;},task:()=>{key='class:1:1';session.contextChanged();},audio:(value:boolean)=>{audio=value;}};
}
test('JPEG validation bounds bytes, encoding and actual SOF dimensions',()=>{
 assert.deepEqual(decodeClassroomVisionJpeg(image),{width:320,height:240});
 for(const invalid of ['https://example.com/a.jpg',image+'A','YWJj',Buffer.from([255,216,255,192,0,11,8,4,0,4,0,1,1,17,0,255,217]).toString('base64')])assert.equal(decodeClassroomVisionJpeg(invalid),null);
});
test('Qwen receives only explicitly shared, current, paced JPEG frames after audio and never calls OpenAI',async()=>{
 const f=fixture();await f.session.handle(frame());assert.equal(f.images.length,0);
 await f.session.handle({type:'vision.start',generation:1});f.audio(false);await f.session.handle(frame());assert.equal(f.images.length,0);
 f.audio(true);f.advance(1000);await f.session.handle(frame(1,2));assert.equal(f.images.length,1);assert.equal(f.observations,0);
 await f.session.handle(frame(1,3));assert.equal(f.images.length,1);f.advance(1000);await f.session.handle(frame(1,2));assert.equal(f.images.length,1);
 await f.session.handle({type:'vision.stop',generation:1});f.advance(1000);await f.session.handle(frame(1,4));assert.equal(f.images.length,1);f.session.close();
});
test('GPT uses its observer, keeps at most one request and injects only a current observation',async()=>{
 const f=fixture('openai');await f.session.handle({type:'vision.start',generation:1});await f.session.handle(frame());assert.equal(f.observations,1);assert.equal(f.images.length,0);
 f.advance(3000);await f.session.handle(frame(1,2));assert.equal(f.observations,1);f.resolve();await new Promise(r=>setImmediate(r));assert.deepEqual(f.notes,['A person is holding a banana.']);f.session.close();
});
for(const change of ['stop','task','close'] as const)test(`late GPT image results are discarded after ${change}`,async()=>{
 const f=fixture('openai');await f.session.handle({type:'vision.start',generation:1});await f.session.handle(frame());
 if(change==='stop')await f.session.handle({type:'vision.stop',generation:1});else if(change==='task')f.task();else f.session.close();
 f.resolve();await new Promise(r=>setImmediate(r));assert.equal(f.notes.length,0);f.session.close();
});
test('vision errors and bad frames do not throw a media failure or accept client supplied provider choices',async()=>{
 const f=fixture();await f.session.handle({type:'vision.start',generation:1,provider:'openai'});await f.session.handle(frame());assert.equal(f.images.length,0);
 await f.session.handle({type:'vision.start',generation:2});await f.session.handle({...frame(2),image:'not-an-image'});assert.equal(f.images.length,0);f.session.close();
});
test('a malformed camera frame publishes its safe reason with the matching generation',async()=>{
 const f=fixture();await f.session.handle({type:'vision.start',generation:2});
 await f.session.handle({...frame(2),image:'PRIVATE_INVALID_FRAME'});
 assert.deepEqual(f.statuses.at(-1),{status:'error',generation:2,message:'画面暂时无法分享，语音仍可继续。请重试。',errorCode:'vision_invalid_frame'});f.session.close();
});
test('provider observer errors publish only the safe code and late errors cannot contaminate a new task',async()=>{
 let reject!:(error:Error)=>void,key='c:1:0';const states:ClassroomVisionState[]=[];
 const session=new ClassroomVisionSession({provider:'openai',context:()=>({key,objective:'Look.'}),authorize:async()=>true,canSendQwen:()=>false,sendQwen:()=>false,status:state=>states.push(state),sharingChanged:()=>{},observed:()=>{},observe:()=>new Promise((_resolve,j)=>{reject=j;})});
 await session.handle({type:'vision.start',generation:1});await session.handle(frame());reject(new ClassroomVisionError('vision_rate_limited'));await new Promise(r=>setImmediate(r));
 assert.equal(states.at(-1)?.errorCode,'vision_rate_limited');
 await session.handle({type:'vision.start',generation:2});await new Promise(r=>setTimeout(r,1));
 // A scoped failure after a task switch must not turn off the replacement camera.
 const stale=new ClassroomVisionSession({provider:'openai',context:()=>({key,objective:'Look.'}),authorize:async()=>true,canSendQwen:()=>false,sendQwen:()=>false,status:state=>states.push(state),sharingChanged:()=>{},observed:()=>{},observe:()=>new Promise((_resolve,j)=>{reject=j;})});
 await stale.handle({type:'vision.start',generation:1});await stale.handle(frame());key='c:1:1';stale.contextChanged();const count=states.length;reject(new Error('PRIVATE_PROVIDER_BODY'));await new Promise(r=>setImmediate(r));assert.equal(states.length,count);assert.equal(stale.sharing,true);
 session.close();stale.close();
});
test('authorization failure after an observation is distinguished from a provider failure',async()=>{
 let calls=0;const states:ClassroomVisionState[]=[];
 const session=new ClassroomVisionSession({provider:'openai',context:()=>({key:'c:1:0',objective:'Look.'}),authorize:async()=>{if(++calls===2)throw Error('PRIVATE_DATABASE_DETAIL');return true;},canSendQwen:()=>false,sendQwen:()=>false,status:state=>states.push(state),sharingChanged:()=>{},observed:()=>{assert.fail('Rejected authorization cannot publish observations');},observe:async()=>({visible:true,description:'A red cup.'})});
 await session.handle({type:'vision.start',generation:1});await session.handle(frame());await new Promise(r=>setImmediate(r));assert.equal(states.at(-1)?.errorCode,'vision_authorization');assert(!JSON.stringify(states).includes('PRIVATE'));session.close();
});

test('authorization delays cannot reorder frames or burst old images into a later media window',async()=>{
 let now=10000;const pending:((allowed:boolean)=>void)[]=[],sent:{at:number;image:string}[]=[];
 const session=new ClassroomVisionSession({provider:'qwen',now:()=>now,context:()=>({key:'c:1:0',objective:'Look.'}),authorize:()=>new Promise(r=>pending.push(r)),canSendQwen:()=>true,sendQwen:image=>{sent.push({at:now,image});return true;},status:()=>{},sharingChanged:()=>{},observed:()=>{}});
 await session.handle({type:'vision.start',generation:1});const first=session.handle(frame(1,1));now+=1000;const second=session.handle(frame(1,2));pending[1](true);await second;pending[0](true);await first;
 assert.equal(sent.length,1);session.close();
});
test('revocation during GPT observation prevents injecting its result',async()=>{
 let allowed=true,calls=0,injected=0,resolve!:(value:{visible:boolean;description:string})=>void;
 const session=new ClassroomVisionSession({provider:'openai',context:()=>({key:'c:1:0',objective:'Look.'}),authorize:async()=>{calls++;return allowed;},canSendQwen:()=>false,sendQwen:()=>false,status:()=>{},sharingChanged:()=>{},observed:()=>{injected++;},observe:()=>new Promise(r=>{resolve=r;})});
 await session.handle({type:'vision.start',generation:1});await session.handle(frame());allowed=false;resolve({visible:true,description:'A blue toy car.'});await new Promise(r=>setImmediate(r));assert.equal(injected,0);assert.equal(calls,2);session.close();
});
test('an old pending authorization cannot stop a newer sharing generation',async()=>{
 let resolve!:(value:boolean)=>void;const session=new ClassroomVisionSession({provider:'qwen',context:()=>({key:'c:1:0',objective:'Look.'}),authorize:()=>new Promise(r=>{resolve=r;}),canSendQwen:()=>true,sendQwen:()=>true,status:()=>{},sharingChanged:()=>{},observed:()=>{}});
 await session.handle({type:'vision.start',generation:1});const waiting=session.handle(frame());await session.handle({type:'vision.stop',generation:1});await session.handle({type:'vision.start',generation:2});resolve(false);await waiting;assert.equal(session.sharing,true);session.close();
});

test('starting a replacement sharing generation invalidates the prior visual reference',async()=>{
 let invalidations=0;const session=new ClassroomVisionSession({provider:'qwen',context:()=>({key:'c:1:0',objective:'Look.'}),authorize:async()=>true,canSendQwen:()=>true,sendQwen:()=>true,status:()=>{},sharingChanged:()=>{},observed:()=>{},invalidated:()=>{invalidations++;}});
 await session.handle({type:'vision.start',generation:1});const first=invalidations;await session.handle({type:'vision.start',generation:2});assert.equal(invalidations,first+1);session.close();
});
test('a replacement textbook frame is delivered at the rate limit instead of silently waiting for another capture',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});let now=10000;const sent:number[]=[];
 const session=new ClassroomVisionSession({source:'board',provider:'qwen',now:()=>now,context:()=>({key:'c:1:0',objective:'Look.'}),authorize:async()=>true,canSendQwen:()=>true,sendQwen:()=>{sent.push(now);return true;},status:()=>{},sharingChanged:()=>{},observed:()=>{}});
 await session.handle({type:'vision.start',generation:1});await session.handle(frame());now+=600;
 await session.handle({type:'vision.stop',generation:1});await session.handle({type:'vision.start',generation:2});await session.handle(frame(2));
 assert.equal(sent.length,1);now+=350;t.mock.timers.tick(350);await Promise.resolve();await Promise.resolve();
 assert.deepEqual(sent,[10000,10950]);session.close();
});
for(const change of ['stop','task','close','revoke'] as const)test(`queued textbook frames cannot outlive ${change}`,async t=>{
 t.mock.timers.enable({apis:['setTimeout']});let now=10000,key='c:1:0',allowed=true;const sent:string[]=[];
 const session=new ClassroomVisionSession({source:'board',provider:'qwen',now:()=>now,context:()=>({key,objective:'Look.'}),authorize:async()=>allowed,canSendQwen:()=>true,sendQwen:image=>{sent.push(image);return true;},status:()=>{},sharingChanged:()=>{},observed:()=>{}});
 await session.handle({type:'vision.start',generation:1});await session.handle(frame());now+=600;await session.handle(frame(1,2));
 if(change==='stop')await session.handle({type:'vision.stop',generation:1});else if(change==='task'){key='c:1:1';session.contextChanged();}else if(change==='close')session.close();else allowed=false;
 now+=350;t.mock.timers.tick(350);await Promise.resolve();await Promise.resolve();assert.equal(sent.length,1);session.close();
});

test('an on-demand reconnect rechecks classroom permission and the same frame after the async check',async t=>{
 let stillAuthorized=true,delayAuthorization=false,release!:()=>void,recheck!:(()=>Promise<boolean>);
 const pending=new Promise<void>(resolve=>{release=resolve;});
 const session=new ClassroomVisionSession({provider:'openai',onDemandCamera:true,context:()=>({key:'c:1:0',objective:'Look.'}),
  authorize:async()=>{if(delayAuthorization)await pending;return stillAuthorized;},canSendQwen:()=>false,sendQwen:()=>false,status:()=>{},sharingChanged:()=>{},observed:()=>{},
  observe:async frame=>{assert(frame.canReconnect);recheck=frame.canReconnect;return new Promise(()=>{});}
 });
 t.after(()=>session.close());
 await session.handle({type:'vision.start',generation:1});await session.handle(frame());
 assert.equal(await recheck(),true);stillAuthorized=false;assert.equal(await recheck(),false);
 stillAuthorized=true;delayAuthorization=true;const afterPermission=recheck();
 session.contextChanged();release();assert.equal(await afterPermission,false);
});

test('observation scheduling retains the original frame receipt and expiry after a slow classifier',async()=>{
 let now=10000,resolve!:(value:{visible:boolean;description:string})=>void;const receipts:unknown[]=[];
 const session=new ClassroomVisionSession({provider:'openai',now:()=>now,context:()=>({key:'c:1:0',objective:'Look.'}),authorize:async()=>true,canSendQwen:()=>false,sendQwen:()=>false,status:()=>{},sharingChanged:()=>{},observed:(_value,_first,receipt)=>receipts.push(receipt),observe:()=>new Promise(r=>{resolve=r;})});
 try{await session.handle({type:'vision.start',generation:1});await session.handle(frame());now=17000;resolve({visible:true,description:'An apple.'});await new Promise(r=>setImmediate(r));
 assert.deepEqual(receipts,[{generation:1,receivedAtMs:10000,expiresAtMs:18000}]);}finally{session.close();}
});
