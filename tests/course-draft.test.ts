import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import sharp from 'sharp';
import type { PublishedCourse } from '../lib/classroom-contract';
import { classroomSnapshotSchema } from '../components/product/classroom-request';
import { readCoursePackage } from '../lib/server/course-package';
import { checkCourseDraft } from '../scripts/check-course-draft';
import type { ReadingMark } from '../lib/types';
import { teacherSnapshot } from './teacher-runtime-fixture';

const example = new URL('../courses/drafts/paper-glider/1/', import.meta.url);

async function editDraft(t: TestContext, edit: (course: PublishedCourse) => void) {
  const root = await mkdtemp(join(tmpdir(), 'teeko-course-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = join(root, 'paper-glider', '1');
  await cp(example, folder, { recursive: true });
  const manifest = join(folder, 'course.json');
  const course = JSON.parse(await readFile(manifest, 'utf8')) as PublishedCourse;
  edit(course);
  await writeFile(manifest, JSON.stringify(course));
  return folder;
}

test('the two-page course draft uses the existing classroom format', async () => {
  assert.deepEqual(await checkCourseDraft(example), []);
});

const cover = { image: '/course-assets/paper-glider/1/cover.webp', width: 60, height: 40 };

test('a draft can reference a separate 3:2 WebP cover with matching dimensions', async t => {
  const folder = await editDraft(t, course => { course.cover = cover; });
  const bytes = await sharp({ create: { width: 60, height: 40, channels: 3, background: '#efe1ca' } }).webp().toBuffer();
  await writeFile(join(folder, 'assets', 'cover.webp'), bytes);
  const result = await readCoursePackage(folder);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.course?.cover, cover);
  assert.equal(result.course?.pages[0].image, '/course-assets/paper-glider/1/look-at-the-glider.svg');
});

test('a draft cover requires a versioned WebP asset, a 3:2 ratio and real matching pixels', async t => {
  const variants = [
    { value: { ...cover, image: '/course-assets/paper-glider/2/cover.webp' }, error: /cover\.image: use/ },
    { value: { ...cover, image: '/course-assets/paper-glider/1/look-at-the-glider.svg' }, error: /cover\.image: use/ },
    { value: { ...cover, height: 30 }, error: /cover.*3:2/ },
    { value: cover, error: /cover\.image: missing/ },
  ];
  for (const { value, error } of variants) {
    const folder = await editDraft(t, course => { course.cover = value; });
    assert.match((await checkCourseDraft(folder)).join('\n'), error);
  }

  const folder = await editDraft(t, course => { course.cover = cover; });
  const filename = join(folder, 'assets', 'cover.webp');
  const bytes = await sharp({ create: { width: 30, height: 20, channels: 3, background: '#efe1ca' } }).webp().toBuffer();
  await writeFile(filename, bytes);
  assert.match((await checkCourseDraft(folder)).join('\n'), /cover\.image:.*dimensions/);
  await writeFile(filename, bytes.subarray(0, 20));
  assert.match((await checkCourseDraft(folder)).join('\n'), /cover\.image: use a valid.*WebP/);
});

test('a teaching target must be on the activity page', async t => {
  const folder = await editDraft(t, course => {
    course.steps[0].targetId = course.pages[1].objects[0].id;
  });
  assert.match((await checkCourseDraft(folder)).join('\n'), /steps\.0\.targetId/);
});

test('optional marks retain their speaker and phrases from course loading through the classroom response', async t => {
  let marks!: ReadingMark[];
  const folder = await editDraft(t, course => {
    const [object] = course.pages[0].objects;
    marks = [
      { objectId: object.id, speaker: 'teacher', phrases: ['fold this edge', '把这条边折起来'] },
      { objectId: object.id, speaker: 'learner', phrases: ['fold', '折'] },
    ];
    course.topic = { category: 'science', difficulty: 'starter' };
    Object.assign(course.steps[0].reading!, { marks });
    Object.assign(course.steps[1].reading!, { marks: [] });
  });
  const result = await readCoursePackage(folder);
  assert.deepEqual(result.errors, []);
  assert.ok(result.course);
  const snapshot = classroomSnapshotSchema.parse(teacherSnapshot({ course: result.course }));
  assert.deepEqual(snapshot.course.topic, result.course.topic);
  assert.deepEqual(snapshot.course.steps[0].reading?.marks, marks);
  assert.deepEqual(snapshot.course.steps[1].reading?.marks, []);
  assert.equal(Object.hasOwn(snapshot.course.steps[2].reading!, 'marks'), false);
});

test('a timed mark must reference an object on the current activity page', async t => {
  const folder = await editDraft(t, course => {
    Object.assign(course.steps[0].reading!, { marks: [
      { objectId: course.pages[1].objects[0].id, speaker: 'teacher', phrases: ['turn the page'] },
    ] });
  });
  assert.match((await checkCourseDraft(folder)).join('\n'), /steps\.0\.reading\.marks\.0\.objectId/);
});

test('timed marks require a supported speaker and usable short phrases within their bounds', async t => {
  const folder = await editDraft(t, course => {
    const objectId = course.pages[0].objects[0].id;
    Object.assign(course.steps[0].reading!, { marks: [
      { objectId, speaker: 'other', phrases: [] },
      { objectId, speaker: 'teacher', phrases: ['？  ', 'a'.repeat(81)] },
      { objectId, speaker: 'learner', phrases: Array.from({ length: 7 }, () => 'fold') },
    ] });
    Object.assign(course.steps[1].reading!, { marks: Array.from({ length: 9 }, () => ({ objectId, speaker: 'teacher', phrases: ['fold'] })) });
  });
  const errors = (await checkCourseDraft(folder)).join('\n');
  assert.match(errors, /steps\.0\.reading\.marks\.0\.speaker/);
  assert.match(errors, /steps\.0\.reading\.marks\.0\.phrases/);
  assert.match(errors, /steps\.0\.reading\.marks\.1\.phrases\.0/);
  assert.match(errors, /steps\.0\.reading\.marks\.1\.phrases\.1/);
  assert.match(errors, /steps\.0\.reading\.marks\.2\.phrases/);
  assert.match(errors, /steps\.1\.reading\.marks/);
});

test('checks duplicate element IDs and boxes outside the page', async t => {
  const folder = await editDraft(t, course => {
    const [object] = course.pages[0].objects;
    object.box.x = 1;
    course.pages[0].objects.push({ ...object });
  });
  const errors = (await checkCourseDraft(folder)).join('\n');
  assert.match(errors, /pages\.0\.objects\.0\.box/);
  assert.match(errors, /pages\.0\.objects\.\d+\.id/);
});

test('checks draft asset references without loading a remote image', async t => {
  const folder = await editDraft(t, course => {
    course.pages[0].image = 'https://example.com/glider.svg';
  });
  await unlink(join(folder, 'assets', 'test-flight.svg'));
  const errors = (await checkCourseDraft(folder)).join('\n');
  assert.match(errors, /pages\.0\.image/);
  assert.match(errors, /pages\.1\.image/);
});

test('checks course paths and rejects student selection in voice-only lessons', async t => {
  const folder = await editDraft(t, course => {
    course.id = 'different-topic';
    course.steps[0].kind = 'select';
  });
  const errors = (await checkCourseDraft(folder)).join('\n');
  assert.match(errors, /\bid\b/);
  assert.match(errors, /steps\.0\.kind/);
});

test('checks reading text that would otherwise be cut off during teaching', async t => {
  const folder = await editDraft(t, course => {
    course.steps[0].reading!.passage = 'a'.repeat(501);
  });
  assert.match((await checkCourseDraft(folder)).join('\n'), /steps\.0\.reading\.passage/);
});
