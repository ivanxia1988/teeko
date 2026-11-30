import assert from 'node:assert/strict';
import test from 'node:test';
import { PcmOutputPacer, type PcmOutputClock } from '../lib/server/classroom-audio';
import * as classroomAudio from '../lib/server/classroom-audio';

function clockHarness() {
  let now = 0, nextId = 0;
  const timers = new Map<number, { at: number; callback: () => void }>();
  const clock: PcmOutputClock = {
    now: () => now,
    schedule: (callback, milliseconds) => { const id = ++nextId; timers.set(id, { at: now + milliseconds, callback }); return id; },
    cancel: handle => { timers.delete(handle as number); },
  };
  const sent: { at: number; bytes: Buffer }[] = [], errors: string[] = [];
  const pacer = new PcmOutputPacer({ send: audio => { sent.push({ at: now, bytes: Buffer.from(audio, 'base64') }); return true; }, error: message => { errors.push(message); } }, clock);
  function advance(milliseconds: number) {
    const end = now + milliseconds;
    for (;;) {
      const next = [...timers].sort((left, right) => left[1].at - right[1].at)[0];
      if (!next || next[1].at > end) break;
      timers.delete(next[0]); now = Math.max(now, next[1].at); next[1].callback();
    }
    now = end;
  }
  return { clock, pacer, sent, errors, timers, advance, late(milliseconds: number) { now += milliseconds; const next = [...timers][0]; if (next) { timers.delete(next[0]); next[1].callback(); } } };
}
const pcm = (seconds: number, value = 0) => Buffer.alloc(Math.round(seconds * 48000), value).toString('base64');

function streamingClock(delay:(at:number)=>number){
 let now=0,nextId=0,maxQueuedMs=0;
 const timers=new Map<number,{at:number;callback:()=>void}>(),sent:{at:number;bytes:Buffer}[]=[],errors:string[]=[];
 const at=(time:number,callback:()=>void)=>{const id=++nextId;timers.set(id,{at:time,callback});return id;};
 const clock:PcmOutputClock={now:()=>now,schedule:(callback,ms)=>at(now+ms,callback),cancel:id=>{timers.delete(id as number);}};
 const pacer=new PcmOutputPacer({send:audio=>{sent.push({at:now,bytes:Buffer.from(audio,'base64')});return true;},error:message=>errors.push(message)},clock);
 const advance=(until:number)=>{
  for(;;){
   const next=[...timers].sort((a,b)=>a[1].at-b[1].at||a[0]-b[0])[0];if(!next)break;
   const due=delay(Math.max(now,next[1].at));if(due>until)break;
   timers.delete(next[0]);now=due;next[1].callback();maxQueuedMs=Math.max(maxQueuedMs,pacer.queuedBytes/48);
  }
  now=until;
 };
 return{at,advance,pacer,sent,errors,get maxQueuedMs(){return maxQueuedMs;}};
}

test('periodic event-loop delays do not accumulate seconds of output lag',()=>{
 const h=streamingClock(at=>at>=1000&&at<30000&&at%1000<200?Math.floor(at/1000)*1000+200:at);
 for(let at=0;at<30000;at+=100)h.at(at,()=>assert(h.pacer.enqueue(pcm(.1))));
 h.advance(30000);
 assert.equal(h.errors.length,0);
 assert(h.pacer.queuedBytes/48<=300,`30 seconds left ${h.pacer.queuedBytes/48} ms queued`);
 h.advance(31000);
 assert.equal(h.sent.reduce((sum,frame)=>sum+frame.bytes.length,0),30000*48);
 h.pacer.close();
});

test('two minutes of randomly delayed streaming retain every sample without growing output lag',()=>{
 let seed=71;
 const blocks:{start:number;end:number}[]=[];
 for(let start=500;start<120000;start+=500){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  blocks.push({start,end:start+seed%201});
 }
 const h=streamingClock(at=>blocks.find(block=>at>=block.start&&at<block.end)?.end??at);
 const expected:Buffer[]=[];
 for(let at=0;at<120000;at+=100){
  const bytes=Buffer.alloc(4800,(at/100)%256);expected.push(bytes);
  h.at(at,()=>assert(h.pacer.enqueue(bytes.toString('base64'))));
 }
 h.advance(120000);
 assert.equal(h.errors.length,0);
 assert(h.maxQueuedMs<=300,`streaming backlog reached ${h.maxQueuedMs} ms`);
 assert(h.pacer.queuedBytes/48<=300);
 h.advance(121000);
 assert.deepEqual(Buffer.concat(h.sent.map(frame=>frame.bytes)),Buffer.concat(expected));
 assert(h.sent.every(frame=>frame.bytes.length<=2400));
 h.pacer.close();
});

test('pacer reports timer lateness without mistaking idle time for a scheduling stall',()=>{
 let now=0,scheduled:(()=>void)|undefined;const observed:{scheduleLagMs:number;queueMs:number}[]=[];
 const clock:PcmOutputClock={now:()=>now,schedule:cb=>{scheduled=cb;return 1;},cancel:()=>{scheduled=undefined;}};
 const pacer=new PcmOutputPacer({send:()=>true,error:()=>assert.fail('unexpected error'),onTiming:v=>observed.push(v)},clock);
 pacer.enqueue(pcm(.1));now=120;scheduled?.();assert.equal(observed[0].scheduleLagMs,120);assert.equal(observed[0].queueMs,100);
 now=170;scheduled?.();pacer.clear();now=9000;pacer.enqueue(pcm(.05));scheduled?.();assert.equal(observed.at(-1)?.scheduleLagMs,0);
 pacer.close();
});

test('GPT lab ignores moderate broadband noise and keeps quiet speech, including speech mixed with noise', () => {
  function classify(noiseAmplitude: number, voiceAmplitude = 0) {
    let seed = 17, energy = 0;
    const frame = Buffer.alloc(4800);
    for (let sample = 0; sample < frame.length / 2; sample++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = (seed / 2 ** 32 * 2 - 1) * noiseAmplitude;
      const voice = Math.sin(2 * Math.PI * 230 * sample / 24000) * voiceAmplitude;
      const value = Math.round((noise + voice) * 32768);
      frame.writeInt16LE(value, sample * 2);
      energy += (value / 32768) ** 2;
    }
    return classroomAudio.pcmHasLabSpeech(frame, Math.sqrt(energy / (frame.length / 2)));
  }

  assert.equal(classify(0), false);
  assert.equal(classify(.035), false);
  assert.equal(classify(.09), false);
  assert.equal(classify(0, .025), true);
  assert.equal(classify(.09, .036), true);
  assert.equal(classify(.18), true, 'Strong ambiguous input must still be treated as possible speech.');
});

test('six seconds of burst PCM keeps at most 250ms ahead in at most 50ms frames', () => {
  const h = clockHarness();
  assert(h.pacer.enqueue(pcm(3))); assert(h.pacer.enqueue(pcm(3))); assert.equal(h.sent.length, 0);
  h.advance(0); assert.equal(h.sent.length, 5); assert.equal(h.sent[0].bytes.length, 2400);
  h.advance(1000);
  assert.equal(h.sent.length, 25); assert.equal(h.sent.reduce((total, frame) => total + frame.bytes.length, 0), 60000);
  assert.equal(h.timers.size, 1); assert(h.pacer.queuedBytes <= 576000);
  h.advance(5000);
  assert.equal(h.sent.reduce((total, frame) => total + frame.bytes.length, 0), 288000);
  let sentMs=0;for(const frame of h.sent){sentMs+=frame.bytes.length/48;assert(sentMs<=frame.at+250);}
  assert.equal(h.pacer.queuedBytes, 0); assert.equal(h.timers.size, 0); assert.equal(h.errors.length, 0);
});

test('clear discards queued audio and invalidates a stale callback before new-topic audio starts', () => {
  const h = clockHarness(); h.pacer.enqueue(pcm(3, 0x11)); h.advance(0);
  const stale = [...h.timers.values()][0].callback, beforeClear = h.sent.length;
  h.pacer.clear(); assert.equal(h.pacer.queuedBytes, 0); assert.equal(h.timers.size, 0);
  h.pacer.enqueue(pcm(.05, 0x22)); stale(); assert.equal(h.sent.length, beforeClear);
  h.advance(0); assert.equal(h.sent.length, beforeClear+1); assert.equal(h.sent.at(-1)?.bytes[0], 0x22);
  h.advance(5000); assert.equal(h.sent.length, beforeClear+1); assert.equal(h.errors.length, 0);
});

test('clear or close during a catch-up batch stops old audio immediately',()=>{
 for(const action of ['clear','close'] as const){
  const h=clockHarness(),sent:Buffer[]=[];
  const pacer=new PcmOutputPacer({send:audio=>{
   const frame=Buffer.from(audio,'base64');sent.push(frame);
   if(frame[0]===0x11){pacer[action]();if(action==='clear')assert(pacer.enqueue(pcm(.05,0x22)));}
   return true;
  },error:()=>assert.fail('unexpected error')},h.clock);
  pacer.enqueue(pcm(3,0x11));h.late(1500);h.advance(5000);
  assert.equal(sent.filter(frame=>frame[0]===0x11).length,1);
  assert.equal(sent.filter(frame=>frame[0]===0x22).length,action==='clear'?1:0);
  assert.equal(pacer.queuedBytes,0);assert.equal(h.timers.size,0);pacer.close();
 }
});

test('output failure during a catch-up batch stops once without releasing the rest',()=>{
 for(const shouldThrow of [false,true]){
  const h=clockHarness();let sent=0,failures=0;
  const pacer=new PcmOutputPacer({send:()=>{
   if(++sent===2){if(shouldThrow)throw new Error('send failed');return false;}return true;
  },error:()=>{failures++;}},h.clock);
  pacer.enqueue(pcm(3));h.late(1500);h.advance(5000);
  assert.equal(sent,2);assert.equal(failures,1);assert.equal(pacer.queuedBytes,0);assert.equal(h.timers.size,0);
  assert.equal(pacer.enqueue(pcm(.05)),false);assert.equal(failures,1);
 }
});

test('over twelve seconds, malformed PCM, too many fragments and output failure each stop once', () => {
  const over = clockHarness(); for (let i = 0; i < 4; i++) assert(over.pacer.enqueue(pcm(3)));
  assert.equal(over.pacer.enqueue('AAA='), false); assert.equal(over.errors.length, 1); assert.equal(over.pacer.queuedBytes, 0); assert.equal(over.timers.size, 0);
  assert.equal(over.pacer.enqueue(pcm(.05)), false); assert.equal(over.errors.length, 1);
  for (const value of ['AA==', '____', 'AA', pcm(4) + 'AAAA']) {
    const h = clockHarness(); assert.equal(h.pacer.enqueue(value), false); assert.equal(h.errors.length, 1); assert.equal(h.timers.size, 0);
  }
  const fragments = clockHarness(); for (let i = 0; i < 1024; i++) assert(fragments.pacer.enqueue('AAA='));
  assert.equal(fragments.pacer.enqueue('AAA='), false); assert.equal(fragments.errors.length, 1);
  let failures = 0;
  const output = clockHarness(); const failed = new PcmOutputPacer({ send: () => false, error: () => { failures++; } }, output.clock);
  failed.enqueue(pcm(.05)); output.advance(0); assert.equal(failures, 1); assert.equal(failed.queuedBytes, 0); assert.equal(output.timers.size, 0);
  failed.enqueue(pcm(.05)); output.advance(100); assert.equal(failures, 1);
});

test('a guided lesson can pace a long opening burst and discard all pending speech on interruption', () => {
  const clock=clockHarness();
  let sent=0,failed=0;
  const pacer=new PcmOutputPacer({send:audio=>{sent+=Buffer.byteLength(audio,'base64');return true;},error:()=>{failed++;}},clock.clock,70_000);
  for(let i=0;i<20;i++)assert(pacer.enqueue(pcm(3,0x22)));
  assert.equal(pacer.queuedBytes,2_880_000);
  clock.advance(50);
  assert.equal(sent,14400);
  pacer.clear();
  clock.advance(70_000);
  assert.equal(sent,14400);
  assert.equal(pacer.queuedBytes,0);
  assert.equal(failed,0);
  for(let i=0;i<23;i++)assert(pacer.enqueue(pcm(3)));
  assert.equal(pacer.enqueue(pcm(2)),false);
  assert.equal(failed,1);
});

test('a late event loop never catches up by dumping several seconds into the client', () => {
  for(const stallMs of [1500,5000]){
    const h = clockHarness(); h.pacer.enqueue(pcm(3)); h.advance(0); assert.equal(h.sent.length, 5);
    h.late(stallMs); assert.equal(h.sent.length, 10);
    assert.equal(h.sent.filter(frame=>frame.at===stallMs).reduce((sum,frame)=>sum+frame.bytes.length/48,0),250);
    h.advance(49); assert.equal(h.sent.length, 10); h.advance(1); assert.equal(h.sent.length, 11);
    h.pacer.close(); h.advance(5000); assert.equal(h.sent.length, 11); assert.equal(h.pacer.queuedBytes, 0);
  }
});

test('small timely provider chunks add no more than a single frame of scheduling latency', () => {
  const h = clockHarness(); h.pacer.enqueue(pcm(.02)); h.advance(0); assert.equal(h.sent[0].at, 0);
  h.advance(15); h.pacer.enqueue(pcm(.02)); h.advance(5); assert.equal(h.sent[1].at, 15);
  assert.equal(h.sent[1].bytes.length, 960); assert.equal(h.errors.length, 0); h.pacer.close();
});

test('server pacing distinguishes queued voice from continuous silent PCM',()=>{
 const h=clockHarness();h.pacer.enqueue(Buffer.alloc(2400).toString('base64'));assert.equal(h.pacer.hasAudibleQueued,false);
 const voice=Buffer.alloc(4800);for(let n=0;n<voice.length;n+=2)voice.writeInt16LE(2000,n);
 h.pacer.enqueue(voice.toString('base64'));assert.equal(h.pacer.hasAudibleQueued,true);h.advance(500);assert.equal(h.pacer.hasAudibleQueued,false);
 h.pacer.enqueue(voice.toString('base64'));h.pacer.clear();assert.equal(h.pacer.hasAudibleQueued,false);h.pacer.close();
});

test('a short voiced burst inside a long mostly silent chunk still blocks background dispatch',()=>{
 const h=clockHarness(),bytes=Buffer.alloc(48000);bytes.writeInt16LE(2000,47000);h.pacer.enqueue(bytes.toString('base64'));
 assert.equal(h.pacer.hasAudibleQueued,true);h.pacer.close();
});
