import type {ClassroomSnapshot,PublishedCourse} from './classroom-contract';
import type {LessonStep,ReadingActivity,ReadingMark} from './types';

export function isReadingStep(step:LessonStep|undefined):step is LessonStep&{reading:ReadingActivity}{return !!step?.reading;}
export function isOpenClassroomConversation(step:LessonStep|undefined){return !!step&&step.kind==='listen'&&(step.id==='picnic-chat'||step.reading?.phase==='chat');}
const normalize=(text:string)=>text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu,' ').replace(/\s+/g,' ').trim();
/** A long verbatim recital is participation, never evidence of understanding. */
export function isReadingRecital(step:LessonStep|undefined,text:string){
 if(!isReadingStep(step))return false;
 const input=normalize(text),passage=normalize(step.reading.passage);
 return passage.split(' ').length>=8&&input===passage;
}
/** The same small reference reaches live speech and semantic assessment. */
export function classroomReadingReference(snapshot:ClassroomSnapshot):ReadingActivity|null{
 const step=snapshot.course.steps[snapshot.stepIndex];if(!isReadingStep(step))return null;
 const reading=step.reading;
 return{phase:reading.phase,passage:reading.passage.slice(0,500),goal:reading.goal.slice(0,260),teacherNotes:reading.teacherNotes.slice(0,380),followUp:reading.followUp.slice(0,160)};
}
export function courseReadingSource(course:Pick<PublishedCourse,'reading'>):NonNullable<PublishedCourse['reading']>|null{
 const source=course.reading;if(!source||!source.sourceTitle.trim()||source.sourceTitle.length>200||source.attribution.length>300||source.sourceUrl.length>2048)return null;
 try{const url=new URL(source.sourceUrl);return url.protocol==='https:'&&!url.username&&!url.password?source:null;}catch{return null;}
}
export function nextTeachingPageStep(steps:readonly Pick<LessonStep,'pageId'>[],stepIndex:number):number|null{
 const page=steps[stepIndex]?.pageId;
 if(!page)return null;
 const index=steps.findIndex((step,index)=>index>stepIndex&&step.pageId!==page);
 return index<0?null:index;
}

// The immutable first whale package predates authored marks.
const whaleV1Marks:Readonly<Record<string,readonly ReadingMark[]>>={
 'spot-the-spray':[{objectId:'blow',speaker:'teacher',phrases:['spray','blow','水雾']},{objectId:'drone',speaker:'learner',phrases:['drone','drones','无人机']}],
 'read-the-news':[{objectId:'news-passage',speaker:'teacher',phrases:['near the coast','scientists flew drones','加拿大海岸','加拿大沿海']}],
 'explain-sample':[{objectId:'sample',speaker:'teacher',phrases:['sample','samples','样本']}],
 'family-or-friends':[{objectId:'big-question',speaker:'teacher',phrases:['family or friends','families or friends','family and friends','家人还是朋友','亲属还是朋友']}],
};

export function classroomSpeechMarkPlan(snapshot:ClassroomSnapshot):readonly ReadingMark[]{
 const step=snapshot.course.steps[snapshot.stepIndex];
 if(!isReadingStep(step))return [];
 const page=snapshot.course.pages.find(item=>item.id===step.pageId);
 if(!page)return [];
 const declared=step.reading.marks??(snapshot.course.id==='whale-snot-drones'&&snapshot.course.version==='1'?whaleV1Marks[step.id]:undefined);
 if(declared)return declared.filter(mark=>page.objects.some(object=>object.id===mark.objectId));
 const target=page.objects.find(object=>object.id===step.targetId);
 if(!target)return [];
 const names=target.label.split(/[()]/).map(value=>value.trim()).filter(Boolean);
 const phrases=[...names,target.chinese];
 for(const name of names)if(/^[a-z][a-z ]*[a-z]$/i.test(name)&&!/s$/i.test(name))phrases.push(name+'s');
 if(step.reading.phase==='read'){
  const beginning=step.reading.passage.trim().split(/\s+/u).slice(0,5);
  if(beginning.length>=4)phrases.push(beginning.join(' '));
 }
 return [{objectId:target.id,speaker:'teacher',phrases}];
}

export function classroomSpeechMarkTargets(snapshot: ClassroomSnapshot): readonly string[] {
 return [...new Set(classroomSpeechMarkPlan(snapshot).map(mark=>mark.objectId))];
}
