import assert from 'node:assert/strict';
import test from 'node:test';
import type { ClassroomSnapshot } from '../lib/classroom-contract';
import { spokenUpdate } from '../lib/live-agent';
import { buildClassroomVoicePrompt, gptClassroomContextText, packagedTopicEntryCue } from '../lib/server/classroom-voice-prompt';
import { bundledTopicContent } from '../lib/server/topic-content';
import { teacherSnapshot } from './teacher-runtime-fixture';

async function whaleSnapshot(stepIndex: number): Promise<ClassroomSnapshot> {
  const { courses } = await bundledTopicContent();
  const course = courses.find(entry => entry.id === 'whale-snot-drones');
  assert.ok(course);
  const snapshot = teacherSnapshot({ course, stepIndex });
  return { ...snapshot, preferences: { ...snapshot.preferences, provider: 'openai' } };
}

test('the first whale page still offers a spoken turn when the learner is ready', async () => {
  const firstPage = await whaleSnapshot(0);
  assert.match(packagedTopicEntryCue(firstPage) ?? '', /say "next page"/i);
});

test('each activity on the whale lesson’s last page carries a current page-turn prohibition', async () => {
  for (const stepIndex of [1, 2, 3]) {
    const lastPage = await whaleSnapshot(stepIndex);
    const prompt = buildClassroomVoicePrompt(lastPage, 'gpt-live-1', null);
    const update = JSON.parse(gptClassroomContextText(lastPage, `${lastPage.id}:1:${stepIndex}`));
    for (const text of [prompt.instructions, prompt.initialCue, packagedTopicEntryCue(lastPage), update.navigationGuidance]) {
      assert.match(text ?? '', /this is the last page/i);
      assert.match(text, /do not invite the learner to turn (?:it|the page)/i);
      assert.match(text, /keep talking or finish/i);
      assert.doesNotMatch(text, /say "next page"/i);
    }
  }
});

test('the whale-specific navigation policy does not change other GPT Live courses', () => {
  const picnic = teacherSnapshot();
  const otherCourse = { ...picnic, preferences: { ...picnic.preferences, provider: 'openai' as const } };
  const update = JSON.parse(gptClassroomContextText(otherCourse, `${otherCourse.id}:1:1`));
  assert.equal(update.navigationGuidance, undefined);
});

test('page guidance leaves room for the whole authored passage in each spoken cue', async () => {
  for (const stepIndex of [0, 1, 2, 3]) {
    const snapshot = await whaleSnapshot(stepIndex);
    const passage = snapshot.course.steps[stepIndex]?.reading?.passage;
    assert.ok(passage);
    assert.ok(spokenUpdate(packagedTopicEntryCue(snapshot) ?? '').endsWith(passage));
  }
});
