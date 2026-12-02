import test,{type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {Pool} from 'pg';
import {AdminService,initializeTeacherAgents,resolvePublishedTeacher} from '../lib/server/admin-service';
import {ClassroomService,DEFAULT_CLASSROOM_PREFERENCES} from '../lib/server/classroom-service';
import {publishTrialCourses} from '../lib/server/course-catalog';
import {ModelCredentialsService} from '../lib/server/model-credentials';
import {publishGptLive11} from '../scripts/publish-gpt-live-11';

const database=process.env.TEST_DATABASE_URL;
if(database){
 const url=new URL(database);
 if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||!/test/.test(url.pathname))throw new Error('A loopback disposable test database is required.');
}
const migrations=['0001_accounts.sql','0002_classrooms.sql','0003_teacher_agents.sql','0004_admin_auth.sql','0005_model_credentials.sql','0006_classroom_journal.sql','0007_classroom_notes.sql'];

async function fixture(t:TestContext,slug:string){
 const administrator=new Pool({connectionString:database});
 const schema=`gpt_live_publish_test_${randomUUID().replaceAll('-','')}`;
 await administrator.query(`CREATE SCHEMA ${schema}`);
 const pool=new Pool({connectionString:database,options:`-c search_path=${schema},public`,max:4});
 t.after(async()=>{await pool.end();await administrator.query(`DROP SCHEMA ${schema} CASCADE`);await administrator.end();});
 for(const file of migrations)await pool.query(await readFile(new URL(`../db/migrations/${file}`,import.meta.url),'utf8'));
 await initializeTeacherAgents(pool);
 await publishTrialCourses(pool);

 const owner=randomUUID(),nextLearner=randomUUID();
 for(const id of [owner,nextLearner]){
  await pool.query("INSERT INTO teeko_accounts(id,email,password_hash,consent_version,consented_at,created_at) VALUES($1,$2,'synthetic','fixture',now(),now())",[id,`${id}@example.test`]);
  await pool.query("INSERT INTO teeko_profiles(account_id,name,age_range,level,updated_at) VALUES($1,'Synthetic learner','10–11','starter',now())",[id]);
 }
 const admin=new AdminService(pool);
 await admin.grantAdmin(owner);
 const settings=await admin.config(owner);
 const agent=settings.agents[0];
 const model=settings.models.find(entry=>entry.id===agent.routes.openai.realtimeModelId);
 assert.ok(model);
 const {id,revision,createdAt,updatedAt,...input}=model;
 void createdAt;void updatedAt;
 await admin.updateModel(owner,id,revision,{...input,model:slug});
 await admin.publishAgent(owner,agent.id,agent.revision);
 const active=await resolvePublishedTeacher(pool);
 assert.ok(active?.routes.openai);
 return {pool,admin,agent,active,owner,nextLearner,modelId:id};
}

const preferences={...DEFAULT_CLASSROOM_PREFERENCES,provider:'openai' as const};
const releaseCount=async(pool:Pool)=>(await pool.query('SELECT count(*)::int AS count FROM teeko_teacher_releases')).rows[0].count;

test('GPT Live publication updates the frozen route and future classrooms while preserving the old release, draft and credential binding',{skip:!database},async t=>{
 const f=await fixture(t,'gpt-live-1');
 const {agent,pool,admin,owner,modelId,active}=f;
 const {id,revision,createdAt,updatedAt,...input}=agent;
 void createdAt;void updatedAt;
 const draft=await admin.updateAgent(owner,id,revision,{...input,systemPrompt:'An unpublished teacher prompt that should stay in the draft.'});
 const credentials=new ModelCredentialsService(pool,{secret:'synthetic-model-protection-secret-over-32-bytes',environment:()=>undefined});
 const storedCredential=await credentials.set(owner,modelId,{provider:'openai',expectedRevision:0,apiKey:'synthetic-integration-openai'});
 const classroom=new ClassroomService(pool);
 const oldClass=await classroom.create(owner,'picnic',preferences);
 assert.deepEqual((await classroom.teacherRuntime(owner,oldClass.id)).config,active);
 const priorCount=await releaseCount(pool);

 const published=await publishGptLive11(pool);
 assert.deepEqual(published,{changed:true,previousVersion:active.version,activeVersion:active.version+1});
 const upgraded=await resolvePublishedTeacher(pool);
 const previousModel=active.routes.openai!.realtime,newModel=upgraded?.routes.openai?.realtime;
 assert.ok(upgraded&&newModel);
 assert.notEqual(upgraded.id,active.id);
 assert.equal(newModel.id,modelId);
 assert.equal(newModel.model,'gpt-live-1.1');
 assert.deepEqual(newModel,{...previousModel,model:newModel.model,revision:newModel.revision,updatedAt:newModel.updatedAt});
 assert.deepEqual(upgraded,{...active,id:upgraded.id,publishedAt:upgraded.publishedAt,version:published.activeVersion,routes:{...active.routes,openai:{...active.routes.openai,realtime:newModel}}});
 assert.deepEqual((await pool.query('SELECT config FROM teeko_teacher_releases WHERE id=$1',[active.id])).rows[0].config,active);
 assert.deepEqual(await credentials.status(owner,newModel.id),storedCredential);
 const settings=await admin.config(owner);
 assert.deepEqual(settings.agents.find(entry=>entry.id===agent.id),draft);
 const draftModel=settings.models.find(entry=>entry.id===modelId);
 assert.equal(draftModel?.model,'gpt-live-1.1');
 assert.equal(draftModel?.revision,previousModel.revision+1);
 assert.deepEqual((await classroom.teacherRuntime(owner,oldClass.id)).config,active);
 const newClass=await classroom.create(f.nextLearner,'picnic',preferences);
 assert.deepEqual((await classroom.teacherRuntime(f.nextLearner,newClass.id)).config,upgraded);

 assert.deepEqual(await publishGptLive11(pool),{changed:false,previousVersion:upgraded.version,activeVersion:upgraded.version});
 assert.equal(await releaseCount(pool),priorCount+1);
 assert.deepEqual(await resolvePublishedTeacher(pool),upgraded);
});

test('GPT Live publication is a no-op when the active route already uses 1.1',{skip:!database},async t=>{
 const {pool,active,admin,owner}=await fixture(t,'gpt-live-1.1');
 const before=await admin.config(owner);
 assert.deepEqual(await publishGptLive11(pool),{changed:false,previousVersion:active.version,activeVersion:active.version});
 assert.deepEqual(await admin.config(owner),before);
 assert.deepEqual(await resolvePublishedTeacher(pool),active);
});

test('GPT Live publication leaves a different active model untouched on rejection',{skip:!database},async t=>{
 const {pool,active,admin,owner}=await fixture(t,'gpt-realtime');
 const before=await admin.config(owner);
 await assert.rejects(publishGptLive11(pool));
 assert.deepEqual(await admin.config(owner),before);
 assert.deepEqual(await resolvePublishedTeacher(pool),active);
});
