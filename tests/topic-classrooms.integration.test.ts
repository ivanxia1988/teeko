import test,{type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {Pool} from 'pg';
import {ClassroomService,DEFAULT_CLASSROOM_PREFERENCES} from '../lib/server/classroom-service';
import {publishTrialCourses,ROBOT_READING_COURSE} from '../lib/server/course-catalog';
import {loadTopicContent} from '../lib/server/topic-content';
import {TOPIC_ROBOT_COURSE} from '../lib/server/topic-courses';
import {TOPIC_CATALOG,topicHistoryResponseSchema} from '../lib/topic-learning';
import {teacherConfig} from './teacher-runtime-fixture';

const database=process.env.TEST_DATABASE_URL;
if(database){const url=new URL(database);if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||!/test/.test(url.pathname))throw new Error('A loopback disposable test database is required.');}
async function addLearner(pool:Pool){
 const id=randomUUID();
 await pool.query("INSERT INTO teeko_accounts(id,email,password_hash,consent_version,consented_at,created_at) VALUES($1,$2,'synthetic','v1',now(),now())",[id,`${id}@example.test`]);
 await pool.query("INSERT INTO teeko_profiles(account_id,name,age_range,level,updated_at) VALUES($1,'Test learner','10–11','unsure',now())",[id]);
 return id;
}
async function fixture(t:TestContext,seedCourses:(pool:Pool)=>Promise<void>=publishTrialCourses){
 const admin=new Pool({connectionString:database}),schema=`topic_classroom_test_${randomUUID().replaceAll('-','')}`;
 await admin.query(`CREATE SCHEMA ${schema}`);
 const pool=new Pool({connectionString:database,options:`-c search_path=${schema},public`});
 t.after(async()=>{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();});
 for(const file of ['0001_accounts.sql','0010_child_avatar.sql','0002_classrooms.sql','0003_teacher_agents.sql','0006_classroom_journal.sql','0007_classroom_notes.sql'])await pool.query(await readFile(new URL(`../db/migrations/${file}`,import.meta.url),'utf8'));
 await seedCourses(pool);
 const owner=await addLearner(pool),other=await addLearner(pool);
 let clock=new Date('2026-11-21T00:00:00Z');
 const service=new ClassroomService(pool,{now:()=>new Date(clock)});
 return{pool,owner,other,service,advance:()=>{clock=new Date(clock.getTime()+1000);}};
}

test('a departing topic tab ends after socket release, cannot end a newer connection, and keeps its letter', {skip:!database}, async t=>{
 const {service,owner,other}=await fixture(t),classroom=await service.create(owner,'topic-robot');
 const first=await service.claim(owner,classroom.id);
 const departure=(expectedConnectionEpoch:number,expectedRevision:number)=>({type:'end' as const,expectedConnectionEpoch,expectedRevision,eventId:randomUUID()});
 await service.release(owner,classroom.id,first.epoch,first.ownerToken);
 const next=await service.claim(owner,classroom.id);
 await assert.rejects(service.action(owner,classroom.id,departure(first.epoch,first.snapshot.revision)),{code:'STALE'});
 await assert.rejects(service.action(other,classroom.id,departure(next.epoch,next.snapshot.revision)),{code:'NOT_FOUND'});
 await service.release(owner,classroom.id,next.epoch,next.ownerToken);
 const action=departure(next.epoch,next.snapshot.revision);
 const ended=await service.action(owner,classroom.id,action);
 assert.equal(ended.status,'ended');assert.equal(ended.endReason,'manual');assert.equal((await service.action(owner,classroom.id,action)).revision,ended.revision);
 const history=await service.topicHistory(owner);assert.equal(history.activeClassroom,null);assert.equal(history.records[0]?.id,classroom.id);
 assert.equal((await service.topicLetterEvidence(owner,classroom.id)).classroomId,classroom.id);
 const old=await service.create(owner,'picnic');
 await assert.rejects(service.action(owner,old.id,departure(old.connectionEpoch,old.revision)),{code:'STALE'});
 assert.equal((await service.get(owner,old.id)).status,'preflight');
});

test('topic letters use bounded recorded learner evidence only for an ended owned session',{skip:!database},async t=>{
 const {service,owner,other,advance}=await fixture(t);
 const classroom=await service.create(owner,'topic-robot');
 await assert.rejects(service.topicLetterEvidence(owner,classroom.id),{code:'NOT_READY'});
 await assert.rejects(service.topicLetterEvidence(other,classroom.id),{code:'NOT_FOUND'});
 const lease=await service.claim(owner,classroom.id),stepId=classroom.course.steps[0].id;
 const replies=['The picture is funny.','I have a toy robot.','Its tail looks long.','I would make it glide.','I want to draw one.'];
 const extras=['Yeah.','Next page.','Can you see me?','What did we learn?','My email is learner@example.test.','api_key: not-a-real-secret'];
 for(const [index,text] of ['I like robots.','Could you explain that?',...replies,'Is it flexible?',...extras].entries()){
  advance();
  await service.transcript(owner,classroom.id,lease.epoch,lease.ownerToken,{role:'child',text,final:true,itemId:'learner-'+index,contextKey:classroom.id+':'+lease.epoch+':0'});
 }
 await service.transcript(owner,classroom.id,lease.epoch,lease.ownerToken,{role:'teacher',text:'Your new exercise is visible.',final:true,itemId:'teacher',contextKey:classroom.id+':'+lease.epoch+':0'});
 const snapshot=await service.get(owner,classroom.id);
 await service.action(owner,classroom.id,{eventId:randomUUID(),expectedRevision:snapshot.revision,type:'end'});
 const evidence=await service.topicLetterEvidence(owner,classroom.id);
 assert.deepEqual(evidence,{classroomId:classroom.id,courseVersion:'topic-robot:3',turns:[
  {stepId,term:null,kind:'support'},
  ...[null,null,'glide',null].map(term=>({stepId,term,kind:'reply'})),
  {stepId,term:'flexible',kind:'question'},
 ]});
 await assert.rejects(service.topicLetterEvidence(other,classroom.id),{code:'NOT_FOUND'});
 const legacy=await service.create(owner,'picnic');
 await service.action(owner,legacy.id,{eventId:randomUUID(),expectedRevision:legacy.revision,type:'end'});
 await assert.rejects(service.topicLetterEvidence(owner,legacy.id),{code:'NOT_FOUND'});
});

test('publishing both robot revisions preserves existing classrooms and opens the current revision for new learners',{skip:!database},async t=>{
 const current=[ROBOT_READING_COURSE,TOPIC_ROBOT_COURSE];
 const previous=current.map(course=>({...course,version:course.id==='topic-robot'?'2':'1',steps:course.steps.map((step,i)=>i===0?{...step,english:'This is the earlier opening.'}:step)}));
 const {pool,service,owner,other}=await fixture(t,async pool=>{
  for(const course of previous){
   const manifest=JSON.stringify(course),checksum=createHash('sha256').update(manifest).digest('hex');
   await pool.query('INSERT INTO teeko_courses(id,version,manifest,checksum) VALUES($1,$2,$3,$4)',[course.id,course.version,manifest,checksum]);
  }
 });
 const oldClassrooms=await Promise.all(previous.map((course,i)=>service.create([owner,other][i],course.id)));
 await publishTrialCourses(pool);
 await publishTrialCourses(pool);
 for(const [i,course] of current.entries()){
  const old=await service.get([owner,other][i],oldClassrooms[i].id);
  assert.deepEqual(old.course,previous[i]);
  const fresh=await service.create(await addLearner(pool),course.id);
  assert.equal(fresh.course.version,course.version);
  assert.deepEqual(fresh.course,course);
  await assert.rejects(publishTrialCourses(pool,[{...course,description:'Conflicting release using the same version.'}]),/immutable/);
  const {rows}=await pool.query('SELECT manifest FROM teeko_courses WHERE id=$1 ORDER BY version',[course.id]);
  assert.deepEqual(rows.map(row=>row.manifest),[previous[i],course]);
 }
});

test('topic warmup holds the first completed exchange and counts each valid input once',{skip:!database},async t=>{
 const {service,pool,owner}=await fixture(t);
 const created=await service.create(owner,'topic-robot',{...DEFAULT_CLASSROOM_PREFERENCES,provider:'openai'});
 const lease=await service.claim(owner,created.id),contextKey=`${created.id}:${lease.epoch}:0`;
 const event={role:'child' as const,text:'I am happy today.',final:true,itemId:'warmup-one',contextKey,source:'speech' as const};
 await service.receiveTranscript(owner,created.id,lease.epoch,lease.ownerToken,event);
 await service.receiveTranscript(owner,created.id,lease.epoch,lease.ownerToken,event);
 assert.equal((await service.get(owner,created.id)).stepIndex,0);
 assert.equal((await service.teacherRuntime(owner,created.id)).state.topicWarmupReplies,1);
 const socialCheck=await service.tool(owner,created.id,lease.epoch,lease.ownerToken,'submit_spoken_answer',{contextKey,answer:event.text,evidenceItemId:event.itemId});
 assert.equal(socialCheck.output.status,'conversation');
 assert.deepEqual((await service.get(owner,created.id)).outcomes,[]);
 for(const [itemId,text] of [['camera-question','Can you see me now?'],['review-question','What did we learn?']]){
  await service.transcript(owner,created.id,lease.epoch,lease.ownerToken,{...event,itemId,text});
 }
 assert.equal((await service.teacherRuntime(owner,created.id)).state.topicWarmupReplies,1);
 await service.transcript(owner,created.id,lease.epoch,lease.ownerToken,{...event,itemId:'warmup-two',text:'I like building robots.'});
 assert.equal((await service.teacherRuntime(owner,created.id)).state.topicWarmupReplies,2);
 const second=await service.tool(owner,created.id,lease.epoch,lease.ownerToken,'submit_spoken_answer',{contextKey,answer:'I like building robots.',evidenceItemId:'warmup-two'});
 assert.equal(second.output.status,'conversation');
 assert.equal((await service.get(owner,created.id)).stepIndex,0);
 await service.release(owner,created.id,lease.epoch,lease.ownerToken);
 const paused=await service.get(owner,created.id);
 await service.action(owner,created.id,{eventId:randomUUID(),expectedRevision:paused.revision,type:'resume'});
 const next=await service.claim(owner,created.id);
 assert.equal((await service.teacherRuntime(owner,created.id)).state.topicWarmupReplies,2);
 await service.transcript(owner,created.id,lease.epoch,lease.ownerToken,{...event,itemId:'old-epoch'});
 assert.equal((await service.teacherRuntime(owner,created.id)).state.topicWarmupReplies,2);
 assert.equal((await pool.query("SELECT count(*)::int AS count FROM teeko_classroom_transcripts WHERE classroom_id=$1 AND item_id='old-epoch'",[created.id])).rows[0].count,0);
 assert(next.epoch>lease.epoch);
});

for(const [description,help] of [['complete','I am still here. Please give me a hint'],['prefix restart',' I am still here. Please gi- give me a hint']]){
test(`a topic help request (${description}) is saved and stays out of delayed answer assessment and retry state`,{skip:!database},async t=>{
 const {pool,owner}=await fixture(t);let assessed=0,beforeAssessment=0;
 const service=new ClassroomService(pool,{assess:async()=>{assessed++;return{decision:'retry',confidence:'high',reason:'Synthetic answer check.',suggestedResponse:'Try again.',nextAction:'model'};}});
 const classroom=await service.create(owner,'topic-robot',{...DEFAULT_CLASSROOM_PREFERENCES,provider:'openai'});
 await pool.query('UPDATE teeko_classrooms SET teacher_config=$2,teaching_state=$3 WHERE id=$1',[classroom.id,JSON.stringify(teacherConfig),JSON.stringify({level:'starter',evidence:[],hints:{},digressionTurns:0,topicWarmupReplies:2})]);
 const lease=await service.claim(owner,classroom.id),contextKey=`${classroom.id}:${lease.epoch}:0`;
 const before=await service.get(owner,classroom.id);
 await service.receiveTranscript(owner,classroom.id,lease.epoch,lease.ownerToken,{role:'child',final:true,text:help,itemId:'compound-help',contextKey},undefined,{beforeAssessment:async()=>{beforeAssessment++;return true;},current:()=>true});
 assert.equal(beforeAssessment,0,'support must not wait for teacher playback before being sent for grading');
 assert.equal(assessed,0);
 const journals=(await pool.query('SELECT kind,name,status FROM teeko_classroom_journal WHERE classroom_id=$1 AND correlation_id=$2',[classroom.id,'compound-help'])).rows;
 assert(journals.some(row=>row.kind==='utterance'&&row.status==='recorded'));
 assert.equal(journals.some(row=>row.name==='submit_spoken_answer'||row.name==='assessment_phase'),false);
 assert.equal((await pool.query('SELECT text FROM teeko_classroom_transcripts WHERE classroom_id=$1 AND item_id=$2',[classroom.id,'compound-help'])).rows[0]?.text,help);
 for(const name of ['submit_spoken_answer','delegate']){
  const result=await service.tool(owner,classroom.id,lease.epoch,lease.ownerToken,name,{contextKey,answer:help,evidenceItemId:'compound-help'},undefined,{actor:'teacher',callId:`help-${name}`});
  assert.equal(result.output.status,'conversation',name);
  assert.equal(result.snapshot.revision,before.revision);
  assert.equal(result.snapshot.stepIndex,before.stepIndex);
  assert.deepEqual(result.snapshot.outcomes,[]);
  assert.equal(result.snapshot.feedback,null);
 }
 assert.equal(assessed,0);
 const runtime=await service.teacherRuntime(owner,classroom.id);
 assert.deepEqual(runtime.state.hints,{});assert.equal(runtime.state.last,undefined);
 assert.equal((await pool.query('SELECT count(*)::int AS count FROM teeko_teaching_decisions WHERE classroom_id=$1',[classroom.id])).rows[0].count,0);
 await service.receiveTranscript(owner,classroom.id,lease.epoch,lease.ownerToken,{role:'child',final:true,text:'The picture gives me a hint about the robot.',itemId:'ordinary-answer',contextKey},undefined,{beforeAssessment:async()=>{beforeAssessment++;return true;},current:()=>true});
 assert.equal(beforeAssessment,1,'mentioning hint in an answer is not a help request');assert.equal(assessed,1);
});
}

async function repeatFixture(t:TestContext){
 const {pool,owner}=await fixture(t);let assessed=0;
 const repeat={...TOPIC_ROBOT_COURSE.steps[2],id:'repeat-lunar-soil',reading:{...TOPIC_ROBOT_COURSE.steps[2].reading!,passage:'Lunar soil. In lunar soil. Listen first, then say the words with me.',goal:'Hear and repeat the short phrase lunar soil, without rushing the full sentence.'}};
 const course={...TOPIC_ROBOT_COURSE,id:'moon-soil-potatoes',topic:{category:'science' as const,difficulty:'starter' as const},steps:[TOPIC_ROBOT_COURSE.steps[0],repeat,TOPIC_ROBOT_COURSE.steps[2]]};
 await publishTrialCourses(pool,[course]);
 const service=new ClassroomService(pool,{assess:async()=>{assessed++;return{decision:'retry',confidence:'high',reason:'Synthetic answer check.',suggestedResponse:'Try again.',nextAction:'model'};}});
 const classroom=await service.create(owner,course.id,{...DEFAULT_CLASSROOM_PREFERENCES,provider:'openai'});
 await pool.query('UPDATE teeko_classrooms SET teacher_config=$2 WHERE id=$1',[classroom.id,JSON.stringify(teacherConfig)]);
 const lease=await service.claim(owner,classroom.id);
 const start=await service.action(owner,classroom.id,{eventId:randomUUID(),expectedRevision:lease.snapshot.revision,type:'next'});
 const event={role:'child' as const,final:true,text:'Lunar soil.',itemId:'repeat-1',contextKey:`${classroom.id}:${lease.epoch}:1`,source:'speech' as const};
 const drainedTurn={beforeAssessment:async()=>true,current:()=>true};
 const submit=(input:typeof event,gate=drainedTurn)=>service.receiveTranscript(owner,classroom.id,lease.epoch,lease.ownerToken,input,undefined,gate);
 return{pool,owner,repeat,service,classroom,lease,start,event,submit,assessed:()=>assessed};
}

test('a finalized authored repeat advances once after playback drains without semantic assessment',{skip:!database},async t=>{
 const {pool,owner,repeat,service,classroom,start,event,submit,assessed}=await repeatFixture(t);
 await submit({...event,final:false,itemId:'partial'});
 assert.equal((await service.get(owner,classroom.id)).stepIndex,start.stepIndex);
 let enterGate!:()=>void,drain!:(drained:boolean)=>void;
 const entered=new Promise<void>(resolve=>{enterGate=resolve;});
 const playback=new Promise<boolean>(resolve=>{drain=resolve;});
 const pending=submit(event,{beforeAssessment:()=>{enterGate();return playback;},current:()=>true});
 try{
  await entered;
  assert.equal((await service.get(owner,classroom.id)).stepIndex,start.stepIndex);
  assert.equal(assessed(),0);
  assert.equal((await pool.query('SELECT text FROM teeko_classroom_transcripts WHERE classroom_id=$1 AND item_id=$2',[classroom.id,event.itemId])).rows[0]?.text,event.text);
 }finally{drain(true);await pending;}
 assert.equal(assessed(),0,'an exact finalized repeat must not wait for the reasoning model');
 await submit(event);
 const after=await service.get(owner,classroom.id);
 assert.equal(after.stepIndex,start.stepIndex+1);
 assert.deepEqual(after.outcomes,[...start.outcomes,{stepId:repeat.id,status:'unassessed'}]);
 assert.equal(after.feedback,null);
 const teaching=(await service.teacherRuntime(owner,classroom.id)).state;
 assert.deepEqual(teaching.evidence,[]);assert.deepEqual(teaching.hints,{});assert.equal(teaching.last,undefined);
 assert.equal((await pool.query('SELECT count(*)::int AS count FROM teeko_teaching_decisions WHERE classroom_id=$1',[classroom.id])).rows[0].count,0);
});

test('an authored repeat needs a valid playback receipt and the newest recorded input',{skip:!database},async t=>{
 const {pool,owner,service,classroom,lease,start,event,submit,assessed}=await repeatFixture(t);
 await submit({...event,itemId:'no-receipt'},{beforeAssessment:async()=>false,current:()=>true});
 assert.equal((await service.get(owner,classroom.id)).stepIndex,start.stepIndex);
 await submit({...event,itemId:'superseded'},{
  beforeAssessment:async()=>{
   await service.transcript(owner,classroom.id,lease.epoch,lease.ownerToken,{...event,itemId:'newer-input',text:'Can you tell me what this means?'});
   return true;
  },
  current:()=>true,
 });
 const after=await service.get(owner,classroom.id);
 assert.equal(after.stepIndex,start.stepIndex);
 assert.deepEqual(after.outcomes,start.outcomes);
 assert.equal(assessed(),0);
 const evidence=(await pool.query("SELECT item_id,consumed FROM teeko_classroom_transcripts WHERE classroom_id=$1 ORDER BY item_id",[classroom.id])).rows;
 assert.deepEqual(evidence.map(row=>[row.item_id,row.consumed]),[['newer-input',false],['no-receipt',false],['superseded',false]]);
});

test('published topic courses are isolated and each new session starts from its first activity',{skip:!database},async t=>{
 const {service,pool,owner,other}=await fixture(t);
 assert.deepEqual((await service.topics()).map(topic=>topic.id),['topic-robot','topic-picnic']);
 assert.deepEqual((await service.courses(owner)).courses.map(course=>course.id),['picnic','robot-reading']);
 const first=await service.create(owner,'topic-robot'),lease=await service.claim(owner,first.id);
 const advanced=await service.action(owner,first.id,{eventId:randomUUID(),expectedRevision:lease.snapshot.revision,type:'next'});assert.equal(advanced.stepIndex,1);
 await assert.rejects(service.action(owner,first.id,{eventId:randomUUID(),expectedRevision:advanced.revision,type:'select',objectIds:['wings']}),{code:'ACTION_UNAVAILABLE'});
 await service.action(owner,first.id,{eventId:randomUUID(),expectedRevision:advanced.revision,type:'end'});
 const next=await service.create(owner,'topic-robot');assert.notEqual(next.id,first.id);assert.equal(next.stepIndex,0);assert.deepEqual(next.outcomes,[]);
 await assert.rejects(service.get(other,first.id),{code:'NOT_FOUND'});
 await service.action(owner,next.id,{eventId:randomUUID(),expectedRevision:next.revision,type:'end'});
 const legacy=await service.create(owner,'picnic'),legacyLease=await service.claim(owner,legacy.id);
 const moved=await service.action(owner,legacy.id,{eventId:randomUUID(),expectedRevision:legacyLease.snapshot.revision,type:'skip'});
 await service.action(owner,legacy.id,{eventId:randomUUID(),expectedRevision:moved.revision,type:'end'});
 assert.equal((await service.create(owner,'picnic')).stepIndex,1);
 await pool.query("DELETE FROM teeko_courses WHERE id='topic-picnic'");assert.deepEqual((await service.topics()).map(topic=>topic.id),['topic-robot']);
});

test('a packaged topic is discoverable, opens its bundled version, and saves topic history',{skip:!database},async t=>{
 const {pool,owner}=await fixture(t);
 const content=await loadTopicContent(fileURLToPath(new URL('../courses/topics',import.meta.url)));
 const bundled=content.courses.findLast(item=>item.id==='whale-snot-drones');
 assert(bundled);
 const cover={image:`/course-assets/${bundled.id}/${bundled.version}/cover.webp`,width:1536,height:1024};
 const course={...bundled,cover};
 await publishTrialCourses(pool,content.courses.map(item=>item===bundled?course:item));
 const version='database-only-test';
 await pool.query("INSERT INTO teeko_courses(id,version,manifest,checksum,published_at) VALUES($1,$2,$3,$4,now()+interval '1 day')",[
  course.id,version,JSON.stringify({...course,version,cover:{...cover,image:`/course-assets/${course.id}/${version}/cover.webp`}}),'synthetic-unbundled-version',
 ]);
 const service=new ClassroomService(pool,{
  topicCards:[...TOPIC_CATALOG,...content.cards],
  bundledVersions:new Map(content.courses.map(item=>[item.id,item.version])),
 });
 assert.equal((await service.topics()).find(card=>card.id===course.id)?.coverImage,`/topic-assets/${course.id}-cover.webp`);
 assert.deepEqual((await service.courses(owner)).courses.map(card=>card.id),['picnic','robot-reading']);

 const first=await service.create(owner,course.id);
 assert.equal(first.course.version,course.version);
 assert.equal(first.course.steps[first.stepIndex].pageId,course.pages[0].id);
 const {snapshot}=await service.claim(owner,first.id);
 assert.deepEqual(snapshot.teacherObjectIds,[]);
 await assert.rejects(service.action(owner,first.id,{
  eventId:randomUUID(),expectedRevision:snapshot.revision,type:'select',objectIds:['blow'],
 }),{code:'ACTION_UNAVAILABLE'});
 const advanced=await service.action(owner,first.id,{eventId:randomUUID(),expectedRevision:snapshot.revision,type:'next'});
 assert.equal(advanced.course.steps[advanced.stepIndex].pageId,course.pages[1].id);
 await service.action(owner,first.id,{eventId:randomUUID(),expectedRevision:advanced.revision,type:'end'});

 const history=topicHistoryResponseSchema.parse({ok:true,...await service.topicHistory(owner)});
 assert.deepEqual(history.records.map(record=>[record.id,record.courseId,record.courseTitle]),[[first.id,course.id,course.title]]);
 assert.equal(history.records[0].coverImage,cover.image);
 assert.equal((await service.courses(owner)).recentClassrooms.length,0);
 const reopened=await service.create(owner,course.id);
 assert.equal(reopened.stepIndex,0);
 assert.notEqual(reopened.id,first.id);
});

test('GPT Live packaged topic never pre-marks objects on entry or a spoken next page',{skip:!database},async t=>{
 const {pool,owner,service}=await fixture(t);
 const content=await loadTopicContent(fileURLToPath(new URL('../courses/topics',import.meta.url)));
 await publishTrialCourses(pool,content.courses);
 const classroom=await service.create(owner,'whale-snot-drones',{...DEFAULT_CLASSROOM_PREFERENCES,provider:'openai'});
 assert.deepEqual(classroom.teacherObjectIds,[]);
 const {snapshot,epoch,ownerToken}=await service.claim(owner,classroom.id);
 assert.deepEqual(snapshot.teacherObjectIds,[]);
 assert.deepEqual(snapshot.outcomes,[]);
 assert.equal(snapshot.feedback,null);

 const navigation=await service.receiveTranscript(owner,classroom.id,epoch,ownerToken,{
  role:'child',text:'下一页',final:true,itemId:randomUUID(),contextKey:`${classroom.id}:${epoch}:${snapshot.stepIndex}`,source:'speech',
 });
 assert.equal(navigation,'navigation');
 const second=await service.get(owner,classroom.id);
 assert.equal(second.course.steps[second.stepIndex].pageId,'whale-read');
 assert.deepEqual(second.teacherObjectIds,[]);
 assert.deepEqual(second.outcomes,[{stepId:snapshot.course.steps[snapshot.stepIndex].id,status:'unassessed'}]);
 assert.equal(second.feedback,null);

 const stored=(await pool.query('SELECT helped_steps,teaching_state FROM teeko_classrooms WHERE id=$1',[classroom.id])).rows[0];
 assert.deepEqual(stored.helped_steps,[]);
 assert.deepEqual(stored.teaching_state.hints??{},{});
 const events=(await pool.query("SELECT step_index,revision,actor,status,details FROM teeko_classroom_journal WHERE classroom_id=$1 AND name='highlight_objects' ORDER BY id",[classroom.id])).rows;
 assert.deepEqual(events,[]);
});

test('topic history paginates persisted own records with stable ties and separate advice status',{skip:!database},async t=>{
 const {service,pool,owner,other,advance}=await fixture(t);const ids:string[]=[];
 for(let index=0;index<8;index++){
  const state=await service.create(owner,index%2?'topic-picnic':'topic-robot');ids.push(state.id);
  await service.action(owner,state.id,{eventId:randomUUID(),expectedRevision:state.revision,type:'end'});
  if(index%2)advance();
 }
 const old=await service.create(owner,'picnic');await service.action(owner,old.id,{eventId:randomUUID(),expectedRevision:old.revision,type:'end'});
 const foreign=await service.create(other,'topic-robot');await service.action(other,foreign.id,{eventId:randomUUID(),expectedRevision:foreign.revision,type:'end'});
 const active=await service.create(owner,'topic-picnic');
 await pool.query("UPDATE teeko_classroom_note_jobs SET status='succeeded',result='{}'::jsonb WHERE classroom_id=$1",[ids[0]]);
 await pool.query("UPDATE teeko_classroom_note_jobs SET status='failed',error_code='PROCESSING_FAILED' WHERE classroom_id=$1",[ids[1]]);
 const all=[];let cursor:string|undefined;
 do{
  const page=await service.topicHistory(owner,{pageSize:3,...(cursor?{cursor}:{})});assert(topicHistoryResponseSchema.safeParse({ok:true,...page}).success);
  assert.equal(page.activeClassroom?.id,active.id);all.push(...page.records);cursor=page.nextCursor??undefined;
 }while(cursor);
 assert.equal(all.length,8);assert.equal(new Set(all.map(record=>record.id)).size,8);assert.deepEqual(new Set(all.map(record=>record.id)),new Set(ids));
 assert.equal(all.find(record=>record.id===ids[0])?.adviceStatus,'ready');assert.equal(all.find(record=>record.id===ids[1])?.adviceStatus,'unavailable');
 assert(all.every(record=>record.noteCount===0&&record.elapsedSeconds===0));
 assert.equal((await service.topicHistory(other)).records.length,1);
 await pool.query('DELETE FROM teeko_profiles WHERE account_id=$1',[owner]);assert.equal((await service.topicHistory(owner)).records.length,6);
 assert.equal((await service.courses(owner)).recentClassrooms.length,1);
});

test('GPT robot wings demonstration is scoped, visible in the snapshot, and never grades or advances',{skip:!database},async t=>{
 const {service,pool,owner,other,advance}=await fixture(t);
 const classroom=await service.create(owner,'topic-robot',{...DEFAULT_CLASSROOM_PREFERENCES,provider:'openai'});
 const lease=await service.claim(owner,classroom.id),scope=lease.snapshot;
 const mark=(snapshot=scope,callId='call_robot_wings',objectId='wings',authorize?:()=>Promise<boolean>,isCurrent?:()=>boolean)=>
   service.applyGptRobotHighlight(owner,classroom.id,lease.epoch,lease.ownerToken,snapshot,callId,objectId,authorize,isCurrent);
 assert.equal(await mark(scope,'call_wrong_target','tail'),false);
 assert.equal(await mark(scope,'invalid call id'),false);
 assert.equal(await mark(scope,'call_denied','wings',async()=>false),false);
 assert.equal(await mark(scope,'call_interrupted','wings',async()=>true,()=>false),false);
 assert.equal(await service.applyGptRobotHighlight(other,classroom.id,lease.epoch,lease.ownerToken,scope,'call_foreign','wings'),false);
 assert.equal(await service.applyGptRobotHighlight(owner,classroom.id,lease.epoch,randomUUID(),scope,'call_stale_owner','wings'),false);
 assert.equal(await mark({...scope,revision:scope.revision+1}),false);
 assert.equal(await mark(),true);
 const shown=await service.get(owner,classroom.id);
 assert.equal(shown.revision,scope.revision+1);assert.equal(shown.stepIndex,scope.stepIndex);
 assert.deepEqual(shown.teacherObjectIds,['wings']);assert.deepEqual(shown.outcomes,[]);assert.equal(shown.feedback,null);
 assert.equal(await mark(shown,'call_repeated'),true);
 assert.equal((await service.get(owner,classroom.id)).revision,shown.revision);
 const stored=(await pool.query('SELECT helped_steps, teaching_state FROM teeko_classrooms WHERE id=$1',[classroom.id])).rows[0];
 assert.deepEqual(stored.helped_steps,[]);assert.equal(stored.teaching_state.hints,undefined);
 const events=(await pool.query("SELECT actor,status,details FROM teeko_classroom_journal WHERE classroom_id=$1 AND name='highlight_objects' ORDER BY id",[classroom.id])).rows;
 assert.deepEqual(events.map(e=>[e.actor,e.status,e.details.source]),[['teacher','requested','model'],['teacher','confirmed','model']]);
 assert.deepEqual(events[1].details.highlighted,['wings']);
 const second=await service.action(owner,classroom.id,{eventId:randomUUID(),expectedRevision:shown.revision,type:'next'});
 assert.equal(await mark(shown,'call_previous_step'),false);
 assert.equal(await mark(second,'call_robot_wings'),false);
 assert.deepEqual(second.teacherObjectIds,[]);
 for(let i=0;i<16;i++)advance();
 assert.equal(await mark(second,'call_expired'),false);
 const paused=await service.get(owner,classroom.id);
 assert.equal(paused.status,'paused');
 await service.action(owner,classroom.id,{eventId:randomUUID(),expectedRevision:paused.revision,type:'resume'});
 const replacement=await service.claim(owner,classroom.id);
 assert.equal(await service.applyGptRobotHighlight(owner,classroom.id,replacement.epoch,replacement.ownerToken,second,'call_old_epoch','wings'),false);
 const reading=await service.action(owner,classroom.id,{eventId:randomUUID(),expectedRevision:replacement.snapshot.revision,type:'next'});
 assert.equal(await service.applyGptRobotHighlight(owner,classroom.id,replacement.epoch,replacement.ownerToken,reading,'call_other_page','wings'),false);
});
