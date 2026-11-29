/** Loopback-only, disposable adult synthetic harness. No real account or database.
 * node --import tsx tests/manual/whale-debug-server.ts
 * Set TEEKO_WHALE_LIVE=1 to use the project’s existing authorized OpenAI environment.
 */
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile,mkdir,appendFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {resolve} from 'node:path';
import WebSocket,{WebSocketServer} from 'ws';
import {attachClassroomSockets,configFromEnvironment,type ClassroomSocketOptions} from '../../lib/server/classroom-sockets';
import {refreshClassroom} from '../../lib/server/classroom-events';
import {bundledTopicContent} from '../../lib/server/topic-content';
import {teacherSnapshot} from '../teacher-runtime-fixture';
import {buildClassroomVoicePrompt,packagedTopicEntryCue} from '../../lib/server/classroom-voice-prompt';
import {readingNavigation} from '../../lib/server/classroom-teaching';
import {buildTeacherGuidance,readTeachingState} from '../../lib/teacher-instructions';

const live=process.env.TEEKO_WHALE_LIVE==='1';
const config=live?configFromEnvironment('openai'):{key:'synthetic-not-a-real-key',model:'gpt-live-1',voice:'gleam',childDataReady:true};
if(live&&(!config.key||!config.childDataReady)){
 console.error('Real mode requires authorized Teeko settings: OPENAI_API_KEY and OPENAI_CHILD_DATA_READY=true.');
 process.exit(2);
}
const capture=live||process.env.TEEKO_WHALE_CAPTURE==='1';
const mode=live?'gpt_live_real_browser_audio':'mock_provider_real_browser_audio';
const port=Number(process.env.PORT??(live?8098:8097));
if(!Number.isSafeInteger(port)||port<1024||port>65535)throw Error('Invalid loopback port.');
const root=resolve('.private/whale-debug'),runId=randomUUID(),cookie=randomUUID().replaceAll('-','');
const runRoot=capture?resolve(root,live?'real':'mock-capture',runId):root;
await mkdir(runRoot,{recursive:true});
if(capture)await writeFile(resolve(runRoot,'../latest-run.json'),JSON.stringify({runId,runRoot,mode}));

const phrases:Record<string,string>={adult:'Hi, I am Teeko. A humpback whale breathes out a big spray. What is flying in it? A drone. Scientists collect a small sample. A sample can have whale DNA.',opening:'Hi, I am Teeko. Look at this whale. A humpback whale breathes out a big spray. What is flying in it?',reply:'Spray means tiny drops of water in the air. A drone is flying in the spray. You can say next page.',reading:'Near the coast of Canada, scientists flew drones into the spray of humpback whales. They got fifty eight samples from twenty six whales. A sample can have whale DNA. DNA can help show which whales are family. Try one sentence with me.',english:'What does spray mean?',next:'下一页'};
const scripts:Record<string,string[]>={};
for(const name of ['opening','reply','reading']){scripts[name]=phrases[name].match(/[^.!?]+[.!?]/g)!.map(x=>x.trim());scripts[name].forEach((text,i)=>{phrases[`${name}-${i}`]=text;});}
const pcm=new Map<string,Buffer>();
for(const [name,text]of Object.entries(phrases)){
 const aiff=resolve(root,`${name}.aiff`),wav=resolve(root,`${name}.wav`);
 try{await readFile(wav);}catch{await promisify(execFile)('/usr/bin/say',['-v',name==='next'?'Tingting':'Samantha','-r','150','-o',aiff,text]);await promisify(execFile)('/usr/bin/afconvert',['-f','WAVE','-d','LEI16@24000','-c','1',aiff,wav]);}
 const bytes=await readFile(wav);let offset=12,data:Buffer|undefined;
 while(offset+8<=bytes.length){const size=bytes.readUInt32LE(offset+4);if(bytes.toString('ascii',offset,offset+4)==='data'){data=bytes.subarray(offset+8,offset+8+size);break;}offset+=8+size+(size%2);}
 if(!data?.length)throw Error(`Synthetic fixture ${name} is empty. Run outside the sandbox so macOS speech services are available.`);
 pcm.set(name,data);
}
const {build}=await import('vite');
await build({configFile:false,publicDir:false,logLevel:'warn',build:{outDir:resolve(runRoot,'browser'),emptyOutDir:true,lib:{entry:resolve('tests/manual/whale-debug-browser.ts'),formats:['es'],fileName:()=> 'debug.js'}}});
const {courses}=await bundledTopicContent(),course=courses.find(c=>c.id==='whale-snot-drones')!;
const id=randomUUID(),origin=`http://127.0.0.1:${port}`;let current=makeSnapshot();
function makeSnapshot(){return teacherSnapshot({id,course,profile:{name:'Adult synthetic participant',ageRange:'adult',level:'starter'},stepIndex:0,preferences:{provider:'openai',language:'english',style:'gentle',voice:'female',soundEffects:false}});}
let started=Date.now(),leaseOpened=false,leaseActive=false;
const events:unknown[]=[];
let logWrites=Promise.resolve();
function log(stage:string,details:Record<string,unknown>={}){
 const at=Date.now(),event={mode,stage,at,elapsedMs:at-started,...details};
 if(events.length>=20000)return;
 events.push(event);
 logWrites=logWrites.then(()=>appendFile(resolve(runRoot,'events.ndjson'),JSON.stringify(event)+'\n')).catch(()=>{});
 if(stage!=='upstream_audio_chunk')console.log(JSON.stringify(event));
}
function authorized(request:{headers:{get(name:string):string|null}}){
 return (request.headers.get('cookie')??'').split(';').some(value=>value.trim()===`teeko_lab=${cookie}`);
}
function wavHeader(bytes:number,rate:number){
 const header=Buffer.alloc(44);header.write('RIFF',0);header.writeUInt32LE(bytes+36,4);
 header.write('WAVEfmt ',8);header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);
 header.writeUInt16LE(1,22);header.writeUInt32LE(rate,24);header.writeUInt32LE(rate*2,28);
 header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(bytes,40);
 return header;
}
const maxCaptureSeconds=85;
const maxUpstreamBytes=24000*2*maxCaptureSeconds;
const upstreamPcm:Buffer[]=[];
let upstreamBytes=0,upstreamTruncated=false;
type PendingTurn={turn:string;step:number};
let pendingTurn:PendingTurn|null=null;
let learnerAudioTurn='',replyRequests=0;
const observedConnect:NonNullable<ClassroomSocketOptions['connect']>=(url,headers)=>{
 const socket=new WebSocket(live?url:`ws://127.0.0.1:${mockPort}`,{headers:live?headers:undefined,maxPayload:512_000,handshakeTimeout:15000,perMessageDeflate:false});
 const send=socket.send.bind(socket);
 socket.send=(...args:unknown[])=>{
  Reflect.apply(send,socket,args);
  const [data]=args;
  if(typeof data!=='string')return;
  // Microphone frames never enter the diagnostic log or the PCM capture.
  if(!data.includes('session.commentary.append')&&!data.includes('session.start'))return;
  const event=JSON.parse(data);
  if(event.type==='session.start'){log('upstream_session_requested',{model:config.model,voice:config.voice});return;}
  if(event.type!=='session.commentary.append')return;
  const turn=current.stepIndex===1?'page_two':replyRequests===0?'opening':learnerAudioTurn||'page_one_followup';
  replyRequests++;
  pendingTurn={turn,step:current.stepIndex};
  log('upstream.reply_requested',{turn,boundaryStep:current.stepIndex});
 };
 socket.on('open',()=>log('upstream_connected'));
 socket.on('close',code=>log('upstream_closed',{code}));
 socket.on('error',error=>{
  const response=/^Unexpected server response: (\d{3})$/.exec(error.message);
  log('upstream_transport_error',response?{status:Number(response[1])}:{transportCode:(error as NodeJS.ErrnoException).code??'unavailable'});
 });
 socket.on('message',(data,binary)=>{
  if(binary)return;
  try{
   const event=JSON.parse(data.toString());
   if(event.type==='session.started'){log('upstream_session_started');return;}
   if(event.type==='error'||event.type==='session.error'){
    const code=event.error?.code??event.code;
    log('upstream_service_error',{code:typeof code==='string'&&/^[a-z_]{1,80}$/.test(code)?code:'unknown'});
    return;
   }
   if(event.type==='session.input_transcript.delta'&&typeof event.delta==='string'){
    log('asr_fragment',{text:event.delta.slice(0,300),turn:learnerAudioTurn,syntheticRecognition:!live});
    return;
   }
   if(event.type==='session.output_transcript.delta'&&typeof event.delta==='string'){
    log('upstream_teacher_transcript',{text:event.delta.slice(0,600),boundaryStep:current.stepIndex,startSample:upstreamBytes/2});
    return;
   }
   if(event.type!=='session.output_audio.delta'||typeof event.delta!=='string')return;
   const bytes=Buffer.from(event.delta,'base64');
   if(!bytes.length||bytes.length%2||bytes.length>192000||bytes.toString('base64')!==event.delta)return;
   let peak=0,voicedSamples=0,firstVoiceOffset=-1;
   for(let i=0;i<bytes.length;i+=2){
    const amplitude=Math.abs(bytes.readInt16LE(i));
    peak=Math.max(peak,amplitude);
    if(amplitude>=492){voicedSamples++;if(firstVoiceOffset<0)firstVoiceOffset=i/2;}
   }
   const startSample=upstreamBytes/2;
   if(upstreamBytes+bytes.length<=maxUpstreamBytes&&!upstreamTruncated){
    upstreamPcm.push(bytes);upstreamBytes+=bytes.length;
    log('upstream_audio_chunk',{startSample,samples:bytes.length/2,voicedSamples,peak,boundaryStep:current.stepIndex});
   }else if(!upstreamTruncated){upstreamTruncated=true;log('upstream_capture_limit');}
   if(voicedSamples&&pendingTurn){
    log('upstream_first_audio',{turn:pendingTurn.turn,boundaryStep:pendingTurn.step,startSample,firstVoiceOffset,observation:'raw_after_commentary_request'});
    pendingTurn=null;
   }
  }catch{/* Raw provider objects and transport payloads never enter output logs. */}
 });
 return socket;
};
let checkpoints:{offset:number;text:string}[]=[],textIndex=0;
let play:Buffer|undefined,playOffset=0,inputTurn=0,inputVoiced=false,inputQuiet=0,heardTurn=false,outputTurn='';
const mock=createServer(),vendor=new WebSocketServer({server:mock});
vendor.on('connection',socket=>{
 inputTurn=0;inputVoiced=false;inputQuiet=0;play=undefined;outputTurn='';
 socket.on('message',raw=>{const e=JSON.parse(raw.toString());
  if(e.type==='session.thinking.append'){socket.send(JSON.stringify({type:'session.thinking.appended',client_event_id:e.event_id}));if(String(e.content).includes('learner is speaking'))play=undefined;}
  if(e.type==='session.commentary.append'){
   const name=current.stepIndex===1?'reading':inputTurn?'reply':'opening';const parts:Buffer[]=[];checkpoints=[];let offset=0;
   scripts[name].forEach((text,i)=>{const part=pcm.get(`${name}-${i}`)!;checkpoints.push({offset,text});parts.push(part,Buffer.alloc(24000));offset+=part.length+24000;});
   play=Buffer.concat(parts);playOffset=0;textIndex=0;outputTurn=name;heardTurn=false;
   if(!capture)log('upstream.reply_requested',{turn:name});
  }
  if(e.type==='session.input_audio.append'){
   const bytes=Buffer.from(e.audio,'base64');let energy=0;for(let i=0;i<bytes.length;i+=2)energy+=(bytes.readInt16LE(i)/32768)**2;
   const voiced=Math.sqrt(energy/(bytes.length/2))>=.015;
   if(voiced){inputVoiced=true;inputQuiet=0;}
   else if(inputVoiced){inputQuiet+=100;if(inputQuiet>=600){inputVoiced=false;inputQuiet=0;inputTurn++;const text=inputTurn===1?phrases.english:phrases.next;socket.send(JSON.stringify({type:'session.input_transcript.delta',delta:text}));if(!capture)log('asr_fragment',{text,syntheticRecognition:true});}}
  }
  if(e.type==='session.close')socket.send(JSON.stringify({type:'session.closed'}));
 });
 socket.send(JSON.stringify({type:'session.started',session:{id:'synthetic-whale'}}));
 const timer=setInterval(()=>{if(socket.readyState!==1)return;const frame=Buffer.alloc(4800);if(play){while(checkpoints[textIndex]&&checkpoints[textIndex].offset<=playOffset){socket.send(JSON.stringify({type:'session.output_transcript.delta',delta:checkpoints[textIndex++].text}));}play.copy(frame,0,playOffset,Math.min(play.length,playOffset+4800));playOffset+=4800;if(!heardTurn){heardTurn=true;if(!capture)log('upstream_first_audio',{turn:outputTurn});}if(playOffset>=play.length)play=undefined;}socket.send(JSON.stringify({type:'session.output_audio.delta',delta:frame.toString('base64')}));},100);
 socket.on('close',()=>clearInterval(timer));
});
let mockPort=0;
if(!live){
 mock.listen(0,'127.0.0.1');await once(mock,'listening');const address=mock.address();
 if(!address||typeof address==='string')throw Error('No mock port.');
 mockPort=address.port;
}
// Record the teacher sources after WebAudio mixing and resampling. This node's
// output is always silent and the synthetic microphone is on a separate graph.
const renderWorklet=String.raw`
class TeacherRender extends AudioWorkletProcessor {
 constructor() {
  super();
  this.maxFrames=sampleRate*85;
  this.frames=0;
  this.batch=new Int16Array(4096);
  this.used=0;
  this.firstFrame=null;
  this.stopped=false;
  this.port.onmessage=event=>{
   if(event.data!=='stop'||this.stopped)return;
   this.flush();
   this.stopped=true;
   this.port.postMessage({type:'stopped',frames:this.frames});
  };
 }
 flush() {
  if(!this.used)return;
  const pcm=this.batch.slice(0,this.used);
  this.port.postMessage({type:'render',pcm,startFrame:this.firstFrame+this.frames-this.used},[pcm.buffer]);
  this.used=0;
 }
 process(inputs,outputs) {
  if(this.stopped)return false;
  this.firstFrame??=currentFrame;
  const channel=inputs[0]?.[0],frames=outputs[0][0].length;
  for(let index=0;index<frames&&this.frames<this.maxFrames;index++){
   const sample=channel?.[index]??0;
   this.batch[this.used++]=Math.max(-32768,Math.min(32767,Math.round(sample*32768)));
   this.frames++;
   if(this.used===this.batch.length)this.flush();
  }
  return true;
 }
}
registerProcessor('teeko-teacher-render',TeacherRender);
`;
const app=createServer(async(req,res)=>{try{
 const url=new URL(req.url??'/',origin);
 if(url.pathname==='/'){res.setHeader('Content-Type','text/html');res.setHeader('Set-Cookie',`teeko_lab=${cookie}; Path=/; HttpOnly; SameSite=Strict`);res.end(await readFile(new URL('./whale-debug.html',import.meta.url)));}
 else if(url.pathname==='/debug.js'){res.setHeader('Content-Type','text/javascript');res.end(await readFile(resolve(runRoot,'browser/debug.js')));}
 else if(url.pathname==='/fixture'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({id,course,mode,runId,capture}));}
 else if(/^\/audio\/(adult|english|next)\.wav$/.test(url.pathname)){res.setHeader('Content-Type','audio/wav');res.end(await readFile(resolve(root,url.pathname.split('/').at(-1)!)));}
 else if(url.pathname==='/teacher-render.worklet.js'&&capture){
  res.setHeader('Content-Type','text/javascript');res.end(renderWorklet);
 }
 else if(url.pathname==='/voice-capture.worklet.js'){res.setHeader('Content-Type','text/javascript');res.end(await readFile(resolve('public/voice-capture.worklet.js')));}
 else if(url.pathname.startsWith('/course-assets/whale-snot-drones/1/')&&/^page-(one|two)\.svg$/.test(url.pathname.split('/').at(-1)!)){res.setHeader('Content-Type','image/svg+xml');res.end(await readFile(resolve('courses/topics/whale-snot-drones/1/assets',url.pathname.split('/').at(-1)!)));}
 else if(url.pathname==='/observe'&&req.method==='POST'&&req.headers.origin===origin&&authorized({headers:new Headers({cookie:req.headers.cookie??''})})){
  let body='';for await(const chunk of req){body+=chunk;if(body.length>96000)throw Error('too large');}
  const e=JSON.parse(body) as Record<string,unknown>;
  if(e.type==='synthetic_learner_audio'&&typeof e.turn==='string'&&['english_interruption','next_page'].includes(e.turn))learnerAudioTurn=e.turn;
  // Keep the wall clock in the browser message distinct from the server receive time.
  log('browser_observation',{...e,browserElapsedMs:e.elapsedMs,elapsedMs:Date.now()-started,mode});
  if(e.type==='summary')await writeFile(resolve(runRoot,'latest-summary.json'),JSON.stringify(e,null,2));
  res.end('ok');
 }
 else if(url.pathname==='/rendered'&&req.method==='POST'&&capture&&leaseOpened&&req.headers.origin===origin&&authorized({headers:new Headers({cookie:req.headers.cookie??''})})){
  const parts:Buffer[]=[];let length=0;
  const maxBytes=96000*2*maxCaptureSeconds+44;
  for await(const chunk of req){parts.push(chunk);length+=chunk.length;if(length>maxBytes)throw Error('Capture exceeds bound.');}
  const capture=Buffer.concat(parts,length);
  const headerOk=capture.length>=44&&capture.toString('ascii',0,4)==='RIFF'&&capture.toString('ascii',8,16)==='WAVEfmt '&&capture.toString('ascii',36,40)==='data';
  if(!headerOk||capture.readUInt32LE(24)<8000||capture.readUInt32LE(24)>96000||length-44>capture.readUInt32LE(24)*2*maxCaptureSeconds||capture.readUInt16LE(20)!==1||capture.readUInt16LE(22)!==1||capture.readUInt16LE(34)!==16||capture.readUInt32LE(40)!==length-44||length%2)throw Error('Invalid rendered PCM.');
  await writeFile(resolve(runRoot,'browser.wav'),capture);res.end('ok');
 }
 else if(url.pathname==='/events'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(events));}
 else{res.statusCode=404;res.end('not found');}
 }catch{res.statusCode=500;res.end('Synthetic debug request failed.');}});
const owner=attachClassroomSockets(app,{
 origin,sessionCookieName:'teeko_lab',config:()=>config,
 connect:capture?observedConnect:()=>new WebSocket(`ws://127.0.0.1:${mockPort}`),
 async open(request,requestedId){
  if(requestedId!==id||!authorized(request))throw Object.assign(Error('Unknown synthetic lease.'),{status:401});
  if(leaseActive||capture&&leaseOpened)throw Object.assign(Error('Synthetic lease used. Restart the harness for another real run.'),{status:409});
  leaseOpened=true;leaseActive=true;current=makeSnapshot();started=Date.now();events.length=0;
  log('session_open',{runId,phraseMarkExperiment:true});
  const prompt=buildClassroomVoicePrompt(current,config.model,null);
  const instructions=live?prompt.instructions:'Synthetic adult test. Explain only the supplied current page.';
  return {
   id,epoch:1,provider:'openai',topicPhraseMarkExperiment:true,snapshot:current,instructions,
   initialCue:prompt.initialCue,...(live?{}:{pageEntryCue:packagedTopicEntryCue}),remainingMs:90000,
   started:async()=>{log('application_provider_ready');},
   heartbeat:async()=>({snapshot:current,instructions:live?buildClassroomVoicePrompt(current,config.model,null).instructions:instructions,teachingGuidance:live?buildTeacherGuidance(current,null,readTeachingState({},current.profile.level)):undefined}),
   transcript:async e=>{
    if(e.role!=='child'||!e.final)return;
    log('application_transcript_final',{text:e.text,contextKey:e.contextKey,turn:learnerAudioTurn});
    const navigation=readingNavigation(e.text);
    log('application_decision',{turn:learnerAudioTurn,decision:navigation?'next_page':'conversation'});
    if(navigation&&current.stepIndex===0){
     current={...current,revision:current.revision+1,stepIndex:1,teacherObjectIds:[]};
     await refreshClassroom(id,'explicit_navigation');
    }
   },
   tool:async()=>({output:{status:'conversation'},snapshot:current}),
   labAudioGate:reason=>log('application_output_held',{reason,boundaryStep:current.stepIndex}),
   journal:async e=>{
    if(e.name==='voice_response_timeout'||e.name==='audio_continuity')log('journal',{name:e.name,details:e.details});
   },
   closed:async()=>{
    leaseActive=false;log('session_closed');
    if(capture&&upstreamBytes){
     await writeFile(resolve(runRoot,'upstream.wav'),Buffer.concat([wavHeader(upstreamBytes,24000),...upstreamPcm],upstreamBytes+44));
    }
    await logWrites;
   },
  };
 },
 heartbeatMs:5000,silencePromptEnabled:false,connectionProbeMs:60000,
});
app.listen(port,'127.0.0.1');await once(app,'listening');console.log(`Whale ${mode} ready: ${origin}`);
async function close(){
 await owner.close();
 for(const socket of vendor.clients)socket.terminate();
 app.close();vendor.close();mock.close();
}
process.once('SIGINT',()=>{void close();});process.once('SIGTERM',()=>{void close();});
