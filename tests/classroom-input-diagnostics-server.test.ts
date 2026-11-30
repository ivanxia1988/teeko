import test from 'node:test';
import assert from 'node:assert/strict';
import {ClassroomInputDiagnostics} from '../lib/server/classroom-input-diagnostics';
import {sanitizeClassroomJournalEntry,type ClassroomJournalEntry} from '../lib/classroom-journal';

function fixture(){let at=0,scope:string|null='c:1:0';const events:ClassroomJournalEntry[]=[];const diagnostics=new ClassroomInputDiagnostics({current:()=>scope,now:()=>at,emit:entry=>events.push(sanitizeClassroomJournalEntry(entry))});return{diagnostics,events,advance:(ms:number)=>{at+=ms;},scope:(value:string|null)=>{scope=value;}};}
test('input window aggregates raw and filtered levels without retaining samples or ASR text',()=>{
 const f=fixture();for(let i=0;i<50;i++){f.diagnostics.frame({rawRms:.03,filteredRms:.003,filter:'active',speech:false});f.advance(100);}
 f.diagnostics.transcript('received');f.diagnostics.transcript('recovered');f.diagnostics.transcript('accepted');f.diagnostics.transcript('discarded','stale');f.diagnostics.tick();
 assert.equal(f.events.length,1);const s=f.events[0].details?.inputStats;assert.equal(s?.frameCount,50);assert.equal(s?.rawAudibleFrames,50);assert.equal(s?.filteredAudibleFrames,0);assert.equal(s?.rawMaxDbfs,-30);assert.equal(s?.filteredMaxDbfs,-50);assert.equal(s?.asrRecovered,1);assert.deepEqual(s?.discardReasons,[{reason:'stale',count:1}]);f.diagnostics.close();
});
test('missing audio and input gaps remain visible while an otherwise active connection runs',()=>{
 const f=fixture();f.diagnostics.tick();f.advance(5000);f.diagnostics.tick();assert.equal(f.events[0].details?.inputStats?.frameCount,0);
 f.diagnostics.frame({rawRms:0,filteredRms:0,filter:'baseline',speech:false});f.advance(2000);f.diagnostics.frame({rawRms:0,filteredRms:0,filter:'active',speech:false});f.diagnostics.close();
 const s=f.events[1].details?.inputStats;assert.equal(s?.maxFrameGapMs,2000);assert.equal(s?.filter,'mixed');assert.equal(s?.rawMinDbfs,-120);
});
test('context changes flush scoped windows and closing cannot emit further observations',()=>{
 const f=fixture();f.diagnostics.frame({rawRms:.02,filteredRms:.02,filter:'baseline',speech:true});f.scope('c:1:1');f.diagnostics.tick();assert.equal(f.events[0].details?.contextKey,'c:1:0');f.advance(5000);f.diagnostics.tick();assert.equal(f.events[1].details?.contextKey,'c:1:1');f.diagnostics.close();const size=f.events.length;f.diagnostics.transcript('received');f.advance(6000);f.diagnostics.tick();assert.equal(f.events.length,size);
});
test('bad values and failing diagnostic sinks never break media processing',()=>{
 const d=new ClassroomInputDiagnostics({current:()=>{throw Error('private');},emit:()=>{throw Error('private');}});assert.doesNotThrow(()=>{d.frame({rawRms:NaN,filteredRms:Infinity,filter:'active',speech:true});d.tick();d.close();});
});
