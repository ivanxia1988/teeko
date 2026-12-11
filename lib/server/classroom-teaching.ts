import type { LessonStep } from '../types';
import {isReadingStep} from '../classroom-reading';

export const normalizeClassroomSpeech=(text:string)=>text.toLowerCase().replace(/[^a-z\u4e00-\u9fff ]/g,' ').replace(/\s+/g,' ').trim();

function learnerCameraWords(text:string){
 // A quoted practice sentence alone is not permission to use the camera.
 const input=normalizeClassroomSpeech(text.replace(/"[^"]*"|“[^”]*”|「[^」]*」|『[^』]*』|(?<![\p{L}\p{N}])'[^'\r\n]*'(?![\p{L}\p{N}])/gu,' '));
 // Strip only bounded conversational fillers before matching the entire remaining request.
 return {english:input.replace(/^(?:(?:mm|hmm|um|uh|okay|ok|yeah|yes|good|now) ){1,4}/,'').replace(/^(?:hey )?(?:teeko|teacher) /,'').replace(/^please | please$/g,''),
  chinese:input.replace(/ /g,'').replace(/^(?:嗯|呃|诶|哎|好的|好吧|好呀|teeko老师|老师|teeko){1,4}/,'')};
}

function asksAboutOwnAppearance({english,chinese}:ReturnType<typeof learnerCameraWords>){
 const en=english.replace(/(?: (?:right now|now|today|on (?:the )?camera)){1,2}$/,'');
 if(/^(?:how (?:do )?i look|what (?:do )?i look like|what does my face look like)$/.test(en))return true;
 if(/^(?:(?:can|could|would) you (?:please )?)?(?:look at me and )?(?:tell me|describe|see) (?:what i look like|how i look|my appearance)$/.test(en))return true;
 const zh=chinese.replace(/(?:好不好|可以吗|好吗|吗|么|吧|呀|啊|呢|呗){1,2}$/,'');
 const subject=zh.replace(/^(?:请)?你?(?:现在)?(?:可以|可不可以|能不能|能否|能)?(?:帮我)?(?:来)?(?:看一看|看看|看一下|看下|看见|看到|看|说说|告诉我|描述一下|描述)/,'');
 if(/^我(?:现在|今天)?(?:(?:是)?长(?:得)?(?:什么样子?|啥样子?|怎么样)|看起来(?:是)?(?:什么样子?|啥样子?|怎么样)|是(?:什么样子?|啥样子?))(?:的)?$/.test(subject))return true;
 return subject!==zh&&/^我(?:现在|今天)?的(?:样子|样貌|长相|外貌|外表)$/.test(subject);
}

export function requestedLearnerAppearance(text:string):boolean{
 return asksAboutOwnAppearance(learnerCameraWords(text));
}

/** Require a direct request about the learner camera, not a lesson illustration. */
export function requestedLearnerCamera(text:string):boolean{
 const words=learnerCameraWords(text);
 if(asksAboutOwnAppearance(words))return true;
 const {english,chinese}=words;
 const look=english.match(/^(?:(?:can|could|would) you )?(?:look at|take a look at) (?:this(?: thing)?|what i(?: am| m) (?:holding|showing))(?=$| )/);
 if(look&&/^(?:now|in my hand|on camera|what (?:is it|is this|do you see|colou?r is it)|can you see it)?$/.test(english.slice(look[0].length).trim()))return true;
 if(/^(?:can|could|do) you see (?:me|my face|my camera|(?:what|the thing) i am (?:holding|showing))(?: now| on (?:my|the) camera| in (?:my|the) video)?$/.test(english))return true;
 if(/^(?:what (?:can|do) you see (?:in|on|through|from) (?:my|the) (?:camera|video)(?: now)?|what (?:am i|i m|i am) (?:holding|showing)(?: (?:up|now|on camera|in my hand))?|look (?:in|at) my camera)$/.test(english))return true;
 // ASR may remove punctuation between an invitation and the child's follow-up.
 // Match the addressee and a physical referent; quoted speech and textbook objects stay ordinary turns.
 const lookAt=chinese.match(/^(?:请)?你?(?:可以|能不能|能)?(?:看一下|看看|看下|看)(?:这个|我(?:手里|手上)(?:拿着|拿的|的)?(?:这个|东西))/);
 if(lookAt){
  const followup=chinese.slice(lookAt[0].length).replace(/^(?:啊|呀|哇|哦)/,'').replace(/(?:好不好|好么|好吗|可以吗|吗|吧|呀|啊|呢|哦)$/,'');
  const aboutView=followup.replace(/^(?:请)?(?:你)?(?:告诉我|说说|描述一下)/,'');
  if(/^(?:现在)?(?:我的?)?(?:(?:摄像头|镜头|视频)(?:的?画面)?|画面)(?:里(?:面)?|中|前面?)(?:现在)?(?:你)?(?:能|可以)?(?:看见|看到|有)(?:了|些)?(?:什么|啥)(?:东西)?$/.test(aboutView))return true;
  if(/^(?:这?(?:是(?:什么|啥)|是什么颜色)|你(?:觉得|猜)(?:这)?是什么|(?:请)?你?(?:看一下|看看|看下|看)我(?:手里|手上)(?:拿着|拿的|的)?(?:这个|东西)|我(?:手里|手上)拿的是什么)?$/.test(followup))return true;
 }
 return /^(?:请)?你?(?:(?:现在)?(?:能|可以|有)?(?:看见|看到|看得见)(?:我|我的脸)(?:吗|么|了吗)|(?:能|可以)?(?:看见|看到|看得见)(?:摄像头|镜头|视频)里(?:的)?我(?:吗|么|了吗)|(?:看下|看看|看一下)?(?:我的)?(?:摄像头|镜头|视频)里(?:你)?(?:能)?(?:看到|有)(?:什么|啥)|我(?:手上|手里)?拿(?:着|的)?(?:什么|啥))$/.test(chinese);
}

/** Controls require a complete request; words inside a story cannot move a task. */
export function classroomControl(text:string):'skip'|'pause'|null{
 const input=normalizeClassroomSpeech(text);
 if(/^(?:(?:please|can we|let s) )?(?:stop|pause)(?: please)?$|^(?:暂停|停一下|停止)$/.test(input))return 'pause';
 if(/^(?:please )?(?:skip|next)(?: this| one| question| please)?$|^(?:can we|let s) skip(?: this)?$|^(?:跳过|换一题|不想重复了)$/.test(input))return 'skip';
 return null;
}
/** Reading navigation is opt-in per activity; the existing picture-course controls stay unchanged. */
export function readingNavigation(text:string):'next'|'skip'|null{
 const input=normalizeClassroomSpeech(text);
 if(/^(?:please )?next(?: one| question| page| paragraph| part| section)?(?: please)?$/.test(input)||/^(?:(?:let s|can we|could we) )?(?:read|go to|move to|continue to|continue with) (?:the )?next (?:page|paragraph|part|section)(?: please)?$/.test(input)||/^(?:(?:let s|can we) )?(?:continue reading|read on)(?: please)?$/.test(input)||/^(?:请)?(?:下一段|下一页|下一个|继续读|继续阅读|读下一段|读下一页)(?:吧|好吗|可以吗)?$/.test(input))return 'next';
 return classroomControl(text)==='skip'?'skip':null;
}
export function spokenReadingPageTurn(text:string):boolean{
 return readingNavigation(text)==='next'&&/\bpage\b|下一页/.test(normalizeClassroomSpeech(text));
}

/** A later teacher acknowledgment cannot answer a question on the learner's behalf. */
export function topicTeacherInvitation(text:string):string|null{
 const sentences=text.match(/[^.!?。！？]+[.!?。！？]*/gu);
 const invitation=/^(?:(?:now|okay|so|well|and)[, ]+)*(?:please )?(?:tell me|go ahead|your turn|you try\b|have a go|try (?:it|saying|reading|repeating)|(?:can|could|would|do|did|have|will) you\b|(?:what|why|how|when|where|which|who) (?:is|are|can|could|did|do|does|would|will)\b|say (?:it|this|that|the|with me|after me)\b|repeat (?:it|this|that|after me)\b|请(?:你)?(?:说|读|跟|试)|轮到你|跟我读|试着说|你来|告诉我)/iu;
 return sentences?.map(sentence=>sentence.trim()).findLast(sentence=>/[?？][!！?？]*$/.test(sentence)||invitation.test(sentence))??null;
}
const escape=(value:string)=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const plural=(word:string)=>word.endsWith('y')?`${escape(word.slice(0,-1))}(?:y|ies)`:`${escape(word)}s?`;

/** These explicit requests need a response, not an automatic reading-task completion. */
export function isReadingSupportRequest(text:string):boolean{
 // A quoted exercise is not a request; an independent request may follow an acknowledgment.
 const unquoted=text.replace(/"[^"]*"|“[^”]*”|「[^」]*」|『[^』]*』|(?<![\p{L}\p{N}])'[^'\r\n]*'(?![\p{L}\p{N}])/gu,' ');
 if(/[?？]\s*$/.test(unquoted))return true;
 return unquoted.split(/[.!?。！？;；]+/u).some(sentence=>{
  // ASR may keep a same-word restart ("gi- give"); normalize only this guard, not saved evidence.
  const input=normalizeClassroomSpeech(sentence.replace(/\b([a-z]+)-\s+(?=\1[a-z]+\b)/gi,''));
  if(/^(?:(?:can|could|would|will|do|does|did|is|are|was|were|have|has|should|may|might) (?:i|you|he|she|it|we|they|this|that|there|the|a|an)\b|(?:what|why|how|where|when|who|which)\b)/.test(input))return true;
  if(/^(?:i (?:don t|do not|won t|will not|can t|cannot) (?:want to )?(?:read|repeat|say|speak|try)|i (?:don t|do not) (?:know|understand)(?: it|this|that|yet)?$)/.test(input))return true;
  if(/^(?:(?:please )?(?:you (?:read|say)|read (?:it|this)|say (?:it|this))|(?:please )?(?:help(?: me)?|give me (?:a hint|more time)|wait)(?: please)?$|i need (?:help|a hint|more time)$|(?:this|it) is too (?:hard|difficult)$|too (?:hard|difficult)$|a hint(?: please)?$)/.test(input))return true;
  return /^(?:我不想(?:读|念|说|重复)|我(?:不会|没听懂|不懂|不知道)|(?:请)?你(?:来)?读|(?:请)?帮我(?:读|念)|(?:请)?给我(?:一个)?提示|等等|等一下)/.test(input);
 });
}

export function matchesAuthoredRepeatPhrase(step:LessonStep,text:string):boolean{
 if(!isReadingStep(step)||step.kind!=='speak'||step.reading.phase!=='read'||!step.id.startsWith('repeat-'))return false;
 if(classroomControl(text)||readingNavigation(text)||isReadingSupportRequest(text))return false;
 const normalizePhrase=(value:string)=>value.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu,' ').trim();
 // In authored repeat activities the first passage phrase is the short model to echo.
 const phrase=normalizePhrase(step.reading.passage.trim().split(/[.!?。！？](?:\s|$)|[\r\n]/u,1)[0]);
 return !!phrase&&phrase.split(' ').length<8&&normalizePhrase(text)===phrase;
}

/** Conservative task evidence, separate from the tutor's unrestricted conversation. */
export function spokenTaskAttempt(step:LessonStep,text:string,words:string[]):'correct'|'retry'|'conversation'{
 if(isReadingStep(step))return 'conversation';
 if(step.kind!=='speak'||!step.expected)return 'conversation';
 const input=normalizeClassroomSpeech(text),alternatives=step.expected.split('|').map(normalizeClassroomSpeech);
 if(!input)return 'conversation';
 const negative=/\b(not|no|never|don t|doesn t|can t|cannot|won t|skip|help|wait|stop|maybe|or)\b|不|没|别|跳过|不会|等等/.test(input);
 if(step.id==='invite-friend'){
  const invitation=/^(?:(?:let s|let us|shall we) (?:have|go on|go for) (?:a|our) picnic|(?:would you like|do you want) to (?:have|go on|go for|join|join us for) (?:a|our|the|my) picnic|come to (?:my|our|the) picnic)(?: (?:in|at|by) (?:the |a |our |my )?[a-z]+(?: [a-z]+){0,3})?$/;
  const polite=input.replace(/^please /,'').replace(/ please$/,'');
  if(!negative&&(alternatives.includes(polite)||invitation.test(polite)))return 'correct';
  return input==='picnic'||/^(?:let s|let us|shall we)\b.*\bpicnic$/.test(input)?'retry':'conversation';
 }
 if(/^(?:can|could|would|will|do|does|did|is|are|what|why|how|where|when|who)\b/.test(input))return 'conversation';
 const fruitPattern=words.map(plural).join('|');
 const fruitCount=words.filter(word=>new RegExp(`\\b${plural(word)}\\b`).test(input)).length;
 const fruit=`(?:an? |the )?(?:(?:red|yellow|green|sweet) )?(?:${fruitPattern})`;
 const naming=new RegExp(`^(?:(?:it is|it s|this is|that is|i found|i see|i can see) )?${fruit}$`);
 const choice=new RegExp(`^(?:i (?:like|love|want|choose|would take|will take)|my (?:favorite|favourite) fruit is) ${fruit}(?: because [a-z ]{1,80})?$`);
 const packing=new RegExp(`^i (?:will bring|ll bring|would bring|d bring|will pack|ll pack|want to bring|am bringing) ${fruit}(?: (?:to|for) (?:our |the |a )?picnic)?$`);
 let answer=false;
 if(step.id==='pack-picnic')answer=packing.test(input)&&fruitCount===1;
 else if(step.id==='my-choice'&&step.expected==='apple|banana|strawberry')answer=choice.test(input)&&fruitCount===1;
 else {
  const target=alternatives.some(word=>new RegExp(`\\b${plural(word)}\\b`).test(input));
  answer=target&&fruitCount===1&&(naming.test(input)||choice.test(input));
 }
 if(answer&&!negative)return 'correct';
 const attempted=fruitCount>0&&(naming.test(input)||choice.test(input)||packing.test(input)||input.split(' ').length<=2||(fruitCount>1&&input.split(' ').length<=5)||/^(?:not|no|maybe|it is|it s|this is|that is|i like|i love|i will bring|i want to bring)\b/.test(input));
 return attempted?'retry':'conversation';
}
