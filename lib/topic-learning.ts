import {z} from 'zod';
import type {PublishedCourse} from './classroom-contract';

export const topicIdSchema=z.string().max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const topicCardSchema=z.object({
 id:topicIdSchema,title:z.string(),subtitle:z.string(),description:z.string(),
 category:z.enum(['science','life']),categoryLabel:z.string(),difficulty:z.enum(['starter','intermediate']),difficultyLabel:z.string(),
 durationMinutes:z.number().positive(),coverImage:z.string(),objectives:z.array(z.string()),words:z.array(z.string()),
 preview:z.object({image:z.string(),width:z.number().positive(),height:z.number().positive(),passage:z.string(),heading:z.string().optional()}),
 source:z.object({title:z.string(),url:z.string().url()}).nullable(),
});
export type TopicCard=z.infer<typeof topicCardSchema>;
export type TopicDefinition=TopicCard;

const illustratedTopics=new Set([
 'topic-robot','topic-picnic','whale-snot-drones','fruit-eating-dinosaur',
 'hera-asteroid-crater','moon-soil-potatoes','seal-pup-camera','spix-macaw-hope',
]);

export function topicCoverArtwork(id:string) {
 if(!illustratedTopics.has(id))return undefined;
 return {image:`/topic-assets/${id}-cover.webp`,width:1536,height:1024};
}

export function withTopicCoverArtwork(card:TopicCard,cover?:PublishedCourse['cover']):TopicCard {
 const artwork=cover??topicCoverArtwork(card.id);
 return artwork ? {...card,coverImage:artwork.image,preview:{...card.preview,...artwork}} : card;
}

export const TOPIC_CATALOG=([
 {
  id:'topic-robot',title:'会飞又会游的机器人',subtitle:'One wing, two worlds',
  description:'从一只掠过水面的机器人出发，读研究短文、比较两种机翼的测试记录，再为改变的任务设计一次检验。',
  category:'science',categoryLabel:'科技',difficulty:'intermediate',difficultyLabel:'进阶表达',durationMinutes:20,
  coverImage:'/topic-assets/topic-robot-cover.webp',
  objectives:['用图中的一个细节支持猜想','用测试数据解释机翼的取舍','改变方案并说出检验标准'],
  words:['wings','flexible','glide','drag','force','trade-off'],
  preview:{image:'/topic-assets/topic-robot-cover.webp',width:1536,height:1024,heading:'One wing, two worlds',passage:'A long wing can help this machine glide. What might happen when its wingtip dips into the water?'},
  source:{title:'Leaping out of the water: Aerial-aquatic locomotion with flapping wings',url:'https://dspace.mit.edu/entities/publication/a8ca74c5-9e2a-42f3-9ddf-636701e91ae2'},
 },
 {
  id:'topic-picnic',title:'一起准备一次野餐',subtitle:"Let's plan a picnic",
  description:'聊聊喜欢的水果，邀请 Teeko 一起野餐，再说说你想带什么。',
  category:'life',categoryLabel:'生活',difficulty:'starter',difficultyLabel:'基础开口',durationMinutes:15,
  coverImage:'/course-assets/picnic-v1.svg',objectives:['说出自己喜欢的水果','邀请朋友一起野餐','用短句介绍自己的野餐计划'],
  words:['apple','banana','strawberry','like','bring'],
  preview:{image:'/course-assets/picnic-v1.svg',width:900,height:720,heading:"Let's have a picnic!",passage:'I like apples. What would you bring to our picnic?'},source:null,
 },
] satisfies TopicCard[]).map(card=>withTopicCoverArtwork(card));
const topicIds=new Set<string>(TOPIC_CATALOG.map(topic=>topic.id));
export const hasWhalePictureOpening=(course:Pick<PublishedCourse,'id'|'version'>):boolean=>course.id==='whale-snot-drones'&&course.version==='4';
export const isTopicCourseId=(id:string):boolean=>topicIds.has(id);
export const isTopicCourse=(course:Pick<PublishedCourse,'id'|'topic'>):boolean=>Boolean(course.topic)||isTopicCourseId(course.id);
export const getTopic=(id:string):TopicCard|undefined=>TOPIC_CATALOG.find(topic=>topic.id===id);
export const topicCatalogResponseSchema=z.object({ok:z.literal(true),topics:z.array(topicCardSchema)});
const cursorSchema=z.object({endedAt:z.string().datetime(),id:z.string().uuid()}).strict();
export type TopicHistoryCursor=z.infer<typeof cursorSchema>;
export function encodeTopicHistoryCursor(input:TopicHistoryCursor):string{
 return btoa(JSON.stringify(cursorSchema.parse(input))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
export function decodeTopicHistoryCursor(value:string):TopicHistoryCursor|null{
 try{
  if(!/^[A-Za-z0-9_-]{1,512}$/.test(value))return null;
  const base64=value.replaceAll('-','+').replaceAll('_','/');
  const parsed=cursorSchema.safeParse(JSON.parse(atob(base64.padEnd(Math.ceil(base64.length/4)*4,'='))));
  return parsed.success&&encodeTopicHistoryCursor(parsed.data)===value?parsed.data:null;
 }catch{return null;}
}
const historyQuerySchema=z.object({pageSize:z.coerce.number().int().min(1).max(20).default(6),cursor:z.string().max(512).optional()}).strict();
export function parseTopicHistoryQuery(input:unknown):{ok:true;query:{pageSize:number;cursor:TopicHistoryCursor|null}}|{ok:false}{
 const parsed=historyQuerySchema.safeParse(input);if(!parsed.success)return{ok:false};
 const cursor=parsed.data.cursor===undefined?null:decodeTopicHistoryCursor(parsed.data.cursor);
 if(parsed.data.cursor!==undefined&&!cursor)return{ok:false};
 return{ok:true,query:{pageSize:parsed.data.pageSize,cursor}};
}
export const topicHistoryRecordSchema=z.object({
 id:z.string().uuid(),courseId:topicCardSchema.shape.id,courseTitle:z.string(),coverImage:topicCardSchema.shape.coverImage.optional(),startedAt:z.string().datetime(),endedAt:z.string().datetime(),
 endReason:z.enum(['manual','content_completed','time_limit','daily_limit']),elapsedSeconds:z.number().nonnegative(),
 adviceStatus:z.enum(['pending','ready','unavailable']),noteCount:z.number().int().nonnegative(),
});
export const topicHistoryResponseSchema=z.object({
 ok:z.literal(true),records:z.array(topicHistoryRecordSchema).max(20),
 nextCursor:z.string().refine(value=>decodeTopicHistoryCursor(value)!==null).nullable(),
 activeClassroom:z.object({id:z.string().uuid(),courseId:z.string(),status:z.enum(['preflight','active','paused']),provider:z.enum(['qwen','openai','grok'])}).nullable(),
});
export type TopicHistoryResponse=z.infer<typeof topicHistoryResponseSchema>;
export type TopicHistoryRecord=z.infer<typeof topicHistoryRecordSchema>;
