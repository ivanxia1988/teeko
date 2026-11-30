import {z} from 'zod';

export const CLASSROOM_INPUT_DIAGNOSTIC_WINDOW_MS=5000;
export const CLASSROOM_INPUT_DISCARD_REASONS=['no_recent_audio','context_changed','overflow','empty','stale','duplicate','not_current','unverified'] as const;
export type ClassroomInputDiscardReason=typeof CLASSROOM_INPUT_DISCARD_REASONS[number];
const count=z.number().int().min(0).max(12000),dbfs=z.number().int().min(-120).max(0);
export const classroomInputStatsSchema=z.object({
 windowMs:z.number().int().min(0).max(60000),frameCount:count,
 rawAudibleFrames:count,filteredAudibleFrames:count,detectedSpeechFrames:count,
 filter:z.enum(['active','baseline','mixed']),
 rawMinDbfs:dbfs.optional(),rawMaxDbfs:dbfs.optional(),filteredMinDbfs:dbfs.optional(),filteredMaxDbfs:dbfs.optional(),
 maxFrameGapMs:z.number().int().min(0).max(60000),asrReceived:count,asrRecovered:count.optional(),asrAccepted:count,asrDiscarded:count,
 discardReasons:z.array(z.object({reason:z.enum(CLASSROOM_INPUT_DISCARD_REASONS),count}).strict()).max(CLASSROOM_INPUT_DISCARD_REASONS.length),
}).strict();
export type ClassroomInputStats=z.infer<typeof classroomInputStatsSchema>;
export function sanitizeClassroomInputStats(value:unknown):ClassroomInputStats|undefined{const parsed=classroomInputStatsSchema.safeParse(value);return parsed.success?parsed.data:undefined;}
export function inputDiagnosticsNeedAttention(stats:ClassroomInputStats){return stats.frameCount===0||stats.asrDiscarded>0||stats.rawAudibleFrames>0&&stats.filteredAudibleFrames===0;}
export function describeClassroomInput(stats:ClassroomInputStats){
 const level=(value:number|undefined)=>value===undefined?'未记录':`${value} dBFS`;
 const reasonLabels:Record<ClassroomInputDiscardReason,string>={no_recent_audio:'没有近期音频',context_changed:'课堂内容已切换',overflow:'转写超出长度',empty:'没有有效文字',stale:'超过有效时间',duplicate:'重复转写',not_current:'不属于当前话轮',unverified:'输入尚未确认'};
 return `收到 ${stats.frameCount} 帧；处理前/后最高音量 ${level(stats.rawMaxDbfs)} / ${level(stats.filteredMaxDbfs)}；检测到开口 ${stats.detectedSpeechFrames} 帧。转写片段 ${stats.asrReceived}，轻声接纳 ${stats.asrRecovered??0}，完整回答 ${stats.asrAccepted}，丢弃 ${stats.asrDiscarded}${stats.discardReasons.length?`（${stats.discardReasons.map(item=>`${reasonLabels[item.reason]} ${item.count}`).join('、')}）`:''}。`;
}
