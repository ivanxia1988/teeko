import {CLASSROOM_VISION_MAX_BASE64,CLASSROOM_VISION_MAX_WIDTH,CLASSROOM_VISION_MAX_HEIGHT,CLASSROOM_VISION_OPENAI_INTERVAL_MS,REQUESTED_CAMERA_TIMING,ClassroomVisionError,classroomVisionErrorCode,type ClassroomVisionErrorCode,type ClassroomVisionObserver,type ClassroomVisionObservation,type ClassroomVisionState} from '../classroom-vision';

/** Header inspection only; the provider decodes bounded JPEG, never arbitrary URLs or files. */
export function decodeClassroomVisionJpeg(image:unknown):{width:number;height:number}|null{
 if(typeof image!=='string'||!image||image.length>CLASSROOM_VISION_MAX_BASE64||image.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(image))return null;
 const bytes=Buffer.from(image,'base64');
 if(bytes.toString('base64')!==image||bytes.length<12||bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217)return null;
 let offset=2;
 while(offset+4<=bytes.length){
  if(bytes[offset++]!==255)return null;
  while(bytes[offset]===255)offset++;
  const marker=bytes[offset++];if(marker===217||marker===218)return null;
  if(marker===1||marker>=208&&marker<=215)continue;
  const length=bytes.readUInt16BE(offset);if(length<2||offset+length>bytes.length)return null;
  if([192,193,194].includes(marker)){
   if(length<8)return null;
   const height=bytes.readUInt16BE(offset+3),width=bytes.readUInt16BE(offset+5);
   return width>0&&height>0&&width<=CLASSROOM_VISION_MAX_WIDTH&&height<=CLASSROOM_VISION_MAX_HEIGHT?{width,height}:null;
  }
  offset+=length;
 }
 return null;
}

type Dependencies={
 provider:'qwen'|'openai'|'grok';source?:'camera'|'board';now?:()=>number;
 context:()=>{key:string;objective:string};authorize:()=>Promise<boolean>;
 canSendQwen:()=>boolean;sendQwen:(image:string)=>boolean;
 status:(state:ClassroomVisionState)=>void;sharingChanged:(sharing:boolean)=>void;
 observed:(observation:ClassroomVisionObservation,first:boolean,receipt:ClassroomVisionReceipt)=>void;
 onDemandCamera?:boolean;discarded?:(code:ClassroomVisionErrorCode)=>void;invalidated?:()=>void;observe?:ClassroomVisionObserver;
};
const integer=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>0&&Number(value)<=2_000_000_000;
const keys=(value:Record<string,unknown>,allowed:string[])=>Object.keys(value).length===allowed.length&&Object.keys(value).every(key=>allowed.includes(key));
const OBSERVATION_TTL=8000;
const recoverableFrameErrors:ReadonlySet<ClassroomVisionErrorCode>=new Set([
 'vision_timeout','vision_transport','vision_rate_limited','vision_provider_unavailable',
]);
export type ClassroomVisionReceipt={generation:number;receivedAtMs:number;expiresAtMs:number};

/** One authenticated connection owns image routing; no image or observation is persisted. */
export class ClassroomVisionSession{
 private active=false;private closed=false;private generation=0;private sequence=0;
 private lastFrameAt=-Infinity;private lastSentAt=-Infinity;private nextObservationAt=-Infinity;private firstObservation=true;
 private waitingForFreshFrame=false;private revision=0;
 private request:AbortController|null=null;private expiry:ReturnType<typeof setTimeout>|null=null;
 private frameRetry:ReturnType<typeof setTimeout>|null=null;
 private readonly now:()=>number;
 constructor(private readonly deps:Dependencies){this.now=deps.now??Date.now;}
 get activeGeneration(){return this.generation;}
 get captureDelay(){return Math.max(0,this.nextObservationAt-this.now(),950+Math.max(this.lastFrameAt,this.lastSentAt)-this.now());}
 get sharing(){return this.active&&!this.closed;}
 private publish(status:ClassroomVisionState['status'],message?:string,errorCode?:ClassroomVisionErrorCode){if(!this.closed)this.deps.status({status,generation:this.generation,...(message?{message}:{}),...(errorCode?{errorCode}:{})});}
 private clear(){this.revision++;this.request?.abort();this.request=null;if(this.expiry)clearTimeout(this.expiry);this.expiry=null;if(this.frameRetry)clearTimeout(this.frameRetry);this.frameRetry=null;}
 private off(status:ClassroomVisionState['status']='off',message?:string,errorCode?:ClassroomVisionErrorCode){this.active=false;this.clear();this.deps.invalidated?.();this.deps.sharingChanged(false);this.publish(status,message,errorCode);}
 private failure(code:ClassroomVisionErrorCode='vision_provider_unavailable'){this.off('error','画面暂时无法分享，语音仍可继续。请重试。',code);}
 async handle(raw:Record<string,unknown>){
  if(this.closed)return;
  if(raw.type==='vision.start'){
   if(!keys(raw,['type','generation'])||!integer(raw.generation)||raw.generation<=this.generation)return;
   this.clear();this.deps.invalidated?.();this.generation=raw.generation;this.sequence=0;this.firstObservation=true;this.waitingForFreshFrame=false;
   if(this.deps.provider==='grok'||this.deps.provider==='openai'&&!this.deps.observe){this.off('unavailable','视觉服务暂不可用，仍可语音上课。','vision_unavailable');return;}
   this.active=true;this.deps.sharingChanged(true);this.publish('starting');return;
  }
  if(raw.type==='vision.stop'){
   if(keys(raw,['type','generation'])&&raw.generation===this.generation)this.off();return;
  }
  if(raw.type!=='vision.frame'||!this.active||raw.generation!==this.generation)return;
  if(!keys(raw,['type','generation','sequence','image'])||!integer(raw.sequence)||!decodeClassroomVisionJpeg(raw.image)){this.failure('vision_invalid_frame');return;}
  if(raw.sequence<=this.sequence)return;
  this.sequence=raw.sequence;
  if(this.frameRetry)clearTimeout(this.frameRetry);this.frameRetry=null;
  const receivedAt=this.now(),ttl=this.deps.onDemandCamera?REQUESTED_CAMERA_TIMING.evidenceMs:OBSERVATION_TTL;
  const generation=this.generation,revision=this.revision,context=this.deps.context();
  const current=()=>this.active&&!this.closed&&revision===this.revision&&generation===this.generation&&raw.sequence===this.sequence&&context.key===this.deps.context().key&&this.now()-receivedAt<ttl;
  // Keep only the newest bounded textbook frame while respecting pacing across generations.
  const retry=(delay:number)=>{if(this.deps.source==='board'){this.frameRetry=setTimeout(()=>{this.frameRetry=null;void processFrame();},delay);this.frameRetry.unref?.();}};
  const processFrame=async()=>{
  if(!current())return;
  const delay=950-(this.now()-Math.max(this.lastFrameAt,this.lastSentAt));if(delay>0){retry(delay);return;}
  this.lastFrameAt=this.now();
  let authorized=false;try{authorized=await this.deps.authorize();}catch{if(current())this.failure('vision_authorization');return;}
  if(!current())return;
  if(!authorized){this.off('off',undefined,'vision_authorization');return;}
  const sentAt=this.now();if(sentAt-this.lastSentAt<950){retry(950-(sentAt-this.lastSentAt));return;}
  const image=raw.image as string;
  if(this.deps.provider==='qwen'){
   if(!this.deps.canSendQwen())return;
   if(!this.deps.sendQwen(image)){this.failure('vision_transport');return;}
   this.lastSentAt=sentAt;this.publish('sharing');return;
  }
  if(this.request||sentAt<this.nextObservationAt)return;
  this.lastSentAt=sentAt;this.nextObservationAt=sentAt+CLASSROOM_VISION_OPENAI_INTERVAL_MS;
  const controller=new AbortController();this.request=controller;
  const canReconnect=async()=>{
   if(controller.signal.aborted||!current())return false;
   try{return await this.deps.authorize()&&!controller.signal.aborted&&current();}catch{return false;}
  };
  void this.deps.observe!({image,contextKey:context.key,objective:context.objective,...(this.deps.onDemandCamera?{onDemandCamera:true,canReconnect}:{}),...(this.deps.source?{source:this.deps.source}:{})},controller.signal).then(async observation=>{
   if(controller.signal.aborted||this.closed||!this.active||generation!==this.generation||context.key!==this.deps.context().key||this.now()-receivedAt>=ttl)return;
   let authorized=false;
   try{authorized=await this.deps.authorize();}catch{
    if(!controller.signal.aborted&&!this.closed&&this.active&&generation===this.generation&&context.key===this.deps.context().key&&this.now()-receivedAt<ttl)this.failure('vision_authorization');
    return;
   }
   if(controller.signal.aborted||this.closed||!this.active||generation!==this.generation||context.key!==this.deps.context().key||this.now()-receivedAt>=ttl)return;
   if(!authorized){this.off('off',undefined,'vision_authorization');return;}
   if(typeof observation.visible!=='boolean'||typeof observation.description!=='string'||!observation.description.trim()||observation.description.length>300)throw new ClassroomVisionError('vision_result_invalid');
   const first=this.firstObservation;this.firstObservation=false;this.waitingForFreshFrame=false;
   const expiresAtMs=Math.min(receivedAt+ttl,this.now()+OBSERVATION_TTL);
   this.deps.observed(observation,first,{generation,receivedAtMs:receivedAt,expiresAtMs});this.publish('sharing');
   if(this.expiry)clearTimeout(this.expiry);
   this.expiry=setTimeout(()=>{this.expiry=null;if(!this.closed&&this.active&&generation===this.generation){this.deps.invalidated?.();this.publish('starting');}},Math.max(0,expiresAtMs-this.now()));this.expiry.unref?.();
  }).catch(error=>{
   if(controller.signal.aborted||this.closed||!this.active||generation!==this.generation||context.key!==this.deps.context().key)return;
   const code=classroomVisionErrorCode(error);
   if(this.deps.discarded){this.deps.discarded(code);return;}
   if(this.deps.source!=='board'&&(code==='vision_result_rejected'||code==='vision_result_invalid')){
    // Discard only the observation. Capture and the normal sampling interval stay active.
    if(this.expiry){clearTimeout(this.expiry);this.expiry=null;this.deps.invalidated?.();}
    if(this.waitingForFreshFrame){this.waitingForFreshFrame=false;this.publish('starting');}
    return;
   }
   // Permit one new sampled camera frame after an established share loses an
   // observation. An expired or rejected description is never delivered or replayed.
   if(this.deps.source!=='board'&&!this.firstObservation&&!this.waitingForFreshFrame&&
      error instanceof ClassroomVisionError&&recoverableFrameErrors.has(code)){
    this.waitingForFreshFrame=true;
    this.nextObservationAt=this.now()+CLASSROOM_VISION_OPENAI_INTERVAL_MS;
    if(this.expiry)clearTimeout(this.expiry);this.expiry=null;
    this.deps.invalidated?.();this.publish('starting',undefined,code);return;
   }
   this.failure(code);
  }).finally(()=>{if(this.request===controller)this.request=null;});
  };
  await processFrame();
 }
 imageRejected(){if(this.active&&!this.closed)this.failure('vision_request_rejected');}
 contextChanged(){if(!this.active||this.closed)return;this.clear();this.deps.invalidated?.();this.publish('starting');}
 close(){this.clear();this.active=false;this.closed=true;}
}
