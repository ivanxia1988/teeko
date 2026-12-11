import test from 'node:test';
import assert from 'node:assert/strict';
import {FACE_SAMPLE_MS, monitorFacePresence, type FaceReading} from '../lib/classroom-face-presence.ts';

function rig(){
 const workers:FakeWorker[]=[];
 class FakeWorker {
  sent: {type:string}[]=[];
  ended=false;
  onmessage?: (event: {data:object})=>void;
  constructor(url:string){assert.equal(url,'/face-presence/worker.js');workers.push(this);}
  terminate(){this.ended=true;}
  postMessage(message:{type:string}){this.sent.push(message);}
  ready(){this.onmessage?.({data:{type:'ready'}});}
  result(count:number){this.onmessage?.({data:{type:'result',count,ms:4}});}
 }
 const doc=Object.assign(new EventTarget(),{hidden:false});
 const ticks=new Map<number,()=>void>(),timeouts=new Map<number,()=>void>();
 let seq=0, closed=0, captures=0;
 const win={
  setInterval:(fn:()=>void,ms:number)=>{assert.equal(ms,FACE_SAMPLE_MS);ticks.set(++seq,fn);return seq;},
  clearInterval:(i:number)=>ticks.delete(i),
  setTimeout:(fn:()=>void)=>{timeouts.set(++seq,fn);return seq;},
  clearTimeout:(i:number)=>timeouts.delete(i),
 };
 const bitmap=()=>({close:()=>{closed++;}});
 let make:()=>Promise<ReturnType<typeof bitmap>>=async()=>bitmap();
 const video={readyState:2,videoWidth:640,videoHeight:480} as HTMLVideoElement;
 const globals:Record<string,unknown>={window:win,document:doc,Worker:FakeWorker,createImageBitmap:(v:HTMLVideoElement,opt:object)=>{
  assert.equal(v,video);assert.deepEqual(opt,{resizeWidth:256,resizeHeight:192,resizeQuality:'low'});captures++;return make();
 }};
 const previous=new Map<string,PropertyDescriptor|undefined>();
 for(const [key,value] of Object.entries(globals)){previous.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,configurable:true});}
 const readings:FaceReading[]=[];
 const stop=monitorFacePresence(video,r=>readings.push(r));
 return {workers,doc,ticks,timeouts,readings,stop,bitmap,setCapture(fn:typeof make){make=fn;},get closed(){return closed;},get captures(){return captures;},tick(){for(const tick of ticks.values())tick();},hide(hidden:boolean){doc.hidden=hidden;doc.dispatchEvent(new Event('visibilitychange'));},
 cleanup(){stop();for(const [key,old] of previous){if(old)Object.defineProperty(globalThis,key,old);else Reflect.deleteProperty(globalThis,key);}}};
}
test('samples a reused video every two seconds, dropping ticks while capture or inference is busy',async t=>{
 const r=rig();t.after(r.cleanup);
 let resolve!:(value:ReturnType<typeof r.bitmap>)=>void;r.setCapture(()=>new Promise(done=>{resolve=done;}));
 const w=r.workers[0];w.ready();r.tick();r.tick();assert.equal(r.captures,1);
 resolve(r.bitmap());await Promise.resolve();r.tick();assert.equal(r.captures,1);assert.deepEqual(w.sent.map(x=>x.type),['init','sample']);
 w.result(1);assert.deepEqual(r.readings.at(-1),{state:'person',samples:1,lastMs:4});r.tick();assert.equal(r.captures,2);
});
test('three consecutive misses show absence and one detection restores presence',async t=>{
 const r=rig();t.after(r.cleanup);const w=r.workers[0];w.ready();await Promise.resolve();w.result(0);
 assert.equal(r.readings.at(-1)?.state,'empty');
 for(const [count,state] of [[2,'multiple'],[0,'multiple'],[0,'multiple'],[0,'away'],[1,'person']] as const){
  r.tick();await Promise.resolve();w.result(count);assert.equal(r.readings.at(-1)?.state,state);
 }
});
test('hiding or leaving terminates the worker, discards late frames and removes all timers/listeners',async t=>{
 const r=rig();t.after(r.cleanup);let resolve!:(value:ReturnType<typeof r.bitmap>)=>void;r.setCapture(()=>new Promise(done=>{resolve=done;}));
 const old=r.workers[0];old.ready();r.hide(true);
 assert.equal(old.ended,true);assert.equal(r.readings.at(-1)?.state,'paused');assert.equal(r.ticks.size+r.timeouts.size,0);
 old.result(1);resolve(r.bitmap());await Promise.resolve();assert.equal(r.closed,1);assert.deepEqual(old.sent.map(x=>x.type),['init']);assert.equal(r.readings.at(-1)?.state,'paused');
 r.hide(false);assert.equal(r.workers.length,2);assert.equal(r.readings.at(-1)?.state,'starting');
 r.stop();r.hide(true);r.hide(false);assert.equal(r.workers.length,2);assert.equal(r.workers[1].ended,true);assert.equal(r.ticks.size+r.timeouts.size,0);
});
test('worker initialization failure shuts down optional detection without replaying or altering the camera',t=>{
 const r=rig();t.after(r.cleanup);const w=r.workers[0];w.onmessage?.({data:{type:'unavailable'}});
 assert.equal(r.readings.at(-1)?.state,'unavailable');assert.equal(r.captures,0);assert.equal(w.ended,true);assert.equal(r.ticks.size+r.timeouts.size,0);
});
