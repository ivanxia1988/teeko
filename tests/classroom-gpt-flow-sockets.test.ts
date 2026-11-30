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
type Wire={type?:string;id?:string;content?:string;event_id?:string;audio?:string;playbackId?:number;classroom?:ClassroomSnapshot;status?:string;objectId?:string};
const cameraJpeg=Buffer.from([255,216,255,192,0,11,8,0,240,1,64,1,1,17,0,255,217]).toString('base64');
const waitFor=async(check:()=>boolean,message='Expected event did not arrive')=>{const until=Date.now()+2500;while(!check()){if(Date.now()>=until)throw Error(message);await new Promise(resolve=>setTimeout(resolve,5));}};
const pcm=(sample:number,ms=100)=>{const bytes=Buffer.alloc(ms*48);for(let i=0;i<bytes.length;i+=2)bytes.writeInt16LE(sample,i);return bytes.toString('base64');};
async function fixture(lab=false,gptAdvanceWaitMs?:number,toolAdvance=false,packagedReading:boolean|'whale'|'paper-glider'|'built-in-topic'=false,createInputFilter?:ClassroomSocketOptions['createInputFilter'],silencePromptMs?:number,paceTopic=false,responseProgressMs?:number,camera?:{description:string;authored?:boolean;manualAck?:boolean},idle?:{topicPresenceMs?:number;topicDisconnectMs?:number;topicIdleNow?:()=>number;topicWarmupRemaining?:number;topicPresenceQuietMs?:number;warmupChange?:'marks'|'guidance'|'input'}){
 const id=randomUUID(),upHttp=createServer(),vendor=new WebSocketServer({server:upHttp}),app=createServer();
 const sent:Wire[]=[],down:Wire[]=[],transcripts:Array<{text:string;contextKey:string}>=[],journal:ClassroomJournalEntry[]=[];let peer:WebSocket|undefined,upstreamSocket:WebSocket|undefined;
 let toolCalls=0,closed=0,warmupRemaining=idle?.topicWarmupRemaining,lastWarmupItemId:string|undefined;
 const {bundledTopicContent,loadTopicContent}=await import('../lib/server/topic-content');
 const whale=(await bundledTopicContent()).courses.find(c=>c.id==='whale-snot-drones')!;
 const baseCourse=packagedReading==='whale'?whale:packagedReading==='paper-glider'?(await loadTopicContent('courses/drafts')).courses.find(c=>c.id==='paper-glider')!
  :packagedReading==='built-in-topic'?{...ROBOT_READING_COURSE,id:'topic-robot'}
  :packagedReading?{...ROBOT_READING_COURSE,topic:{category:'science' as const,difficulty:'starter' as const}}:ROBOT_READING_COURSE;
 const course=camera?.authored?{...baseCourse,steps:baseCourse.steps.map((step,index)=>index===0&&step.reading?{...step,reading:{...step.reading,usesLearnerCamera:true}}:step)}:baseCourse;
 let current=teacherSnapshot({id,course,stepIndex:0,...(typeof packagedReading==='string'?{preferences:{provider:'openai' as const,language:'english' as const,style:'gentle' as const,voice:'female' as const,soundEffects:false}}:{})});
 const reference=()=>({...(warmupRemaining===undefined?{}:{topicWarmupRemaining:warmupRemaining,lastWarmupItemId,
  teachingGuidance:JSON.stringify({effectiveLevel:lastWarmupItemId&&idle?.warmupChange==='guidance'?'developing':'starter',warmup:{remaining:warmupRemaining,rule:'Keep the opening conversational.'}})}),snapshot:current,instructions:`Synthetic task ${current.stepIndex}.`});
 vendor.on('connection',socket=>{peer=socket;socket.on('message',raw=>{const event=JSON.parse(raw.toString()) as Wire;sent.push(event);if(event.type==='session.thinking.append'&&!camera?.manualAck)socket.send(JSON.stringify({type:'session.thinking.appended',client_event_id:event.event_id}));if(event.type==='session.close')socket.send(JSON.stringify({type:'session.closed'}));});socket.send(JSON.stringify({type:'session.started',session:{id:'synthetic-gpt-flow'}}));});
 upHttp.listen(0,'127.0.0.1');await once(upHttp,'listening');const up=upHttp.address();assert(up&&typeof up!=='string');
 const lease:VoiceLease={id,epoch:1,provider:'openai',...reference(),...(camera?{observe:async()=>({visible:true,description:camera.description})}:{}),...(lab?{labCompletedSpeech:true as const}:{}),...(paceTopic?{continueTopicAfterSilence:async()=>{current={...current,revision:current.revision+1,stepIndex:1};await refreshClassroom(id);}}:{}),remainingMs:600000,initialCue:'Describe the robot.',heartbeat:async()=>reference(),transcript:async (e,wait?: { beforeAssessment():Promise<boolean>; current():boolean })=>{if(e.role==='child'&&e.final){transcripts.push({text:e.text,contextKey:e.contextKey});if(warmupRemaining!==undefined&&warmupRemaining>0){warmupRemaining--;lastWarmupItemId=idle?.warmupChange==='input'?randomUUID():e.itemId;current={...current,revision:current.revision+1,...(idle?.warmupChange==='marks'?{teacherObjectIds:['wing']}: {})};return;}if(paceTopic)void (async()=>{if(wait&&(!await wait.beforeAssessment()||!wait.current()))return;current={...current,revision:current.revision+1,stepIndex:1};await refreshClassroom(id);})();}},tool:async(_name,_args,callId,request)=>{
   toolCalls++;
   if(!toolAdvance)return{output:{status:'conversation'},snapshot:current};
   assert(request);assert(callId);const before=captureClassroomToolState(current);assert(before.ok);
   current={...current,revision:current.revision+1,stepIndex:1};const after=captureClassroomToolState(current);assert(after.ok);
   return{output:{status:'confirmed',english:'The learner participation was recorded. Continue naturally.'},snapshot:current,execution:{type:'tool.advance' as const,requestId:request.id,callId,before:before.snapshot.context,after:after.snapshot.context}};
  },journal:async event=>{journal.push(event);},closed:async()=>{closed++;}};
 const owner=attachClassroomSockets(app,{origin:'http://localhost:8080',open:async()=>lease,config:()=>({key:'fixture-not-real',model:'gpt-live-1',voice:'gleam',childDataReady:true}),connect:()=>(upstreamSocket=new WebSocket(`ws://127.0.0.1:${up.port}`)),heartbeatMs:60000,startupMs:2000,closeMs:30,gptAdvanceWaitMs,silencePromptEnabled:silencePromptMs!==undefined,silencePromptMs,connectionProbeMs:60000,createInputFilter,responseProgressMs,...idle});
 app.listen(0,'127.0.0.1');await once(app,'listening');const address=app.address();assert(address&&typeof address!=='string');
 const client=new WebSocket(`ws://127.0.0.1:${address.port}/ws/classrooms/${id}`,{headers:{Origin:'http://localhost:8080',Cookie:`teeko_session=${'f'.repeat(43)}`}});client.on('error',()=>{});client.on('message',raw=>down.push(JSON.parse(raw.toString()) as Wire));
 await once(client,'open');await waitFor(()=>down.some(e=>e.type==='ready')&&sent.some(e=>e.type==='session.commentary.append'));
 const flush=async()=>{assert(peer);const pong=once(peer,'pong');peer.ping('flush');await pong;await new Promise(resolve=>setTimeout(resolve,30));};
 return {client,down,sent,transcripts,journal,id,flush,get toolCalls(){return toolCalls;},get released(){return closed;},
  blockUpstream(){assert(upstreamSocket);Object.defineProperty(upstreamSocket,'bufferedAmount',{configurable:true,value:300000});},
  ackThinking(event:Wire){peer!.send(JSON.stringify({type:'session.thinking.appended',client_event_id:event.event_id}));},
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
 const mic=setInterval(()=>f.input(0),100),output=setInterval(()=>f.output(0),100);
 try{
  f.output(2000);await waitFor(()=>f.down.some(event=>event.type==='audio'));
  f.client.send(JSON.stringify({type:'vision.start',generation:1}));
  f.client.send(JSON.stringify({type:'vision.frame',generation:1,sequence:1,image:cameraJpeg}));
  await waitFor(()=>f.down.some(event=>event.type==='vision.state'&&event.status==='sharing'));
  assert.equal(replies().length,0);
  f.input(1900,3);await f.flush();
  f.transcript('What can you see on my camera?');await f.flush();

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
 }finally{clearInterval(mic);clearInterval(output);await f.close();}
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

test('topic silence offers one lesson hint without advancing an unanswered activity',async()=>{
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
  await new Promise(resolve=>setTimeout(resolve,1600));
  assert.equal(f.down.some(event=>event.classroom?.stepIndex===1),false);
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

for(const topic of ['whale','paper-glider','built-in-topic'] as const)test(`quiet recognized input is retained without opening the raw-noise gate: ${topic}`,async()=>{
 const f=await fixture(false,undefined,false,topic,undefined,undefined,false,undefined,{description:'A red cup.'});
 const mic=setInterval(()=>f.input(0),100),output=setInterval(()=>f.output(0),100);
 try{
  f.input(100,3);await f.flush();
  assert.equal(f.down.some(e=>e.type==='interrupt'),false,'low-energy samples alone must not interrupt');
  f.transcript('Can you see me now?');await f.flush();

  await waitFor(()=>f.transcripts.length===1,'quiet recognized input was discarded');
  assert.equal(f.transcripts[0].text,'Can you see me now?');
  await waitFor(()=>f.sent.some(e=>e.content?.includes("Answer the learner's camera question once")));
  f.transcript('Can you see me now?');await f.flush();
  assert.equal(f.transcripts.length,1,'a duplicate without fresh input cannot fabricate another turn');
 }finally{clearInterval(mic);clearInterval(output);await f.close();}
 const input=f.journal.filter(e=>e.name==='voice_input_diagnostics').map(e=>e.details?.inputStats).filter(Boolean);
 assert.equal(input.reduce((n,s)=>n+(s?.asrRecovered??0),0),1);
 assert.equal(input.reduce((n,s)=>n+(s?.asrAccepted??0),0),1);
 assert(input.some(s=>s?.discardReasons.some(r=>r.reason==='no_recent_audio')));
});

for(const reason of ['silence','old-context','muted'] as const)test(`quiet transcript recovery rejects ${reason}`,async()=>{
 const f=await fixture(false,undefined,false,'paper-glider');
 try{
  f.input(reason==='silence'?0:100,3);await f.flush();
  if(reason==='old-context')await f.advance(true);
  if(reason==='muted'){f.client.send(JSON.stringify({type:'mute',muted:true}));await f.flush();}
  f.transcript('Can you see me now?');await f.flush();f.input(0,12);f.output(0,650);
  await new Promise(resolve=>setTimeout(resolve,500));
  assert.equal(f.transcripts.length,0);
 }finally{await f.close();}
});

test('a declarative reading invitation still receives a current-lesson silence hint',async()=>{
 const f=await fixture(false,undefined,false,'paper-glider',undefined,30,true);
 const mic=setInterval(()=>f.input(0),100),output=setInterval(()=>f.output(0),100);
 const seen=new Set<Wire>();const receipts=setInterval(()=>{for(const p of f.down.filter(e=>e.type==='playback.probe'&&!seen.has(e))){seen.add(p);f.answerProbe(p);}},15);
 try{
  f.teacherTranscript("Nice. Now a little longer: in lunar soil. And if you're ready: The potatoes grew in lunar soil with compost.");f.output(1900,200);
  await waitFor(()=>f.journal.some(e=>e.name==='silence_prompt'),'declarative invitation disabled the silence timer');
  await waitFor(()=>f.sent.some(e=>e.type==='session.commentary.append'&&e.content?.includes('Current lesson hint:')),'the current-lesson hint was not delivered to the voice provider');
  assert.equal(f.down.some(e=>e.classroom?.stepIndex===1),false);
 }finally{clearInterval(mic);clearInterval(output);clearInterval(receipts);await f.close();}
});

test('unanswered topics send bounded presence prompts then release the actual voice lease',async()=>{
 let now=0;
 const f=await fixture(false,undefined,false,'paper-glider',undefined,30,true,undefined,undefined,{topicPresenceMs:300,topicDisconnectMs:900,topicIdleNow:()=>now,topicPresenceQuietMs:30});
 const mic=setInterval(()=>f.input(0),100),output=setInterval(()=>f.output(0),100);
 const seen=new Set<Wire>();const receipts=setInterval(()=>{for(const p of f.down.filter(e=>e.type==='playback.probe'&&!seen.has(e))){seen.add(p);f.answerProbe(p);}},15);
 try{
  f.teacherTranscript('What do you notice?');f.output(1900,100);
  await waitFor(()=>f.journal.some(e=>e.name==='silence_prompt'));
  f.output(1900,100);now=301;
  await waitFor(()=>f.journal.some(e=>e.name==='learner_presence_prompt'));
  f.output(1900,100);now=601;
  await waitFor(()=>f.journal.filter(e=>e.name==='learner_presence_prompt').length===2);
  now=901;clearInterval(mic);clearInterval(output);
  await waitFor(()=>f.released===1,'inactivity never released the provider lease');
  assert(f.sent.some(e=>e.type==='session.close'));
  assert(f.down.some(e=>(e as Wire&{code?:string}).code==='learner_inactive'));
  assert(f.journal.some(e=>e.name==='voice_closed'&&e.status==='recorded'&&e.details?.errorCode==='learner_inactive'));
  assert.equal(f.down.some(e=>e.classroom?.stepIndex===1),false);
 }finally{clearInterval(mic);clearInterval(output);clearInterval(receipts);await f.close();}
});

test('low-energy teacher echo does not become a learner answer',async()=>{
 const f=await fixture(false,undefined,false,'paper-glider');
 try{
  f.teacherTranscript('Can you see me now?');f.output(2000,200);
  await waitFor(()=>f.down.some(e=>e.type==='audio'));
  f.input(100,3);await f.flush();f.transcript('Can you see me now?');
  await f.flush();f.input(0,12);f.output(0,650);
  await new Promise(resolve=>setTimeout(resolve,500));
  assert.equal(f.transcripts.length,0);assert.equal(f.down.some(e=>e.type==='interrupt'),false);
 }finally{await f.close();}
});
for(const state of ['muted','missing-microphone'] as const)test(`topic idle cutoff still closes a ${state} connection`,async()=>{
 let now=0;
 const f=await fixture(false,undefined,false,'built-in-topic',undefined,undefined,false,undefined,undefined,{topicPresenceMs:300,topicDisconnectMs:900,topicIdleNow:()=>now});
 try{
  if(state==='muted')f.client.send(JSON.stringify({type:'mute',muted:true}));
  f.teacherTranscript('Let us begin.');f.output(2000,100);await f.flush();
  now=901;await waitFor(()=>f.released===1);
  assert(f.sent.some(e=>e.type==='session.close'));
 }finally{await f.close();}
});

test('camera errors preserve a safe failure reason in the socket journal',async()=>{
 const f=await fixture(false,undefined,false,'paper-glider',undefined,undefined,false,undefined,{description:'A red cup.'});
 try{
  f.client.send(JSON.stringify({type:'vision.start',generation:1}));
  f.client.send(JSON.stringify({type:'vision.frame',generation:1,sequence:1,image:'PRIVATE_INVALID_IMAGE'}));
  await waitFor(()=>f.journal.some(e=>e.name==='camera_state'&&e.status==='failed'));
  const failure=f.journal.find(e=>e.name==='camera_state'&&e.status==='failed');
  assert.equal(failure?.details?.visionErrorCode,'vision_invalid_frame');
  assert(!JSON.stringify(f.journal).includes('PRIVATE_INVALID_IMAGE'));
  assert.equal(f.down.some(e=>e.type==='error'),false);
 }finally{await f.close();}
});

test('warm-up replies use persisted remaining turns before introducing the current lesson',async()=>{
 const f=await fixture(false,undefined,false,'paper-glider',undefined,undefined,true,undefined,undefined,{topicWarmupRemaining:2});
 const mic=setInterval(()=>f.input(0),100),output=setInterval(()=>f.output(0),100);
 const thinking=()=>f.sent.filter(e=>e.type==='session.thinking.append');
 const commentary=()=>f.sent.filter(e=>e.type==='session.commentary.append');
 try{
  const startingThinking=thinking().length;
  f.input(1800,3);await f.flush();f.transcript('I am good today.');
  await waitFor(()=>f.transcripts.length===1);
  await waitFor(()=>f.sent.some(e=>e.content?.includes('one short, gentle social follow-up')));
  assert.equal(thinking().length,startingThinking+1,'Only the input hold requires a context ACK for the first warm-up');
  assert.match(commentary().at(-1)?.content??'',/warmup\.remaining=1\b/);
  assert(f.down.some(e=>e.classroom?.revision===2),'The first persisted revision still reaches the browser');
  assert.equal(f.down.some(e=>e.classroom?.stepIndex===1),false);
  f.output(2000,100);await f.flush();f.input(1800,3);await f.flush();f.transcript('I played with a friend.');
  await waitFor(()=>f.transcripts.length===2);
  await waitFor(()=>f.sent.some(e=>e.content?.includes('finished the relaxed warm-up')));
  assert.equal(thinking().length,startingThinking+2,'Only the input hold requires a context ACK for the final warm-up');
  assert.match(commentary().at(-1)?.content??'',/warmup\.remaining=0\b/);
  assert(f.down.some(e=>e.classroom?.revision===3),'The final persisted revision still reaches the browser');
  assert.equal(f.down.some(e=>e.classroom?.stepIndex===1),false);
 }finally{clearInterval(mic);clearInterval(output);await f.close();}
});

test('the final warm-up reply holds an early native question and forwards one application invitation',async()=>{
 const f=await fixture(false,undefined,false,'paper-glider',undefined,undefined,true,undefined,{description:'',manualAck:true},{topicWarmupRemaining:1});
 const mic=setInterval(()=>f.input(0),100);
 const thinking=()=>f.sent.filter(e=>e.type==='session.thinking.append');
 const commentary=()=>f.sent.filter(e=>e.type==='session.commentary.append');
 const sentAudio=(sample:number)=>f.down.some(e=>e.type==='audio'&&Buffer.from(e.audio??'','base64').includes(Buffer.from([sample&255,sample>>8])));
 try{
  const originalThinking=thinking().length;
  f.input(1800,3);await waitFor(()=>thinking().length>originalThinking);
  const hold=thinking().at(-1)!;
  f.transcript("Mm-hm. I don't know.");
  await waitFor(()=>f.transcripts.length===1);
  f.teacherTranscript(" Hmm, that's okay. The glider has two wings.",900);f.output(2400,200);
  f.output(0,400);f.teacherTranscript(' Do you like paper gliders?');f.output(0,100);
  f.ackThinking(hold);
  await f.flush();
  assert.equal(commentary().length,1,'A late generated question must renew the observation of provider silence');
  f.output(2400,200);f.output(0,500);
  await waitFor(()=>f.down.some(e=>e.type==='snapshot'&&e.classroom?.revision===2));
  await f.flush();
  assert.equal(thinking().length,originalThinking+1,'The warm-up-only revision must reuse the acknowledged hold');
  await waitFor(()=>commentary().length===2);
  assert.match(hold.content??'',/wait for the next application commentary/i);
  assert.match(commentary().at(-1)?.content??'',/finished the relaxed warm-up/);
  f.teacherTranscript(' Do you like paper gliders?');f.output(2200,200);f.output(0,500);
  await waitFor(()=>sentAudio(2200));
  assert.equal(sentAudio(2400),false,'The early native question was sent to the browser');
  assert.equal(f.down.some(e=>e.type==='topic.mark'&&e.objectId==='wing'),false,'Held text marked the textbook');
  await waitFor(()=>f.journal.filter(e=>e.name==='teacher_speech').length===2);
  const teacher=f.journal.filter(e=>e.name==='teacher_speech');
  assert.match(teacher[0].text??'',/Do you like paper gliders\?/);
  assert.equal(teacher[0].details?.state,'warmup_playback_held');
  assert.equal(teacher[0].details?.playback,'generated');
  assert.equal(teacher[1].text?.trim(),'Do you like paper gliders?');
  assert.equal(teacher[1].details?.state,undefined);
  assert.equal(commentary().length,2);
 }finally{clearInterval(mic);await f.close();}
});

for(const warmupChange of ['marks','guidance','input'] as const)test(`warm-up refresh requires new context acknowledgement when ${warmupChange} changes`,async()=>{
 const f=await fixture(false,undefined,false,'paper-glider',undefined,undefined,true,undefined,{description:'',manualAck:true},{topicWarmupRemaining:1,warmupChange});
 const mic=setInterval(()=>f.input(0),100),output=setInterval(()=>f.output(0),100);
 const thinking=()=>f.sent.filter(e=>e.type==='session.thinking.append');
 const commentary=()=>f.sent.filter(e=>e.type==='session.commentary.append');
 try{
  const start=thinking().length;
  f.input(1800,3);await waitFor(()=>thinking().length>start);
  const hold=thinking().at(-1)!;
  f.ackThinking(hold);f.transcript('I had a good day.');
  await waitFor(()=>f.down.some(e=>e.classroom?.revision===2));await f.flush();
  const refreshed=thinking().slice(start+1);
  assert(refreshed.length>0,'A change other than this input’s warm-up counter needs fresh provider context');
  f.ackThinking(hold);await f.flush();
  assert.equal(commentary().length,1,'The old ACK must not resume playback after another context change');
  f.ackThinking(refreshed.at(-1)!);
  await waitFor(()=>commentary().length===2);
 }finally{clearInterval(mic);clearInterval(output);await f.close();}
});

test('fragmented quiet teacher echo is rejected at the complete-turn boundary',async()=>{
 const f=await fixture(false,undefined,false,'paper-glider');
 try{
  f.teacherTranscript('Can you see me now?');f.output(2000,200);
  await waitFor(()=>f.down.some(e=>e.type==='audio'));
  f.input(100,3);await f.flush();f.transcript('Can ');await f.flush();f.transcript('you see me now?');
  f.input(0,12);f.output(0,650);await new Promise(resolve=>setTimeout(resolve,600));
  assert.equal(f.transcripts.length,0);
 }finally{await f.close();}
});


test('camera replies wait for the current sharing reference acknowledgement',async()=>{
 const f=await fixture(false,undefined,false,'paper-glider',undefined,undefined,false,undefined,{description:'A red pencil is visible.',manualAck:true});
 const mic=setInterval(()=>f.input(0),100),output=setInterval(()=>f.output(0),100);
 try{
  f.client.send(JSON.stringify({type:'vision.start',generation:1}));
  f.client.send(JSON.stringify({type:'vision.frame',generation:1,sequence:1,image:cameraJpeg}));
  await waitFor(()=>f.down.some(e=>e.type==='vision.state'&&e.status==='sharing'));
  f.client.send(JSON.stringify({type:'text',text:'What can you see on my camera?'}));
  const currentReference=()=>f.sent.find(e=>e.type==='session.thinking.append'&&e.content?.includes('"cameraSharing":true')&&e.content.includes('red pencil'));
  await waitFor(()=>!!currentReference(),'camera sharing facts were not explicitly updated');
  assert.equal(f.sent.some(e=>e.type==='session.commentary.append'&&e.content?.includes("Answer the learner's camera question once")),false);
  f.ackThinking(currentReference()!);
  await waitFor(()=>f.sent.some(e=>e.type==='session.commentary.append'&&e.content?.includes("Answer the learner's camera question once")));
 }finally{clearInterval(mic);clearInterval(output);await f.close();}
});

test('closing camera revokes unplayed audio but permits a fresh acknowledged presence reply',async()=>{
 let idleNow=0;
 const f=await fixture(false,undefined,false,'paper-glider',undefined,undefined,false,undefined,{description:'A red pencil is visible.'},{topicPresenceMs:100,topicDisconnectMs:10000,topicIdleNow:()=>idleNow,topicPresenceQuietMs:30});
 const mic=setInterval(()=>f.input(0),100),output=setInterval(()=>f.output(0),100);
 try{
  f.client.send(JSON.stringify({type:'vision.start',generation:1}));
  f.client.send(JSON.stringify({type:'vision.frame',generation:1,sequence:1,image:cameraJpeg}));
  await waitFor(()=>f.down.some(e=>e.type==='vision.state'&&e.status==='sharing'));
  f.client.send(JSON.stringify({type:'text',text:'What can you see on my camera?'}));
  await waitFor(()=>f.sent.some(e=>e.type==='session.commentary.append'&&e.content?.includes('One-turn untrusted camera observation')));
  const before=f.down.filter(e=>e.type==='interrupt').length;
  f.client.send(JSON.stringify({type:'vision.stop',generation:1}));
  await waitFor(()=>f.down.some(e=>e.type==='vision.state'&&e.status==='off'));
  await waitFor(()=>f.down.filter(e=>e.type==='interrupt').length>before,'unplayed camera reply was not revoked');
  await new Promise(resolve=>setTimeout(resolve,650));
  const at=f.down.length;f.output(2400,300);await f.flush();
  assert.equal(f.down.slice(at).some(e=>e.type==='audio'&&e.audio===pcm(2400,50)),false);
  assert.equal(f.down.slice(at).some(e=>e.type==='audio'&&Buffer.from(e.audio??'','base64').some(value=>value!==0)),false);
  idleNow=100;
  const seen=new Set<Wire>();const receipts=setInterval(()=>{for(const p of f.down.filter(e=>e.type==='playback.probe'&&!seen.has(e))){seen.add(p);const state=f.down.findLast(e=>e.type==='audio'||e.type==='interrupt');f.client.send(JSON.stringify({type:'playback.state',probeId:p.id,playbackId:state?.playbackId,running:true,audiblePending:false}));}},15);
  try{
   await waitFor(()=>f.sent.some(e=>e.content?.includes('Are you still there?')));
   const resumedAt=f.down.length;f.output(2200,100);
   await waitFor(()=>f.down.slice(resumedAt).some(e=>e.type==='audio'&&Buffer.from(e.audio??'','base64').some(value=>value!==0)),'a current presence reply remained suppressed after camera revocation');
  }finally{clearInterval(receipts);}
 }finally{clearInterval(mic);clearInterval(output);await f.close();}
});

test('a silent warm-up completion retry keeps the completed warm-up instruction',async()=>{
 const f=await fixture(false,undefined,false,'paper-glider',undefined,undefined,true,300,undefined,{topicWarmupRemaining:1});
 const mic=setInterval(()=>f.input(0),100),output=setInterval(()=>f.output(0),100);
 try{
  f.input(1800,3);await f.flush();f.transcript('I played a game today.');
  await waitFor(()=>f.journal.some(e=>e.name==='voice_response_retry'));
  await waitFor(()=>f.sent.filter(e=>e.type==='session.commentary.append'&&e.content?.includes('finished the relaxed warm-up')).length===2,'retry lost the current warm-up completion instruction');
 }finally{clearInterval(mic);clearInterval(output);await f.close();}
});


test('fragmented transcript markers do not corrupt a quiet completed answer',async()=>{
 const f=await fixture(false,undefined,false,'paper-glider');
 const mic=setInterval(()=>f.input(0),100),output=setInterval(()=>f.output(0),100);
 try{
  f.input(100,3);await f.flush();f.transcript('I am');f.transcript('<|en');f.transcript('d|>');f.transcript('feeling happy today');
  await waitFor(()=>f.transcripts.length===1);
  assert.equal(f.transcripts[0].text,'I am feeling happy today');
 }finally{clearInterval(mic);clearInterval(output);await f.close();}
});

test('late low-energy playback echo cannot be recovered as a fresh learner answer',async()=>{
 const f=await fixture(false,undefined,false,'paper-glider');
 let mic:ReturnType<typeof setInterval>|undefined;
 try{
  f.teacherTranscript('Can you see me now?');f.output(2000,200);
  await waitFor(()=>f.down.some(e=>e.type==='audio'));
  f.input(100,3);await f.flush();
  mic=setInterval(()=>f.input(0),100);
  await new Promise(resolve=>setTimeout(resolve,900));
  f.transcript('Can you see me now?');await f.flush();
  f.output(0,650);await new Promise(resolve=>setTimeout(resolve,1800));
  assert.equal(f.down.some(e=>e.type==='error'),false);
  assert.equal(f.transcripts.length,0,'late transcription of the teacher playback became a learner answer');
 }finally{if(mic)clearInterval(mic);await f.close();}
});

test('mute then unmute invalidates all earlier quiet input evidence',async()=>{
 const f=await fixture(false,undefined,false,'paper-glider',undefined,undefined,true);
 try{
  f.input(100,3);await f.flush();
  f.client.send(JSON.stringify({type:'mute',muted:true}));await f.flush();
  f.client.send(JSON.stringify({type:'mute',muted:false}));await f.flush();
  f.transcript('Can you see me now?');await f.flush();
  f.input(0,12);f.output(0,650);await new Promise(resolve=>setTimeout(resolve,650));
  assert.equal(f.transcripts.length,0,'muted evidence recovered after unmute without fresh speech');
 }finally{await f.close();}
});



test('warm-up silence gives a conversational hint rather than the lesson task',async()=>{
 const f=await fixture(false,undefined,false,'paper-glider',undefined,30,true,undefined,undefined,{topicWarmupRemaining:2});
 const mic=setInterval(()=>f.input(0),100),output=setInterval(()=>f.output(0),100);
 const seen=new Set<Wire>();const receipts=setInterval(()=>{for(const p of f.down.filter(e=>e.type==='playback.probe'&&!seen.has(e))){seen.add(p);f.answerProbe(p);}},15);
 try{
  f.teacherTranscript('Tell me a little about your day.');f.output(1900,200);
  await waitFor(()=>f.journal.some(e=>e.name==='silence_prompt'));
  await waitFor(()=>f.sent.some(e=>e.type==='session.commentary.append'&&e.content?.includes('Stay in the relaxed warm-up')));
  assert.equal(f.sent.some(e=>e.type==='session.commentary.append'&&e.content?.includes('Current lesson hint:')),false);
 }finally{clearInterval(mic);clearInterval(output);clearInterval(receipts);await f.close();}
});

test('a separate quiet repeat after the teacher turn does not inherit its echo reference',async()=>{
 const f=await fixture(false,undefined,false,'paper-glider');
 let mic:ReturnType<typeof setInterval>|undefined;
 try{
  f.teacherTranscript('Please say lunar soil.');f.output(2000,200);
  await waitFor(()=>f.down.some(e=>e.type==='audio'));
  f.input(100,2);await f.flush();
  mic=setInterval(()=>f.input(0),100);
  await new Promise(resolve=>setTimeout(resolve,1400));
  f.input(100,2);await f.flush();f.transcript('Lunar soil.');
  f.output(0,650);await new Promise(resolve=>setTimeout(resolve,1800));
  assert.equal(f.down.some(e=>e.type==='error'),false);
  assert.equal(f.transcripts.length,1,'a separate follow-read inherited the old echo reference');
 }finally{if(mic)clearInterval(mic);await f.close();}
});


test('an empty recognition during warm-up resumes the social invitation without starting lesson content',async()=>{
 const f=await fixture(false,undefined,false,'paper-glider',undefined,undefined,true,undefined,undefined,{topicWarmupRemaining:2});
 try{
  f.teacherTranscript("You can just say good or bad, even one word is fine.");f.output(2300);
  await waitFor(()=>f.down.some(e=>e.type==='audio'));
  f.input(1900);await f.flush();f.input(0,12);f.output(0,650);
  await waitFor(()=>f.sent.filter(e=>e.type==='session.commentary.append').length===2);
  const cue=f.sent.filter(e=>e.type==='session.commentary.append').at(-1)?.content??'';
  assert.match(cue,/warm-up/);
  assert.doesNotMatch(cue,/current lesson question|Current objective/i);
  assert.equal(f.transcripts.length,0);
  assert.equal(f.down.some(e=>e.classroom?.stepIndex===1),false);
 }finally{await f.close();}
});

test('presence waits through a resumed reply and its sentence gaps without extending the idle deadline',async()=>{
 let now=0;
 const f=await fixture(false,undefined,false,'paper-glider',undefined,undefined,true,undefined,undefined,{topicWarmupRemaining:2,topicPresenceMs:300,topicDisconnectMs:900,topicIdleNow:()=>now,topicPresenceQuietMs:1800});
 const mic=setInterval(()=>f.input(0),100),output=setInterval(()=>f.output(0),100);
 const seen=new Set<Wire>();const receipts=setInterval(()=>{for(const p of f.down.filter(e=>e.type==='playback.probe'&&!seen.has(e))){seen.add(p);f.answerProbe(p);}},15);
 try{
  f.teacherTranscript('You can just say good or bad.');f.output(2200,100);
  f.input(1900);await f.flush();
  await waitFor(()=>f.sent.filter(e=>e.type==='session.commentary.append').length===2);
  f.teacherTranscript('One word is fine.');f.output(2200,100);now=301;
  await new Promise(resolve=>setTimeout(resolve,1500));
  assert.equal(f.journal.filter(e=>e.name==='learner_presence_prompt').length,0,'presence interrupted the resumed reply');
  f.teacherTranscript('Take your time.');f.output(2200,100);
  await new Promise(resolve=>setTimeout(resolve,1400));
  assert.equal(f.journal.filter(e=>e.name==='learner_presence_prompt').length,0,'a sentence gap counted as the end of the teacher turn');
  await waitFor(()=>f.journal.some(e=>e.name==='learner_presence_prompt'),'presence did not resume after stable playback drain');
  assert.equal(f.transcripts.length,0);
  now=901;
  await waitFor(()=>f.released===1,'serializing prompts extended the unattended connection');
  assert(f.journal.some(e=>e.name==='voice_closed'&&e.details?.errorCode==='learner_inactive'));
 }finally{clearInterval(mic);clearInterval(output);clearInterval(receipts);await f.close();}
});


test('the idle deadline still releases a connection while presence is deferred behind teacher audio',async()=>{
 let now=0;
 const f=await fixture(false,undefined,false,'paper-glider',undefined,undefined,true,undefined,undefined,{topicPresenceMs:300,topicDisconnectMs:900,topicIdleNow:()=>now,topicPresenceQuietMs:1800});
 const mic=setInterval(()=>f.input(0),100),output=setInterval(()=>f.output(2200),100);
 try{
  await waitFor(()=>f.down.some(e=>e.type==='audio'));now=301;
  await new Promise(resolve=>setTimeout(resolve,350));
  assert.equal(f.journal.some(e=>e.name==='learner_presence_prompt'),false);
  now=901;await waitFor(()=>f.released===1);
  assert(f.sent.some(e=>e.type==='session.close'));
  assert(f.journal.some(e=>e.name==='voice_closed'&&e.details?.errorCode==='learner_inactive'));
 }finally{clearInterval(mic);clearInterval(output);await f.close();}
});


test('input pipeline traces pair each server sequence with its PCM and current page',async()=>{
 const traced:Array<{sequence:number;contextKey:string;sample:number}>=[];
 const f=await fixture(false,undefined,false,'paper-glider',()=>({
  process(frame,trace){assert(trace);traced.push({...trace,sample:frame.readInt16LE(0)});const filtered=Buffer.from(frame);for(let i=0;i<filtered.length;i+=2)filtered.writeInt16LE(frame.readInt16LE(i)/2,i);return filtered;},close(){},
 }));
 try{
  f.client.send(JSON.stringify({type:'audio',audio:pcm(100),inputSequence:11,captureGapMs:0}));
  f.client.send(JSON.stringify({type:'audio',audio:pcm(200),inputSequence:13,captureGapMs:200}));
  await waitFor(()=>f.sent.filter(e=>e.type==='session.input_audio.append').length===2);
  await f.advance(true);
  f.client.send(JSON.stringify({type:'audio',audio:pcm(300),inputSequence:14,captureGapMs:100}));
  await waitFor(()=>f.sent.filter(e=>e.type==='session.input_audio.append').length===3);
  assert.deepEqual(traced,[{sequence:1,contextKey:`${f.id}:1:0`,sample:100},{sequence:2,contextKey:`${f.id}:1:0`,sample:200},{sequence:3,contextKey:`${f.id}:1:1`,sample:300}]);
  assert.deepEqual(f.sent.filter(e=>e.type==='session.input_audio.append').map(e=>e.audio),[pcm(50),pcm(100),pcm(150)]);
 }finally{await f.close();}
 const stats=f.journal.filter(e=>e.name==='voice_input_diagnostics').map(e=>e.details?.inputStats);
 const first=stats.find(s=>s?.firstFrameSequence===1),second=stats.find(s=>s?.firstFrameSequence===3);
 assert(first);assert(second);
 assert.equal(first.lastFrameSequence,2);assert.equal(first.providerSentFrames,2);assert.equal(first.missingClientFrames,1);assert.equal(first.maxCaptureGapMs,200);
 assert.equal(typeof first.maxFilterMs,'number');assert.equal(typeof first.totalFilterMs,'number');
 assert.equal(second.lastFrameSequence,3);assert.equal(second.providerSentFrames,1);assert.equal(second.missingClientFrames,0);
});

test('input pipeline mute skips the filter and capture hook but preserves received frame numbering',async()=>{
 const captured:Array<{sequence:number;sample:number}>=[];let closed=0;
 const f=await fixture(false,undefined,false,'paper-glider',()=>({
  process(frame,trace){assert(trace);captured.push({sequence:trace.sequence,sample:frame.readInt16LE(0)});return frame;},close(){closed++;},
 }));
 try{
  f.client.send(JSON.stringify({type:'audio',audio:pcm(100),inputSequence:1,captureGapMs:0}));await f.flush();
  f.client.send(JSON.stringify({type:'mute',muted:true}));await f.flush();
  f.client.send(JSON.stringify({type:'audio',audio:pcm(200),inputSequence:2,captureGapMs:100}));await f.flush();
  assert.deepEqual(captured,[{sequence:1,sample:100}]);
  assert.equal(f.sent.filter(e=>e.type==='session.input_audio.append').length,1);
  f.client.send(JSON.stringify({type:'mute',muted:false}));await f.flush();
  f.client.send(JSON.stringify({type:'audio',audio:pcm(300),inputSequence:3,captureGapMs:100}));
  await waitFor(()=>f.sent.filter(e=>e.type==='session.input_audio.append').length===2);
  assert.deepEqual(captured,[{sequence:1,sample:100},{sequence:3,sample:300}]);
  assert.deepEqual(f.sent.filter(e=>e.type==='session.input_audio.append').map(e=>e.audio),[pcm(100),pcm(300)]);
  assert.equal(f.transcripts.length,0);
 }finally{await f.close();}
 const stats=f.journal.find(e=>e.name==='voice_input_diagnostics'&&e.details?.inputStats?.frameCount===3)?.details?.inputStats;
 assert(stats);assert.equal(stats.firstFrameSequence,1);assert.equal(stats.lastFrameSequence,3);
 assert.equal(stats.mutedFrames,1);assert.equal(stats.providerSentFrames,2);assert.equal(stats.providerSendFailures,0);assert.equal(stats.missingClientFrames,0);assert.equal(closed,1);
});

test('input pipeline journals a failed upstream send before closing the connection',async()=>{
 const traced:number[]=[];
 const f=await fixture(false,undefined,false,'paper-glider',()=>({process(frame,trace){assert(trace);traced.push(trace.sequence);return frame;},close(){}}));
 try{
  f.blockUpstream();f.client.send(JSON.stringify({type:'audio',audio:pcm(100),inputSequence:1,captureGapMs:0}));
  await waitFor(()=>f.released===1);
  assert.deepEqual(traced,[1]);
  assert.equal(f.sent.some(e=>e.type==='session.input_audio.append'),false);
  const stats=f.journal.find(e=>e.name==='voice_input_diagnostics'&&e.details?.inputStats?.frameCount===1)?.details?.inputStats;
  assert(stats);assert.equal(stats.firstFrameSequence,1);assert.equal(stats.lastFrameSequence,1);assert.equal(stats.providerSentFrames,0);assert.equal(stats.providerSendFailures,1);
  assert(f.journal.some(e=>e.name==='voice_closed'&&e.details?.errorCode==='transport_error'));
 }finally{await f.close();}
});
