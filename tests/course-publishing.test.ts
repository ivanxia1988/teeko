import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import sharp from 'sharp';
import { publishedCourseSchema } from '../components/product/classroom-request';
import { CoursePublishingError, validateUploadedCoursePackage } from '../lib/server/course-publishing';

function whaleUpload() {
  const folder = new URL('../courses/topics/whale-snot-drones/1/', import.meta.url);
  const course = JSON.parse(readFileSync(new URL('course.json', folder), 'utf8'));
  course.version = '2';
  for (const page of course.pages) page.image = page.image.replace('/1/', '/2/');
  return {
    course,
    authorNotes: readFileSync(new URL('AUTHOR-NOTES.md', folder), 'utf8'),
    assets: Object.fromEntries(['page-one.svg', 'page-two.svg'].map(name => [name, readFileSync(new URL(`assets/${name}`, folder), 'utf8')])),
  };
}

test('upload accepts a validated classroom manifest with the bundled topic defaults and passive assets', async () => {
  const upload = whaleUpload();
  upload.course.steps[0].reading.marks = [{ objectId: 'blow', speaker: 'teacher', phrases: ['big spray'] }];
  const checked = await validateUploadedCoursePackage(upload);
  assert.equal(checked.course.version, '2');
  assert.deepEqual(checked.course.topic, { category: 'science', difficulty: 'starter' });
  assert.equal(checked.course.steps[0].reading?.marks?.[0].objectId, 'blow');
  assert.equal(checked.assets.get('page-one.svg')?.contentType, 'image/svg+xml');
  assert.equal(publishedCourseSchema.safeParse(checked.course).success, true);
});

test('upload accepts a declared WebP cover alongside the lesson pages', async () => {
  const upload = whaleUpload();
  const cover = { image: '/course-assets/whale-snot-drones/2/cover.webp', width: 300, height: 200 };
  const bytes = await sharp({ create: { width: cover.width, height: cover.height, channels: 3, background: '#d7ebe8' } }).webp().toBuffer();
  upload.course.cover = cover;
  upload.assets['cover.webp'] = bytes.toString('base64');

  const checked = await validateUploadedCoursePackage(upload);
  assert.deepEqual(checked.course.cover, cover);
  assert.equal(checked.assets.get('cover.webp')?.contentType, 'image/webp');
  assert.deepEqual(Buffer.from(checked.assets.get('cover.webp')!.bytes), bytes);
  assert.deepEqual(publishedCourseSchema.parse(checked.course).cover, cover);

  await assert.rejects(validateUploadedCoursePackage({
    ...upload, course: { ...upload.course, cover: { ...cover, width: 600, height: 400 } },
  }), (error: unknown) => error instanceof CoursePublishingError &&
    error.issues?.some(issue => issue.startsWith('cover.image: actual image dimensions')) === true);

  upload.assets['unused.webp'] = upload.assets['cover.webp'];
  await assert.rejects(validateUploadedCoursePackage(upload), (error: unknown) =>
    error instanceof CoursePublishingError && error.issues?.some(issue => issue.startsWith('assets:')) === true);
});

test('upload preserves explicit learner camera flags and leaves ordinary camera readings unflagged', async () => {
  const upload = whaleUpload();
  upload.course.steps[0].reading.usesLearnerCamera = true;
  upload.course.steps[1].reading.usesLearnerCamera = false;
  upload.course.steps[2].reading.passage = 'The researchers used a camera to watch the whales.';

  const checked = await validateUploadedCoursePackage(upload);
  assert.equal(checked.course.steps[0].reading?.usesLearnerCamera, true);
  assert.equal(checked.course.steps[1].reading?.usesLearnerCamera, false);
  assert.equal(Object.hasOwn(checked.course.steps[2].reading!, 'usesLearnerCamera'), false);
});

test('upload rejects a learner camera flag with a non-boolean value', async () => {
  const upload = whaleUpload();
  upload.course.steps[0].reading.usesLearnerCamera = 'true';
  await assert.rejects(validateUploadedCoursePackage(upload), (error: unknown) =>
    error instanceof CoursePublishingError && error.issues?.some(issue => issue.startsWith('steps.0.reading.usesLearnerCamera:')) === true);
});

test('upload refuses session limits and object counts the classroom cannot load', async () => {
  const upload = whaleUpload();
  upload.course.durationMinutes = 21;
  upload.course.sessionLimitSeconds = 1201;
  const [page] = upload.course.pages;
  page.objects = Array.from({ length: 41 }, (_item, index) => ({ ...page.objects[0], id: `object-${index}` }));
  await assert.rejects(validateUploadedCoursePackage(upload), (error: unknown) =>
    error instanceof CoursePublishingError && ['durationMinutes:', 'sessionLimitSeconds:', 'pages.0.objects:'].every(field => error.issues?.some(issue => issue.startsWith(field))));
});

test('upload rejects missing notes, unsafe SVG, untrusted filenames and marks from a different page', async () => {
  const altered = whaleUpload();
  altered.course.steps[0].reading.marks = [{ objectId: 'sample', speaker: 'teacher', phrases: ['sample'] }];
  await assert.rejects(validateUploadedCoursePackage(altered), (error: unknown) =>
    error instanceof CoursePublishingError && error.issues?.some(issue => issue.startsWith('steps.0.reading.marks.0.objectId:')) === true);
  const unsafe = whaleUpload();
  unsafe.assets['page-one.svg'] = '<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>';
  await assert.rejects(validateUploadedCoursePackage(unsafe), (error: unknown) =>
    error instanceof CoursePublishingError && error.issues?.some(issue => issue.startsWith('pages.0.image:')) === true);
  await assert.rejects(validateUploadedCoursePackage({ ...whaleUpload(), authorNotes: ' ' }), CoursePublishingError);
  const traversal = whaleUpload();
  traversal.assets['../page-one.svg'] = traversal.assets['page-one.svg'];
  await assert.rejects(validateUploadedCoursePackage(traversal), CoursePublishingError);
});

test('upload decodes each raster and rejects a matching header with missing image data', async () => {
  const upload = whaleUpload();
  upload.course.pages[0].image = '/course-assets/whale-snot-drones/2/page-one.png';
  delete upload.assets['page-one.svg'];
  const toPng = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#bcd' } }).png().toBuffer();
  const png = await toPng(900, 620);
  upload.assets['page-one.png'] = png.toString('base64');
  const checked = await validateUploadedCoursePackage(upload);
  assert.equal(checked.assets.get('page-one.png')?.contentType, 'image/png');

  const invalidRaster = (error: unknown) => error instanceof CoursePublishingError && error.issues?.some(issue => issue.startsWith('pages.0.image:')) === true;
  upload.assets['page-one.png'] = png.subarray(0, png.length - 30).toString('base64');
  await assert.rejects(validateUploadedCoursePackage(upload), invalidRaster);
  upload.assets['page-one.png'] = (await toPng(4097, 1)).toString('base64');
  await assert.rejects(validateUploadedCoursePackage(upload), invalidRaster);
});
