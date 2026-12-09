import assert from 'node:assert/strict';
import test from 'node:test';
import { spokenUpdate } from '../lib/live-agent';
import { buildClassroomVoicePrompt, gptClassroomContextText, packagedTopicEntryCue } from '../lib/server/classroom-voice-prompt';
import { readCoursePackage } from '../lib/server/course-package';
import { TOPIC_ROBOT_COURSE } from '../lib/server/topic-courses';
import { buildTeacherGuidance, readTeachingState } from '../lib/teacher-instructions';
import { teacherSnapshot } from './teacher-runtime-fixture';

async function gliderSnapshot(stepIndex: number) {
  const { course, errors } = await readCoursePackage(new URL('../courses/drafts/paper-glider/1/', import.meta.url));
  assert.ok(course, errors.join('; '));
  const fixture = teacherSnapshot({
    course: { ...course, topic: course.topic ?? { category: 'science', difficulty: 'starter' } },
    stepIndex,
  });
  return { ...fixture, preferences: { ...fixture.preferences, provider: 'openai' as const } };
}

function contextGuidance(snapshot: Awaited<ReturnType<typeof gliderSnapshot>>): string | undefined {
  return JSON.parse(gptClassroomContextText(snapshot, `${snapshot.id}:1:${snapshot.stepIndex}`)).navigationGuidance;
}

test('a new topic offers spoken navigation at a taught page boundary', async () => {
  const snapshot = await gliderSnapshot(0);
  const prompt = buildClassroomVoicePrompt(snapshot, 'gpt-live-1', null, readTeachingState({topicWarmupReplies:2},'starter'));
  for (const text of [prompt.instructions, prompt.initialCue, contextGuidance(snapshot)]) {
    assert.ok(text);
    assert.match(text, /say "next page"/i);
    assert.match(text, /wait for the application to confirm/i);
  }
});

test('activities on the same non-final page continue before the page-turn invitation', async () => {
  const snapshot = await gliderSnapshot(0);
  const [first, ...remaining] = snapshot.course.steps;
  snapshot.course.steps = [first, { ...first, id: 'glider-look-again' }, ...remaining];
  const beforeBoundary = contextGuidance(snapshot);
  assert.ok(beforeBoundary);
  assert.match(beforeBoundary, /next activity on this page/i);
  assert.match(beforeBoundary, /say "read on"/i);
  assert.doesNotMatch(beforeBoundary, /say "next page"/i);
  assert.match(contextGuidance({ ...snapshot, stepIndex: 1 }) ?? '', /say "next page"/i);
});

test('last-page activities keep teaching before the final activity offers a short wrap-up', async () => {
  const snapshot = await gliderSnapshot(1);
  snapshot.course.pages.reverse();
  const ongoing = contextGuidance(snapshot);
  assert.ok(ongoing);
  assert.match(ongoing, /this is the last page/i);
  assert.match(ongoing, /continue this page's activities/i);
  assert.match(ongoing, /say "read on"/i);
  assert.doesNotMatch(ongoing, /recap briefly|say "next page"/i);
  const final = contextGuidance({ ...snapshot, stepIndex: 2 });
  assert.ok(final);
  assert.match(final, /this is the last page/i);
  assert.match(final, /after this activity, recap briefly and offer to keep talking or finish/i);
});

test('a single taught page ignores unused asset pages', async () => {
  const snapshot = await gliderSnapshot(0);
  snapshot.course.steps = [snapshot.course.steps[0]];
  const guidance = contextGuidance(snapshot);
  assert.ok(guidance);
  assert.match(guidance, /this is the last page/i);
  assert.match(guidance, /recap briefly/i);
  assert.doesNotMatch(guidance, /say "next page"/i);
});

test('a long authored passage can be taught from context without sending a cut-off spoken cue', async () => {
  const snapshot = await gliderSnapshot(1);
  const reading = snapshot.course.steps[1].reading;
  assert.ok(reading);
  reading.passage = 'Watch which part of the glider moves first. '.repeat(8).trimEnd();
  const cue = packagedTopicEntryCue(snapshot)!;
  assert.equal(spokenUpdate(cue), cue);
  assert.match(cue, /use the full current passage from context/i);
  assert.doesNotMatch(cue, /Passage:/);
  assert.ok(buildClassroomVoicePrompt(snapshot, 'gpt-live-1', null).instructions.includes(reading.passage));
  const guidance = buildTeacherGuidance(snapshot, null, readTeachingState({}, 'starter'));
  const update = JSON.parse(gptClassroomContextText(snapshot, `${snapshot.id}:1:1`, guidance));
  assert.equal(JSON.parse(update.teachingGuidance).reading.passage, reading.passage);
});

test('GPT Live receives one usable teacher phrase for each authored mark on the current activity', async () => {
  const snapshot = await gliderSnapshot(0);
  const page = snapshot.course.pages[0];
  page.objects[0] = { ...page.objects[0], id: 'leading-edge-01', label: 'the leading edge' };
  const step = snapshot.course.steps[0];
  assert.ok(step.reading);
  step.targetId = page.objects[0].id;
  step.reading.marks = [
    { objectId: step.targetId, speaker: 'teacher', phrases: ['lift along the fold', 'another phrase'] },
    { objectId: page.objects[1].id, speaker: 'learner', phrases: ['my secret observation'] },
  ];
  const { instructions, initialCue } = buildClassroomVoicePrompt(snapshot, 'gpt-live-1', null, readTeachingState({topicWarmupReplies:2},'starter'));
  assert.match(instructions, /lift along the fold/);
  assert.match(instructions, /the application handles marking/i);
  assert.doesNotMatch(instructions, /another phrase|my secret observation/);
  assert.equal(spokenUpdate(initialCue), initialCue);
  assert.match(initialCue, /Passage:/);

  const key = `${snapshot.id}:1:${snapshot.stepIndex}`;
  const update = JSON.parse(gptClassroomContextText(snapshot, key));
  assert.deepEqual(update.speechMarkGuidance, [{ object: 'the leading edge', phrase: 'lift along the fold' }]);
  const finalReading = snapshot.course.steps[2].reading;
  assert.ok(finalReading);
  finalReading.marks = [];
  const following = JSON.parse(gptClassroomContextText({ ...snapshot, stepIndex: 2 }, `${snapshot.id}:1:2`));
  assert.deepEqual(following.speechMarkGuidance, []);
});

for (const version of ['1', '2', '3']) test(`robot v${version} warms up before its dedicated highlight teaching cue`, () => {
  const fixture = teacherSnapshot({ course: {...TOPIC_ROBOT_COURSE, version}, stepIndex: 0 });
  const snapshot = { ...fixture, preferences: { ...fixture.preferences, provider: 'openai' as const } };
  for (const model of ['gpt-live-1', 'gpt-live-1.1']) {
    const prompt = buildClassroomVoicePrompt(snapshot, model, null);
    assert.ok(prompt.highlightModel, model);
    assert.match(prompt.initialCue, /warm-up/i);
    assert.match(buildClassroomVoicePrompt(snapshot, model, null, readTeachingState({topicWarmupReplies:2},'starter')).initialCue, /wings/i);
  }
  assert.equal(contextGuidance(snapshot), undefined);
});

test('an unknown robot course version does not enable the dedicated GPT highlight policy', () => {
  const fixture = teacherSnapshot({course: {...TOPIC_ROBOT_COURSE, version: '4'}, stepIndex: 0});
  const snapshot = {...fixture, preferences: {...fixture.preferences, provider: 'openai' as const}};
  const prompt = buildClassroomVoicePrompt(snapshot, 'gpt-live-1.1', null);
  assert.equal(prompt.highlightModel, null);
  assert.doesNotMatch(prompt.instructions, /Delegation policy for the first robot picture/i);
});
