import {PcmVoiceAudio,pcmBytesToBase64} from '../../lib/voice-audio';
import {ClassroomVoiceClient} from '../../lib/classroom-voice-client';
import type {AudioContinuityStats} from '../../lib/classroom-audio-diagnostics';
import type {PublishedCourse} from '../../lib/classroom-contract';
const status=document.querySelector('#status')!,output=document.querySelector('#output')!,image=document.querySelector<HTMLImageElement>('#page')!,circle=document.querySelector<HTMLElement>('#circle')!;
const fixture: {id:string;course:PublishedCourse;mode:string;runId:string;capture:boolean}=await fetch('/fixture').then(r=>r.json());
const live=fixture.mode==='gpt_live_real_browser_audio';
document.querySelector('#mode')!.textContent=live?'成人合成语音 · 真实 GPT Live 识别与讲解':'成人合成语音 · 模拟 GPT 与识别 · 真实浏览器播放';
const assets=Object.fromEntries(await Promise.all(['adult','english','next'].map(async name=>[name,await fetch(`/audio/${name}.wav`).then(r=>r.arrayBuffer())])));
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,Math.max(0,ms)));
const observe=(data:Record<string,unknown>)=>{output.textContent+=JSON.stringify(data)+'\n';void fetch('/observe',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({browserAt:Date.now(),...data})});};
const buttons=[...document.querySelectorAll<HTMLButtonElement>('button')];
const busy=(active:boolean)=>buttons.forEach(b=>b.disabled=active);

document.querySelector('#replay')!.addEventListener('click',async()=>{
 busy(true);status.textContent='正在比较同一份成人合成音频';
 try{
 const decode=new AudioContext();await decode.resume();const buffer=await decode.decodeAudioData(assets.adult.slice(0));await decode.close();
 const samples=buffer.getChannelData(0),rate=buffer.sampleRate,frames:string[]=[];
 for(let offset=0;offset<samples.length;offset+=rate/10){const bytes=new Uint8Array(rate/10*2),view=new DataView(bytes.buffer);for(let i=0;i<rate/10;i++)view.setInt16(i*2,Math.round(Math.max(-1,Math.min(1,samples[offset+i]??0))*32767),true);frames.push(pcmBytesToBase64(bytes));}
 const arrival=frames.map((_,i)=>i*100+(i%10===5?136:0));for(let i=1;i<arrival.length;i++)arrival[i]=Math.max(arrival[i],arrival[i-1]+1);
 const results=[];
 for(const leadMs of [15,180]){
  let queue=0,zero=0,firstVoice:number|null=null;const windows:AudioContinuityStats[]=[];let start=0;
  const audio=new PcmVoiceAudio({playbackLeadMs:leadMs,inputSampleRate:24000,frameMs:100,onFrame(){},onLevel(){},onQueue:ms=>queue=ms,onAudiblePlayback:e=>firstVoice??=e.atMs-start,onAudioDiagnostics:s=>windows.push(s),onIssue:message=>{throw Error(message);}});
  await audio.resume();await sleep(150);start=performance.now();
  for(let i=0;i<frames.length;i++){await sleep(start+arrival[i]-performance.now());if(i&&queue<=0)zero++;audio.playChunk(frames[i],rate,'adult','replay');}
  await sleep(queue+100);audio.close();results.push({leadMs,firstVoiceMs:Math.round(firstVoice??-1),bufferZeroAtArrival:zero,maxPlaybackGapMs:Math.max(0,...windows.map(w=>w.maxPlaybackGapMs??0)),gapCount:windows.reduce((n,w)=>n+(w.playbackGapCount??0),0),windows});
 }
 observe({type:'replay',packets:frames.length,results});status.textContent='音频对比完成';
 }catch(error){status.textContent=String(error);observe({type:'error',message:String(error)});}finally{busy(false);}
});

async function recordTeacherRender(context:AudioContext){
 await context.audioWorklet.addModule('/teacher-render.worklet.js');
 const monitor=new AudioWorkletNode(context,'teeko-teacher-render',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1],channelCount:1});
 const createSource=context.createBufferSource.bind(context);
 context.createBufferSource=()=>{
  const source=createSource();
  source.connect(monitor);
  return source;
 };
 const sampleRate=context.sampleRate;
 const frames:ArrayBuffer[]=[];
 let firstFrame:number|null=null,lastFrame=0,droppedFrames=0,sampleCount=0;
 let resolveStop:()=>void=()=>{};
 const stopped=new Promise<void>(resolve=>{resolveStop=resolve;});
 monitor.port.onmessage=event=>{
  const {type,pcm,startFrame}=event.data;
  if(type==='stopped'){resolveStop();return;}
  if(type!=='render'||!(pcm instanceof Int16Array)||!(pcm.buffer instanceof ArrayBuffer)||pcm.byteOffset||pcm.byteLength!==pcm.buffer.byteLength||!Number.isSafeInteger(startFrame)||sampleCount+pcm.length>sampleRate*85)return;
  firstFrame??=startFrame;
  if(frames.length)droppedFrames+=Math.max(0,startFrame-lastFrame);
  lastFrame=startFrame+pcm.length;
  sampleCount+=pcm.length;
  frames.push(pcm.buffer);
 };
 monitor.connect(context.destination);
 return async()=>{
  const timestamp=context.getOutputTimestamp();
  const clockEpochMs=(timestamp.performanceTime??0)>0
   ?performance.timeOrigin+timestamp.performanceTime!-(timestamp.contextTime??0)*1000
   :Date.now()-context.currentTime*1000;
  monitor.port.postMessage('stop');
  await Promise.race([stopped,sleep(1000)]);
  if(!sampleCount)return {sampleRate,firstFrame,frames:0,droppedFrames,clockEpochMs,uploaded:false};
  const header=new ArrayBuffer(44),view=new DataView(header),tags=new TextEncoder();
  new Uint8Array(header).set(tags.encode('RIFF'),0);
  new Uint8Array(header).set(tags.encode('WAVEfmt '),8);
  new Uint8Array(header).set(tags.encode('data'),36);
  view.setUint32(4,36+sampleCount*2,true);view.setUint32(16,16,true);
  view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,sampleRate,true);
  view.setUint32(28,sampleRate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);
  view.setUint32(40,sampleCount*2,true);
  const result=await fetch('/rendered',{method:'POST',headers:{'Content-Type':'audio/wav'},body:new Blob([header,...frames])});
  return {sampleRate,firstFrame,frames:sampleCount,droppedFrames,clockEpochMs,uploaded:result.ok};
 };
}

document.querySelector('#scenario')!.addEventListener('click',async()=>{
 busy(true);output.textContent='';circle.hidden=true;const began=performance.now();const events:Record<string,unknown>[]=[];let pendingFirst='opening',waitingTurn='',snapshotStep=0;
 const note=(type:string,data:Record<string,unknown>={})=>{const e={type,elapsedMs:Math.round(performance.now()-began),...data};events.push(e);observe(e);};
 const inputContext=new AudioContext({sampleRate:24000});void inputContext.resume();const destination=inputContext.createMediaStreamDestination();
 const playbackContext=new AudioContext({latencyHint:'interactive'});
 void playbackContext.resume();
 const monitor=fixture.capture?recordTeacherRender(playbackContext):null;
 // Observe on the same socket but do not intercept or mutate production messages.
 const displayedMarks=new Set<string>();
 let lastMark='',lastVoice=-Infinity,firstOpening=false,englishReplyPlayed=false,pageTwoPlayed=false,unexpectedClose=false,stopping=false;

 const client=new ClassroomVoiceClient({classroomId:fixture.id,provider:'openai',onState:s=>{if(!stopping&&(s==='error'||s==='closed'))unexpectedClose=true;status.textContent=s;note('state',{state:s});},onError:message=>note('error',{message}),onSnapshot:s=>{
  const page=s.course.pages.find(p=>p.id===s.course.steps[s.stepIndex].pageId)!;image.src=page.image;
  if(s.stepIndex!==snapshotStep){snapshotStep=s.stepIndex;pendingFirst='page_two';note('page_changed',{stepIndex:s.stepIndex});}
  const object=page.objects.find(o=>s.teacherObjectIds.includes(o.id));circle.hidden=!object;
  if(object){
   const b=object.box;Object.assign(circle.style,{left:`${b.x*100}%`,top:`${b.y*100}%`,width:`${b.w*100}%`,height:`${b.h*100}%`});
   if(lastMark!==object.id){
    displayedMarks.add(object.id);
    note('mark_displayed',{objectId:object.id,stepIndex:s.stepIndex,renderFrame:Math.round(playbackContext.currentTime*playbackContext.sampleRate)});
   }
  }else if(lastMark||!s.revision)note('marks_cleared',{previousObjectId:lastMark||null,stepIndex:s.stepIndex});
  lastMark=object?.id??'';
 },onLevel:(role,level)=>{
  if(role!=='teacher'||level<.015)return;
  lastVoice=performance.now();
  if(!pendingFirst)return;
  if(pendingFirst==='opening')firstOpening=true;
  if(pendingFirst==='english_interruption')englishReplyPlayed=true;
  if(pendingFirst==='page_two')pageTwoPlayed=true;
  note('browser_first_playback',{turn:pendingFirst,observation:'running_audio_clock_poll_40ms',renderFrame:Math.round(playbackContext.currentTime*playbackContext.sampleRate)});
  pendingFirst='';
 }},{
  media:async()=>{await monitor;return destination.stream;},
  socket:url=>{
   const socket=new WebSocket(url);
   socket.addEventListener('message',message=>{
    if(!fixture.capture||typeof message.data!=='string')return;
    if(message.data.startsWith('{"type":"topic.mark"')){
     const {objectId,streamId,sample,contextKey}=JSON.parse(message.data);
     note('mark_candidate',{objectId,streamId,sample,contextKey});
    }else if(message.data.startsWith('{"type":"error"')){
     const {code}=JSON.parse(message.data);note('server_voice_error',{code});
    }
   });
   return socket;
  },
  audio:options=>{const audio=new PcmVoiceAudio({...options,onAudioDiagnostics:s=>{options.onAudioDiagnostics?.(s);note('audio_window',{stats:s});},onAudiblePlayback:e=>{options.onAudiblePlayback?.(e);note('browser_audible_sample',{measurementId:e.measurementId,playedAtMs:e.atMs});}},{context:()=>playbackContext});const cancel=audio.cancelPlayback.bind(audio);audio.cancelPlayback=()=>{cancel();if(waitingTurn){pendingFirst=waitingTurn;waitingTurn='';note('old_playback_cleared');}};return audio;}});
 try{
  await client.start();
  const english=await inputContext.decodeAudioData(assets.english.slice(0));
  const next=await inputContext.decodeAudioData(assets.next.slice(0));
  const inject=async(name:string,buffer:AudioBuffer,at:number)=>{
   await sleep(began+at-performance.now());
   waitingTurn=name;pendingFirst='';
   const source=inputContext.createBufferSource();
   source.buffer=buffer;source.connect(destination);
   note('synthetic_learner_audio',{turn:name,durationMs:Math.round(buffer.duration*1000),teacherAudioRecent:performance.now()-lastVoice<=100});
   source.start();
  };
  if(live){
   while(!firstOpening&&performance.now()-began<20000&&!/^(error|closed)$/.test(status.textContent??''))await sleep(50);
   if(!firstOpening)throw Error('未听到老师开场。');
  }
  const interruptionAt=live?Math.max(6000,lastVoice-began+2500):6000;
  await inject('english_interruption',english,interruptionAt);
  await inject('next_page',next,Math.max(25000,interruptionAt+12000));
  await sleep(began+(live?70000:60000)-performance.now());
  if(fixture.capture){
   const stopRender=await monitor;
   if(stopRender)note('browser_render',await stopRender());
  }
  stopping=true;
  await client.stop();
  const passed=firstOpening&&englishReplyPlayed&&snapshotStep===1&&pageTwoPlayed&&!unexpectedClose;
  note('scenario_completed',{durationMs:Math.round(performance.now()-began),openingPlayed:firstOpening,englishReplyPlayed,secondPageReached:snapshotStep===1,pageTwoPlayed,displayedMarks:[...displayedMarks],unexpectedClose,passed});
  observe({type:'summary',mode:fixture.mode,runId:fixture.runId,events});
  status.textContent=passed?(live?'两页语音流程已记录':'一分钟模拟复测完成')
   :unexpectedClose?'复测结束，课堂连接异常':snapshotStep!==1?'复测结束，未进入第二页':
    !pageTwoPlayed?'复测结束，第二页没有播出讲解':'复测结束，第一页面的语音流程不完整';
 }catch(error){
  note('error',{message:String(error)});
  if(fixture.capture){
   try{const stopRender=await monitor;if(stopRender)note('browser_render',await stopRender());}catch{/* Browser may already be closed. */}
   observe({type:'summary',mode:fixture.mode,runId:fixture.runId,events});
  }
  client.dispose();status.textContent=String(error);
 }finally{
  await inputContext.close();
  if(playbackContext.state!=='closed')await playbackContext.close();
  busy(false);
 }
});
