import type {TopicCard} from './topic-learning';

const exhibits:Record<string,{name:string;group:string;question:string;model?:string}>={
 'whale-snot-drones':{name:'鲸鱼的一口气',group:'海洋',question:'无人机能从水雾里采到什么？',model:'model'},
 'topic-robot':{name:'水陆机器人',group:'工程',question:'同一双机翼，怎样既能飞又能游？',model:'robot'},
 'moon-soil-potatoes':{name:'月壤里的土豆',group:'太空',question:'如果把土豆种进模拟月壤，它会发芽吗？',model:'moon'},
 'fruit-eating-dinosaur':{name:'吃水果的恐龙',group:'古生物',question:'一颗牙齿，能告诉我们恐龙吃过什么吗？',model:'dino'},
 'seal-pup-camera':{name:'海豹的相机',group:'海洋',question:'从海豹的视角看过去，海岸是什么样的？',model:'seal'},
 'topic-picnic':{name:'一起准备一次野餐',group:'生活',question:'如果明天去野餐，你会带什么？'},
 'hera-asteroid-crater':{name:'小行星上的坑',group:'太空',question:'小行星上那个大坑是怎么来的？'},
 'spix-macaw-hope':{name:'蓝鹦鹉破壳了',group:'自然',question:'一只小鹦鹉出生，为什么会让人这么高兴？'},
};
export function shelfCard(topic:TopicCard){
 const item=exhibits[topic.id];
 return {name:item?.name??topic.title,group:item?.group??topic.categoryLabel,question:item?.question??topic.preview.passage.match(/[^。！？.!?]*[?？]/u)?.[0]?.trim()??'看这张图，你最想知道什么？',image:item?.model?`/topic-assets/museum/${item.model}.webp`:topic.coverImage};
}
export function orderShelf(topics:TopicCard[]){
 const ids=Object.keys(exhibits),rank=(id:string)=>ids.includes(id)?ids.indexOf(id):ids.length;
 return [...topics].sort((a,b)=>rank(a.id)-rank(b.id));
}
