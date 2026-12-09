import type {PublishedCourse} from '../classroom-contract';
import type {ReadingActivity} from '../types';

export const robotPages: PublishedCourse['pages'] = [
  {id:'robot-predict', image:'/course-assets/robot-v3/observe.webp', width:1440, height:960, objects:[
    {id:'wings', label:'near wing', chinese:'近侧机翼', box:{x:.075,y:.22,w:.39,h:.24}},
    {id:'body', label:'body', chinese:'机身', box:{x:.44,y:.16,w:.25,h:.23}},
    {id:'tail', label:'tail', chinese:'尾部', box:{x:.32,y:.075,w:.13,h:.11}},
  ]},
  {id:'robot-read', image:'/course-assets/robot-v3/research.webp', width:1440, height:960, objects:[
    {id:'news-passage',label:'research passage',chinese:'研究短文',box:{x:.048,y:.23,w:.47,h:.50}},
    {id:'wingbeat',label:'wingbeat',chinese:'拍翼节奏',box:{x:.61,y:.45,w:.32,h:.24}},
  ]},
  {id:'robot-tests', image:'/course-assets/robot-v3/compare.webp', width:1440, height:960, objects:[
    {id:'wide-wing',label:'wide wing results',chinese:'宽翼记录',box:{x:.05,y:.419,w:.895,h:.105}},
    {id:'narrow-wing',label:'narrow wing results',chinese:'窄翼记录',box:{x:.05,y:.526,w:.895,h:.104}},
  ]},
  {id:'robot-mission', image:'/course-assets/robot-v3/redesign.webp', width:1440, height:960, objects:[
    {id:'joint',label:'folding joint',chinese:'转轴',box:{x:.202,y:.37,w:.12,h:.20}},
    {id:'limits',label:'mission limits',chinese:'任务条件',box:{x:.46,y:.39,w:.49,h:.14}},
  ]},
];

type Activity = [id:string, page:string, phase:ReadingActivity['phase'], question:string,
  label:string, passage:string, goal:string, notes:string, followUp:string];

const observation = 'A long wing can help this machine glide. Now imagine its wingtip dipping into the water. This is a concept illustration.';
const research = 'Diving birds gave engineers a puzzle. How can one pair of wings work in air and in water? A research team built a robot with flexible wings. It could fly, swim and leave the water again. It changed how fast its wings beat. It did all this without folding them.';
const tests = 'Invented classroom data. Same load and launch height; same underwater tow speed. Wide wing: 8 m glide, 6 N pull. Narrow wing: 5 m glide, 3 N pull. A smaller pull means less resistance. The first trip requires a 4 m glide and a long underwater tow.';
const mission = 'New brief: glide at least 7 m and need no more than 4 N of pull. Wide wing: 8 m / 6 N. Narrow wing: 5 m / 3 N. Neither fixed wing meets both limits. The folding joint is an imagined design, not a feature of the research robot.';

export const robotActivities: Activity[] = [
  ['robot-welcome','robot-predict','predict','What do you think will happen when the wingtip touches water?','观察入水的一刻',observation,
    'Offer a prediction about the contact with water.','Let the learner look first. If stuck, offer slow down or keep gliding. Accept a word, a gesture described aloud or uncertainty; then connect it to one visible detail.','Which detail caught your eye?'],
  ['robot-clues','robot-predict','explain','Which part of the picture supports your idea?','给猜想找一条线索',observation,
    'Separate an observation from a prediction.','Build on their actual answer. Water spray near the wingtip is visible; future motion is a guess. If they guess the wing folds, keep that hypothesis open for the research page.','What would the next picture need to show?'],
  ['robot-discovery','robot-read','read','What did the real robot change when it moved between air and water?','用研究短文核对猜想',research,
    'Identify the change in wingbeat and distinguish bending from folding.','Offer to read aloud, then pause. Accept “speed” and model “It changed its wingbeat.” Invite a confident learner to compare that with their prediction. The paper describes flexible wings; the folding joint later is our design exercise.','Would a stiff wing behave the same way? How could we check?'],
  ['robot-compare','robot-tests','explain','Both wings can reach the first pier. Which would you pack for the long tow?','用数据做一次取舍',tests,
    'Use a measurement in a reasoned choice.','Read only the row they need. 5 m and 8 m both clear 4 m. The narrow wing needs 3 N rather than 6 N. A wide-wing choice can favour a glide margin; ask about its cost. Treat these figures as practice data only.','Which number makes your case?'],
  ['robot-mission','robot-mission','design','Now the pier is seven metres away. Would you keep your first design?','条件改变后修改设计',mission,
    'Notice why each fixed wing misses one limit; propose a change.','Point to the two limits when helpful. Folding, bending or changing rhythm are proposals to test. Do not say any proposal has passed. With a beginner, compare just one row first.','How would you tell if your change worked?'],
  ['robot-chat','robot-mission','chat','You have one afternoon at the test tank. What should your team try first?','为自己的方案设计检验',mission,
    'Give a test or ask a new question about the design.','If they want a fair test, hold load, launch height and tow speed steady. Check both limits. Follow a new idea, doubt or question. Offer a short sentence frame only if helpful. Keep the conversation open until the learner chooses to finish.','You could start with “I would change … and measure …”'],
];
