import assert from 'node:assert/strict';
import test from 'node:test';
import { createAdminCourseHandler } from '../lib/server/admin-course-http';
import { CoursePublishingError } from '../lib/server/course-publishing';

const origin = 'https://admin.example.test';
const path = '/api/v1/admin/courses';
const importId = '524aa4a1-701d-4d82-b188-f25972ddda09';
const upload = { course: { id: 'whale-snot-drones', version: '2' }, authorNotes: 'Provenance', assets: { 'page-one.svg': '<svg/>' } };

function setup(enableSync = false) {
  const calls: unknown[][] = [];
  let signedIn = true;
  let failure: Error | undefined;
  const handler = createAdminCourseHandler({
    origin,
    authenticate: async () => signedIn ? { id: 'fixture-admin' } : null,
    limit: async () => {},
    ...(enableSync ? { sync: async (input: unknown) => {calls.push(['sync', input]); return {importId} as never;} } : {}),
    service: {
      list: async () => [],
      stage: async (payload, actor) => { calls.push(['stage', payload, actor]); if (failure) throw failure; return { importId } as never; },
      publish: async (id, actor) => { calls.push(['publish', id, actor]); return { importId } as never; },
      activate: async (id, actor) => { calls.push(['activate', id, actor]); return { importId } as never; },
      getDraftAsset: async (id, name) => { calls.push(['preview', id, name]); return { bytes: new TextEncoder().encode('<svg/>'), contentType: 'image/svg+xml' }; },
    },
  });
  return { handler, calls, signOut: () => { signedIn = false; }, setFailure: (value: Error) => { failure = value; } };
}

test('local admin can sync latest or an exact course version through the configured source', async () => {
  const {handler, calls} = setup(true);
  assert.equal((await handler(request('/sync', {courseId: 'whale-snot-drones'}))).status, 200);
  assert.equal((await handler(request('/sync', {courseId: 'whale-snot-drones', version: '2'}))).status, 200);
  assert.equal((await handler(request('/sync', {courseId: 'whale-snot-drones', source: 'https://other.example.test'}))).status, 400);
  assert.equal((await handler(request('/sync', {courseId: 'whale-snot-drones'}, {origin:'https://other.example.test'}))).status, 403);
  assert.equal((await setup().handler(request('/sync', {courseId: 'whale-snot-drones'}))).status, 404);
  assert.deepEqual(calls, [
    ['sync', {courseId:'whale-snot-drones',actor:'admin:fixture-admin'}],
    ['sync', {courseId:'whale-snot-drones',version:'2',actor:'admin:fixture-admin'}],
  ]);
});

function request(suffix = '', body?: unknown, headers: Record<string, string> = {}) {
  return new Request(`${origin}${path}${suffix}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { origin, 'content-type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test('course admin rejects unauthenticated reads, cross-origin mutations and wrong hosts before touch', async () => {
  const fixture = setup();
  assert.equal((await fixture.handler(request('', upload, { origin: 'https://outside.example.test' }))).status, 403);
  assert.equal((await fixture.handler(request('', upload, { 'sec-fetch-site': 'cross-site' }))).status, 403);
  assert.equal((await fixture.handler(request('', undefined, { host: 'student.example.test' }))).status, 403);
  fixture.signOut();
  assert.equal((await fixture.handler(request())).status, 401);
  assert.equal((await fixture.handler(request(`/${importId}/assets/page-one.svg`))).status, 401);
  assert.equal((await fixture.handler(request(`/${importId}/publish`, {}))).status, 401);
  assert.deepEqual(fixture.calls, []);
});

test('admin stages a validated upload, explicitly publishes or activates it, and previews with restrictive headers', async () => {
  const { handler, calls } = setup();
  assert.deepEqual(await (await handler(request())).json(), { ok: true, courses: [] });
  assert.equal((await handler(request('', upload))).status, 201);
  assert.equal((await handler(request(`/${importId}/publish`, {}))).status, 200);
  assert.equal((await handler(request(`/${importId}/activate`, {}))).status, 200);
  const asset = await handler(request(`/${importId}/assets/page-one.svg`));
  assert.equal(asset.status, 200);
  assert.equal(asset.headers.get('content-type'), 'image/svg+xml');
  assert.equal(asset.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(asset.headers.get('x-content-type-options'), 'nosniff');
  assert.match(asset.headers.get('content-security-policy') ?? '', /sandbox/);
  assert.match(asset.headers.get('cache-control') ?? '', /no-store/);
  assert.equal(await asset.text(), '<svg/>');
  assert.equal((await handler(request(`/${importId}/assets/%2fetc`))).status, 404);
  assert.deepEqual(calls, [['stage', upload, 'admin:fixture-admin'], ['publish', importId, 'admin:fixture-admin'], ['activate', importId, 'admin:fixture-admin'], ['preview', importId, 'page-one.svg']]);
});

test('course admin bounds uploads and gives back structured validation problems without leaking unexpected errors', async () => {
  const fixture = setup();
  assert.equal((await fixture.handler(request('', upload, { 'content-length': String(17 * 1024 * 1024) }))).status, 413);
  assert.equal((await fixture.handler(request('', upload, { 'content-type': 'text/plain' }))).status, 415);
  assert.deepEqual(fixture.calls, []);
  fixture.setFailure(new CoursePublishingError('INVALID_PACKAGE', 422, '课程包校验失败。', ['steps.0: invalid reference']));
  const bad = await fixture.handler(request('', upload));
  assert.equal(bad.status, 422);
  const result = await bad.json() as {error: {issues?: string[]}};
  assert.deepEqual(result.error.issues, ['steps.0: invalid reference']);
  fixture.setFailure(new Error('upstream-private-fixture'));
  const hidden = await fixture.handler(request('', upload));
  assert.equal(hidden.status, 503);
  assert.doesNotMatch(await hidden.text(), /upstream-private-fixture/);
});
