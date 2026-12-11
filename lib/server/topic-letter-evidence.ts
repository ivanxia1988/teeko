import type {PublishedCourse} from '../classroom-contract';
import {requestedClassroomHighlights,isIncompleteClassroomHighlight} from '../classroom-highlight-requests';
import {sanitizeClassroomJournalText} from '../classroom-journal';
import {requestedClassroomReview} from '../classroom-review';
import {topicLetterTerm,topicLetterVocabulary,type TopicLetterTurn} from '../topic-letter-evidence';
import {classroomControl,isReadingSupportRequest,matchesAuthoredRepeatPhrase,normalizeClassroomSpeech,readingNavigation,requestedLearnerCamera} from './classroom-teaching';

export type TopicLetterEvidenceRow={step_index:number;text:string};
const filler=new Set(['yes','yeah','yep','nah','no','okay','ok','mmm','mm','hmm','um','uh','er','ah','对','是','嗯','哦','好','好的']);
const sensitive=/\[已隐藏\]|(?:https?:\/\/|www\.)\S+|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b|(?:\d[ .()+-]*){7,}|\bmy (?:e-?mail|phone(?: number)?|address|password|school(?: name)?) (?:is|is called)\b|(?:邮箱|手机号|住址|密码|密钥)/iu;

function askedForHelp(text:string):boolean{
 return text.split(/[.!?。！？]/u).some(sentence=>{
  const input=normalizeClassroomSpeech(sentence).replace(/^(?:(?:please|uh|um|mm|hmm) )+/u,'');
  if(/^(?:i (?:don t|do not) (?:know|understand)|i need (?:a hint|help)|help me|give me a hint|(?:can|could|would) you (?:please )?(?:explain|help(?: me)?|give (?:me )?a hint|say (?:it|that) again))\b/u.test(input))return true;
  return /^(?:我(?:不懂|不知道|没听懂|不会)|(?:请)?(?:帮帮我|帮我(?:解释|读)|给我(?:个|一个)?提示))/u.test(input.replaceAll(' ',''));
 });
}

/** Keep only short, usable samples the learner actually gave. Newest rows arrive first. */
export function selectTopicLetterTurns(course:PublishedCourse,recent:readonly TopicLetterEvidenceRow[]):TopicLetterTurn[]{
 const vocabulary=topicLetterVocabulary(course.words);
 const turns:TopicLetterTurn[]=[],seen=new Set<string>();
 let includedSupport=false;
 for(const row of recent){
  const step=course.steps[row.step_index];
  if(!step)continue;
  const text=sanitizeClassroomJournalText(row.text).replace(/\s+/gu,' ').trim();
  if(!text||text.length>120||sensitive.test(text))continue;
  const normalized=text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  if(!normalized||normalized.split(' ').every(word=>filler.has(word))||/^(?:hi|hello|bye|thank you|thanks|i (?:m|am) ready|你好|谢谢|再见|我准备好了)$/u.test(normalized))continue;
  if(classroomControl(text)||readingNavigation(text)||requestedLearnerCamera(text)||requestedClassroomReview(text)||isIncompleteClassroomHighlight(text))continue;
  const page=course.pages.find(item=>item.id===step.pageId);
  if(requestedClassroomHighlights(text,page?.objects??[]))continue;
  const key=JSON.stringify([step.id,normalized]);
  if(seen.has(key))continue;
  seen.add(key);
  const kind=askedForHelp(text)?'support':isReadingSupportRequest(text)?'question':matchesAuthoredRepeatPhrase(step,text)?'repeat':'reply';
  const turn={stepId:step.id,term:topicLetterTerm(text,vocabulary)??null,kind} satisfies TopicLetterTurn;
  if(turns.length<6){
   turns.push(turn);
   includedSupport||=kind==='support';
  }else if(kind==='support'){
   turns[5]=turn;
   break;
  }
  if(turns.length===6&&includedSupport)break;
 }
 return turns.reverse();
}

export type LetterLine=TopicLetterEvidenceRow & {actor:'teacher'|'child';connection_epoch:number;created_at:Date;state:string|null;source:string|null};
const letterSentences=new Intl.Segmenter('en',{granularity:'sentence'});
const acknowledgement=/^(?:yes|yeah|okay|ok|right|correct|exactly|good|great|nice|awesome|perfect|excellent|wonderful|thanks|thank you|well done|(?:good|great|nice) (?:job|work|question|thinking|observation)|好|好的|很好|太好了|很棒|真棒|对|对了|没错|答对了|说得好|好问题)$/iu;
function letterSentencesFrom(text:string){
 return Array.from(letterSentences.segment(text),({segment})=>segment.trim()).filter(Boolean);
}
/** Adjacent recorded utterances in one task and connection, read newest first. */
export function selectLetterExchange(course:PublishedCourse,lines:readonly LetterLine[]){
 for(let i=0;i+1<lines.length;i++){
  const teacher=lines[i],child=lines[i+1];
  if(teacher.actor!=='teacher'||child.actor!=='child'||teacher.connection_epoch!==child.connection_epoch||teacher.step_index!==child.step_index||teacher.state||child.state||child.source==='typed')continue;
  const gap=teacher.created_at.getTime()-child.created_at.getTime();
  if(gap<0||gap>30000)continue;
  const clean=(value:string)=>value.trim()===sanitizeClassroomJournalText(value).trim()&&!sensitive.test(value);
  if(!clean(child.text)||!clean(teacher.text)||!selectTopicLetterTurns(course,[child]).length)continue;
  const c=letterSentencesFrom(child.text).find(line=>selectTopicLetterTurns(course,[{...child,text:line}]).length);
  const t=letterSentencesFrom(teacher.text).find(line=>!acknowledgement.test(line.replace(/[^\p{L}\p{N}]+/gu,' ').trim()));
  if(!c||c.length>120||!t||t.length>220)continue;
  return {child:c,teacher:t};
 }
}

// Inputs are newest first and already restricted to linked, high-confidence retry decisions.
export function selectPracticeSentences(rows:readonly {original:string;reference:string}[]){
 const items=new Map<string,{original:string;reference:string;count:number}>();
 const key=(s:string)=>s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 for(const row of rows){
  const original=row.original.trim(),raw=row.reference.trim();
  if(!original||original.length>180||[original,raw].some(s=>sensitive.test(s)||sanitizeClassroomJournalText(s)!==s))continue;
  const reference=(raw.match(/^(?:the (?:phrase|sentence) should be|you (?:can|could) say|try saying|可以说)[,:：，]?\s*['"“‘]([^"“”‘’]+?)['"”’][.!。]?$/iu)?.[1]??raw).trim();
  if(!/^[A-Za-z‘’'“"([{]/u.test(reference)||!/[a-z]{2}/iu.test(reference)||reference.length>180||key(original)===key(reference))continue;
  if(/^(?:ask (?:the |your )?(?:child|student)|encourage |prompt |you (?:can|could) say|try saying|the (?:phrase|sentence) should be)\b/iu.test(reference))continue;
  const k=key(reference),existing=items.get(k);
  if(existing)existing.count++;else items.set(k,{original,reference,count:1});
 }
 return [...items.values()].sort((a,b)=>b.count-a.count).slice(0,3).map(({original,reference})=>({original,reference}));
}
