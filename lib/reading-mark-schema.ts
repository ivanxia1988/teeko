import { z } from 'zod';
import type { ReadingMark } from './types';

const readingMark = z.object({
  objectId: z.string().min(1).max(80),
  speaker: z.enum(['teacher', 'learner']),
  phrases: z.array(z.string().max(80).regex(/[\p{L}\p{N}]/u, 'Use a phrase with letters or numbers')).min(1).max(6),
}).strict() satisfies z.ZodType<ReadingMark>;

export const readingMarksSchema = z.array(readingMark).max(8);
