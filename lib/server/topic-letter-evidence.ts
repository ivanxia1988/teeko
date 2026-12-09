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
