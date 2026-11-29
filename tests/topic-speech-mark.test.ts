import test from 'node:test';
import assert from 'node:assert/strict';
import {TopicSpeechMark,supportsTopicSpeechMark} from '../lib/server/topic-speech-mark';
import {bundledTopicContent,loadTopicContent} from '../lib/server/topic-content';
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

test('real timed teacher fragments need current voiced audio and publish only on a following media block',async()=>{
 const s=await snapshot(),cues:Array<{objectId:string;sample:number}>=[],mark=new TopicSpeechMark(s,'stream',cue=>cues.push(cue));
 mark.textDelta(' A whale breathes out a big',780);
 mark.audio(voice(100));
 mark.textDelta(' spray',1000);
 assert.equal(cues.length,0);
 mark.audio(voice(100));
 assert.equal(cues[0]?.objectId,'blow');
 assert.equal(cues[0]?.sample,4800);
});

test('timed lesson marks cover the passage, vocabulary, discussion, and a spoken drone answer',async()=>{
 for(const [index,text,id] of [[1,'Near the coast of Canada','news-passage'],[2,'Here is our key word: sample','sample'],[3,'Are they family or friends','big-question']] as const){
  const cues:string[]=[],mark=new TopicSpeechMark(await snapshot(index),'stream',cue=>cues.push(cue.objectId));
  mark.audio(voice(100));
  mark.textDelta(text,300);
  mark.audio(voice(100));
  assert.deepEqual(cues,[id]);
 }
 const cues:string[]=[],mark=new TopicSpeechMark(await snapshot(),'stream',cue=>cues.push(cue.objectId));
 mark.audio(voice(100));mark.textDelta('Can you find the drone?',200);mark.audio(voice(100));
 assert.deepEqual(cues,[]);
 mark.learnerText('A drone.');mark.audio(voice(100));mark.textDelta('Yes, a drone',900);mark.audio(voice(100));
 assert.deepEqual(cues,['drone']);
});

test('a new activity drops old provider text and a matched word in silence expires',async()=>{
 const s=await snapshot(2),cues:string[]=[],mark=new TopicSpeechMark(s,'fresh',cue=>cues.push(cue.objectId),1000);
 mark.textDelta('This is a sample.',950);
 mark.audio(voice(200));
 assert.equal(cues.length,0);
 mark.audio(voice(1200,0));
 mark.textDelta('Sample.',1800);
 mark.audio(voice(1100,0));
 mark.audio(voice(200));
 assert.equal(cues.length,0);
 mark.textDelta('Our word is sample.',4200);
 mark.audio(voice(100));
 assert.deepEqual(cues,['sample']);
});

test('a discovered course can mark its existing primary target without registration',async()=>{
 const {courses}=await loadTopicContent('courses/drafts');
 const course=courses.find(item=>item.id==='paper-glider')!;
 const snap=teacherSnapshot({course,stepIndex:0,preferences:{provider:'openai',language:'english',style:'gentle',voice:'female',soundEffects:false}});
 assert(supportsTopicSpeechMark(snap));
 const marks:string[]=[],mark=new TopicSpeechMark(snap,'draft',cue=>marks.push(cue.objectId));
 mark.audio(voice(100));
 mark.textDelta('This glider has broad wings.',1000);
 assert.equal(marks.length,0);
 mark.audio(voice(100));
 assert.deepEqual(marks,['wing']);
});

test('packaged data controls custom phrases and distinguishes teacher speech from learner speech',async()=>{
 const {courses}=await loadTopicContent('courses/drafts');
 const original=courses.find(item=>item.id==='paper-glider')!;
 const course={...original,steps:original.steps.map((step,index)=>index!==0?step:{...step,reading:{...step.reading!,marks:[
  {objectId:'wing',speaker:'teacher' as const,phrases:['lift surface']},
  {objectId:'nose',speaker:'learner' as const,phrases:['pointed tip']},
 ]}})};
 const markers:string[]=[],mark=new TopicSpeechMark(teacherSnapshot({course,stepIndex:0,preferences:{provider:'openai',language:'english',style:'gentle',voice:'female',soundEffects:false}}),'custom',cue=>markers.push(cue.objectId));
 mark.audio(voice(100));
 mark.textDelta('A pointed tip and a wing.',600);
 mark.audio(voice(100));
 assert.equal(markers.length,0);
 mark.textDelta(' Here is the lift',850);
 mark.textDelta(' surface.',1000);
 mark.audio(voice(100));
 assert.deepEqual(markers,['wing']);
 mark.learnerText('I can see a pointed tip.');
 mark.audio(voice(100));
 assert.deepEqual(markers,['wing','nose']);
});
