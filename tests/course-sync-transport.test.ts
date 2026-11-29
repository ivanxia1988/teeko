import assert from 'node:assert/strict';
import test from 'node:test';
import type { CourseImportSummary, CoursePackageUpload } from '../lib/server/course-publishing';
import { COURSE_REQUEST_MAX_BYTES } from '../lib/server/course-request-body';
import { courseSyncConfigured, createCourseExportHandler, syncCourseFromSource } from '../lib/server/course-sync';
import { withRuntimeEnv } from '../lib/server/runtime-env';

const token = '12345678901234567890123456789012';
const fixture = 'whale-snot-drones';
const origin = 'https://courses.example.test';
const env = {
  TEEKO_COURSE_SYNC_SOURCE: origin,
  TEEKO_COURSE_SYNC_TOKEN: token,
  DATABASE_URL: 'postgresql://test@127.0.0.1:5432/teeko',
};
const makePackage = (version = '2'): CoursePackageUpload => ({
  course: { id: fixture, version }, authorNotes: 'Source', assets: { 'page-one.svg': '<svg/>' },
});
const receipt = { courseId: fixture, version: '2' } as CourseImportSummary;

test('download authenticates before lookup, serves only GET, and forwards exact version or latest', async () => {
  const requested: unknown[][] = [];
  const handler = createCourseExportHandler({ token, exportPublished: async (id, version) => {
    requested.push([id, version]);
    return version === '3' ? null : makePackage(version);
  } });
  const route = `${origin}/api/course-packages/${fixture}`;
  const headers = { authorization: `Bearer ${token}` };
  assert.equal((await handler(new Request(route), fixture)).status, 401);
  assert.equal((await handler(new Request(route, { headers: { authorization: 'Bearer wrong' } }), fixture)).status, 401);
  assert.equal((await handler(new Request(route, { method: 'POST', headers }), fixture)).status, 405);
  assert.equal((await handler(new Request(`${route}?version=2&version=3`, { headers }), fixture)).status, 400);
  assert.equal((await handler(new Request(`${route}?version=02`, { headers }), fixture)).status, 400);
  assert.equal((await handler(new Request(`${route}?extra=a`, { headers }), fixture)).status, 400);
  assert.equal((await handler(new Request(route, { headers }), '../private')).status, 400);
  assert.deepEqual(requested, []);

  const latest = await handler(new Request(route, { headers }), fixture);
  assert.equal(latest.status, 200);
  assert.match(latest.headers.get('cache-control') ?? '', /no-store/);
  assert.deepEqual(await latest.json(), { ok: true, package: makePackage('2') });
  const exact = await handler(new Request(`${route}?version=1`, { headers }), fixture);
  assert.deepEqual(await exact.json(), { ok: true, package: makePackage('1') });
  assert.equal((await handler(new Request(`${route}?version=3`, { headers }), fixture)).status, 404);
  assert.deepEqual(requested, [[fixture, undefined], [fixture, '1'], [fixture, '3']]);
});

test('download limits serialized package size and withholds storage details', async () => {
  const request = new Request(`${origin}/api/course-packages/${fixture}`, { headers: { authorization: `Bearer ${token}` } });
  const disabled = createCourseExportHandler({ exportPublished: async () => { throw new Error('must not read'); } });
  assert.equal((await disabled(request, fixture)).status, 503);
  const large = createCourseExportHandler({ token, exportPublished: async () => ({ ...makePackage(), authorNotes: 'x'.repeat(COURSE_REQUEST_MAX_BYTES) }) });
  assert.equal((await large(request, fixture)).status, 413);
  const failure = createCourseExportHandler({ token, exportPublished: async () => { throw new Error('do not expose database URL'); } });
  const response = await failure(request, fixture);
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /database URL/);
});

test('sync requests only the configured HTTPS package and installs the checked identity locally', async () => {
  const urls: string[] = [];
  const deps = {
    fetcher: (async (url, init) => {
      urls.push(String(url));
      assert.equal(init?.method, 'GET');
      assert.equal(init?.redirect, 'error');
      assert.equal(init?.cache, 'no-store');
      assert.deepEqual(init?.headers, { Accept: 'application/json', Authorization: `Bearer ${token}` });
      return Response.json({ ok: true, package: makePackage() });
    }) as typeof fetch,
    install: async (pack: CoursePackageUpload, actor: string) => {
      assert.deepEqual(pack, makePackage());
      assert.equal(actor, 'test-sync');
      return receipt;
    },
  };
  await withRuntimeEnv(env, async () => {
    assert.equal(courseSyncConfigured(), true);
    assert.equal(await syncCourseFromSource({ courseId: fixture, actor: 'test-sync' }, deps), receipt);
    assert.equal(await syncCourseFromSource({ courseId: fixture, version: '2', actor: 'test-sync' }, deps), receipt);
  });
  assert.deepEqual(urls, [`${origin}/api/course-packages/${fixture}`, `${origin}/api/course-packages/${fixture}?version=2`]);
});

test('sync rejects production databases, host override query, and non-origin URLs before network', async () => {
  const deps = { fetcher: (async () => { assert.fail('must not fetch'); }) as typeof fetch };
  const invalid = [
    { ...env, DATABASE_URL: 'postgresql://test@production.example.test/teeko' },
    { ...env, DATABASE_URL: 'postgresql://test@localhost/teeko?%68ost=production.example.test' },
    { ...env, TEEKO_COURSE_SYNC_SOURCE: 'http://course.example.test' },
    { ...env, TEEKO_COURSE_SYNC_SOURCE: `${origin}/outside` },
    { ...env, TEEKO_COURSE_SYNC_SOURCE: 'https://user:secret@courses.example.test' },
  ];
  for (const invalidEnv of invalid) {
    await withRuntimeEnv(invalidEnv, async () => {
      assert.equal(courseSyncConfigured(), false);
      await assert.rejects(syncCourseFromSource({ courseId: fixture, actor: 'test-sync' }, deps), { code: 'COURSE_SYNC_UNAVAILABLE' });
    });
  }
});

test('sync leaves the active version untouched when the download is missing, oversized, mismatched, or redirects', async () => {
  const input = { courseId: fixture, version: '2', actor: 'test-sync' };
  const badIdentity = { ...makePackage(), course: { id: 'another-course', version: '2' } };
  const rejects = [
    [new Response(null, { status: 404 }), 'COURSE_SYNC_NOT_FOUND'],
    [new Response(null, { status: 302, headers: { location: 'https://other.example.test' } }), 'COURSE_SYNC_SOURCE_FAILED'],
    [Response.json({ ok: true, package: makePackage('1') }), 'COURSE_SYNC_INVALID_PACKAGE'],
    [Response.json({ ok: true, package: badIdentity }), 'COURSE_SYNC_INVALID_PACKAGE'],
    [new Response('not json', { headers: { 'content-type': 'application/json', 'content-length': String(COURSE_REQUEST_MAX_BYTES + 1) } }), 'COURSE_SYNC_INVALID_PACKAGE'],
    [new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(COURSE_REQUEST_MAX_BYTES + 1)); controller.close(); } }), { headers: { 'content-type': 'application/json' } }), 'COURSE_SYNC_INVALID_PACKAGE'],
  ] as const;
  await withRuntimeEnv(env, async () => {
    for (const [response, code] of rejects) {
      await assert.rejects(syncCourseFromSource(input, {
        fetcher: (async () => response) as typeof fetch,
        install: async () => { assert.fail('must not write'); },
      }), { code });
    }
  });
});
