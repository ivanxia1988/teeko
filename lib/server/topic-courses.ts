import type {PublishedCourse} from '../classroom-contract';
import type {LessonStep,ReadingActivity} from '../types';
import {TOPIC_CATALOG} from '../topic-learning';
import {robotPages, robotActivities} from './robot-engineering-lesson';

const voiceNotes=(notes:string)=>`Voice only. Never ask the learner to click or draw. Use highlight_objects to point while explaining. ${notes}`;
function step(id:string,pageId:string,phase:ReadingActivity['phase'],english:string,chinese:string,passage:string,goal:string,notes:string,followUp:string):LessonStep{
 return{id,kind:phase==='chat'?'listen':'speak',pageId,targetId:null,expected:null,english,chinese,hint:followUp,
  reading:{phase,passage,goal,teacherNotes:voiceNotes(notes),followUp}};
}
const robot=TOPIC_CATALOG[0],picnic=TOPIC_CATALOG[1];
export const TOPIC_ROBOT_COURSE:PublishedCourse={
 id:robot.id,version:'3',title:robot.title,subtitle:robot.subtitle,description:robot.description,durationMinutes:robot.durationMinutes,sessionLimitSeconds:1200,
 objectives:robot.objectives,words:robot.words,
 reading:{sourceTitle:robot.source!.title,sourceUrl:robot.source!.url,attribution:'Research summary adapted from the MIT repository. The wing tests and folding-joint design brief are classroom scenarios.'},
 pages:robotPages,steps:robotActivities.map(activity=>step(...activity)),

};
export const TOPIC_PICNIC_COURSE:PublishedCourse={
 id:picnic.id,version:'1',title:picnic.title,subtitle:picnic.subtitle,description:picnic.description,durationMinutes:picnic.durationMinutes,sessionLimitSeconds:900,
 objectives:picnic.objectives,words:picnic.words,
 pages:[{id:'picnic-table',image:'/course-assets/picnic-v1.svg',width:900,height:720,objects:[
  {id:'apple',label:'apple',chinese:'苹果',box:{x:.15,y:.32,w:.22,h:.34}},
  {id:'banana',label:'banana',chinese:'香蕉',box:{x:.40,y:.32,w:.23,h:.34}},
  {id:'strawberry',label:'strawberry',chinese:'草莓',box:{x:.68,y:.32,w:.21,h:.34}},
 ]}],
 steps:[
  step('picnic-welcome','picnic-table','predict','Hi! How are you today? Let us plan a picnic. Which fruit do you like?','聊聊喜欢的水果',picnic.preview.passage,'Greet and invite one personal fruit choice.','Greet briefly, name one fruit and visibly mark it. Accept a word or gesture described in speech. Offer a short sentence if helpful.','You can say: I like apples.'),
  step('picnic-choice','picnic-table','explain','I like apples. What would you bring to our picnic?','说说野餐想带什么',picnic.preview.passage,'Express a personal choice in a short phrase or sentence.','Use the picture to name fruit. Model I will bring… and ask one genuine follow-up. Other food choices are welcome.','Why would you bring that?'),
  step('picnic-invite','picnic-table','design','Imagine I am your friend. How would you invite me to your picnic?','邀请朋友一起野餐',"Let's have a picnic!",'Try a friendly invitation.','Give one example naturally, then invite a personal version. No exact recitation required; respect refusal and continue the plan.','You could say: Would you like to have a picnic?'),
  step('picnic-plan','picnic-table','retell','Where shall we go for our picnic, and what would you like to do there?','一起完成野餐计划',picnic.preview.passage,'Share one plan or question about the picnic.','Follow their place and activity. One idea is enough. Model one clear useful sentence repair without assessing pronunciation.','You can start with: I would like to…'),
  step('picnic-chat','picnic-table','chat','What else would you like to tell me about your picnic?','继续聊聊你的计划',picnic.preview.passage,'Enjoy learner-led conversation.','Keep listening and follow curiosity. Do not end automatically, count answers or require repetition. Offer a concrete expression based on their words.','What would make it a fun day?'),
 ],
};
export const TOPIC_COURSES:PublishedCourse[]=[TOPIC_ROBOT_COURSE,TOPIC_PICNIC_COURSE];
