import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,readFile,readdir,realpath,rm,writeFile,type FileHandle} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';

const DAY=86400000,FRAME_BYTES=4800,MAX_BYTES=24000*2*2*20*60,MAX_PENDING=256000;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const owner='teeko-local-audio-comparison-v1';
type Scope={accountId:string;classroomId:string;epoch:number};
type Options={root:string;origin:string;accountId:string;consentUntil:number;now?:()=>number};
export type LocalAudioComparison={frame(before:Buffer,after:Buffer,meta:{sequence:number;contextKey:string}):boolean;close():Promise<void>};

async function privateDirectory(root:string){
 if(!isAbsolute(root)||root.split(/[\\/]/).includes('public'))throw new Error('Invalid private audio directory.');
 await mkdir(root,{recursive:true,mode:0o700});
 const value=await lstat(root);
 if(!value.isDirectory()||value.isSymbolicLink()||(value.mode&0o077)!==0)throw new Error('Private audio directory must be owner-only.');
 if((await realpath(root)).split(/[\\/]/).includes('public'))throw new Error('Invalid private audio directory.');
}

/** Deletes only our UUID capture directories; never follows a supplied directory symlink. */
export async function cleanLocalAudioComparisons(root:string,now=Date.now()){
 await privateDirectory(root);
 for(const entry of await readdir(root,{withFileTypes:true})){
  if(!entry.isDirectory()||!uuid.test(entry.name))continue;
  const directory=join(root,entry.name),path=join(directory,'manifest.json');
  try{
   const info=await lstat(path);if(!info.isFile()||info.isSymbolicLink()||info.size>4096)continue;
   const data=JSON.parse(await readFile(path,'utf8'));
   if(data.owner!==owner||!Number.isSafeInteger(data.createdAt)||!Number.isSafeInteger(data.expiresAt)||data.expiresAt>data.createdAt+DAY||data.expiresAt<data.createdAt)continue;
   if(now>=data.expiresAt)await rm(directory,{recursive:true,force:true});
  }catch{/* An unrelated or incomplete directory is not authority to delete anything. */}
 }
}

/** Explicit local consent only. Audio never enters journals, HTTP responses or the repository. */
export async function createLocalAudioComparison(options:Options,scope:Scope):Promise<LocalAudioComparison|null>{
 const now=options.now??Date.now,createdAt=now();
 if(options.origin!=='http://localhost:8091'||!uuid.test(options.accountId)||scope.accountId!==options.accountId||!uuid.test(scope.classroomId)||!Number.isSafeInteger(scope.epoch)||scope.epoch<1||!Number.isSafeInteger(options.consentUntil)||options.consentUntil<=createdAt||options.consentUntil>createdAt+DAY)return null;
 await privateDirectory(options.root);
 const directory=join(options.root,randomUUID());await mkdir(directory,{mode:0o700});
 const handles:FileHandle[]=[];
 const expiresAt=Math.min(options.consentUntil,createdAt+DAY);
 try{
  await writeFile(join(directory,'manifest.json'),JSON.stringify({owner,classroomId:scope.classroomId,epoch:scope.epoch,createdAt,expiresAt,sampleRate:24000,channels:1,format:'pcm_s16le',source:'browser_pcm_before_and_after_voice_focus'}),{flag:'wx',mode:0o600});
  for(const name of ['before.pcm','after.pcm','frames.jsonl'])handles.push(await open(join(directory,name),constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600));
 }catch(error){await Promise.allSettled(handles.map(file=>file.close()));await rm(directory,{recursive:true,force:true});throw error;}
 let active=true,failed=false,pending=0,total=0,samples=0,chain=Promise.resolve(),closing:Promise<void>|undefined;
 const close=()=>{
  active=false;
  closing??=chain.then(async()=>{await Promise.allSettled(handles.map(file=>file.close()));if(failed)await rm(directory,{recursive:true,force:true});});
  return closing;
 };
 const expiry=setTimeout(()=>{void close().then(()=>rm(directory,{recursive:true,force:true})).catch(()=>{});},Math.max(1,expiresAt-createdAt));expiry.unref();
 return{
  frame(before,after,meta){
   if(!active)return false;
   if(now()>=expiresAt||before.length!==FRAME_BYTES||after.length!==FRAME_BYTES||!Number.isSafeInteger(meta.sequence)||meta.sequence<1||meta.contextKey.length>300||pending+FRAME_BYTES*2>MAX_PENDING||total+FRAME_BYTES*2>MAX_BYTES){void close();return false;}
   const raw=Buffer.from(before),filtered=Buffer.from(after);
   const index=JSON.stringify({sequence:meta.sequence,contextKey:meta.contextKey,receivedAt:now(),sampleOffset:samples,sampleCount:FRAME_BYTES/2})+'\n';
   pending+=FRAME_BYTES*2;total+=FRAME_BYTES*2;samples+=FRAME_BYTES/2;
   chain=chain.then(async()=>{
    if(failed)return;
    // Full writes preserve one-to-one sample alignment even when a filesystem writes partially.
    for(const [file,data] of [[handles[0],raw],[handles[1],filtered],[handles[2],Buffer.from(index)]] as const){let offset=0;while(offset<data.length){const result=await file.write(data,offset,data.length-offset);if(!result.bytesWritten)throw new Error('Private capture write failed.');offset+=result.bytesWritten;}}
   }).catch(()=>{failed=true;active=false;void close().catch(()=>{});}).finally(()=>{pending-=FRAME_BYTES*2;});
   return true;
  },
  close,
 };
}
