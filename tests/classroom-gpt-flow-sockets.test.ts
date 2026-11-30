import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import WebSocket,{WebSocketServer} from 'ws';
import {attachClassroomSockets,type ClassroomSocketOptions,type VoiceLease} from '../lib/server/classroom-sockets';
import type {ClassroomJournalEntry} from '../lib/classroom-journal';
import {refreshClassroom} from '../lib/server/classroom-events';
import {ROBOT_READING_COURSE} from '../lib/server/robot-reading-course';
import {teacherSnapshot} from './teacher-runtime-fixture';
import {captureClassroomToolState} from '../lib/classroom-tool-state';
import type {ClassroomSnapshot} from '../lib/classroom-contract';
type Wire={type?:string;id?:string;content?:string;event_id?:string;audio?:string;playbackId?:number;classroom?:ClassroomSnapshot;status?:string};
const cameraJpeg=Buffer.from([255,216,255,192,0,11,8,0,240,1,64,1,1,17,0,255,217]).toString('base64');
const waitFor=async(check:()=>boolean,message='Expected event did not arrive')=>{const until=Date.now()+2500;while(!check()){if(Date.now()>=until)throw Error(message);await new Promise(resolve=>setTimeout(resolve,5));}};
const pcm=(sample:number,ms=100)=>{const bytes=Buffer.alloc(ms*48);for(let i=0;i<bytes.length;i+=2)bytes.writeInt16LE(sample,i);return bytes.toString('base64');};
async function fixture(lab=false,gptAdvanceWaitMs?:number,toolAdvance=false,packagedReading:boolean|'whale'|'paper-glider'|'built-in-topic'=false,createInputFilter?:ClassroomSocketOptions['createInputFilter'],silencePromptMs?:number,paceTopic=false,responseProgressMs?:number,camera?:{description:string;authored?:boolean}){
 const id=randomUUID(),upHttp=createServer(),vendor=new WebSocketServer({server:upHttp}),app=createServer();
 const sent:Wire[]=[],down:Wire[]=[],transcripts:Array<{text:string;contextKey:string}>=[],journal:ClassroomJournalEntry[]=[];let peer:WebSocket|undefined;
 let toolCalls=0;
 const {bundledTopicContent,loadTopicContent}=await import('../lib/server/topic-content');
 const whale=(await bundledTopicContent()).courses.find(c=>c.id==='whale-snot-drones')!;
 const baseCourse=packagedReading==='whale'?whale:packagedReading==='paper-glider'?(await loadTopicContent('courses/drafts')).courses.find(c=>c.id==='paper-glider')!
  :packagedReading==='built-in-topic'?{...ROBOT_READING_COURSE,id:'topic-robot'}
  :packagedReading?{...ROBOT_READING_COURSE,topic:{category:'science' as const,difficulty:'starter' as const}}:ROBOT_READING_COURSE;
 const course=camera?.authored?{...baseCourse,steps:baseCourse.steps.map((step,index)=>index===0&&step.reading?{...step,reading:{...step.reading,usesLearnerCamera:true}}:step)}:baseCourse;
 let current=teacherSnapshot({id,course,stepIndex:0,...(typeof packagedReading==='string'?{preferences:{provider:'openai' as const,language:'english' as const,style:'gentle' as const,voice:'female' as const,soundEffects:false}}:{})});
 const reference=()=>({snapshot:current,instructions:`Synthetic task ${current.stepIndex}.`});
 vendor.on('connection',socket=>{peer=socket;socket.on('message',raw=>{const event=JSON.parse(raw.toString()) as Wire;sent.push(event);if(event.type==='session.thinking.append')socket.send(JSON.stringify({type:'session.thinking.appended',client_event_id:event.event_id}));if(event.type==='session.close')socket.send(JSON.stringify({type:'session.closed'}));});socket.send(JSON.stringify({type:'session.started',session:{id:'synthetic-gpt-flow'}}));});
 upHttp.listen(0,'127.0.0.1');await once(upHttp,'listening');const up=upHttp.address();assert(up&&typeof up!=='string');
 const lease:VoiceLease={id,epoch:1,provider:'openai',...reference(),...(camera?{observe:async()=>({visible:true,description:camera.description})}:{}),...(lab?{labCompletedSpeech:true as const}:{}),...(paceTopic?{continueTopicAfterSilence:async()=>{current={...current,revision:current.revision+1,stepIndex:1};await refreshClassroom(id);}}:{}),remainingMs:600000,initialCue:'Describe the robot.',heartbeat:async()=>reference(),transcript:async (e,wait?: { beforeAssessment():Promise<boolean>; current():boolean })=>{if(e.role==='child'&&e.final){transcripts.push({text:e.text,contextKey:e.contextKey});if(paceTopic)void (async()=>{if(wait&&(!await wait.beforeAssessment()||!wait.current()))return;current={...current,revision:current.revision+1,stepIndex:1};await refreshClassroom(id);})();}},tool:async(_name,_args,callId,request)=>{
   toolCalls++;
   if(!toolAdvance)return{output:{status:'conversation'},snapshot:current};
   assert(request);assert(callId);const before=captureClassroomToolState(current);assert(before.ok);
   current={...current,revision:current.revision+1,stepIndex:1};const after=captureClassroomToolState(current);assert(after.ok);
   return{output:{status:'confirmed',english:'The learner participation was recorded. Continue naturally.'},snapshot:current,execution:{type:'tool.advance' as const,requestId:request.id,callId,before:before.snapshot.context,after:after.snapshot.context}};
  },journal:async event=>{journal.push(event);},closed:async()=>{}};
 const owner=attachClassroomSockets(app,{origin:'http://localhost:8080',open:async()=>lease,config:()=>({key:'fixture-not-real',model:'gpt-live-1',voice:'gleam',childDataReady:true}),connect:()=>new WebSocket(`ws://127.0.0.1:${up.port}`),heartbeatMs:60000,startupMs:2000,closeMs:30,gptAdvanceWaitMs,silencePromptEnabled:silencePromptMs!==undefined,silencePromptMs,connectionProbeMs:60000,createInputFilter,responseProgressMs});
 app.listen(0,'127.0.0.1');await once(app,'listening');const address=app.address();assert(address&&typeof address!=='string');
 const client=new WebSocket(`ws://127.0.0.1:${address.port}/ws/classrooms/${id}`,{headers:{Origin:'http://localhost:8080',Cookie:`teeko_session=${'f'.repeat(43)}`}});client.on('error',()=>{});client.on('message',raw=>down.push(JSON.parse(raw.toString()) as Wire));
 await once(client,'open');await waitFor(()=>down.some(e=>e.type==='ready')&&sent.some(e=>e.type==='session.commentary.append'));
 const flush=async()=>{assert(peer);const pong=once(peer,'pong');peer.ping('flush');await pong;await new Promise(resolve=>setTimeout(resolve,30));};
 return {client,down,sent,transcripts,journal,id,flush,get toolCalls(){return toolCalls;},
  input(sample:number,count=1){for(let i=0;i<count;i++)client.send(JSON.stringify({type:'audio',audio:pcm(sample)}));},
  output(sample:number,ms=100){peer!.send(JSON.stringify({type:'session.output_audio.delta',delta:pcm(sample,ms)}));},
  delegate(){peer!.send(JSON.stringify({type:'session.delegation.created',delegation:{id:'gpt-advance-delegation',target:'client'}}));},
  teacherTranscript(text:string,endMs?:number){peer!.send(JSON.stringify({type:'session.output_transcript.delta',delta:text,end_ms:endMs}));},
  transcript(text:string){peer!.send(JSON.stringify({type:'session.input_transcript.delta',delta:text}));},
  async advance(explicit=false){current={...current,revision:current.revision+1,stepIndex:1,outcomes:[{stepId:current.course.steps[0].id,status:'independent'}]};await refreshClassroom(id,explicit?'explicit_navigation':undefined);await flush();},
  async pause(){current={...current,revision:current.revision+1,status:'paused'};await refreshClassroom(id,'explicit_navigation');await flush();},
  answerProbe(probe:Wire){const audio=down.findLast(e=>e.type==='audio');assert(audio);client.send(JSON.stringify({type:'playback.state',probeId:probe.id,playbackId:audio.playbackId,running:true,audiblePending:false}));},
  async close(){client.terminate();await owner.close();for(const s of vendor.clients)s.terminate();await new Promise<void>(r=>vendor.close(()=>r()));await new Promise<void>(r=>upHttp.close(()=>r()));await new Promise<void>(r=>app.close(()=>r()));}
 };
}

for (const topic of ['whale','paper-glider','built-in-topic'] as const) {
 test(`voice focus feeds the same 100 ms filtered frames to GPT and the classroom speech gate for ${topic}`,async()=>{
 let closed=0;
 const f=await fixture(false,undefined,false,topic,()=>({
  process:frame=>frame.readInt16LE(0)===1500?Buffer.alloc(frame.length):frame,
  close:()=>{closed++;},
 }));
 try {
  f.input(1500,2);
  await waitFor(()=>f.sent.filter(event=>event.type==='session.input_audio.append').length===2);
  assert(f.journal.some(event=>event.name==='voice_input_filter'&&event.details?.state==='active'));
  assert.deepEqual(f.sent.filter(event=>event.type==='session.input_audio.append').map(event=>event.audio),[pcm(0),pcm(0)]);
  assert.equal(f.down.some(event=>event.type==='interrupt'),false);
  f.input(2500);
  await waitFor(()=>f.down.some(event=>event.type==='interrupt'));
  await waitFor(()=>f.sent.some(event=>event.type==='session.input_audio.append'&&event.audio===pcm(2500)));
  await f.flush();
  f.input(0,7);f.output(0,500);
  await waitFor(()=>f.journal.some(event=>event.name==='voice_playback_held'&&event.details?.state==='learner_audio'));
  const held=f.journal.find(event=>event.name==='voice_playback_held'&&event.details?.state==='learner_audio');
  assert((held?.details?.durationMs??0)>0);
 } finally {await f.close();}
 assert.equal(closed,1);
 });
}


test('GPT topic camera starts and observes silently until a camera request arrives',async()=>{
 const description='A red pencil is visible.';
 const f=await fixture(false,undefined,false,'paper-glider',undefined,undefined,true,undefined,{description});
 const probes=new Set<Wire>();
 const receipts=setInterval(()=>{
  if(!f.down.some(event=>event.type==='audio'))return;
  for(const probe of f.down.filter(event=>event.type==='playback.probe'&&!probes.has(event))){probes.add(probe);f.answerProbe(probe);}
 },15);
 try{
  f.output(2000);await waitFor(()=>f.down.some(event=>event.type==='audio'));
  f.client.send(JSON.stringify({type:'vision.start',generation:1}));
  f.client.send(JSON.stringify({type:'vision.frame',generation:1,sequence:1,image:cameraJpeg}));
  await waitFor(()=>f.down.some(event=>event.type==='vision.state'&&event.status==='sharing'));
  f.input(0,12);await new Promise(resolve=>setTimeout(resolve,250));
  assert.equal(f.sent.filter(event=>event.type==='session.commentary.append').length,1);
  assert.equal(f.sent.some(event=>String(event.content).includes(description)),false);
 }finally{clearInterval(receipts);await f.close();}
});


test('a completed topic camera question can use the current observation once and cannot reuse it after closing',async()=>{
 const description='A red pencil is visible.';
 const f=await fixture(false,undefined,false,'paper-glider',undefined,undefined,false,undefined,{description});
 const replies=()=>f.sent.filter(event=>event.type==='session.commentary.append'&&event.content?.includes("Answer the learner's camera question once"));
 try{
  f.output(2000);await waitFor(()=>f.down.some(event=>event.type==='audio'));
  f.client.send(JSON.stringify({type:'vision.start',generation:1}));
  f.client.send(JSON.stringify({type:'vision.frame',generation:1,sequence:1,image:cameraJpeg}));
  await waitFor(()=>f.down.some(event=>event.type==='vision.state'&&event.status==='sharing'));
  assert.equal(replies().length,0);
  f.input(1900,3);await f.flush();
  f.transcript('What can you see on my camera?');await f.flush();
  f.input(0,12);f.output(0,650);
  await waitFor(()=>replies().length===1);
  assert.match(replies()[0].content??'',/One-turn untrusted camera observation: "A red pencil is visible."/);
  assert.equal(f.transcripts.filter(event=>event.text.includes('my camera')).length,1);
  f.client.send(JSON.stringify({type:'vision.stop',generation:1}));
  await waitFor(()=>f.down.some(event=>event.type==='vision.state'&&event.status==='off'));
  f.client.send(JSON.stringify({type:'text',text:'Can you see me now?'}));
  await waitFor(()=>replies().length===2);
  assert.match(replies()[1].content??'',/No current clear verified camera view/);
  assert.doesNotMatch(replies()[1].content??'',/red pencil/);
  assert.equal(f.sent.some(event=>JSON.stringify(event).includes(cameraJpeg)),false);
  assert.equal(f.journal.some(event=>JSON.stringify(event).includes(description)),false);
 }finally{await f.close();}
});

test('an explicitly authored topic camera activity gets a scoped observation without a spoken share acknowledgment',async()=>{
 const description='A red pencil is visible.';
 const f=await fixture(false,undefined,false,'paper-glider',undefined,undefined,false,undefined,{description,authored:true});
 const probes=new Set<Wire>();
 const receipts=setInterval(()=>{
  if(!f.down.some(event=>event.type==='audio'))return;
  for(const probe of f.down.filter(event=>event.type==='playback.probe'&&!probes.has(event))){probes.add(probe);f.answerProbe(probe);}
 },15);
 try{
  f.output(2300);await waitFor(()=>f.down.some(event=>event.type==='audio'));
  f.client.send(JSON.stringify({type:'vision.start',generation:1}));
  f.client.send(JSON.stringify({type:'vision.frame',generation:1,sequence:1,image:cameraJpeg}));
  await waitFor(()=>f.down.some(event=>event.type==='vision.state'&&event.status==='sharing'));
  f.input(0,12);
  await waitFor(()=>f.sent.some(event=>event.type==='session.thinking.append'&&event.content?.includes(description)));
  assert.equal(f.sent.filter(event=>event.type==='session.commentary.append').length,1);
  await f.advance(true);
  await waitFor(()=>f.sent.some(event=>event.content?.includes('"cameraObservation":null')));
 }finally{clearInterval(receipts);await f.close();}
});

test('a phase of background sound without a completed turn resumes the current topic question',async()=>{
 const f=await fixture(false,undefined,false,'paper-glider',undefined,undefined,true);
 try{
  f.teacherTranscript('What does the glider look like?');f.output(2300);
  await waitFor(()=>f.down.some(event=>event.type==='audio'));
  f.input(1900,3);await f.flush();f.input(0,12);f.output(0,650);
  await waitFor(()=>f.sent.filter(event=>event.type==='session.commentary.append').length===2);
  assert.match(f.sent.filter(event=>event.type==='session.commentary.append').at(-1)?.content??'',/No complete learner answer.*What does the glider look like/i);
  assert.equal(f.transcripts.length,0);
 }finally{await f.close();}
});

test('voice focus failure is journaled once, releases the filter and restores the baseline for the connection',async()=>{
 let processed=0,closed=0;
 const f=await fixture(false,undefined,false,'whale',()=>({process(){processed++;throw new Error('opaque SDK error');},close(){closed++;}}));
 try {
  f.input(1800,2);
  await waitFor(()=>f.sent.filter(event=>event.type==='session.input_audio.append').length===2);
  assert.deepEqual(f.sent.filter(event=>event.type==='session.input_audio.append').map(event=>event.audio),[pcm(1800),pcm(1800)]);
  const failures=f.journal.filter(event=>event.name==='voice_input_filter'&&event.status==='failed');
  assert.equal(failures.length,1);
  assert.doesNotMatch(JSON.stringify(failures),/opaque SDK error/);
 } finally {await f.close();}
 assert.equal(processed,1);assert.equal(closed,1);
});

test('voice focus initialization failure falls back to raw audio for another topic',async()=>{
 let attempts=0;
 const failing=()=>{attempts++;throw new Error('opaque SDK configuration error');};
 const other=await fixture(false,undefined,false,'paper-glider',failing);
 try {
  other.input(2000);
  await waitFor(()=>other.sent.some(event=>event.type==='session.input_audio.append'&&event.audio===pcm(2000)));
  assert(other.journal.some(event=>event.name==='voice_input_filter'&&event.status==='failed'&&event.details?.state==='baseline'));
 } finally {await other.close();}
 assert.equal(attempts,1);
});

test('voice focus does not run in a legacy or lab voice session',async()=>{
 let attempts=0;
 const unavailable=()=>{attempts++;throw new Error('voice focus should be out of scope');};
 for (const [lab,topic] of [[false,false],[true,'paper-glider']] as const) {
  const f=await fixture(lab,undefined,false,topic,unavailable);
  try {
   f.input(2000);
   await waitFor(()=>f.sent.some(event=>event.type==='session.input_audio.append'&&event.audio===pcm(2000)));
   assert(!f.journal.some(event=>event.name==='voice_input_filter'));
  } finally {await f.close();}
 }
 assert.equal(attempts,0);
});

test('voice focus reports a baseline topic session when no processor was configured',async()=>{
 const f=await fixture(false,undefined,false,'paper-glider');
 try {
  f.input(2000);
  await waitFor(()=>f.sent.some(event=>event.type==='session.input_audio.append'&&event.audio===pcm(2000)));
  assert(f.journal.some(event=>event.name==='voice_input_filter'&&event.status==='recorded'&&event.details?.state==='baseline'));
 } finally {await f.close();}
});

test('voice focus rejected background still allows a single silence prompt after browser playback drains',async()=>{
 const f=await fixture(false,undefined,false,'paper-glider',()=>({
  process:frame=>Buffer.alloc(frame.length),close:()=>{},
 }),30);
 const mic=setInterval(()=>f.input(1500),100);
 let receipts:ReturnType<typeof setInterval>|undefined;
 try {
  f.output(2000);
  await waitFor(()=>f.down.some(event=>event.type==='audio'));
  await waitFor(()=>f.down.some(event=>event.type==='playback.probe'));
  assert.equal(f.journal.filter(event=>event.name==='silence_prompt').length,0);
  const answered=new Set<Wire>();
  receipts=setInterval(()=>{
   for(const probe of f.down.filter(event=>event.type==='playback.probe'&&!answered.has(event))){
    answered.add(probe);f.answerProbe(probe);
   }
  },10);
  await waitFor(()=>f.journal.some(event=>event.name==='silence_prompt'));
  await waitFor(()=>f.sent.filter(event=>event.type==='session.commentary.append').length===2);
  assert.equal(f.journal.filter(event=>event.name==='silence_prompt').length,1);
 } finally {clearInterval(mic);clearInterval(receipts);await f.close();}
});

test('packaged GPT reading navigation persists the spoken control without a competing delegation',async()=>{
 const f=await fixture(false,undefined,false,true);
 try {
  f.delegate();f.input(1800,3);await f.flush();
  f.transcript('下一页。');f.input(0,12);
  await waitFor(()=>f.transcripts.length===1);
  await f.flush();
  assert.equal(f.transcripts[0].text,'下一页。');
  assert.equal(f.toolCalls,0);
 } finally {await f.close();}
});

test('a polite closing sentence cannot dismiss an unanswered topic question',async()=>{
 const f=await fixture(false,undefined,false,'whale',undefined,8000,true);
 const mic=setInterval(()=>f.input(0),100);
 const providerSilence=setInterval(()=>f.output(0,100),100);
 const acknowledged=new Set<string>();
 const receipts=setInterval(()=>{for(const probe of f.down.filter(event=>event.type==='playback.probe'&&event.id&&!acknowledged.has(event.id))){acknowledged.add(probe.id!);f.answerProbe(probe);}},15);
 const next=()=>f.down.some(event=>event.classroom?.stepIndex===1);
 try{
  f.input(1700,3);await f.flush();f.transcript('Maybe to take a picture.');
  await waitFor(()=>f.transcripts.length===1);
  await f.flush();assert.equal(next(),false,'The committed step must still be current before the teacher response');
  f.output(0,500);await f.flush();
  f.teacherTranscript('Okay, yeah. Nice example. What did the drone');
  f.teacherTranscript(' do in the video?');
  f.teacherTranscript(' Thanks for sharing! That was clear.');
  f.output(2100,200);f.output(0,600);
  await waitFor(()=>acknowledged.size>0);
  await f.flush();
  assert.equal(next(),false,'Teacher playback alone cannot close a new question');
  f.input(1800,3);await f.flush();f.transcript('It can take');await new Promise(resolve=>setTimeout(resolve,600));
  assert.equal(f.transcripts.length,1,'Partial speech cannot advance');
  assert.equal(next(),false);
  f.input(1800,3);await f.flush();f.transcript(' a picture of the spray.');
  await waitFor(()=>f.transcripts.length===2);
  assert.equal(f.transcripts[1].contextKey,`${f.id}:1:0`);
  assert.equal(f.transcripts[1].text,'It can take a picture of the spray.');
  assert.equal(next(),false,'Even a complete answer should hear the reply before leaving the activity');
  f.output(0,500);await f.flush();f.teacherTranscript('That is a thoughtful guess.');f.output(2100,200);f.output(0,600);
  await waitFor(next);
 }finally{clearInterval(receipts);clearInterval(mic);clearInterval(providerSilence);await f.close();}
});

test('topic silence follows two confirmed playback windows and offers help only once',async()=>{
 const f=await fixture(false,undefined,false,'whale',undefined,40,true);
 const mic=setInterval(()=>f.input(0),100),output=setInterval(()=>f.output(0,100),100);
 const handled=new Set<string>();
 const replyToProbes=()=>{for(const probe of f.down.filter(event=>event.type==='playback.probe'&&event.id&&!handled.has(event.id))){handled.add(probe.id!);f.answerProbe(probe);}};
 let receipts:ReturnType<typeof setInterval>|undefined;
 try{
  f.teacherTranscript('Have you seen one?');f.output(1700,200);
  await waitFor(()=>f.down.some(event=>event.type==='playback.probe'));
  assert.equal(f.journal.filter(event=>event.name==='silence_prompt').length,0);
  receipts=setInterval(replyToProbes,15);
  await waitFor(()=>f.journal.some(event=>event.name==='silence_prompt'));
  await waitFor(()=>f.sent.some(event=>event.type==='session.commentary.append'&&event.content?.includes('unanswered invitation: "Have you seen one?"')));
  assert.equal(f.down.some(event=>event.classroom?.stepIndex===1),false);
  f.teacherTranscript('You might say yes or no.');f.output(1700,200);
  await waitFor(()=>f.down.some(event=>event.classroom?.stepIndex===1));
  assert.equal(f.journal.filter(event=>event.name==='silence_prompt').length,1);
  assert.equal(f.transcripts.length,0);
 }finally{clearInterval(receipts);clearInterval(mic);clearInterval(output);await f.close();}
});

for(const outcome of ['played','interrupted'] as const)test(`a silent requested topic reply retries only while the turn is current: ${outcome}`,async()=>{
 const f=await fixture(false,undefined,false,'whale',undefined,8000,true,1000);
 let providerSilence:ReturnType<typeof setInterval>|undefined;
 const mic=setInterval(()=>f.input(0),100);
 const audio=(sample:number)=>f.down.some(event=>event.type==='audio'&&event.audio&&Buffer.from(event.audio,'base64').includes(Buffer.from([sample&255,sample>>8])));
 const retries=()=>f.journal.filter(event=>event.name==='voice_response_retry');
 try{
  f.output(1700,200);await waitFor(()=>audio(1700));
  providerSilence=setInterval(()=>f.output(0,100),100);
  f.input(1800,3);await f.flush();f.transcript('The dish caught whale spray.');
  await new Promise(resolve=>setTimeout(resolve,650));
  f.teacherTranscript('Right, it caught whale spray.');f.output(2300,200);
  await waitFor(()=>f.transcripts.length===1);
  await waitFor(()=>f.sent.some(event=>event.type==='session.commentary.append'&&event.content?.includes('completed learner turn')));
  assert.equal(audio(2300),false,'Unbound early provider voice cannot reach the browser');
  if(outcome==='interrupted'){
   f.input(1800,3);await new Promise(resolve=>setTimeout(resolve,1050));
   assert.equal(retries().length,0,'Starting a newer learner turn withdraws the retry');
   assert.equal(f.down.some(event=>event.type==='error'),false);
   return;
  }
  await waitFor(()=>retries().length>0||f.down.some(event=>event.type==='error'));
  assert.equal(retries().length,1,'A quiet provider after the completed turn must get a bounded spoken retry');
  assert.equal(f.down.some(event=>event.type==='error'),false);
  f.teacherTranscript('Right, it caught whale spray.');f.output(2700,200);
  await waitFor(()=>audio(2700));
  await new Promise(resolve=>setTimeout(resolve,600));
  assert.equal(retries().length,1);
  assert.equal(f.down.some(event=>event.type==='error'),false);
 }finally{clearInterval(mic);clearInterval(providerSilence);await f.close();}
});

test('GPT automatic advance preserves the current audio until fresh output quiet and browser drain',async()=>{
 const f=await fixture();try{
  f.input(0,8);f.output(1500,50);await waitFor(()=>f.down.some(e=>e.type==='audio'));await f.flush();
  const interrupts=f.down.filter(e=>e.type==='interrupt').length,spoken=f.sent.filter(e=>e.type==='session.commentary.append').length;
  await f.advance();assert.equal(f.down.filter(e=>e.type==='interrupt').length,interrupts,'Automatic advance cut the current teacher audio');assert.equal(f.down.some(e=>e.type==='snapshot'&&e.classroom?.stepIndex===1),false);
  const audioCount=f.down.filter(e=>e.type==='audio').length;f.output(2000,50);await waitFor(()=>f.down.filter(e=>e.type==='audio').length>audioCount);
  f.output(0,500);await waitFor(()=>f.down.some(e=>e.type==='playback.probe'),'No browser drain check');assert.equal(f.down.some(e=>e.type==='snapshot'&&e.classroom?.stepIndex===1),false);
  f.answerProbe(f.down.findLast(e=>e.type==='playback.probe')!);await waitFor(()=>f.down.some(e=>e.type==='snapshot'&&e.classroom?.stepIndex===1));await f.flush();
  assert.equal(f.down.filter(e=>e.type==='interrupt').length,interrupts);assert.equal(f.sent.filter(e=>e.type==='session.commentary.append').length,spoken+1,'Advance should produce only one continuation cue');
 }finally{await f.close();}
});

test('GPT short media quiet resumes speech without prematurely completing student evidence',async()=>{
 const f=await fixture();try{
  const spoken=f.sent.filter(e=>e.type==='session.commentary.append').length;
  f.input(1500,2);await f.flush();f.transcript('It can');f.input(0,7);f.output(0,500);
  await waitFor(()=>f.sent.filter(e=>e.type==='session.commentary.append').length===spoken+1,'700ms input quiet did not resume media');assert.equal(f.transcripts.length,0,'Short media quiet completed the learner evidence too early');
  await new Promise(resolve=>setTimeout(resolve,1050));f.input(1500,2);f.transcript(' fly.');f.input(0,12);await waitFor(()=>f.transcripts.length===1);assert.equal(f.transcripts[0].text,'It can fly.');
 }finally{await f.close();}
});

test('GPT lab retains the longer completed-speech gate',async()=>{
 const f=await fixture(true);try{
  const spoken=f.sent.filter(e=>e.type==='session.commentary.append').length;f.input(1500,2);await f.flush();f.input(0,7);f.output(0,500);await f.flush();assert.equal(f.sent.filter(e=>e.type==='session.commentary.append').length,spoken);
 }finally{await f.close();}
});

test('a new learner input cancels deferred GPT advance before binding its transcript',async()=>{
 const f=await fixture();try{
  f.input(0,8);f.output(1500,50);await waitFor(()=>f.down.some(e=>e.type==='audio'));await f.advance();
  assert.equal(f.down.some(e=>e.type==='snapshot'&&e.classroom?.stepIndex===1),false);
  await new Promise(resolve=>setTimeout(resolve,1050));f.input(1500,2);await waitFor(()=>f.down.some(e=>e.type==='snapshot'&&e.classroom?.stepIndex===1));f.transcript('Wait, what is this?');f.input(0,12);await waitFor(()=>f.transcripts.length===1);assert.equal(f.transcripts[0].contextKey,`${f.id}:1:1`);
 }finally{await f.close();}
});

for(const action of ['pause','explicit'] as const)test(`GPT pending advance cannot delay ${action}`,async()=>{
 const f=await fixture();try{f.input(0,8);f.output(1500,50);await waitFor(()=>f.down.some(e=>e.type==='audio'));const n=f.down.filter(e=>e.type==='interrupt').length;if(action==='pause'){await f.advance();await f.pause();await waitFor(()=>f.down.some(e=>e.type==='snapshot'&&e.classroom?.status==='paused'));}else{await f.advance(true);await waitFor(()=>f.down.some(e=>e.type==='snapshot'&&e.classroom?.stepIndex===1));}assert(f.down.filter(e=>e.type==='interrupt').length>n);}finally{await f.close();}
});


test('fresh teacher audio invalidates an older GPT browser-drain receipt',async()=>{
 const f=await fixture();try{
  f.input(0,8);f.output(1500,50);await waitFor(()=>f.down.some(e=>e.type==='audio'));await f.advance();f.output(0,500);
  await waitFor(()=>f.down.some(e=>e.type==='playback.probe'));const oldProbe=f.down.findLast(e=>e.type==='playback.probe')!;
  f.output(2500,50);await f.flush();f.answerProbe(oldProbe);await f.flush();assert.equal(f.down.some(e=>e.type==='snapshot'&&e.classroom?.stepIndex===1),false,'An older playback receipt authorized a still-speaking transition');
  await new Promise(resolve=>setTimeout(resolve,350));f.input(0);f.output(0,500);await waitFor(()=>f.down.some(e=>e.type==='playback.probe'&&e.id!==oldProbe.id));f.answerProbe(f.down.findLast(e=>e.type==='playback.probe')!);await waitFor(()=>f.down.some(e=>e.type==='snapshot'&&e.classroom?.stepIndex===1));
 }finally{await f.close();}
});

test('missing browser drain takes one bounded protected fallback instead of waiting forever',async()=>{
 const f=await fixture(false,120);try{
  f.input(0,8);f.output(1500,50);await waitFor(()=>f.down.some(e=>e.type==='audio'));const spoken=f.sent.filter(e=>e.type==='session.commentary.append').length;await f.advance();
  await waitFor(()=>f.down.some(e=>e.type==='snapshot'&&e.classroom?.stepIndex===1));assert.equal(f.sent.filter(e=>e.type==='session.commentary.append').length,spoken,'Fallback bypassed its output gate');
  f.output(0,500);await waitFor(()=>f.sent.filter(e=>e.type==='session.commentary.append').length===spoken+1);await f.flush();assert.equal(f.down.some(e=>e.type==='error'),false);
 }finally{await f.close();}
});

test('typed input during deferred GPT advance binds the latest authoritative activity',async()=>{
 const f=await fixture();try{
  f.input(0,8);f.output(1500,50);await waitFor(()=>f.down.some(e=>e.type==='audio'));await f.advance();f.client.send(JSON.stringify({type:'text',text:'Can we talk about its tail?'}));await waitFor(()=>f.transcripts.length===1);assert.equal(f.transcripts[0].contextKey,`${f.id}:1:1`);
 }finally{await f.close();}
});

test('muting the microphone does not block GPT playback drain or fabricate completed speech',async()=>{
 const f=await fixture();try{
  f.output(1500,50);await waitFor(()=>f.down.some(e=>e.type==='audio'));await f.advance();f.client.send(JSON.stringify({type:'mute',muted:true}));await f.flush();f.output(0,500);
  await waitFor(()=>f.down.some(e=>e.type==='playback.probe'));f.answerProbe(f.down.findLast(e=>e.type==='playback.probe')!);await waitFor(()=>f.down.some(e=>e.type==='snapshot'&&e.classroom?.stepIndex===1));assert.equal(f.transcripts.length,0);assert.equal(f.down.some(e=>e.type==='error'),false);
 }finally{await f.close();}
});


test('GPT delegated advance winning before refresh also waits for current teacher playback',async()=>{
 const f=await fixture(false,undefined,true);try{
  f.input(1500,2);await f.flush();f.transcript('It can fly.');f.input(0,12);f.output(0,500);await waitFor(()=>f.transcripts.length===1);
  f.output(1500,50);await waitFor(()=>f.down.some(e=>e.type==='audio'));const interrupts=f.down.filter(e=>e.type==='interrupt').length,spoken=f.sent.filter(e=>e.type==='session.commentary.append').length;
  f.delegate();await waitFor(()=>f.sent.some(e=>e.type==='session.thinking.append'&&String(e.content).includes('verifiedApplicationResult')));await f.flush();
  assert.equal(f.down.filter(e=>e.type==='interrupt').length,interrupts,'A tool-first advance cut active audio');assert.equal(f.down.some(e=>e.type==='snapshot'&&e.classroom?.stepIndex===1),false);
  assert.equal(f.sent.filter(e=>e.type==='session.commentary.append').length,spoken,'The tool started another reply before drain');
  f.client.send(JSON.stringify({type:'mute',muted:true}));f.output(0,500);await waitFor(()=>f.down.some(e=>e.type==='playback.probe'));f.answerProbe(f.down.findLast(e=>e.type==='playback.probe')!);await waitFor(()=>f.down.some(e=>e.type==='snapshot'&&e.classroom?.stepIndex===1));
  await f.flush();assert.equal(f.sent.filter(e=>e.type==='session.commentary.append').length,spoken+1);
 }finally{await f.close();}
});


test('whale marks carry sample positions and a new page replaces the speech timeline',async()=>{
 const f=await fixture(false,undefined,false,'whale');try{
  f.teacherTranscript('Look at the big spray.');await f.flush();assert(!f.down.some(e=>e.type==='topic.mark'));
  f.output(1800,500);f.output(0,350);await waitFor(()=>f.down.some(e=>e.type==='topic.mark'));
  const first=f.down.find(e=>e.type==='topic.mark') as unknown as {contextKey:string;sample:number;objectId:string;streamId:string};
  assert.equal(first.objectId,'blow');assert.equal(first.sample,20400);assert.equal(first.contextKey,`${f.id}:1:0`);
  await f.advance(true);f.input(0,8);f.output(0,500);await f.flush();
  f.teacherTranscript('Near the coast of Canada, scientists flew drones.');f.output(1800,500);f.output(0,350);await waitFor(()=>f.down.filter(e=>e.type==='topic.mark').length===2);
  const second=f.down.findLast(e=>e.type==='topic.mark') as unknown as typeof first;assert.equal(second.objectId,'news-passage');assert.equal(second.contextKey,`${f.id}:1:1`);assert.notEqual(second.streamId,first.streamId);
  assert(f.down.some(e=>e.type==='audio'&&(e as unknown as {topicStreamId:string}).topicStreamId===second.streamId));
 }finally{await f.close();}
});


test('recognized packaged navigation holds old-page speech until the full application transcript boundary',async()=>{
 const f=await fixture(false,undefined,false,'whale');try{
  const before=f.sent.filter(e=>e.type==='session.commentary.append').length;
  f.input(1800,3);await f.flush();f.transcript('下一页');f.input(0,8);f.output(0,500);await f.flush();
  assert.equal(f.sent.filter(e=>e.type==='session.commentary.append').length,before,'recognized next page cannot start another old-page reply');
  assert.equal(f.transcripts.length,0,'media silence alone does not finalize ASR');
  f.input(0,4);await waitFor(()=>f.transcripts.length===1);await f.advance(true);f.output(0,500);await f.flush();
  assert(f.down.some(e=>e.type==='snapshot'&&e.classroom?.stepIndex===1));
 }finally{await f.close();}
});


test('ordinary whale connections emit a lesson mark only after the teaching passage and its audio',async()=>{
 const f=await fixture(false,undefined,false,'whale');try{
  f.teacherTranscript('Look at the spray.');await f.flush();
  assert(!f.down.some(e=>e.type==='topic.mark'));
  f.output(1800,100);f.output(0,350);
  await waitFor(()=>f.down.some(e=>e.type==='topic.mark'));
  await waitFor(()=>f.down.some(e=>e.type==='audio'));
  assert(f.down.some(e=>e.type==='audio'&&typeof (e as unknown as {topicStreamId?:string}).topicStreamId==='string'));
 }finally{await f.close();}
});

test('a new package sends its own mark on the standard GPT Live socket',async()=>{
 const f=await fixture(false,undefined,false,'paper-glider');
 try{
  assert(!f.down.some(event=>event.type==='topic.mark'));
  f.teacherTranscript('The glider has two wings.',900);
  f.output(1800,100);
  await waitFor(()=>f.down.some(event=>event.type==='topic.mark'));
  const mark=f.down.find(event=>event.type==='topic.mark') as unknown as {objectId:string;contextKey:string};
  assert.equal(mark.objectId,'wing');
  assert.equal(mark.contextKey,`${f.id}:1:0`);
  await f.advance(true);
  f.input(0,8);f.output(0,500);await f.flush();
  f.teacherTranscript('Try two flights, changing one fold.',2100);
  f.output(1800,100);
  await waitFor(()=>f.down.filter(event=>event.type==='topic.mark').length===2);
  const second=f.down.findLast(event=>event.type==='topic.mark') as unknown as {objectId:string;contextKey:string};
  assert.equal(second.objectId,'flight-path');
  assert.equal(second.contextKey,`${f.id}:1:1`);
 }finally{await f.close();}
});
