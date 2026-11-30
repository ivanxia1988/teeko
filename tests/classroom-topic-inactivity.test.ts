import test from 'node:test';
import assert from 'node:assert/strict';
import {ClassroomTopicInactivity} from '../lib/server/classroom-topic-inactivity';

test('presence prompts never renew the inactivity deadline',()=>{
 let now=0;const idle=new ClassroomTopicInactivity(()=>now);
 now=30000;assert(idle.presenceDue);idle.presenceSent();
 now=59000;assert(!idle.presenceDue);now=60000;assert(idle.presenceDue);idle.presenceSent();
 now=90000;assert(idle.expired);assert(!idle.presenceDue);
});
test('only a completed learner response starts a new budget',()=>{
 let now=0;const idle=new ClassroomTopicInactivity(()=>now);
 now=80000;idle.responded();now=90000;assert(!idle.expired);assert(!idle.presenceDue);
 now=110000;assert(idle.presenceDue);now=170000;assert(idle.expired);
});
test('ongoing actual transcription gets bounded grace but cannot extend indefinitely',()=>{
 let now=0;const idle=new ClassroomTopicInactivity(()=>now);
 now=89900;idle.transcriptProgress();now=90000;assert(!idle.expired);
 now=91401;assert(idle.expired);
 now=104999;idle.transcriptProgress();assert(!idle.expired);
 now=105000;idle.transcriptProgress();assert(idle.expired);
});
