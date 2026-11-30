import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalVoiceFocusCapture} from '../lib/server/local-voice-focus-capture';
import type {ClassroomInputFilter,VoiceLease} from '../lib/server/classroom-sockets';

const account='11111111-1111-4111-8111-111111111111',room='22222222-2222-4222-8222-222222222222';
const otherAccount='33333333-3333-4333-8333-333333333333';
type Trace={sequence:number;contextKey:string};
type TracedFilter=ClassroomInputFilter&{process(pcm:Buffer,meta?:Trace):Buffer};
function lease(provider:VoiceLease['provider']='openai',topic=true){
 let releases=0;const journal:unknown[]=[];
 const value={id:room,epoch:2,provider,snapshot:{course:{topic:topic?{}:undefined}},
  closed:async()=>{releases++;},journal:async(entry:unknown)=>{journal.push(entry);}} as unknown as VoiceLease;
 return{value,journal,releases:()=>releases};
}
function filter(){
 let calls=0,closes=0;const output=Buffer.alloc(4800,2);
 const value:ClassroomInputFilter={process(){calls++;return output;},close(){closes++;}};
 return{value,output,calls:()=>calls,closes:()=>closes};
}
async function fixture(owner:(_id:string,_epoch:number)=>Promise<string|null>=async()=>account){
 const root=await mkdtemp(join(tmpdir(),'teeko-capture-adapter-'));
 const options={root,origin:'http://localhost:8091',accountId:account,consentUntil:Date.now()+60000,owner};
 const adapter=await createLocalVoiceFocusCapture(options);
 return{root,options,adapter,cleanup:async()=>{await adapter.close();await rm(root,{recursive:true,force:true});}};
}

test('local capture refuses other origins and expired or extended consent',async()=>{
 const f=await fixture();try{
  for(const options of [{...f.options,origin:'https://teeko.app'},{...f.options,origin:'http://localhost:8090'},
   {...f.options,consentUntil:Date.now()-1},{...f.options,consentUntil:Date.now()+86460000}]){
   await assert.rejects(()=>createLocalVoiceFocusCapture(options),/consent/);
  }
  assert.deepEqual(await readdir(f.root),[]);
 }finally{await f.cleanup();}
});

test('only the authorized account topic GPT lease is recorded; other filters remain unchanged',async()=>{
 for(const item of [{provider:'qwen' as const,topic:true,owner:account},{provider:'grok' as const,topic:true,owner:account},
  {provider:'openai' as const,topic:false,owner:account},{provider:'openai' as const,topic:true,owner:otherAccount},
  {provider:'openai' as const,topic:true,owner:null}]){
  let lookups=0;const f=await fixture(async()=>{lookups++;return item.owner;});
  const scoped=lease(item.provider,item.topic),original=filter();
  try{
   await f.adapter.prepare(scoped.value);
   const wrapped=f.adapter.wrap(scoped.value,()=>original.value);
   assert.equal(wrapped,original.value);
   assert.equal(wrapped.process(Buffer.alloc(4800)),original.output);
   assert.deepEqual(await readdir(f.root),[]);assert.deepEqual(scoped.journal,[]);
   assert.equal(lookups,item.provider==='openai'&&item.topic?1:0);
   await scoped.value.closed();assert.equal(scoped.releases(),1);
  }finally{await f.cleanup();}
 }
});
test('bundled topic courses use the same account-scoped capture policy as published topics',async()=>{
 const f=await fixture(),scoped=lease();
 try{
  scoped.value.snapshot.course={id:'topic-picnic'} as VoiceLease['snapshot']['course'];
  await f.adapter.prepare(scoped.value);assert.equal((await readdir(f.root)).length,1);
  await scoped.value.closed();
 }finally{await f.cleanup();}
});

test('authorized capture preserves filter output and correlates paired samples without audio in its journal',async()=>{
 const requested:unknown[]=[];const f=await fixture(async(id,epoch)=>{requested.push([id,epoch]);return account;});
 const scoped=lease(),original=filter();
 try{
  await f.adapter.prepare(scoped.value);
  const wrapped=f.adapter.wrap(scoped.value,()=>original.value) as TracedFilter;
  const raw=Buffer.alloc(4800,1),contextKey='r:2:0';
  assert.equal(wrapped.process(raw,{sequence:7,contextKey}),original.output);
  raw.fill(9);original.output.fill(8);
  await scoped.value.closed();
  assert.deepEqual(requested,[[room,2]]);assert.equal(scoped.releases(),1);
  const dirs=await readdir(f.root);assert.equal(dirs.length,1);const directory=join(f.root,dirs[0]);
  assert.deepEqual(await readFile(join(directory,'before.pcm')),Buffer.alloc(4800,1));
  assert.deepEqual(await readFile(join(directory,'after.pcm')),Buffer.alloc(4800,2));
  const lines=(await readFile(join(directory,'frames.jsonl'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(lines.length,1);assert.equal(lines[0].sequence,7);assert.equal(lines[0].contextKey,contextKey);
  assert.deepEqual(scoped.journal,[{eventKey:'local-input-comparison:2',kind:'connection',actor:'application',
   status:'recorded',name:'voice_input_comparison',details:{state:'local_temporary'}}]);
  wrapped.process(Buffer.alloc(4800),{sequence:8,contextKey});
  assert.equal((await readFile(join(directory,'before.pcm'))).length,4800);
  wrapped.close();assert.equal(original.closes(),1);assert.equal(original.calls(),2);
 }finally{await f.cleanup();}
});

test('lookup and private-storage failures leave normal filtering and lease release available',async()=>{
 for(const failure of ['owner','directory'] as const){
  const f=await fixture(async()=>{if(failure==='owner')throw new Error('Fixture lookup failure');return account;});
  const scoped=lease(),original=filter();
  try{
   if(failure==='directory'){await rm(f.root,{recursive:true});await writeFile(f.root,'not a directory');}
   await assert.doesNotReject(()=>f.adapter.prepare(scoped.value));
   const wrapped=f.adapter.wrap(scoped.value,()=>original.value);
   assert.equal(wrapped,original.value);assert.equal(wrapped.process(Buffer.alloc(4800)),original.output);
   wrapped.close();await scoped.value.closed();assert.equal(original.closes(),1);assert.equal(scoped.releases(),1);
   assert.deepEqual(scoped.journal,[]);
  }finally{await f.cleanup();}
 }
});

test('missing trace does not record unattributed audio and filter initialization errors retain their cause',async()=>{
 const f=await fixture(),scoped=lease(),original=filter();
 try{
  await f.adapter.prepare(scoped.value);
  const wrapped=f.adapter.wrap(scoped.value,()=>original.value);
  assert.equal(wrapped.process(Buffer.alloc(4800)),original.output);
  const error=new Error('Fixture SDK initialization failure');
  assert.throws(()=>f.adapter.wrap(scoped.value,()=>{throw error;}),value=>value===error);
  await scoped.value.closed();
  const [directory]=await readdir(f.root);
  for(const file of ['before.pcm','after.pcm','frames.jsonl'])assert.equal((await readFile(join(f.root,directory,file))).length,0);
  assert.equal(scoped.releases(),1);
 }finally{await f.cleanup();}
});

test('closing the adapter revokes recording even when an owner lookup finishes late',async()=>{
 let resolveOwner!:(value:string)=>void;
 const owner=new Promise<string>(resolve=>{resolveOwner=resolve;});
 const f=await fixture(()=>owner),scoped=lease(),original=filter();
 try{
  const preparing=f.adapter.prepare(scoped.value);
  await f.adapter.close();resolveOwner(account);await preparing;
  const wrapped=f.adapter.wrap(scoped.value,()=>original.value) as TracedFilter;
  assert.equal(wrapped.process(Buffer.alloc(4800),{sequence:1,contextKey:'r:2:0'}),original.output);
  await scoped.value.closed();
  assert.deepEqual(await readdir(f.root),[]);
  assert.deepEqual(scoped.journal,[]);assert.equal(scoped.releases(),1);
 }finally{await f.cleanup();}
});

test('a recording backlog stops only the optional capture and keeps every filter result available',async()=>{
 const f=await fixture(),scoped=lease(),original=filter();
 try{
  await f.adapter.prepare(scoped.value);
  const wrapped=f.adapter.wrap(scoped.value,()=>original.value) as TracedFilter;
  const input=Buffer.alloc(4800,1);
  for(let sequence=1;sequence<=80;sequence++)assert.equal(wrapped.process(input,{sequence,contextKey:'r:2:0'}),original.output);
  await scoped.value.closed();assert.equal(original.calls(),80);
  const [directory]=await readdir(f.root);
  const before=await readFile(join(f.root,directory,'before.pcm')),after=await readFile(join(f.root,directory,'after.pcm'));
  assert.ok(before.length>0&&before.length<80*input.length);assert.equal(before.length,after.length);
  const rows=(await readFile(join(f.root,directory,'frames.jsonl'),'utf8')).trim().split('\n');
  assert.equal(rows.length,before.length/input.length);
  wrapped.close();assert.equal(original.closes(),1);
 }finally{await f.cleanup();}
});
