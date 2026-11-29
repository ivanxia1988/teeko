import test from 'node:test';
import assert from 'node:assert/strict';
import {TopicSpeechMark,supportsTopicSpeechMark} from '../lib/server/topic-speech-mark';
import {bundledTopicContent} from '../lib/server/topic-content';
import {teacherSnapshot} from './teacher-runtime-fixture';
const voice=(ms:number,sample=1800)=>{const pcm=Buffer.alloc(ms*48);for(let i=0;i<pcm.length;i+=2)pcm.writeInt16LE(sample,i);return pcm;};
async function snapshot(stepIndex=0){const {courses}=await bundledTopicContent();return teacherSnapshot({course:courses.find(c=>c.id==='whale-snot-drones')!,stepIndex,preferences:{provider:'openai',language:'english',style:'gentle',voice:'female',soundEffects:false}});}
test('whale phrase marker needs relevant completed text AND voiced phrase ending; sample offset includes leading silence',async()=>{
 const s=await snapshot(),cues:unknown[]=[],mark=new TopicSpeechMark(s,'stream',cue=>cues.push(cue));
 assert(supportsTopicSpeechMark(s));assert(!supportsTopicSpeechMark(teacherSnapshot()));
 mark.textDelta('A whale breathes out a big spray.');assert.equal(cues.length,0);
 mark.audio(voice(100,0));mark.audio(voice(900));assert.equal(cues.length,0);mark.audio(voice(50,0));assert.equal(cues.length,0);mark.audio(voice(300,0));
 assert.deepEqual(cues,[{type:'topic.mark',contextKey:`${s.id}:1:0`,objectId:'blow',streamId:'stream',sample:32400}]);
 mark.audio(voice(100));mark.audio(voice(350,0));assert.equal(cues.length,1);
});
test('unrelated greeting, missing text, incomplete phrase and long speech cannot manufacture a timed mark',async()=>{
 const s=await snapshot();
 for(const [text,length] of [['Hello there.',500],['',500],['a big spray',500],['a big spray.',8100],['Hi there. Look at the spray.',1000]] as const){
  const cues:unknown[]=[],mark=new TopicSpeechMark(s,'stream',c=>cues.push(c));mark.textDelta(text);mark.audio(voice(length));mark.audio(voice(350,0));assert.deepEqual(cues,[],text);
 }
 const cues:unknown[]=[],mark=new TopicSpeechMark(s,'stream',c=>cues.push(c));mark.textDelta('Hi there.');mark.audio(voice(500));mark.audio(voice(350,0));mark.textDelta('Look at the spray.');mark.audio(voice(800));mark.audio(voice(350,0));assert.equal(cues.length,1);
 const second=await snapshot(1),read:unknown[]=[];const passage=new TopicSpeechMark(second,'second',c=>read.push(c));passage.textDelta('Near the coast of Canada, scientists flew drones.');passage.audio(voice(1000));passage.audio(voice(350,0));assert.equal((read[0] as {objectId:string}).objectId,'news-passage');
});
