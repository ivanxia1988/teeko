import type { ClassroomSnapshot } from './classroom-contract';
import { topicLetterTerm, topicLetterVocabulary, topicLetterWords, type TopicLetterEvidence, type TopicLetterTurn } from './topic-letter-evidence';
import type { LessonStep } from './types';

export type TopicLetter = {
  greeting: string;
  paragraphs: string[];
  practice: string[];
  signature: string;
};

const splitSentences = /(?<=[.!?])\s+/u;
const keyFor = (phrase: string) => phrase.toLowerCase().replace(/’/gu, "'").replace(/[.!?…]+$/u, '').replace(/\s+/gu, ' ').trim();

function letterTurns(state: ClassroomSnapshot, evidence?: TopicLetterEvidence): readonly TopicLetterTurn[] {
  if (evidence?.classroomId !== state.id || evidence.courseVersion !== `${state.course.id}:${state.course.version}`) return [];
  const stepIds = new Set(state.course.steps.map(step => step.id));
  return evidence.turns.filter(turn => stepIds.has(turn.stepId));
}

function authoredExamples(step: LessonStep, vocabulary: readonly string[]): string[] {
  const hint = step.hint.trim();
  const example = /^you (?:can|could) (?:say|start with)(?::\s*|\s+(?=["“]))(.+)$/iu.exec(hint)?.[1];
  if (example) {
    const quoted = Array.from(example.matchAll(/["“]([^"”]+)["”]/gu), match => match[1]);
    return quoted.length ? quoted : example.split(splitSentences, 1);
  }
  const passage = step.reading?.passage.trim();
  // Older courses also use whole model sentences as hints. Require a recognisable subject and a lesson word.
  if (['explain', 'retell', 'design'].includes(step.reading?.phase ?? '') && hint.endsWith('.') && hint.split(splitSentences).length === 1 && topicLetterTerm(hint, vocabulary)) {
    const beginsWithSubject = /^(?:i|we|it|they|this|that|there|the|an?)\b/iu.test(hint)
      || vocabulary.some(word => topicLetterWords(hint).startsWith(topicLetterWords(word)));
    if (beginsWithSubject) return [hint];
  }
  if (!passage || (step.reading?.phase !== 'read' && hint !== passage)) return [];
  const sentences = passage.split(splitSentences).filter(part => !part.endsWith('?'));
  return sentences.includes(hint) ? [hint, ...sentences.filter(part => part !== hint)] : sentences;
}

export function practiceExpressions(state: ClassroomSnapshot, evidence?: TopicLetterEvidence): string[] {
  const turns = letterTurns(state, evidence);
  const supportingSteps = new Set(turns.filter(turn => turn.kind === 'support').map(turn => turn.stepId));
  const spokenSteps = new Set(turns.map(turn => turn.stepId));
  const reached = state.course.steps.filter((step, index) =>
    spokenSteps.has(step.id) || (state.elapsedSeconds > 0 && index <= state.stepIndex) || state.outcomes.some(outcome => outcome.stepId === step.id));
  const latestFirst = reached.reverse();
  const vocabulary = topicLetterVocabulary(state.course.words);
  const groups = [
    ...latestFirst.filter(step => supportingSteps.has(step.id)),
    ...latestFirst.filter(step => !supportingSteps.has(step.id)),
  ].map(step => authoredExamples(step, vocabulary).map(phrase => phrase.trim()).filter(phrase => /^[A-Za-z]/u.test(phrase) && phrase.length <= 110));
  const openingQuestion = reached.length === 1 ? reached[0].reading?.passage.trim() : undefined;
  const openingReply = groups[0]?.[0];
  if (openingQuestion && /^[A-Za-z][^.!?]{0,69}\?$/u.test(openingQuestion) && (groups[0]?.length ?? 0) > 1 && openingReply && openingReply.length <= 32) {
    return [`${openingQuestion} — ${openingReply}${/[.!?]$/u.test(openingReply) ? '' : '.'}`];
  }
  const ordered = [...groups.flatMap(group => group.slice(0, 1)), ...groups.flatMap(group => group.slice(1))];
  const topical = turns.some(turn => turn.kind !== 'support' && turn.term && vocabulary.includes(turn.term))
    ? ordered.filter(phrase => topicLetterTerm(phrase, vocabulary))
    : [];
  const fullSentences = topical.filter(phrase => /[.!?]$/u.test(phrase) && phrase.split(/\s+/u).length >= 4);
  const expressions = new Map<string, string>();
  for (const phrase of fullSentences.length ? fullSentences : topical.length ? topical : ordered) {
    const key = keyFor(phrase);
    if (!expressions.has(key)) expressions.set(key, phrase);
    if (expressions.size === 3) break;
  }
  return Array.from(expressions.values());
}

function observation(state: ClassroomSnapshot, turns: readonly TopicLetterTurn[]): { detail: string; term?: string } {
  // Use only words from the course, so the letter never republishes raw speech.
  const vocabulary = topicLetterVocabulary(state.course.words);
  for (const turn of [...turns].reverse()) {
    if (turn.kind === 'support') continue;
    const {term} = turn;
    if (term && vocabulary.includes(term)) {
      const detail = turn.kind === 'repeat'
        ? `我听到你跟着念出了 ${term}。愿意把新词念出来，是个好开始。`
        : turn.kind === 'question'
          ? `你用 ${term} 提了个问题。我喜欢你开口问自己想弄明白的事。`
          : `这节课里，你在回答时用到了 ${term}。我很高兴听到你把新词用进了自己的表达。`;
      return { detail, term };
    }
  }
  if (turns.some(turn => turn.kind === 'support')) return { detail: '遇到还没想好的地方，你愿意开口告诉我。我就知道可以在哪儿多帮你一步。' };
  if (turns.some(turn => turn.kind === 'question')) return { detail: '我收到你的追问了。把好奇的地方说出来，我们就能接着聊下去。' };
  if (turns.length) return { detail: '这节课里，你愿意开口回应我。这是一起聊下去的好开始。' };
  return { detail: '谢谢你今天来上课。这次留下的对话记录很少，下次见面时，我想多听听你的想法。' };
}

export function buildTopicLetter(state: ClassroomSnapshot, evidence?: TopicLetterEvidence): TopicLetter {
  const turns = letterTurns(state, evidence);
  const name = state.profile.name.trim();
  const greeting = name.length <= 20 && /^[\p{L}\p{M}][\p{L}\p{M}\p{N} ·.'’-]*$/u.test(name) ? `${name}，你好！` : '同学，你好！';
  const signature = 'Teeko 老师';
  const { detail, term } = observation(state, turns);
  const practice = practiceExpressions(state, evidence);
  const practiceTerm = practice[0] ? topicLetterTerm(practice[0], topicLetterVocabulary(state.course.words)) : undefined;
  const supportTerm = practiceTerm ?? term;
  const supportStep = state.course.steps.find(step => step.id === turns.findLast(turn => turn.kind === 'support')?.stepId);
  const askingWhy = supportStep && /\bwhy\b/iu.test(`${supportStep.english} ${supportStep.reading?.followUp ?? ''}`);
  const next = supportStep
    ? `下次${askingWhy ? '遇到问原因的问题' : '暂时答不上来时'}，可以先说一个关键词${supportTerm ? `，比如 ${supportTerm}` : ''}，再试着补成一句完整的话。`
    : term
      ? `下次试着把 ${term} 放进一个完整的句子，再加一句说说你的理由。`
      : turns.length
        ? '下次试着在答案后多加一个细节，让我听听你是怎么想的。'
      : '下次可以从一个熟悉的词说起，再试着把它放进一句自己的话。';
  const paragraphs = [detail, practice.length ? `${next}课后可以再练练这${practice.length === 1 ? '句' : '几句'}。` : next];
  let length = [greeting, ...paragraphs, signature].join('\n').length;
  const withinLimit = practice.filter(phrase => {
    if (length + phrase.length + 1 > 500) return false;
    length += phrase.length + 1;
    return true;
  });
  return { greeting, paragraphs, practice: withinLimit, signature };
}
