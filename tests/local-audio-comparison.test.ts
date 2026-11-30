import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,stat,rm,symlink,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalAudioComparison,cleanLocalAudioComparisons} from '../lib/server/local-audio-comparison';

const account='11111111-1111-4111-8111-111111111111',room='22222222-2222-4222-8222-222222222222';
async function fixture(){const root=await mkdtemp(join(tmpdir(),'teeko-audio-private-'));const now=Date.now();return{root,now,options:{root,origin:'http://localhost:8091',accountId:account,consentUntil:now+60000,now:()=>now},scope:{accountId:account,classroomId:room,epoch:2},cleanup:()=>rm(root,{recursive:true,force:true})};}

test('comparison is disabled outside the consented local origin/account/time',async()=>{
 const f=await fixture();try{
  assert.equal(await createLocalAudioComparison(f.options,{...f.scope,accountId:room}),null);
  assert.equal(await createLocalAudioComparison({...f.options,origin:'https://teeko.app'},f.scope),null);
  assert.equal(await createLocalAudioComparison({...f.options,origin:'http://localhost:8090'},f.scope),null);
  assert.equal(await createLocalAudioComparison({...f.options,consentUntil:f.now-1},f.scope),null);
  assert.equal(await createLocalAudioComparison({...f.options,consentUntil:f.now+86400001},f.scope),null);
  assert.deepEqual(await readdir(f.root),[]);
 }finally{await f.cleanup();}
});

test('paired PCM has private permissions, bounded metadata and exact sample alignment',async()=>{
 const f=await fixture();try{
  const capture=await createLocalAudioComparison(f.options,f.scope);assert.ok(capture);
  const raw=Buffer.alloc(4800,1),filtered=Buffer.alloc(4800,2);
  capture.frame(raw,filtered,{sequence:9,contextKey:'room:2:0'});
  raw.fill(9);filtered.fill(9);
  capture.frame(Buffer.alloc(4800,3),Buffer.alloc(4800,4),{sequence:10,contextKey:'room:2:0'});
  await capture.close();capture.frame(Buffer.alloc(4800),Buffer.alloc(4800),{sequence:11,contextKey:'room:2:0'});
  const dirs=await readdir(f.root);assert.equal(dirs.length,1);const dir=join(f.root,dirs[0]);
  assert.equal((await stat(dir)).mode&0o777,0o700);
  for(const file of await readdir(dir))assert.equal((await stat(join(dir,file))).mode&0o777,0o600);
  const before=await readFile(join(dir,'before.pcm')),after=await readFile(join(dir,'after.pcm'));
  assert.equal(before.length,9600);assert.equal(after.length,9600);assert.equal(before[0],1);assert.equal(after[0],2);assert.equal(before[4800],3);
  const manifest=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8'));
  assert.equal(manifest.classroomId,room);assert.equal(manifest.epoch,2);assert.equal(manifest.expiresAt,f.now+60000);
  assert.equal(manifest.accountId,undefined);assert.equal(manifest.sampleRate,24000);
  const index=(await readFile(join(dir,'frames.jsonl'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));
  assert.deepEqual(index.map(x=>[x.sequence,x.sampleOffset,x.sampleCount]),[[9,0,2400],[10,2400,2400]]);
 }finally{await f.cleanup();}
});

test('expiration stops writes and cleanup removes only owned expired captures, including after a restart',async()=>{
 const f=await fixture();try{
  let at=f.now;const capture=await createLocalAudioComparison({...f.options,now:()=>at},f.scope);assert.ok(capture);
  capture.frame(Buffer.alloc(4800),Buffer.alloc(4800),{sequence:1,contextKey:'r:2:0'});await capture.close();
  await mkdir(join(f.root,'unrelated'));await writeFile(join(f.root,'unrelated','keep'),'keep');
  at+=60001;await cleanLocalAudioComparisons(f.root,at);
  assert.deepEqual(await readdir(f.root),['unrelated']);
  const expired=await createLocalAudioComparison({...f.options,now:()=>at},f.scope);assert.equal(expired,null);
 }finally{await f.cleanup();}
});

test('symlink storage is refused and expired symlinks are not followed',async()=>{
 const f=await fixture(),outside=await mkdtemp(join(tmpdir(),'teeko-audio-outside-'));try{
  const alias=join(f.root,'alias');await symlink(outside,alias);
  await assert.rejects(()=>createLocalAudioComparison({...f.options,root:alias},f.scope));
  await writeFile(join(outside,'keep'),'keep');await symlink(outside,join(f.root,room));
  await cleanLocalAudioComparisons(f.root,f.now+86400000);assert.equal(await readFile(join(outside,'keep'),'utf8'),'keep');
 }finally{await f.cleanup();await rm(outside,{recursive:true,force:true});}
});
