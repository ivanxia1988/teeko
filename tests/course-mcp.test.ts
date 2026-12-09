import assert from 'node:assert/strict';
import test from 'node:test';
import { COURSE_REQUEST_MAX_BYTES } from '../lib/server/course-request-body';
import { createCourseMcpHandler } from '../lib/server/course-mcp';
import { CoursePublishingError, type CourseImportSummary } from '../lib/server/course-publishing';

const origin = 'https://teeko.example';
const token = 'fixture-course-mcp-key-32-characters';
const importId = '6e98bb60-4ed0-4c64-bcbc-174d5dcb26c2';
const summary: CourseImportSummary = {
  importId, courseId: 'whale-snot-drones', version: '2', title: 'Whale News',
  state: 'draft', isCurrent: false, createdAt: '2026-11-29T03:00:00Z', authorNotes: 'fixture notes',
  manifest: {} as CourseImportSummary['manifest'],
};
const packageInput = { course: { id: summary.courseId, version: '2' }, authorNotes: 'source and asset credit', assets: { 'page-one.svg': '<svg/>' } };

type ToolReply = { structuredContent: Record<string, unknown>; content: { text: string }[]; isError: boolean };
type ListedTool = { name: string; inputSchema: { required: string[]; properties: Record<string, { description?: string }> } };
async function readReply<T>(response: Response) {
  return await response.json() as { id: number; result: T };
}

function fixture(options: { token?: string | null; stageError?: Error; publishError?: Error } = {}) {
  const calls: unknown[][] = [];
  const handle = createCourseMcpHandler({
    token: options.token === null ? undefined : options.token ?? token,
    publicOrigin: origin,
    service: {
      async stage(input, actor) {
        calls.push(['stage', input, actor]);
        if (options.stageError) throw options.stageError;
        return summary;
      },
      async publish(id, actor) {
        calls.push(['publish', id, actor]);
        if (options.publishError) throw options.publishError;
        return { ...summary, state: 'published', isCurrent: true };
      },
    },
  });
  const post = (body: unknown, overrides: Record<string, string> = {}) => handle(new Request(`${origin}/api/mcp/courses`, {
    method: 'POST', headers: {
      'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream', ...overrides,
    }, body: JSON.stringify(body),
  }));
  return { handle, post, calls };
}

const rpc = (method: string, params: unknown = {}, id = 1) => ({ jsonrpc: '2.0', id, method, params });

test('negotiates JSON Streamable HTTP, accepts initialized, and discovers exactly two course tools', async () => {
  const { post, handle, calls } = fixture();
  const initialized = await post(rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'fixture', version: '1' } }));
  assert.equal(initialized.status, 200);
  assert.equal(initialized.headers.get('mcp-session-id'), null);
  assert.match(initialized.headers.get('content-type') ?? '', /application\/json/);
  assert.deepEqual((await readReply(initialized)).result, {
    protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'teeko-courses', version: '1.0.0' },
  });
  const versionHeader = { 'MCP-Protocol-Version': '2025-11-25' };
  const notification = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, versionHeader);
  assert.equal(notification.status, 202);
  assert.equal(await notification.text(), '');
  const response = await post(rpc('tools/list'), versionHeader);
  const tools = (await readReply<{ tools: ListedTool[] }>(response)).result.tools;
  assert.deepEqual(tools.map(tool => tool.name), ['upload_course_package', 'publish_course']);
  assert.deepEqual(tools[0].inputSchema.required, ['course', 'authorNotes', 'assets']);
  assert.match(tools[0].inputSchema.properties.course.description ?? '', /cover.*WebP/);
  assert.deepEqual(tools[1].inputSchema.required, ['importId']);
  assert.equal((await handle(new Request(`${origin}/api/mcp/courses`, { headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' } }))).status, 405);
  assert.deepEqual(calls, []);
});

test('stages the package and publishes the exact returned import with a public course URL', async () => {
  const { post, calls } = fixture();
  const withCover = {
    ...packageInput,
    course: {
      ...packageInput.course,
      cover: { image: '/course-assets/whale-snot-drones/2/cover.webp', width: 1536, height: 1024 },
    },
    assets: { ...packageInput.assets, 'cover.webp': 'Y292ZXI=' },
  };
  const upload = await post(rpc('tools/call', { name: 'upload_course_package', arguments: withCover }, 2));
  const staged = (await readReply<ToolReply>(upload)).result;
  assert.equal(staged.structuredContent.importId, importId);
  assert.equal(staged.structuredContent.state, 'draft');
  assert.equal(staged.structuredContent.url, undefined);
  assert.equal(staged.structuredContent.manifest, undefined);
  const published = await post(rpc('tools/call', { name: 'publish_course', arguments: { importId: staged.structuredContent.importId } }, 3));
  const body = await readReply<ToolReply>(published);
  assert.equal(body.id, 3);
  assert.equal(body.result.structuredContent.state, 'published');
  assert.equal(body.result.structuredContent.isCurrent, true);
  assert.equal(body.result.structuredContent.url, `${origin}/topics/whale-snot-drones`);
  assert.deepEqual(JSON.parse(body.result.content[0].text), body.result.structuredContent);
  assert.deepEqual(calls, [['stage', withCover, 'mcp:grok'], ['publish', importId, 'mcp:grok']]);
});

test('rejects missing, wrong and unconfigured credentials, and rejects invalid browser origins before reading any tools', async () => {
  const call = rpc('tools/call', { name: 'upload_course_package', arguments: packageInput });
  const { post, calls } = fixture();
  const invalid = await post(call, { Authorization: 'Bearer wrong-token' });
  assert.equal(invalid.status, 401);
  assert.match(invalid.headers.get('www-authenticate') ?? '', /^Bearer(?:\s|$)/);
  assert.equal(await invalid.text().then(body => body.includes(token)), false);
  assert.equal((await post(call, { Authorization: '' })).status, 401);
  assert.equal((await post(call, { Origin: 'https://foreign.example' })).status, 403);
  assert.deepEqual(calls, []);
  assert.equal((await fixture({ token: null }).post(call)).status, 503);
  assert.equal((await fixture({ token: 'too-short' }).post(call, { Authorization: 'Bearer too-short' })).status, 503);
});

test('rejects excessive bodies, non-JSON, unsupported protocol, and invalid arguments before storage', async () => {
  const { post, calls, handle } = fixture();
  const call = rpc('tools/call', { name: 'upload_course_package', arguments: packageInput });
  assert.equal((await post(call, { 'Content-Length': String(COURSE_REQUEST_MAX_BYTES + 1) })).status, 413);
  assert.equal((await post(call, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post(call, { 'MCP-Protocol-Version': '1900-01-01' })).status, 400);
  const tooLong = new Request(`${origin}/api/mcp/courses`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: new Uint8Array(COURSE_REQUEST_MAX_BYTES + 1),
  });
  assert.equal((await handle(tooLong)).status, 413);
  const invalid = await post(rpc('tools/call', { name: 'publish_course', arguments: { importId: 'wrong' } }));
  assert.equal((await invalid.json() as { error: { code: number } }).error.code, -32602);
  assert.deepEqual(calls, []);
});

test('returns validation hints to Grok and a fixed error for unexpected storage failures', async () => {
  const bad = fixture({ stageError: new CoursePublishingError('INVALID_PACKAGE', 422, '课件校验失败。', ['pages.0.image: missing asset']) });
  const upload = await bad.post(rpc('tools/call', { name: 'upload_course_package', arguments: packageInput }));
  assert.deepEqual((await readReply<ToolReply>(upload)).result.structuredContent, { ok: false, code: 'INVALID_PACKAGE', message: '课件校验失败。', issues: ['pages.0.image: missing asset'] });
  const down = fixture({ publishError: new Error('untrusted internal detail') });
  const publish = await down.post(rpc('tools/call', { name: 'publish_course', arguments: { importId } }));
  const value = await readReply<ToolReply>(publish);
  assert.equal(value.result.isError, true);
  assert.equal(value.result.structuredContent.code, 'UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(value), /untrusted internal detail/);
});
