import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { access } from 'node:fs/promises';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {topicCatalogResponseSchema} from '../lib/topic-learning';
import nextConfig from '../next.config';

const project = fileURLToPath(new URL('../', import.meta.url));
const runner = fileURLToPath(new URL('../scripts/run-node-framework.mjs', import.meta.url));
const publicRedirects = [
  { source: '/', destination: '/topics', permanent: false },
  { source: '/login', destination: '/topics/login', permanent: false },
  { source: '/courses', destination: '/topics', permanent: false },
  { source: '/onboarding', destination: '/topics', permanent: false },
];

test('public student entry points route to topic learning with reversible redirects', async () => {
  assert.deepEqual(await nextConfig.redirects?.(), publicRedirects);
});

async function availablePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return address.port;
}

test('Node production serves local HTTP and rejects anonymous or forged Sites identities', {
  skip: process.env.TEEKO_NODE_SMOKE !== '1' ? 'Run explicitly after build:node with TEEKO_NODE_SMOKE=1.' : false,
  timeout: 30_000,
}, async t => {
  await access(new URL('../.next-node/BUILD_ID', import.meta.url));
  const port = await availablePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [runner, 'start'], {
    cwd: project,
    stdio: ['ignore', 'ignore', 'ignore'],
    env: { ...process.env, PORT: String(port), APP_ORIGIN: origin, ADMIN_ORIGIN: '', OPENAI_API_KEY: '', OPENAI_CHILD_DATA_READY: 'false', DASHSCOPE_API_KEY: '', VOLCENGINE_VOICE_API_KEY: '', ZHIPU_API_KEY: '' },
  });
  let spawnError = false;
  child.on('error', () => { spawnError = true; });
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const stopped = once(child, 'exit');
    child.kill('SIGTERM');
    const deadline = delay(2000, 'timeout', { ref: false });
    if (await Promise.race([stopped, deadline]) === 'timeout') {
      child.kill('SIGKILL');
      await stopped;
    }
  };
  t.after(stop);
  const deadline = Date.now() + 20_000;
  let reachable = false;
  while (Date.now() < deadline) {
    assert(!spawnError && child.exitCode === null && child.signalCode === null, 'Node production process exited before readiness.');
    try {
      const response = await fetch(`${origin}/api/network-check`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) { reachable = true; break; }
    } catch {}
    await delay(50);
  }
  assert(reachable, 'Node production HTTP did not become ready.');
  const network = await fetch(`${origin}/api/network-check`);
  assert.equal(network.status, 200);
  assert.deepEqual(await network.json(), { ok: true, kind: 'littleleaf-network-probe' });
  for (const {source, destination} of publicRedirects) {
    const response = await fetch(`${origin}${source}`, {redirect: 'manual'});
    assert.equal(response.status, 307, `Expected redirect for ${source}`);
    assert.equal(new URL(response.headers.get('location')!, origin).pathname, destination);
  }
  for (const intent of ['register', 'recover']) {
    const response = await fetch(`${origin}/login?intent=${intent}`, {redirect: 'manual'});
    assert.equal(response.status, 307);
    assert.equal(new URL(response.headers.get('location')!, origin).pathname, '/topics/login');
    assert.equal(new URL(response.headers.get('location')!, origin).searchParams.get('intent'), intent);
  }
  const login = await fetch(`${origin}/topics/login?intent=register`);
  assert.equal(login.status, 200);
  const loginPage = await login.text();
  assert.match(loginPage, /邮箱/);
  assert.match(loginPage, /获取验证码/);
  assert.doesNotMatch(loginPage, /tp-review-bar|tp-review-footer|演示验证码|填写邀请码/);
  for (const path of ['/topics', '/topics/topic-robot', '/course-assets/robot-reading-read.svg']) {
    const response = await fetch(`${origin}${path}`);
    assert.equal(response.status, 200, `Unable to load ${path}`);
  }
  const topicResponse = await fetch(`${origin}/api/v1/topics`);
  assert.equal(topicResponse.status, 200);
  const {topics} = topicCatalogResponseSchema.parse(await topicResponse.json());
  const whale = topics.find(topic => topic.id === 'whale-snot-drones');
  assert(whale, 'The bundled whale package should appear without a registry entry.');
  assert(!topics.some(topic => topic.id === 'paper-glider'), 'The paper glider sample is still a draft.');
  assert.equal((await fetch(`${origin}/topics/${whale.id}`)).status, 200);
  const cover = await fetch(`${origin}${whale.coverImage}`);
  assert.equal(cover.status, 200);
  assert.equal(cover.headers.get('content-type'), 'image/svg+xml');
  assert.equal(cover.headers.get('x-content-type-options'), 'nosniff');
  assert.match(await cover.text(), /<svg/);
  const reading = await fetch(`${origin}/course-assets/${whale.id}/1/page-two.svg`);
  assert.equal(reading.status, 200);
  assert.match(await reading.text(), /58 samples/);
  assert.equal((await fetch(`${origin}/course-assets/paper-glider/1/look-at-the-glider.svg`)).status, 404);
  for (const path of ['/prototype', '/preview', '/legacy-classroom']) {
    const response = await fetch(`${origin}${path}`);
    assert.equal(response.status, 404, `Development-only page exposed: ${path}`);
    assert.doesNotMatch(await response.text(), /tp-review-bar|tp-review-footer|原型示例邀请码/);
  }
  const forged = { 'oai-authenticated-user-id': 'local-forged-user', 'oai-authenticated-user-email': 'fixture@example.test' };
  for (const headers of [{}, forged]) {
    const status = await fetch(`${origin}/api/status`, { headers });
    assert.equal(status.status, 200);
    const statusBody = await status.json() as { signedIn?: unknown };
    assert.equal(statusBody.signedIn, false);
    const teacher = await fetch(`${origin}/api/teacher`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(teacher.status, 401);
    const teacherBody = await teacher.json() as { error?: unknown };
    assert(typeof teacherBody.error === 'string');
    assert.match(teacherBody.error, /登录/);
  }
  await stop();
  const released = createServer();
  released.listen(port, '127.0.0.1');
  await once(released, 'listening');
  await new Promise<void>((resolve, reject) => released.close(error => error ? reject(error) : resolve()));
  t.diagnostic(`Public student redirects: 307; topics, topic login, and network/status APIs: 200; development-only routes: 404; anonymous and forged Sites teacher requests: 401; port ${port} released and reused.`);
});
