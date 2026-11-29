import type {ClassroomSnapshot} from '../classroom-contract';

/** Narrow two-page experiment. Live has no word/audio alignment. A single
 * completed transcript plus 350ms of PCM quiet supplies an inferred phrase
 * boundary; its sample offset must still be reached by the browser. This is
 * deliberately not word alignment. Whole paragraphs and long/uncertain segments
 * are omitted. Real-provider transcript/audio ordering still needs validation.
 */
export class TopicSpeechMark {
  private text='';
  private samples=0;
  private phraseStart:number|null=null;
  private lastVoice=0;
  private done=false;
  constructor(readonly snapshot:ClassroomSnapshot,readonly streamId:string,private readonly emit:(cue:{type:'topic.mark';contextKey:string;objectId:string;streamId:string;sample:number})=>void){}
  textDelta(text:string){if(!this.done)this.text=(this.text+text).slice(-600);}
  audio(pcm:Buffer){
    const start=this.samples;this.samples+=pcm.length/2;
    if(this.done)return;
    let first=-1,last=-1;
    for(let i=0;i<pcm.length/2;i++)if(Math.abs(pcm.readInt16LE(i*2)/32768)>=.015){if(first<0)first=i;last=i;}
    if(first>=0){this.phraseStart??=start+first;this.lastVoice=start+last+1;}
    if(this.phraseStart===null||this.samples-this.lastVoice<8400)return;
    const duration=this.lastVoice-this.phraseStart,step=this.snapshot.course.steps[this.snapshot.stepIndex];
    const mention=step?.targetId==='blow'?/\b(?:spray|blow)\b|水雾/iu.test(this.text)
      :step?.targetId==='news-passage'?/\b(?:near the coast|scientists flew drones)\b/iu.test(this.text):false;
    const sentences=this.text.trim().split(/[.!?。！？]+/u).filter(part=>part.trim().length>0);
    if(sentences.length===1&&duration<=24000*8&&this.text.length<=350&&/[.!?。！？]["'’”]?\s*$/u.test(this.text)&&mention&&step?.targetId){
      this.done=true;
      this.emit({type:'topic.mark',contextKey:`${this.snapshot.id}:${this.snapshot.connectionEpoch}:${this.snapshot.stepIndex}`,objectId:step.targetId,streamId:this.streamId,sample:this.samples});
    }
    this.text='';this.phraseStart=null;
  }
}
export function supportsTopicSpeechMark(snapshot:ClassroomSnapshot){
  return snapshot.preferences.provider==='openai'&&snapshot.course.id==='whale-snot-drones'&&snapshot.course.version==='1'&&snapshot.status==='active';
}
