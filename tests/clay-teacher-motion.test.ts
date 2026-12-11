import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {ClayTeacherMotion} from '../components/topics/clay-teacher-motion';

const idle={level:0,connected:true,childSpeaking:false,celebrating:false};
test('v5 handoff is the accepted source MP4 and requires a completed audible phrase',()=>{
 const m=new ClayTeacherMotion();
 assert.equal(m.sample(idle,2000),'listen');
 assert.equal(m.sample({...idle,level:.06},2100),'wide');
 assert.equal(m.sample(idle,2750),'listen');
 assert.equal(m.sample({...idle,allowHandoff:false},3300),'listen');
 assert.equal(m.sample(idle,3400),'handoff');
 assert.equal(m.sample({...idle,childSpeaking:true,level:.09},3450),'listen');
 assert.equal(m.sample(idle,3650),'listen');
 const bytes=readFileSync(new URL('../public/teacher/clay-v5/handoff.mp4',import.meta.url));
 assert.equal(createHash('sha256').update(bytes).digest('hex'),'194e7d92e1f7ee02252ac1ca32be70c59623326bd9213b92dada13ad34fd4adb');
});
test('thinking waits for sustained student speech, yields to audio, times out, and resets on disconnect',()=>{
 for(const exit of ['audio','timeout','disconnect','pause','interrupt']){
  const m=new ClayTeacherMotion();
  for(const t of [10,110,240])m.sample({...idle,childSpeaking:true},t);
  assert.equal(m.sample(idle,520),'listen');
  assert.equal(m.sample(idle,700),'think');
  if(exit==='audio')assert.equal(m.sample({...idle,level:.02},720),'oo');
  if(exit==='timeout')assert.equal(m.sample(idle,4000),'listen');
  if(exit==='interrupt')assert.equal(m.sample({...idle,childSpeaking:true},720),'listen');
  if(exit==='disconnect'||exit==='pause'){assert.equal(m.sample({...idle,connected:exit!=='disconnect',paused:exit==='pause'},720),'listen');assert.equal(m.sample(idle,900),'listen');}
 }
});
