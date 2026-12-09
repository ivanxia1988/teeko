import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test, { type TestContext } from 'node:test';
import { Pool } from 'pg';
import { CoursePublishingError, CoursePublishingService } from '../lib/server/course-publishing';
import { publishTrialCourses } from '../lib/server/course-catalog';
import { bundledTopicContent } from '../lib/server/topic-content';

const database = process.env.TEST_DATABASE_URL;
if (database) {
  const url = new URL(database);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || !/test/.test(url.pathname)) throw new Error('Loopback disposable test database required.');
}

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#d7ebe8"/></svg>';

function upload(version: string, id = 'course-publishing-test') {
  return {
    course: {
      id, version, title: '声控课' + version, subtitle: 'Voice topic', description: 'An isolated upload fixture.',
      words: ['spray'], objectives: ['Explain something aloud.'], durationMinutes: 5,
      pages: [{ id: 'illustration', image: `/course-assets/${id}/${version}/lesson.svg`, width: 800, height: 600, objects: [] }],
      steps: [{ id: 'introduction', kind: 'listen', pageId: 'illustration', targetId: null,
        english: 'Observe the ocean.', chinese: '观察海面', hint: 'Try the word spray.', expected: null,
        reading: { phase: 'chat', passage: 'The spray reached the surface.', goal: 'Observe the spray.', teacherNotes: 'Start from the illustration.', followUp: 'What can you see?' } }],
    },
    authorNotes: 'An original disposable fixture. The illustration uses SVG shapes.',
    assets: { 'lesson.svg': svg },
  };
}

async function fixture(t: TestContext) {
  const admin = new Pool({ connectionString: database });
  const schema = `course_publish_test_${randomUUID().replaceAll('-', '')}`;
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = new Pool({ connectionString: database, options: `-c search_path=${schema},public` });
  t.after(async () => { await pool.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); });
  for (const name of ['0001_accounts.sql', '0002_classrooms.sql', '0009_course_publishing.sql']) {
    await pool.query(await readFile(new URL(`../db/migrations/${name}`, import.meta.url), 'utf8'));
  }
  return { pool, service: new CoursePublishingService(pool) };
}

test('staging is private and an atomic release exposes only the validated immutable lesson and assets', { skip: !database }, async t => {
  const { service, pool } = await fixture(t);
  const body = upload('1');
  const [first, duplicate] = await Promise.all([service.stage(body, 'mcp:grok'), service.stage(body, 'mcp:grok')]);
  assert.equal(first.importId, duplicate.importId);
  assert.equal(first.state, 'draft');
  assert.equal(first.isCurrent, false);
  assert.deepEqual(await service.listPublished(), []);
  assert.equal(await service.getPublishedAsset(body.course.id, '1', 'lesson.svg'), null);
  assert.equal((await service.getDraftAsset(first.importId, 'lesson.svg'))?.contentType, 'image/svg+xml');

  const released = await service.publish(first.importId, 'mcp:grok');
  assert(released.isCurrent);
  assert.equal(released.state, 'published');
  assert.equal((await service.listPublished())[0]?.version, '1');
  assert.equal(Buffer.from((await service.getPublishedAsset(body.course.id, '1', 'lesson.svg'))!.bytes).toString(), svg);
  assert.equal(await service.getPublishedAsset(body.course.id, '1', 'unrelated.svg'), null);
  const db = await pool.connect();
  try { assert.equal(await service.getPublishedVersion(body.course.id, db), '1'); }
  finally { db.release(); }
  const updated = await service.stage({ ...body, assets: { 'lesson.svg': svg.replace('#d7ebe8', '#abcdef') } }, 'mcp:grok');
  await assert.rejects(service.publish(updated.importId, 'mcp:grok'), (error: unknown) => error instanceof CoursePublishingError && error.code === 'COURSE_VERSION_CONFLICT');
  assert.equal((await service.list()).filter(item => item.state === 'published').length, 1);
});

test('explicit rollback keeps both asset versions and a retried MCP publish cannot reactivate a release', { skip: !database }, async t => {
  const { service, pool } = await fixture(t);
  const v1 = await service.stage(upload('1'), 'mcp:grok');
  await service.publish(v1.importId, 'mcp:grok');
  const v2 = await service.stage(upload('2'), 'mcp:grok');
  await service.publish(v2.importId, 'mcp:grok');
  const restored = await service.activate(v1.importId, 'admin:test');
  assert.equal(restored.isCurrent, true);
  assert.equal((await service.publish(v2.importId, 'mcp:grok')).isCurrent, false);
  assert.equal((await service.listPublished())[0]?.version, '1');
  assert(await service.getPublishedAsset(v2.courseId, '2', 'lesson.svg'));
  const history = await pool.query<{ action: string; actor: string }>('SELECT action,actor FROM teeko_course_release_history ORDER BY id');
  assert.deepEqual(history.rows, [{ action: 'publish', actor: 'mcp:grok' }, { action: 'publish', actor: 'mcp:grok' }, { action: 'activate', actor: 'admin:test' }]);
});

test('bundled versions cannot be shadowed before the application has initialized database seeds', { skip: !database }, async t => {
  const { service } = await fixture(t);
  const conflict = await service.stage(upload('1', 'whale-snot-drones'), 'mcp:grok');
  await assert.rejects(service.publish(conflict.importId, 'mcp:grok'), (error: unknown) => error instanceof CoursePublishingError && error.code === 'COURSE_VERSION_CONFLICT');
  const v2 = await service.stage(upload('2', 'whale-snot-drones'), 'mcp:grok');
  assert.equal((await service.publish(v2.importId, 'mcp:grok')).version, '2');
});

test('course exports select the active release or a published version and never expose drafts', { skip: !database }, async t => {
  const { service } = await fixture(t);
  const body = upload('1');
  const first = await service.stage(body, 'mcp:grok');
  assert.equal(await service.exportPublished(body.course.id), null);
  assert.equal(await service.exportPublished(body.course.id, '1'), null);
  await service.publish(first.importId, 'mcp:grok');
  const { default: sharp } = await import('sharp');
  const png = (await sharp({ create: { width: 800, height: 600, channels: 3, background: '#d7ebe8' } }).png().toBuffer()).toString('base64');
  const raster = upload('2');
  raster.course.pages[0].image = raster.course.pages[0].image.replace('lesson.svg', 'lesson.png');
  const second = await service.stage({ ...raster, assets: { 'lesson.png': png } }, 'mcp:grok');
  await service.publish(second.importId, 'mcp:grok');
  await service.stage(upload('3'), 'mcp:grok');

  const expected = { ...body, course: first.manifest };
  assert.deepEqual(await service.exportPublished(body.course.id, '1'), expected);
  assert.equal(await service.exportPublished(body.course.id, '3'), null);
  assert.deepEqual(await service.exportPublished(body.course.id), { ...raster, course: second.manifest, assets: { 'lesson.png': png } });
  await service.activate(first.importId, 'admin:test');
  assert.deepEqual(await service.exportPublished(body.course.id), expected);
});

test('publishing and local sync retain the versioned cover bytes without exposing drafts', { skip: !database }, async t => {
  const { service: source } = await fixture(t);
  const { service: destination } = await fixture(t);
  const body = upload('1');
  const older = await source.stage(body, 'mcp:grok');
  await source.publish(older.importId, 'mcp:grok');

  const newer = upload('2');
  const cover = { image: `/course-assets/${newer.course.id}/2/cover.webp`, width: 300, height: 200 };
  const { default: sharp } = await import('sharp');
  const bytes = await sharp({ create: { width: cover.width, height: cover.height, channels: 3, background: '#d7ebe8' } }).webp().toBuffer();
  const coverBase64 = bytes.toString('base64');
  const draft = await source.stage({
    ...newer, course: { ...newer.course, cover }, assets: { ...newer.assets, 'cover.webp': coverBase64 },
  }, 'mcp:grok');
  assert.equal(await source.getPublishedAsset(newer.course.id, '2', 'cover.webp'), null);
  assert.equal((await source.getDraftAsset(draft.importId, 'cover.webp'))?.contentType, 'image/webp');
  assert.equal(await source.exportPublished(newer.course.id, '2'), null);

  const released = await source.publish(draft.importId, 'mcp:grok');
  assert.deepEqual(released.manifest.cover, cover);
  assert.deepEqual((await source.listPublished())[0]?.cover, cover);
  const exported = await source.exportPublished(newer.course.id);
  assert(exported);
  assert.equal(exported.assets['cover.webp'], coverBase64);
  assert.deepEqual((await destination.installSynced(exported, 'course-sync')).manifest.cover, cover);
  const asset = await destination.getPublishedAsset(newer.course.id, '2', 'cover.webp');
  assert.equal(asset?.contentType, 'image/webp');
  assert.deepEqual(Buffer.from(asset!.bytes), bytes);
  assert.equal(await source.getPublishedAsset(newer.course.id, '1', 'cover.webp'), null);
  assert.deepEqual(await source.exportPublished(newer.course.id, '1'), { ...body, course: older.manifest });
});

test('local sync can install older versions and safely repeats without replacing immutable content', { skip: !database }, async t => {
  const { service, pool } = await fixture(t);
  const newer = await service.installSynced(upload('3'), 'course-sync');
  const [first, repeated] = await Promise.all([
    service.installSynced(upload('2'), 'course-sync'),
    service.installSynced(upload('2'), 'course-sync'),
  ]);
  assert.equal(first.importId, repeated.importId);
  assert.equal(await service.getPublishedVersion(first.courseId), '2');
  assert(await service.getPublishedAsset(newer.courseId, '3', 'lesson.svg'));

  await assert.rejects(service.installSynced({ ...upload('2'), assets: { 'lesson.svg': svg.replace('#d7ebe8', '#abcdef') } }, 'course-sync'),
    (error: unknown) => error instanceof CoursePublishingError && error.code === 'COURSE_VERSION_CONFLICT');
  assert.equal(await service.getPublishedVersion(first.courseId), '2');
  assert.equal((await service.list()).length, 2);
  await service.installSynced(upload('3'), 'course-sync');
  assert.equal(await service.getPublishedVersion(first.courseId), '3');
  assert.deepEqual((await pool.query('SELECT action FROM teeko_course_release_history ORDER BY id')).rows,
    [{ action: 'publish' }, { action: 'publish' }, { action: 'activate' }]);
});

test('a bundled version can be exported and selected locally without rewriting its seeded version', { skip: !database }, async t => {
  const { service, pool } = await fixture(t);
  const id = 'whale-snot-drones';
  const bundle = await service.exportPublished(id);
  assert(bundle && typeof bundle.course === 'object');
  assert.equal(bundle.course && 'version' in bundle.course ? bundle.course.version : null, '1');
  assert(Object.values(bundle.assets).length > 0);
  assert.match(bundle.authorNotes, /University of St Andrews/);
  await publishTrialCourses(pool, (await bundledTopicContent()).courses);
  const published = await service.installSynced(upload('2', id), 'course-sync');
  assert.equal(await service.getPublishedVersion(id), '2');
  assert.deepEqual(await service.exportPublished(id, '1'), bundle);
  const before = (await pool.query('SELECT checksum,published_at FROM teeko_courses WHERE id=$1 AND version=$2', [id, '1'])).rows[0];
  const bundled = await service.installSynced(bundle, 'course-sync');
  assert.equal(bundled.version, '1');
  assert.equal(await service.getPublishedVersion(id), '1');
  assert.deepEqual((await pool.query('SELECT checksum,published_at FROM teeko_courses WHERE id=$1 AND version=$2', [id, '1'])).rows[0], before);
  assert(await service.getPublishedAsset(published.courseId, '2', 'lesson.svg'));
  assert.deepEqual(await service.exportPublished(id), bundle);
  await publishTrialCourses(pool, (await bundledTopicContent()).courses);
});
