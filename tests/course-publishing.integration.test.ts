import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test, { type TestContext } from 'node:test';
import { Pool } from 'pg';
import { CoursePublishingError, CoursePublishingService } from '../lib/server/course-publishing';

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
