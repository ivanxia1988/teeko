import {cleanLocalAudioComparisons,createLocalAudioComparison,type LocalAudioComparison} from './local-audio-comparison';
import type {ClassroomInputFilter,VoiceLease} from './classroom-sockets';
import {isTopicCourse} from '../topic-learning';

type Options={root:string;origin:string;accountId:string;consentUntil:number;owner:(id:string,epoch:number)=>Promise<string|null>};
/** Only the local review launcher installs this adapter; identity comes from the claimed PG lease. */
export async function createLocalVoiceFocusCapture(options:Options){
 if(options.origin!=='http://localhost:8091'||!Number.isSafeInteger(options.consentUntil)||options.consentUntil<=Date.now()||options.consentUntil>Date.now()+86400000)throw new Error('Local audio consent is unavailable.');
 await cleanLocalAudioComparisons(options.root);
 const prepared=new WeakMap<VoiceLease,LocalAudioComparison>(),active=new Set<LocalAudioComparison>();
 let stopped=false;
 const cleaner=setInterval(()=>{void cleanLocalAudioComparisons(options.root).catch(()=>{});},60000);cleaner.unref();
 return{
  async prepare(lease:VoiceLease){
   if(stopped||lease.provider!=='openai'||!isTopicCourse(lease.snapshot.course))return;
   try{
    const accountId=await options.owner(lease.id,lease.epoch);if(stopped||!accountId)return;
    const capture=await createLocalAudioComparison(options,{accountId,classroomId:lease.id,epoch:lease.epoch});if(!capture)return;
    if(stopped){await capture.close();return;}
    prepared.set(lease,capture);active.add(capture);
    const closed=lease.closed;
    lease.closed=async()=>{await capture.close().catch(()=>{});active.delete(capture);await closed();};
    await lease.journal?.({eventKey:`local-input-comparison:${lease.epoch}`,kind:'connection',actor:'application',status:'recorded',name:'voice_input_comparison',details:{state:'local_temporary'}});
   }catch{/* Optional recording failures never prevent a classroom connection. */}
  },
  wrap(lease:VoiceLease,create:()=>ClassroomInputFilter):ClassroomInputFilter{
   const capture=stopped?undefined:prepared.get(lease);let filter:ClassroomInputFilter;
   try{filter=create();}catch(error){void capture?.close().catch(()=>{});throw error;}
   if(!capture)return filter;
   return{
    process(pcm,meta){const output=filter.process(pcm,meta);if(meta)capture.frame(pcm,output,meta);return output;},
    close(){void capture.close().catch(()=>{});active.delete(capture);filter.close();},
   };
  },
  async close(){stopped=true;clearInterval(cleaner);await Promise.allSettled([...active].map(capture=>capture.close()));active.clear();},
 };
}
