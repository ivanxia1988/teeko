import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import WebSocket from 'ws';
import { createGptDirectCall, isGptDirectAudioSdp } from '../lib/server/classroom-gpt-direct';

const url = 'https://api.openai.com/v1/live/sessions';
const sdp = 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\n';
const request = {
  offer: sdp, session: {
    model: 'gpt-live-1', instructions: 'Use this lesson.', audio: { output: { voice: 'marin' } },
    delegation: { type: 'client' }, input: [{ type: 'message', role: 'developer' }],
  }, headers: { 'OpenAI-Safety-Identifier': 'test-classroom-digest' },
};
const created = (id = 'live_unit', answer = sdp) => Response.json({
  session: { id }, transport: { type: 'webrtc', sdp: answer },
}, { status: 201 });

function socketFixture() {
  class Sideband extends EventEmitter {
    readyState: number = WebSocket.CONNECTING;
    terminate() { this.readyState = WebSocket.CLOSED; this.emit('close'); }
  }
  return new Sideband() as unknown as WebSocket;
}

test('accepts bounded audio plus optional event channel, rejects video and oversized SDP', () => {
  assert.ok(isGptDirectAudioSdp(sdp));
  assert.ok(isGptDirectAudioSdp(sdp + 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n'));
  for (const invalid of [null, '', 'application/sdp', sdp + 'm=video 9 RTP/SAVPF 110\r\n',
    sdp + 'm=audio 9 RTP/SAVPF 110\r\n', sdp + '\0', sdp + 'x'.repeat(65536)]) {
    assert.equal(isGptDirectAudioSdp(invalid), false);
  }
});

test('uses frozen Live session, denies frontend control and returns the private sideband to the owner', async () => {
  const socket = socketFixture(), requests: string[] = [];
  const call = await createGptDirectCall({
    ...request, signal: new AbortController().signal,
    fetcher: async (input, init) => {
      requests.push(String(input));
      assert.equal(init?.redirect, 'error');
      assert.equal(init?.method, 'POST');
      if (requests.length > 1) return new Response(null, { status: 204 });
      const body = JSON.parse(String(init?.body));
      assert.deepEqual(body.transport, { type: 'webrtc', sdp });
      assert.deepEqual(body.session, {
        ...request.session, store: false, client: { data_channel: { allowed_client_events: [], allowed_server_events: [] } },
      });
      assert.equal(new Headers(init?.headers).get('OpenAI-Safety-Identifier'), request.headers['OpenAI-Safety-Identifier']);
      return created();
    },
    connect: (attach, auth) => {
      assert.equal(attach, 'wss://api.openai.com/v1/live/sessions/live_unit/attach');
      assert.deepEqual(auth, request.headers);
      return socket;
    },
  });
  assert.equal(call.answer, sdp);
  assert.equal(call.sessionId, 'live_unit');
  assert.equal(call.socket, socket);
  await Promise.all([call.hangup(), call.hangup()]);
  assert.equal(socket.readyState, WebSocket.CLOSED);
  assert.deepEqual(requests, [url, url + '/live_unit/hangup']);
});

test('revoking a pending offer cleans up its late session without attaching or delivering an answer', async () => {
  const abort = new AbortController(), requests: string[] = [];
  let accept!: (response: Response) => void;
  const pending = createGptDirectCall({
    ...request, signal: abort.signal, connect: () => { throw new Error('unexpected attach'); },
    fetcher: async input => {
      requests.push(String(input));
      return String(input) === url ? new Promise(resolve => { accept = resolve; }) : new Response(null, { status: 204 });
    },
  });
  abort.abort();
  accept(created());
  await assert.rejects(pending, { message: 'GPT Live connection unavailable.' });
  assert.deepEqual(requests, [url, url + '/live_unit/hangup']);
});

test('cleans up an allocated session after a malformed answer or a failed attachment', async () => {
  for (const answer of ['provider private text', sdp]) {
    const requests: string[] = [];
    const pending = createGptDirectCall({
      ...request, signal: new AbortController().signal, connect: () => { throw new Error('private handshake detail'); },
      fetcher: async input => {
        requests.push(String(input));
        return String(input) === url ? created('live_unit', answer) : new Response(null, { status: 204 });
      },
    });
    await assert.rejects(pending, { message: 'GPT Live connection unavailable.' });
    assert.deepEqual(requests, [url, url + '/live_unit/hangup']);
  }
});

test('aborted, malformed or untrusted responses cannot start a second primary or leak network errors', async () => {
  const controller = new AbortController();
  controller.abort();
  let createdCalls = 0;
  await assert.rejects(createGptDirectCall({
    ...request, signal: controller.signal, fetcher: async () => { createdCalls++; return created(); },
  }));
  assert.equal(createdCalls, 0);
  for (const invalid of [
    new Response('private upstream body', { status: 403 }),
    created('../escape'), created('x/path'), new Response('x'.repeat(140_000), { status: 201 }),
    new Response('malformed private body', { status: 201 }),
  ]) {
    const requests: string[] = [];
    await assert.rejects(createGptDirectCall({
      ...request, signal: new AbortController().signal, connect: () => { throw new Error('unexpected attach'); },
      fetcher: async input => { requests.push(String(input)); return invalid; },
    }), { message: 'GPT Live connection unavailable.' });
    assert.deepEqual(requests, [url]);
  }
});

test('lease loss or sideband failure closes the live call once and retries a transient hangup', async () => {
  for (const loss of ['abort', 'close', 'error']) {
    const controller = new AbortController(), socket = socketFixture(), requests: string[] = [];
    const call = await createGptDirectCall({
      ...request, signal: controller.signal, connect: () => socket, fetcher: async input => {
        requests.push(String(input));
        if (requests.length === 1) return created();
        if (requests.length === 2) throw new Error('private transport error');
        return new Response(null, { status: 404 });
      },
    });
    if (loss === 'abort') controller.abort();
    else socket.emit(loss);
    await call.hangup();
    assert.deepEqual(requests, [url, url + '/live_unit/hangup', url + '/live_unit/hangup']);
    assert.equal(socket.readyState, WebSocket.CLOSED);
  }
});
