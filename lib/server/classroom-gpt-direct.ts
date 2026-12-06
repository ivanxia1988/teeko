import WebSocket from 'ws';
import { GPT_DIRECT_SDP_MAX_BYTES, isGptDirectAudioSdp } from '../classroom-gpt-direct-sdp';
export { isGptDirectAudioSdp } from '../classroom-gpt-direct-sdp';

const sessionsUrl = 'https://api.openai.com/v1/live/sessions';
const unavailable = () => new Error('GPT Live connection unavailable.');

export type GptDirectCallOptions = {
  offer: string;
  session: {
    model: string;
    instructions: string;
    audio: { output: { voice: string } };
    delegation: unknown;
    input: unknown[];
  };
  headers: Record<string, string>;
  signal: AbortSignal;
  fetcher?: typeof fetch;
  connect?: (url: string, headers: Record<string, string>) => WebSocket;
};

export type GptDirectCall = {
  answer: string;
  sessionId: string;
  socket: WebSocket;
  hangup: () => Promise<void>;
};

async function createdSession(response: Response) {
  if (response.status !== 201 || !response.body) {
    void response.body?.cancel().catch(() => {});
    throw unavailable();
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > GPT_DIRECT_SDP_MAX_BYTES * 2) {
        void reader.cancel().catch(() => {});
        throw unavailable();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const id: unknown = data?.session?.id;
  if (typeof id !== 'string' || !/^[\w-][\w.:-]{0,199}$/.test(id)) throw unavailable();
  return { id, answer: data.transport?.type === 'webrtc' ? data.transport.sdp as unknown : null };
}

// A sideband disconnect alone does not end the primary WebRTC session.
async function endSession(base: string, headers: Record<string, string>, fetcher: typeof fetch) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetcher(base + '/hangup', {
        method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(3500),
      });
      void response.body?.cancel().catch(() => {});
      if (response.ok || response.status === 404 || response.status === 410) return;
      if (response.status < 500 && response.status !== 408 && response.status !== 429) break;
    } catch { /* A lost acknowledgement can safely be retried for this same session ID. */ }
  }
  throw new Error('GPT Live hangup could not be confirmed.');
}

export async function createGptDirectCall(options: GptDirectCallOptions): Promise<GptDirectCall> {
  const { offer, session, headers, signal } = options;
  if (!isGptDirectAudioSdp(offer) || signal.aborted) throw unavailable();
  const fetcher = options.fetcher ?? fetch;
  let result;
  try {
    // Keep reading a bounded, in-flight create after lease cancellation. Once the
    // provider has allocated an ID we can hang it up even if the learner has left.
    const response = await fetcher(sessionsUrl, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(12_000),
      body: JSON.stringify({
        session: {
          model: session.model, instructions: session.instructions, delegation: session.delegation,
          input: session.input, audio: { output: { voice: session.audio.output.voice } }, store: false,
          client: { data_channel: { allowed_client_events: [], allowed_server_events: [] } },
        },
        transport: { type: 'webrtc', sdp: offer },
      }),
    });
    result = await createdSession(response);
  } catch { throw unavailable(); }

  const base = sessionsUrl + '/' + encodeURIComponent(result.id);
  let sideband: WebSocket | undefined;
  let closing: Promise<void> | undefined;
  const onLost = () => { void hangup().catch(() => {}); };
  function hangup(): Promise<void> {
    if (closing) return closing;
    signal.removeEventListener('abort', onLost);
    closing = endSession(base, headers, fetcher);
    if (sideband?.readyState === WebSocket.OPEN || sideband?.readyState === WebSocket.CONNECTING) {
      sideband.terminate();
    }
    return closing;
  }
  try {
    if (signal.aborted || !isGptDirectAudioSdp(result.answer)) throw unavailable();
    const attach = options.connect ?? ((url, auth) => new WebSocket(url, {
      headers: auth, maxPayload: 512_000, handshakeTimeout: 12_000, perMessageDeflate: false,
    }));
    sideband = attach('wss://api.openai.com/v1/live/sessions/' + encodeURIComponent(result.id) + '/attach', headers);
    sideband.once('error', onLost);
    sideband.once('close', onLost);
    signal.addEventListener('abort', onLost, { once: true });
    return { sessionId: result.id, answer: result.answer, socket: sideband, hangup };
  } catch {
    await hangup().catch(() => {});
    throw unavailable();
  }
}
