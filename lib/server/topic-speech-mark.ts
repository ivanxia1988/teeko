import type {ClassroomSnapshot} from '../classroom-contract';
import {classroomSpeechMarkPlan,isReadingStep} from '../classroom-reading';
import type {ReadingMark} from '../types';

const normalizeSpeech=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu,' ').trim();
const hasPhrase=(text:string,phrase:string)=>/\p{Script=Han}/u.test(phrase)?text.includes(phrase)
  :` ${text} `.includes(` ${phrase} `);
const frameSamples=2400, recentSpeechSamples=24_000, fragmentLimit=600;
export type TopicMarkCue={type:'topic.mark';contextKey:string;objectId:string;streamId:string;sample:number};

/** Live's transcript time is approximate and its primary PCM has no per-packet
 * timestamp. Use transcript order to reject stale text, and the next accepted
 * PCM block as the local playback fence for a cue near the spoken phrase. */
export class TopicSpeechMark {
  private text='';
  private samples=0;
  private phraseStart:number|null=null;
  private lastVoice=0;
  private providerEndMs:number;
  private timed=false;
  private readonly pending=new Map<string,number>();
  private readonly emitted=new Set<string>();
  private readonly rules:readonly ReadingMark[];
  private readonly targetCount:number;
  constructor(readonly snapshot:ClassroomSnapshot,readonly streamId:string,private readonly emit:(cue:TopicMarkCue)=>void,providerEndMs=-1){
    this.providerEndMs=providerEndMs;
    this.rules=classroomSpeechMarkPlan(snapshot).map(rule=>({...rule,phrases:rule.phrases.map(normalizeSpeech).filter(Boolean)}));
    this.targetCount=new Set(this.rules.map(rule=>rule.objectId)).size;
  }
  learnerText(text:string){
    this.queueMarks('learner',text);
  }
  private matchingTargets(speaker:ReadingMark['speaker'],text:string){
    const normalized=normalizeSpeech(text);
    return this.rules.filter(rule=>rule.speaker===speaker&&!this.emitted.has(rule.objectId)&&!this.pending.has(rule.objectId)&&
      rule.phrases.some(phrase=>hasPhrase(normalized,phrase))).map(rule=>rule.objectId);
  }
  private queueMarks(speaker:ReadingMark['speaker'],text:string){
    for(const objectId of this.matchingTargets(speaker,text))this.pending.set(objectId,this.samples);
  }
  private send(objectId:string){
    this.emitted.add(objectId);
    this.emit({type:'topic.mark',contextKey:`${this.snapshot.id}:${this.snapshot.connectionEpoch}:${this.snapshot.stepIndex}`,objectId,streamId:this.streamId,sample:this.samples});
  }
  textDelta(text:string,providerEndMs?:number){
    if(this.emitted.size===this.targetCount)return;
    if(providerEndMs!==undefined){
      if(!Number.isSafeInteger(providerEndMs)||providerEndMs<=this.providerEndMs)return;
      this.providerEndMs=providerEndMs;
      this.timed=true;
    }
    this.text=(this.text+text).slice(-fragmentLimit);
    if(this.timed)this.queueMarks('teacher',this.text);
  }
  audio(pcm:Buffer){
    const start=this.samples;this.samples+=pcm.length/2;
    if(this.emitted.size===this.targetCount)return;
    let first=-1,last=-1;
    for(let i=0;i<pcm.length/2;i++)if(Math.abs(pcm.readInt16LE(i*2)/32768)>=.015){if(first<0)first=i;last=i;}
    if(first>=0){this.phraseStart??=start+first;this.lastVoice=start+last+1;}
    if(this.timed||this.pending.size){
      for(const [objectId,matchedAt] of this.pending){
        const pastMatch=this.samples-matchedAt;
        if(pastMatch>recentSpeechSamples){this.pending.delete(objectId);this.text='';}
        else if(pastMatch>=frameSamples&&this.lastVoice>0&&this.lastVoice+recentSpeechSamples>=this.samples){
          this.pending.delete(objectId);this.send(objectId);
        }
      }
      return;
    }
    if(this.phraseStart===null||this.samples-this.lastVoice<8400)return;
    const duration=this.lastVoice-this.phraseStart;
    const sentences=this.text.trim().split(/[.!?。！？]+/u).filter(part=>part.trim().length>0);
    if(sentences.length===1&&duration<=24000*8&&this.text.length<=350&&/[.!?。！？]["'’”]?\s*$/u.test(this.text)){
      for(const objectId of new Set(this.matchingTargets('teacher',this.text)))this.send(objectId);
    }
    this.text='';this.phraseStart=null;
  }
}
export function supportsTopicSpeechMark(snapshot:ClassroomSnapshot){
  return snapshot.preferences.provider==='openai'&&!!snapshot.course.topic&&
    isReadingStep(snapshot.course.steps[snapshot.stepIndex])&&snapshot.status==='active';
}
