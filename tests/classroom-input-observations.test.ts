import test from 'node:test';
import assert from 'node:assert/strict';
import {sanitizeClassroomJournalEntry,type ClassroomJournalEvent} from '../lib/classroom-journal';
import {projectClassroomDiagnostics,exportClassroomDiagnostics} from '../lib/classroom-diagnostics';
import {buildClassroomTimeline} from '../lib/classroom-timeline';

const stats={windowMs:5000,frameCount:50,rawAudibleFrames:8,filteredAudibleFrames:0,detectedSpeechFrames:0,filter:'active',rawMaxDbfs:-28,filteredMaxDbfs:-52,maxFrameGapMs:110,asrReceived:1,asrAccepted:0,asrDiscarded:1,discardReasons:[{reason:'no_recent_audio',count:1}]} as const;
const base={eventKey:'input:1',kind:'connection',actor:'application',name:'voice_input_diagnostics',status:'recorded'};
test('input diagnostics retain only bounded counts, energy and fixed discard reasons',()=>{
 const safe=sanitizeClassroomJournalEntry({...base,details:{inputStats:stats,rawAudio:'private-waveform',image:'private-image'}});
 assert.deepEqual(safe.details,{inputStats:stats});
 for(const inputStats of [{...stats,frameCount:Infinity},{...stats,rawMaxDbfs:12},{...stats,filter:'PRIVATE'},{...stats,discardReasons:[{reason:'PRIVATE',count:1}]},{...stats,audio:'PRIVATE'}])assert.deepEqual(sanitizeClassroomJournalEntry({...base,details:{inputStats}}).details,{});
});
test('input summaries survive projection and safe export and explain missing recognition without claiming noise removal',()=>{
 const row={id:'1',createdAt:'2026-11-30T05:00:00Z',epoch:1,revision:1,stepIndex:0,text:null,correlationId:null,...base,details:{inputStats:stats}} as unknown as ClassroomJournalEvent;
 const projection=projectClassroomDiagnostics([row]);
 assert.deepEqual((exportClassroomDiagnostics(projection).events[0] as Record<string,unknown>).inputStats,stats);
 const [item]=buildClassroomTimeline([row]);
 assert.match(item.title,/输入/);assert.match(item.text??'',/50/);assert.match(item.text??'',/转写.*1/);assert.match(item.note??'',/不能.*判断|不等于/);
});
test('camera diagnostics preserve a fixed failure reason through journal and export without free error text',()=>{
 const safe=sanitizeClassroomJournalEntry({...base,name:'camera_state',kind:'visual',status:'failed',details:{source:'camera',generation:2,state:'error',visionErrorCode:'vision_timeout',message:'PRIVATE_PROVIDER_BODY'}});
 assert.equal(safe.details?.visionErrorCode,'vision_timeout');assert.equal(safe.details?.message,undefined);
 const row={id:'1',createdAt:'2026-11-30T05:00:00Z',epoch:1,revision:1,stepIndex:0,text:null,correlationId:null,...safe} as ClassroomJournalEvent;
 assert.equal((exportClassroomDiagnostics(projectClassroomDiagnostics([row])).events[0] as Record<string,unknown>).visionErrorCode,'vision_timeout');
 assert.match(buildClassroomTimeline([row])[0].note??'',/超时/);
 assert.equal(sanitizeClassroomJournalEntry({...base,details:{visionErrorCode:'PRIVATE_UNKNOWN'}}).details?.visionErrorCode,undefined);
 const projected=projectClassroomDiagnostics([row]);
 (projected.events[0] as unknown as Record<string,unknown>).visionErrorCode='PRIVATE_UNKNOWN';
 assert(!JSON.stringify(exportClassroomDiagnostics(projected)).includes('PRIVATE_UNKNOWN'));
});
