import test from 'node:test';
import assert from 'node:assert/strict';
import {ClassroomSpeechTokenCleaner} from '../lib/server/classroom-speech-token-cleaner';
import {normalizeClassroomSpeech,readingNavigation,requestedLearnerCamera} from '../lib/server/classroom-teaching';

const clean=(chunks:string[])=>{
 const cleaner=new ClassroomSpeechTokenCleaner();
 return chunks.map(chunk=>cleaner.push(chunk)).join('')+cleaner.finish();
};

test('the observed input marker cannot become a spoken word in a saved answer',()=>{
 assert.equal(clean(['I am|end|>feeling happy today']),'I am feeling happy today');
 assert.equal(clean(['I am<|end|>feeling happy today']),'I am feeling happy today');
});

for(const marker of ['<|end|>','|end|>'])test(`all fragment boundaries of ${marker} preserve next-page and camera intent`,()=>{
 for(let i=1;i<marker.length;i++){
  const chunks=['next',marker.slice(0,i),marker.slice(i),'page'];
  assert.equal(readingNavigation(clean(chunks)),'next');
  assert.equal(requestedLearnerCamera(clean(['What can you see',marker.slice(0,i),marker.slice(i),'on my camera?'])),true);
 }
 assert.equal(normalizeClassroomSpeech(clean(['I am',...marker.split(''),'feeling happy today'])),'i am feeling happy today');
});

test('an isolated marker never supplies semantic text or its own turn boundary',()=>{
 const cleaner=new ClassroomSpeechTokenCleaner();
 assert.equal(cleaner.push('<|en'),'');
 assert.equal(cleaner.push('d|>').trim(),'');
 assert.equal(cleaner.push('Still speaking.'),'Still speaking.');
 assert.equal(cleaner.finish(),'');
});

test('ordinary end and unmatched text are preserved exactly',()=>{
 for(const input of ['The end. Please end this story.','a < b > c','<|ending|>','|endless|>','<end>','你好，end。','A <','A <|en'])assert.equal(clean([...input]),input);
});

test('reset prevents a partial marker from completing in a different context',()=>{
 const cleaner=new ClassroomSpeechTokenCleaner();
 assert.equal(cleaner.push('old<|en'),'old');
 cleaner.reset();
 assert.equal(cleaner.push('d|>new')+cleaner.finish(),'d|>new');
 assert.equal(cleaner.push('The end.'),'The end.');
});

test('ordinary fragments are emitted immediately with only a token prefix held',()=>{
 const cleaner=new ClassroomSpeechTokenCleaner();
 for(let i=0;i<1000;i++)assert.equal(cleaner.push('a'.repeat(1000)),'a'.repeat(1000));
 assert.equal(cleaner.push('answer<|end|'),'answer');
 assert.equal(cleaner.push('>next'),' next');
 assert.equal(cleaner.finish(),'');
 assert.equal(cleaner.finish(),'');
});
