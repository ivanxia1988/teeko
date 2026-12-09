import assert from 'node:assert/strict';
import test from 'node:test';
import type { ClassroomSnapshot } from '../lib/classroom-contract';
import { buildTopicLetter, practiceExpressions } from '../lib/topic-letter';
import { topicLetterTerm, type TopicLetterEvidence, type TopicLetterTurn } from '../lib/topic-letter-evidence';
import type { LessonStep } from '../lib/types';

const step = (id: string, chinese: string, hint: string): LessonStep => ({
  id, pageId: 'lesson-page', kind: 'speak', english: 'What do you think?', chinese, hint, targetId: null, expected: null,
});
const state: ClassroomSnapshot = {
  id: '75cd5b2d-c118-47ad-ada0-deadaed0f638',
  course: {
    id: 'potato-fixture',
    version: '1',
    title: '在模拟月壤里种土豆',
    subtitle: 'Growing Potatoes',
    description: '',
    words: ['potato', 'lunar soil', 'compost'],
    objectives: [],
    durationMinutes: 15,
    pages: [],
    steps: [
      step('warmup', '聊聊喜欢的土豆', 'You can say: I like potatoes.'),
      step('investigate', '猜猜土豆怎么长大', 'You can say: Compost helped the plants grow.'),
      step('retell', '复述这个实验', 'You can say: They grew potatoes in simulated lunar soil.'),
      step('later', '下一页的新内容', 'You can say: Scientists studied the crops.'),
    ],
  },
  profile: { name: 'Leo', ageRange: '10–11', level: 'starter' },
  preferences: { provider: 'openai', language: 'bilingual', style: 'gentle', voice: 'male', soundEffects: false },
  status: 'ended', revision: 10, connectionEpoch: 1, stepIndex: 2, elapsedSeconds: 217, remainingSeconds: 0, maxSeconds: 900,
  outcomes: [], teacherObjectIds: [], feedback: null, endReason: 'manual',
  startedAt: '2026-12-01T13:00:00.000Z', endedAt: '2026-12-01T13:04:00.000Z', reportStatus: 'unavailable',
};
const evidence = (turns: TopicLetterTurn[]): TopicLetterEvidence => ({
  classroomId: state.id, courseVersion: 'potato-fixture:1', turns,
});
const textOf = (letter: ReturnType<typeof buildTopicLetter>) =>
  [letter.greeting, ...letter.paragraphs, ...letter.practice, letter.signature].join('\n');

test('praises a recalled course term and turns asking for help into one next step', () => {
  const letter = buildTopicLetter(state, evidence([
    {stepId: 'investigate', term: null, kind: 'support'},
    {stepId: 'retell', term: 'compost', kind: 'reply'},
  ]));
  assert.match(letter.greeting, /Leo/u);
  assert.match(letter.paragraphs.join(' '), /回答时用到了 compost/u);
  assert.doesNotMatch(letter.paragraphs.join(' '), /复述这个实验/u);
  assert.match(letter.paragraphs.join(' '), /关键词.+完整/u);
  assert.equal(letter.practice[0], 'Compost helped the plants grow.');
  assert.equal(letter.signature, 'Teeko 老师');
  assert.ok(textOf(letter).length <= 500);
});

test('with brief warmup evidence the encouragement stays specific and practice stays on the reached page', () => {
  const warmup = {...state, stepIndex: 0, elapsedSeconds: 51};
  const letter = buildTopicLetter(warmup, evidence([{stepId: 'warmup', term: null, kind: 'reply'}]));
  assert.match(letter.paragraphs.join(' '), /回应/u);
  assert.doesNotMatch(textOf(letter), /复述|compost|读得|掌握/u);
  assert.deepEqual(letter.practice, ['I like potatoes.']);
});

test('a short opening question keeps the answer in context and the more specific matched term wins', () => {
  const warmup = {...state, stepIndex: 0, elapsedSeconds: 51, course: {...state.course, steps: [{
    ...state.course.steps[0], hint: 'You can say “Yes, I have”, “Not yet”, or “I’m not sure”.',
    reading: {phase: 'predict' as const, passage: 'Have you ever seen a drone?', goal: 'Warm up.', teacherNotes: 'Ask once.', followUp: 'What did you see?'},
  }]}};
  assert.deepEqual(practiceExpressions(warmup), ['Have you ever seen a drone? — Yes, I have.']);
  assert.equal(topicLetterTerm('A potato grown in lunar soil.', state.course.words), 'lunar soil');
});

test('ignores terms outside course vocabulary and evidence belonging to another classroom or version', () => {
  const unrelated = evidence([{stepId: 'retell', term: 'Example Lane', kind: 'reply'}]);
  assert.doesNotMatch(textOf(buildTopicLetter(state, unrelated)), /Example Lane/u);
  const entered = evidence([{stepId: 'retell', term: 'compost', kind: 'reply'}]);
  assert.doesNotMatch(buildTopicLetter(state, {...entered, courseVersion: 'potato-fixture:2'}).paragraphs.join(' '), /回答时用到了 compost/u);
  assert.doesNotMatch(buildTopicLetter(state, {...entered, classroomId: 'different-classroom'}).paragraphs.join(' '), /回答时用到了 compost/u);
});

test('deduplicates and prioritizes reachable practice examples without suggesting an unreached page', () => {
  const lesson = {
    ...state, course: {...state.course, steps: [
      state.course.steps[0],
      step('investigate', '猜猜土豆怎么长大', 'You can say “Compost helped the plants grow”, “I think so”, or “Maybe”.'),
      step('retell', '复述这个实验', 'You can say: Compost helped the plants grow.'),
      state.course.steps[3],
    ]},
  };
  const phrases = practiceExpressions(lesson, evidence([{stepId: 'investigate', term: null, kind: 'support'}]));
  assert.equal(phrases.filter(phrase => /compost helped/i.test(phrase)).length, 1);
  assert.ok(phrases.includes('I like potatoes.'));
  assert.ok(phrases.length <= 3);
  assert.ok(!phrases.some(phrase => /studied the crops/u.test(phrase)));
});

test('prioritizes topical model sentences and excludes directions when the learner discussed the topic', () => {
  const reading: NonNullable<LessonStep['reading']> = {
    phase: 'explain', passage: 'The seedlings grew slowly in one group.', goal: 'compare the plants',
    teacherNotes: 'Use the model sentence.', followUp: 'What helped?',
  };
  const lesson = {
    ...state, course: {...state.course, steps: [
      step('warmup', '聊聊今天', 'You can say “Yes, I have”, “Not yet”, or “I’m not sure”.'),
      {...step('investigate', '看看不同的土壤', 'Compost helped the potatoes grow.'), reading},
      {...step('retell', '说说你看到了什么', 'Look at the picture and say compost.'), reading},
    ]},
  };
  const letter = buildTopicLetter(lesson, evidence([{stepId: 'investigate', term: 'compost', kind: 'reply'}]));
  assert.deepEqual(letter.practice, ['Compost helped the potatoes grow.']);
  assert.match(letter.paragraphs[1], /compost.+完整/u);
});

test('explains limited conversation and bounds the letter for long clips and course text', () => {
  const empty = buildTopicLetter({...state, elapsedSeconds: 0, stepIndex: 0});
  assert.match(empty.paragraphs.join(' '), /对话记录很少/u);
  assert.deepEqual(empty.practice, []);
  const longLabel = '说'.repeat(500);
  const longHint = 'You can say: '+('A'.repeat(108))+'.';
  const longState = {
    ...state, profile: {...state.profile, name: 'D'.repeat(500)},
    course: {...state.course, steps: state.course.steps.map(item => ({...item, chinese: longLabel, hint: longHint}))},
  };
  const letter = buildTopicLetter(longState, evidence([{stepId: 'retell', term: 'lunar soil', kind: 'repeat'}]));
  assert.ok(textOf(letter).length <= 500);
  assert.doesNotMatch(textOf(letter), /D{30}|说{50}/u);
});
