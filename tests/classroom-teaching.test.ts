import test from 'node:test';
import assert from 'node:assert/strict';
import { classroomControl, matchesAuthoredRepeatPhrase, requestedLearnerCamera, spokenReadingPageTurn, spokenTaskAttempt, topicTeacherInvitation } from '../lib/server/classroom-teaching.ts';
import { PICNIC_COURSE, PICNIC_COURSE_V1 } from '../lib/server/course-catalog.ts';
import { classroomInstructions } from '../lib/server/classroom-runtime.ts';
import type { ClassroomSnapshot } from '../lib/classroom-contract.ts';
import type {LessonStep} from '../lib/types';
import * as teaching from '../lib/server/classroom-teaching';

const words=['apple','banana','strawberry'];
const naming=PICNIC_COURSE_V1.steps[1];
test('only explicit questions about the learner camera are recognized',()=>{
 for(const text of ['What can you see on my camera?','Can you see me now?','Teeko, what am I holding?','老师你现在能看到我吗？','镜头里能看到什么？','我手里拿着什么？','老师，你看这个！','老师你看一下这个','你看这个是什么？','你看这个呀，是什么颜色呢？','你看这个，请看看我手里拿的东西。','Teeko, look at this!','Could you look at this please?']){
  assert.equal(requestedLearnerCamera(text),true,text);
 }
 for(const text of ['Have you ever seen a shooting star?','What do you see in the picture?','No, I do not want you to see me.','你看得到课本吗？','请别看我','Can you see the orange square on the page?','你看这个课本上的图','不要看这个','She said look at this.','他说你看这个','看看这页课本','你看这个，别看了','Look at this picture on page two']){
  assert.equal(requestedLearnerCamera(text),false,text);
 }
});
test('short conversational lead-ins preserve a direct camera question without accepting quotes or revocation',()=>{
 for(const words of ['Mm. Okay, now can you see me?', 'Yeah, good. Can you see me?', 'Okay, now how do I look?', '嗯，好的，老师，我看起来怎么样？', '老师，嗯，现在能看到我吗？'])
  assert.equal(requestedLearnerCamera(words),true,words);
 for(const words of ['Mm. Okay, now can you see me? Actually, never mind.', 'Yeah, good. She asked “Can you see me?”', 'Okay, now can you see my textbook?', 'I said can you see me', '嗯，好的，老师，我不想让你看我', '嗯，好的，老师，他说“我看起来怎么样”', '好的，老师，看看课本上的图'])
  assert.equal(requestedLearnerCamera(words),false,words);
});

test('a learner asking what they look like requests their own camera',()=>{
 for(const text of [
  'How I look','How do I look?','What do I look like?','What I look like right now?',
  'Teacher, can you tell me what I look like?','Describe my appearance on camera, please.',
  'What does my face look like?','Could you look at me and tell me how I look?',
  '你看我长什么样子','你看我是长什么样子','你能看看我现在的样子吗','你看一下我长什么样子',
  '老师，你能不能看看我长什么样？','我长什么样','我现在长什么样子？','请描述一下我现在的样子。',
  '你看我长得怎么样？','你能看到我长啥样吗？','你看看我是什么样子的？','我今天看起来怎么样？',
 ])assert.equal(requestedLearnerCamera(text),true,text);
 for(const text of [
  'How I look at this problem','I don’t care how I look','Who do I look like?',
  'Can you guess my age?','What does the robot look like?', 'She asked, “What do I look like?”',
  '“How I look”','别看我长什么样子','她问我长什么样','你看课本上的我长什么样子',
  '猜猜我是谁','你觉得我好看吗','我想知道长什么样用英语怎么说','我现在的样子',
 ])assert.equal(requestedLearnerCamera(text),false,text);
});

test('a deictic invitation may be followed by a camera question without creating an open-ended upload trigger',()=>{
 for(const text of [
  '老师，你看这个！请告诉我摄像头画面里有什么。','你看一下这个，说说我的镜头里面能看到什么呀？',
  '你看看这个。现在画面中你看见了什么？','老师你看这个视频画面里有什么东西呢？',
 ])assert.equal(requestedLearnerCamera(text),true,text);
 for(const text of [
  '你看这个课本画面里有什么？','不要看这个，告诉我镜头里面有什么。',
  '她说你看这个，请告诉我摄像头画面里有什么。','你看这个，别告诉我摄像头里面有什么。',
  '老师，你看这个！请告诉我课本的画面里有什么。','这页画面里有什么？',
 ])assert.equal(requestedLearnerCamera(text),false,text);
});
test('topic questions and short invitations survive a later acknowledgment',()=>{
 for(const text of [
  'Nice example. What did the drone do? Thanks for sharing!',
  'Okay. Tell me one more thing. That was clear.',
  'Now try saying a sample. Nice job!',
  'Listen: a sample. Now you try.',
  'Would you like to read it with me. I can help.',
  '你看到了什么？谢谢你。',
  '跟我读 a sample。慢慢来。',
 ])assert.ok(topicTeacherInvitation(text),text);
 for(const text of ['', 'Thanks for sharing! That was clear.', 'I know what you mean. That is a good guess.']){
  assert.equal(topicTeacherInvitation(text),null,text);
 }
});
test('only a complete explicit current-activity request skips or pauses',()=>{
 for(const text of ['skip','Please skip this.','Can we skip this?','换一题','不想重复了'])assert.equal(classroomControl(text),'skip',text);
 for(const text of ['Please stop.','pause','暂停'])assert.equal(classroomControl(text),'pause',text);
 for(const text of ['Next weekend I will visit my grandma.','Tell me another story.','I skipped breakfast.','Can you explain the next word?','I do not want to skip this.'])assert.equal(classroomControl(text),null,text);
});
test('naming accepts concise answers but a fruit mentioned in a story is conversation',()=>{
 for(const text of ['apple','An apple.','It is an apple.','I found an apple.','This is a red apple.'])assert.equal(spokenTaskAttempt(naming,text,words),'correct',text);
 for(const text of ['My dog stole an apple yesterday.','Do you like apples?','Can you see an apple in my camera?','Yesterday we saw an apple tree.','I want to tell you about my dog.','Tell me another story.','My dog eats apples.'])assert.equal(spokenTaskAttempt(naming,text,words),'conversation',text);
 assert.equal(spokenTaskAttempt(naming,'It is a banana.',words),'retry');
 assert.equal(spokenTaskAttempt(naming,'It is not an apple.',words),'retry');
 assert.equal(spokenTaskAttempt(naming,'apple or banana',words),'retry');
 assert.equal(spokenTaskAttempt(naming,'Not an apple. It is a banana.',words),'retry');
});
test('unrelated statements and greetings stay conversation in every speaking activity',()=>{
 for(const step of PICNIC_COURSE.steps.filter(step=>step.kind==='speak')){
  for(const text of ['I like dinosaurs.','I love football.','It is raining today.','I will bring my dog.','Hello!','Thanks.','Good morning.'])assert.equal(spokenTaskAttempt(step,text,words),'conversation',`${step.id}: ${text}`);
 }
});
test('invitations accept common equivalent phrases without crediting stories or unrelated questions',()=>{
 const invite=PICNIC_COURSE.steps.find(step=>step.id==='invite-friend')!;
 for(const text of ["Let’s go on a picnic!",'Would you like to join our picnic?','Do you want to go on a picnic?','Shall we have a picnic?',"Let's have a picnic in the park!",'Would you like to join us for a picnic, please?'])assert.equal(spokenTaskAttempt(invite,text,words),'correct',text);
 for(const text of ['Yesterday we had a picnic.','Do you like picnics?','I watched a movie about a picnic.'])assert.equal(spokenTaskAttempt(invite,text,words),'conversation',text);
 assert.equal(spokenTaskAttempt(invite,"Let’s not have a picnic.",words),'retry');
});
test('new picnic course retains v1 and gives choices and applied expressions before open conversation',()=>{
 assert.equal(PICNIC_COURSE_V1.version,'1');assert.equal(PICNIC_COURSE_V1.steps.length,7);
 assert.equal(PICNIC_COURSE.version,'2');assert(PICNIC_COURSE.steps.length>7);
 const choice=PICNIC_COURSE.steps.find(step=>step.id==='my-choice')!;
 assert.equal(spokenTaskAttempt(choice,'apple',words),'retry');
 for(const text of ['I like apples.','I would take a banana.','My favorite fruit is strawberries.'])assert.equal(spokenTaskAttempt(choice,text,words),'correct',text);
 const invite=PICNIC_COURSE.steps.find(step=>step.id==='invite-friend')!;
 assert.equal(spokenTaskAttempt(invite,"Let's have a picnic!",words),'correct');
 assert.equal(spokenTaskAttempt(invite,'picnic',words),'retry');
 const pack=PICNIC_COURSE.steps.find(step=>step.id==='pack-picnic')!;
 assert.equal(spokenTaskAttempt(pack,'I will bring apples.',words),'correct');
 assert.equal(spokenTaskAttempt(pack,'I like apples.',words),'retry');
 const chat=PICNIC_COURSE.steps.at(-1)!;assert.equal(chat.id,'picnic-chat');assert.equal(chat.kind,'listen');assert.equal(chat.expected,null);
 assert.equal(spokenTaskAttempt(chat,'I like apples.',words),'conversation');
});
test('tutor instruction permits a child-led tangent and does not treat a finished checklist as a hang-up',()=>{
 const snapshot={id:'test',connectionEpoch:1,stepIndex:0,profile:{name:'Child',ageRange:'10–11'},preferences:{language:'bilingual',style:'gentle'},course:PICNIC_COURSE,teacherObjectIds:[],feedback:null,outcomes:[]} as unknown as ClassroomSnapshot;
 const instructions=classroomInstructions(snapshot);
 assert.match(instructions,/follow-up/i);assert.match(instructions,/not.*immediately.*back/i);assert.match(instructions,/do not announce.*ended/i);
 assert(!instructions.includes('move naturally to the new question'));
});
test('reading activities never use picture-word fallback to infer understanding or participation',()=>{
 const step={id:'read-wing',kind:'speak',pageId:'reading',targetId:null,english:'Explain what helps the robot.',chinese:'说说翅膀的作用',hint:'Use a clue from the text.',expected:'wing',reading:{phase:'explain',passage:'A wing can change shape.',goal:'Explain one design clue.',teacherNotes:'Reading aloud is optional.',followUp:'How could that help?'}} as LessonStep;
 for(const text of ['wing','I can see a wing.','The wing can change shape.','Water.','Can it fly?'])assert.equal(spokenTaskAttempt(step,text,['wing','water','air']),'conversation',text);
});
test('only a complete short authored repeat phrase can bypass interpretation',()=>{
 const repeat:LessonStep={id:'repeat-lunar-soil',kind:'speak',pageId:'read',targetId:null,english:'Listen and repeat lunar soil.',chinese:'跟读月壤',hint:'Listen first.',expected:null,reading:{phase:'read',passage:'Lunar soil. In lunar soil. Listen first, then say the words with me.',goal:'Hear and repeat the short phrase lunar soil.',teacherNotes:'Read slowly.',followUp:'Can you say lunar soil?'}};
 for(const text of ['Lunar soil.','  LUNAR  soil! '])assert.equal(matchesAuthoredRepeatPhrase(repeat,text),true,text);
 for(const text of ['soil','In lunar soil','Lunar soil 123','Lunar soil?','Not lunar soil.','Lunar soil. Can you say it again?','Can I skip lunar soil?','Lunar soil, lunar soil.',repeat.reading!.passage])assert.equal(matchesAuthoredRepeatPhrase(repeat,text),false,text);
 assert.equal(matchesAuthoredRepeatPhrase({...repeat,id:'read-the-news'},'Lunar soil.'),false);
 assert.equal(matchesAuthoredRepeatPhrase({...repeat,reading:{...repeat.reading!,phase:'explain'}},'Lunar soil.'),false);
 const long='Scientists grew small plants in soil from the moon.';
 assert.equal(matchesAuthoredRepeatPhrase({...repeat,reading:{...repeat.reading!,passage:long}},long),false);
});
test('explicit reading questions, refusal and help requests are not completion evidence',()=>{
 const check=(teaching as typeof teaching&{isReadingSupportRequest?:(text:string)=>boolean}).isReadingSupportRequest;
 assert.equal(typeof check,'function');assert(check);
 for(const text of ['Can it fly?','Why do the wings bend?','I do not want to read.','I don’t want to repeat.','Please read it for me.','You read it.','Help me.','I need a hint.','I do not know.','I don’t understand.','This is too hard.','Wait.','Give me more time.','我不想读。','你来读。','帮我读一下。','给我提示。'])assert.equal(check(text),true,text);
 for(const text of ['It does not have legs.','It cannot walk.','Can fly and swim.','I do not want sharks, I want whales.','I want to learn how it flies.','A camera.','Fly.','我不想看鲨鱼，我想看鲸鱼。'])assert.equal(check(text),false,text);
});
test('a complete help sentence after an acknowledgment is support, not a mention of hint',()=>{
 for(const text of ['I am still here. Please give me a hint','I am still here! I need a hint.','Yes, I am here; help me please.','我还在。请给我一个提示。']){
  assert.equal(teaching.isReadingSupportRequest(text),true,text);
 }
 for(const text of ['The picture gives me a hint about potatoes.','A hint is a clue.','The character said, "Please give me a hint."','I read the sentence. “Please give me a hint.”','He wrote: \'Please give me a hint.\'','The words are “I need a hint.”']){
  assert.equal(teaching.isReadingSupportRequest(text),false,text);
 }
});
test('explicit reading support survives a same-word prefix restart in speech',()=>{
 for(const text of [' I am still here. Please gi- give me a hint','Please he- help me.','Please GI- give me a hi- hint.','I ne- need more time.']){
  assert.equal(teaching.isReadingSupportRequest(text),true,text);
 }
});
test('prefix restarts do not turn quotes, negations or ordinary hint answers into support',()=>{
 for(const text of ['I read the sentence. “Please gi- give me a hint.”','The character said, "Please gi- give me a hint."','Please do not gi- give me a hint.','I do not need a hi- hint.','The picture gi- gives me a hint about potatoes.','A hi- hint is a clue.','Please gift- give me a hint.','Please no- give me a hint.']){
  assert.equal(teaching.isReadingSupportRequest(text),false,text);
 }
});
test('reading navigation distinguishes an explicit next from skip without matching a story',()=>{
 const navigation=(teaching as typeof teaching&{readingNavigation?:(text:string)=>'next'|'skip'|null}).readingNavigation;
 assert.equal(typeof navigation,'function');assert(navigation);
 for(const text of ['Next.','Next paragraph, please.','Can we go to the next page?','Continue reading.','下一段','继续读','请读下一页吧'])assert.equal(navigation(text),'next',text);
 for(const text of ['Skip.','Please skip this.','换一题','不想重复了'])assert.equal(navigation(text),'skip',text);
 for(const text of ['Next year I want to build a robot.','The next robot will swim.','I do not want the next page.','Can it fly?','Can you read this?','Pause.'])assert.equal(navigation(text),null,text);
 assert.equal(classroomControl('Next.'),'skip');assert.equal(classroomControl('下一段'),null);
});
test('only an explicit request for the next page turns the physical reading page',()=>{
 for(const text of ['Next page.','Could we go to the next page, please?','下一页。','请读下一页好吗？'])assert.equal(spokenReadingPageTurn(text),true,text);
 for(const text of ['Next.','Next paragraph, please.','下一段','继续读','I do not want the next page.','The next page was useful.'])assert.equal(spokenReadingPageTurn(text),false,text);
});
