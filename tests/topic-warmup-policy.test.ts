import test from 'node:test';
import assert from 'node:assert/strict';
import {buildTeacherInstructions,buildTeacherGuidance,readTeachingState} from '../lib/teacher-instructions';
import * as policy from '../lib/teacher-instructions';
import {buildClassroomVoicePrompt} from '../lib/server/classroom-voice-prompt';
import {teacherSnapshot} from './teacher-runtime-fixture';
import {TOPIC_ROBOT_COURSE} from '../lib/server/topic-courses';

function snapshot(){return teacherSnapshot({course:TOPIC_ROBOT_COURSE,stepIndex:0,preferences:{provider:'openai',language:'english',style:'gentle',voice:'female',soundEffects:false}});}

test('topic warmup state survives reload and stops after two learner replies or explicit navigation',()=>{
 const s=snapshot();
 assert.equal(readTeachingState({topicWarmupReplies:1},'starter').topicWarmupReplies,1);
 const {topicWarmupRemaining}=policy;
 assert.equal(topicWarmupRemaining(s,readTeachingState({},'starter')),2);
 assert.equal(topicWarmupRemaining(s,readTeachingState({topicWarmupReplies:1},'starter')),1);
 assert.equal(topicWarmupRemaining(s,readTeachingState({topicWarmupReplies:2},'starter')),0);
 assert.equal(topicWarmupRemaining({...s,stepIndex:1},readTeachingState({},'starter')),0);
 assert.equal(topicWarmupRemaining(teacherSnapshot({stepIndex:0}),readTeachingState({},'starter')),0);
});

test('all topic instructions contain common warmup and bounded presence rules outside lesson notes',()=>{
 const s=snapshot(),state=readTeachingState({},'starter');
 const prompt=buildTeacherInstructions(s,null,state);
 assert.match(prompt,/two relaxed conversational exchanges/i);
 assert.match(prompt,/application.*disconnect/i);
 assert.match(prompt,/silence.*not.*consent.*advance/i);
 const guidance=JSON.parse(buildTeacherGuidance(s,null,state));
 assert.equal(guidance.warmup.remaining,2);
 assert.match(buildClassroomVoicePrompt(s,'gpt-live-1',null,state).initialCue,/warm.?up/i);
 assert.doesNotMatch(buildClassroomVoicePrompt(s,'gpt-live-1',null,state).initialCue,/highlight|circle/i);
});

test('whale greets first, follows the child, then introduces the picture',()=>{
 const base=snapshot(),s={...base,course:{...base.course,topic:{category:'science' as const,difficulty:'starter' as const},id:'whale-snot-drones',version:'4'}},state=readTeachingState({},'starter');
 const p=buildClassroomVoicePrompt(s,'gpt-live-1',null,state);
 assert.equal(policy.topicWarmupRemaining(s,state),2);assert.match(p.initialCue,/say hello.*stop and listen/i);assert.doesNotMatch(p.initialCue,/What’s in the spray/);
 assert.match(buildClassroomVoicePrompt(s,'gpt-live-1',null,{...state,topicWarmupReplies:1}).initialCue,/without another greeting/);
 assert.match(buildClassroomVoicePrompt(s,'gpt-live-1',null,{...state,topicWarmupReplies:2}).initialCue,/What’s in the spray/);
 assert.equal(policy.topicWarmupRemaining({...s,course:{...s.course,version:'3'}},state),2);
});
