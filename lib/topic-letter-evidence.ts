import {z} from 'zod';

const topicLetterTurnSchema=z.object({
 stepId:z.string().min(1).max(80),
 term:z.string().max(32).regex(/^[a-z][a-z ’'-]*$/iu).nullable(),
 kind:z.enum(['reply','question','support','repeat']),
}).strict();
export type TopicLetterTurn=z.infer<typeof topicLetterTurnSchema>;

export const topicLetterEvidenceSchema=z.object({
 classroomId:z.string().uuid(),
 courseVersion:z.string().min(1).max(128),
 exchange:z.object({child:z.string().min(1).max(120),teacher:z.string().min(1).max(220)}).strict().optional(),
 practice:z.array(z.object({original:z.string().min(1).max(180),reference:z.string().min(1).max(180)}).strict()).max(3).optional(),
 turns:z.array(topicLetterTurnSchema).max(6),
}).strict();
export type TopicLetterEvidence=z.infer<typeof topicLetterEvidenceSchema>;
export const topicLetterEvidenceResponseSchema=topicLetterEvidenceSchema.extend({ok:z.literal(true)});

export const topicLetterVocabulary=(words:readonly string[])=>words.map(word=>word.trim()).filter(word=>word.length<=32&&/^[a-z][a-z ’'-]*$/iu.test(word));
export const topicLetterWords=(text:string)=>' '+text.toLowerCase().replace(/[^a-z]+/gu,' ').trim()+' ';
export function topicLetterTerm(text:string,vocabulary:readonly string[]):string|undefined{
 const utterance=topicLetterWords(text);
 return vocabulary.filter(word=>utterance.includes(topicLetterWords(word))).sort((first,second)=>second.length-first.length)[0];
}
