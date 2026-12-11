import test from 'node:test';
import assert from 'node:assert/strict';
import {selectLetterExchange,selectPracticeSentences,type LetterLine} from '../lib/server/topic-letter-evidence';
import {TOPIC_ROBOT_COURSE} from '../lib/server/topic-courses';
const child:LetterLine={actor:'child',connection_epoch:3,step_index:0,created_at:new Date(0),source:'speech',state:null,text:'Maybe a sample.'};
const teacher:LetterLine={...child,actor:'teacher',created_at:new Date(3000),text:'What would you collect? Look again.'};
test('only a short, adjacent and eligible recorded exchange is shown in a letter',()=>{
 const pick=(rows:LetterLine[])=>selectLetterExchange(TOPIC_ROBOT_COURSE,rows);
 assert.deepEqual(pick([teacher,child]),{child:child.text,teacher:'What would you collect?'});
 for(const patch of [{step_index:1},{connection_epoch:4},{created_at:new Date(40000)},{state:'warmup_playback_held'},{text:'Write to me at kid@example.com.'}])assert.equal(pick([{...teacher,...patch},child]),undefined);
 for(const patch of [{text:'yes'},{text:'My password is secret.'},{source:'typed'},{state:'superseded_input'}])assert.equal(pick([teacher,{...child,...patch}]),undefined);
});
test('skips a stock acknowledgement and keeps a concrete recorded sentence',()=>{
 const pick=(text:string)=>selectLetterExchange(TOPIC_ROBOT_COURSE,[{...teacher,text},child]);
 assert.deepEqual(pick('Great! The spray has tiny droplets.'),{child:child.text,teacher:'The spray has tiny droplets.'});
 assert.deepEqual(pick('很好！你发现了喷雾里的小水滴。'),{child:child.text,teacher:'你发现了喷雾里的小水滴。'});
 assert.equal(pick('Great! Well done.'),undefined);
});

test('review prioritizes repeated distinct retry targets and skips private or equivalent text',()=>{
 const row=(original:string,reference:string)=>({original,reference});
 const corrected=row('It need water.','It needs water.');
 const result=selectPracticeSentences([row('He like it.','He likes it.'),corrected,row('It need water!','You can say: “It needs water.”'),row('My phone number is 12345678','Try this.'),row('Good day!','Good day.'),row('I go.','Ask the student to repeat it.')]);
 assert.deepEqual(result,[corrected,row('He like it.','He likes it.')]);
});
