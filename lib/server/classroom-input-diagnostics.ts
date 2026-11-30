import {randomUUID} from 'node:crypto';
import {CLASSROOM_INPUT_DIAGNOSTIC_WINDOW_MS,type ClassroomInputStats,type ClassroomInputDiscardReason} from '../classroom-input-diagnostics';
import type {ClassroomJournalEntry} from '../classroom-journal';

type Window={scope:string;at:number;last:number|null;stats:ClassroomInputStats};
const bound=(value:number,max=60000)=>Math.min(max,Math.max(0,Math.round(value)));
const dbfs=(rms:number)=>Math.max(-120,Math.min(0,Math.round(20*Math.log10(Math.max(rms,0.000001)))));

/** Aggregate input transport facts only; no PCM, recognized words or device identifiers are retained. */
export class ClassroomInputDiagnostics{
 private window:Window|null=null;
 private closed=false;
 private clientSequence:number|null=null;
 private readonly now:()=>number;
 constructor(private readonly options:{current:()=>string|null;emit:(entry:ClassroomJournalEntry)=>unknown;now?:()=>number}){this.now=options.now??(()=>performance.now());}
 private create(scope:string,last:number|null=null):Window{return{scope,at:this.now(),last,stats:{windowMs:0,frameCount:0,rawAudibleFrames:0,filteredAudibleFrames:0,detectedSpeechFrames:0,filter:'baseline',maxFrameGapMs:0,asrReceived:0,asrRecovered:0,asrAccepted:0,asrDiscarded:0,discardReasons:[]}};}
 private current(){
  if(this.closed)return null;
  let scope:string|null;try{scope=this.options.current();}catch{return null;}
  if(!scope)return null;
  if(this.window?.scope!==scope){if(this.window)this.flush(this.window);this.window=this.create(scope);}
  return this.window;
 }
 private flush(window:Window){
  const stats={...window.stats,windowMs:bound(this.now()-window.at),maxFrameGapMs:Math.max(window.stats.maxFrameGapMs,bound(this.now()-(window.last??window.at)))};
  try{this.options.emit({eventKey:`input-diagnostics:${randomUUID()}`,kind:'connection',actor:'application',status:'recorded',name:'voice_input_diagnostics',details:{contextKey:window.scope,clock:'server',source:'application',inputStats:stats}});}catch{/* A diagnostic sink must never interrupt voice. */}
 }
 frame(value:{rawRms:number;filteredRms:number;filter:'active'|'baseline';speech:boolean;sequence?:number;clientSequence?:unknown;captureGapMs?:unknown;filterMs?:number;muted?:boolean}){
  if(!Number.isFinite(value.rawRms)||!Number.isFinite(value.filteredRms)||value.rawRms<0||value.rawRms>1||value.filteredRms<0||value.filteredRms>1)return;
  const w=this.current();if(!w)return;const s=w.stats,now=this.now();
  if(w.last!==null)s.maxFrameGapMs=Math.max(s.maxFrameGapMs,bound(now-w.last));w.last=now;
  s.filter=s.frameCount&&s.filter!==value.filter?'mixed':value.filter;s.frameCount++;
  if(Number.isSafeInteger(value.sequence)&&value.sequence!>=1&&value.sequence!<=10000000){s.firstFrameSequence??=value.sequence;s.lastFrameSequence=value.sequence;}
  if(Number.isSafeInteger(value.clientSequence)&&Number(value.clientSequence)>=1&&Number(value.clientSequence)<=10000000){
   const sequence=Number(value.clientSequence);
   if(this.clientSequence!==null&&sequence>this.clientSequence)s.missingClientFrames=Math.min(12000,(s.missingClientFrames??0)+sequence-this.clientSequence-1);
   this.clientSequence=Math.max(this.clientSequence??0,sequence);
  }
  if(typeof value.captureGapMs==='number'&&Number.isFinite(value.captureGapMs)&&value.captureGapMs>=0)s.maxCaptureGapMs=Math.max(s.maxCaptureGapMs??0,bound(value.captureGapMs));
  if(Number.isFinite(value.filterMs)&&value.filterMs!>=0){s.maxFilterMs=Math.max(s.maxFilterMs??0,bound(value.filterMs!));s.totalFilterMs=bound((s.totalFilterMs??0)+value.filterMs!);}
  s.rawLowEnergyFrames=(s.rawLowEnergyFrames??0)+(value.rawRms>=.0005?1:0);s.filteredLowEnergyFrames=(s.filteredLowEnergyFrames??0)+(value.filteredRms>=.0005?1:0);
  s.providerSentFrames??=0;s.providerSendFailures??=0;s.mutedFrames=(s.mutedFrames??0)+(value.muted?1:0);
  if(value.rawRms>=.015)s.rawAudibleFrames++;if(value.filteredRms>=.015)s.filteredAudibleFrames++;if(value.speech)s.detectedSpeechFrames++;
  const raw=dbfs(value.rawRms),filtered=dbfs(value.filteredRms);
  s.rawMinDbfs=Math.min(s.rawMinDbfs??raw,raw);s.rawMaxDbfs=Math.max(s.rawMaxDbfs??raw,raw);
  s.filteredMinDbfs=Math.min(s.filteredMinDbfs??filtered,filtered);s.filteredMaxDbfs=Math.max(s.filteredMaxDbfs??filtered,filtered);
  if(s.frameCount>=12000){this.flush(w);this.window=this.create(w.scope,w.last);}
 }
 forwarded(sent:boolean){const w=this.current();if(!w)return;const key=sent?'providerSentFrames':'providerSendFailures';w.stats[key]=Math.min(12000,(w.stats[key]??0)+1);}
 transcript(stage:'received'|'recovered'|'accepted'|'discarded',reason:ClassroomInputDiscardReason='unverified'){
  const w=this.current();if(!w)return;const s=w.stats;
  if(stage==='received')s.asrReceived=Math.min(12000,s.asrReceived+1);
  if(stage==='recovered')s.asrRecovered=Math.min(12000,(s.asrRecovered??0)+1);
  if(stage==='accepted')s.asrAccepted=Math.min(12000,s.asrAccepted+1);
  if(stage==='discarded'){
   s.asrDiscarded=Math.min(12000,s.asrDiscarded+1);
   const prior=s.discardReasons.find(item=>item.reason===reason);if(prior)prior.count=Math.min(12000,prior.count+1);else s.discardReasons.push({reason,count:1});
  }
 }
 tick(){const w=this.current();if(w&&this.now()-w.at>=CLASSROOM_INPUT_DIAGNOSTIC_WINDOW_MS){this.flush(w);this.window=this.create(w.scope,w.last);}}
 close(){if(this.closed)return;if(this.window&&(this.window.stats.frameCount||this.window.stats.asrReceived||this.window.stats.asrAccepted||this.window.stats.asrDiscarded))this.flush(this.window);this.window=null;this.closed=true;}
}
