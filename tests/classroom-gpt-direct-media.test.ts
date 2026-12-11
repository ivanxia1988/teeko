import assert from 'node:assert/strict';
import test from 'node:test';
import { teacherSnapshot } from './teacher-runtime-fixture';
import { bundledTopicContent } from '../lib/server/topic-content';
import type { ClassroomSnapshot } from '../lib/classroom-contract';
import { ClassroomVoiceClient } from '../lib/classroom-voice-client';
import { ClassroomGptDirectMedia, type DirectMediaCallbacks } from '../lib/classroom-gpt-direct-media';

const sdp = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n';
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
function controlled<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function clientFixture(usePrepared = false, replacement?: Promise<MediaStream>) {
  const sent: Record<string, unknown>[] = [], states: string[] = [], errors: string[] = [];
  const offers = controlled<string>(), answers = controlled<void>();
  let callbacks!: DirectMediaCallbacks;
  const snapshots: ClassroomSnapshot[] = [],leaseEpochs:number[]=[];
  const preparedContext = {} as AudioContext;
  let now = 0, requests = 0, stops = 0, closes = 0, activations = 0, relays = 0;
  const track = { enabled: true, onended: null as (() => void) | null, stop: () => { stops++; } };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
  const socket = {
    readyState: 1, bufferedAmount: 0, onmessage: null as ((event: { data: string }) => void) | null,
    onclose: null as (() => void) | null,
    send: (value: string) => { sent.push(JSON.parse(value)); },
    close() { this.readyState = 3; this.onclose?.(); },
  };
  const client = new ClassroomVoiceClient({
    classroomId: 'lesson', provider: 'openai', directOpenAI: true,
    onConnectionEpoch: epoch=>leaseEpochs.push(epoch), onState: state => states.push(state), onLevel() {}, onSnapshot: s => snapshots.push(s), onError: text => errors.push(text),
  }, {
    origin: () => 'https://classroom.example', now: () => now, media: async () => { requests++; return replacement && requests > 1 ? replacement : stream; },
    socket: () => socket as unknown as WebSocket,
    audio() { relays++; throw new Error('unexpected PCM'); },
    directMedia(events, context) {
      assert.equal(context,usePrepared ? preparedContext : undefined);
      callbacks = events;
      return {
        offer: async input => { assert.equal(input, stream); return offers.promise; },
        answer: async sdp => { assert(sdp.startsWith('v=0')); await answers.promise; },
        replaceMicrophone: async stream => { assert.equal(stream.getAudioTracks()[0].enabled, false); },
        activate: () => { activations++; }, rtt: async () => 100,
        close: () => { closes++; },
      };
    },
    startupMs: 5000,
  }, usePrepared ? {audioContext:preparedContext,stream} : undefined);
  const emit = (message: unknown) => socket.onmessage?.({ data: JSON.stringify(message) });
  async function connect() {
    const starting = client.start();
    await tick();
    assert.equal(track.enabled, false);
    emit({ type: 'rtc.start' });
    offers.resolve('private-offer');
    await tick();
    emit({ type: 'rtc.answer', sdp });
    answers.resolve();
    await tick();
    callbacks.onConnected();
    assert.equal(track.enabled, false);
    assert(!states.includes('connected'));
    emit({ type: 'ready', transport: 'webrtc_direct' });
    await starting;
  }
  return { client, connect, emit, snapshots, leaseEpochs, requests:()=>requests, offers, sent, states, track, errors, socket, media: () => callbacks, advance: (ms: number) => { now += ms; }, counts: () => ({ stops, closes, activations, relays }) };
}

test('a direct topic learns its owned epoch before negotiation can finish',async()=>{
 const f=clientFixture();const start=f.client.start();void start.catch(()=>{});try{
  await tick();f.emit({type:'rtc.start',connectionEpoch:7});
  assert.deepEqual(f.leaseEpochs,[7]);assert.equal(f.sent.length,0);assert(!f.states.includes('connected'));
 }finally{f.client.dispose();}
});

test('an ended direct microphone rejoins the same call and respects mute and disposal', async () => {
  for (const dispose of [false, true]) {
    const next = controlled<MediaStream>();
    const f = clientFixture(false, next.promise);
    await f.connect();
    f.client.setMuted(true);
    f.track.onended!();
    if (dispose) f.client.dispose();
    let stopped = false;
    const track = { enabled: true, readyState: 'live', stop() { stopped = true; } };
    next.resolve({ getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream);
    await tick();
    assert.equal(f.requests(), 2);
    assert.equal(stopped, dispose);
    if (!dispose) {
      assert.equal(track.enabled, false);
      f.client.setMuted(false);
      assert.equal(track.enabled, true);
      assert.equal(f.sent.filter(e => e.type === 'rtc.offer').length, 1);
      f.client.dispose();
      assert.ok(stopped);
    }
  }
});

test('formal GPT protects the microphone until both sideband and direct media are ready and never opens PCM', async () => {
  const f = clientFixture();
  await f.connect();
  assert.equal(f.track.enabled, true);
  assert.deepEqual(f.sent.slice(0, 2), [{ type: 'rtc.offer', sdp: 'private-offer' }, { type: 'rtc.connected' }]);
  assert.deepEqual(f.states, ['connecting', 'connected']);
  f.client.setMuted(true);
  assert.equal(f.track.enabled, false);
  f.client.setMuted(false);
  assert.equal(f.track.enabled, true);
  f.emit({ type: 'audio', audio: 'AAAA', sampleRate: 24000 });
  assert.equal(f.client.sendText('Hello'), true);
  f.socket.close();
  assert.deepEqual(f.counts(), { stops: 1, closes: 1, activations: 1, relays: 0 });
  assert(!f.sent.some(event => event.type === 'audio'));
  assert.equal(f.states.at(-1), 'error');
});

test('one-click topic handoff reuses its already authorized microphone and playback context', async () => {
  const f = clientFixture(true);
  await f.connect();
  assert.equal(f.requests(),0);
  f.client.dispose();
  assert.deepEqual(f.counts(),{stops:1, closes:1, activations:1, relays:0});
});

test('topic highlights on a direct track require nearby observed sound, current output and current page', async t => {
  const {courses} = await bundledTopicContent();
  const course = courses.find(c => c.id === 'whale-snot-drones')!;
  const snapshot = teacherSnapshot({id:'lesson',course,stepIndex:0,preferences:{provider:'openai',language:'english',style:'gentle',voice:'female',soundEffects:false}});
  const f = clientFixture();
  t.after(() => f.client.dispose());
  await f.connect();
  f.emit({type:'snapshot',classroom:snapshot});
  const cue = {type:'topic.mark',contextKey:'lesson:1:0',objectId:'blow',streamId:'first',sample:1000,playbackId:1};
  f.emit({type:'rtc.output',playbackId:1});
  f.emit(cue);
  assert.deepEqual(f.snapshots.at(-1)?.teacherObjectIds,[]);
  f.media().onPlaybackSample(.12);
  assert.deepEqual(f.snapshots.at(-1)?.teacherObjectIds,['blow']);
  assert.deepEqual(f.sent.at(-1),{...cue,type:'topic.mark.observed'});
  f.emit(cue);
  f.emit({type:'interrupt',playbackId:2});
  assert.deepEqual(f.snapshots.at(-1)?.teacherObjectIds,[]);
  f.emit({type:'rtc.output',playbackId:3});
  f.emit({...cue,playbackId:3});
  f.emit({type:'snapshot',classroom:{...snapshot,revision:3,stepIndex:1}});
  f.advance(100); f.media().onPlaybackSample(.1);
  assert.equal(f.sent.filter(e=>e.type==='topic.mark.observed').length,1);
  assert(!f.sent.some(e=>e.type==='topic.mark.played'));
});

test('direct playback probes require observed sound and consecutive quiet on the current local remote track', async t => {
  const f = clientFixture();
  t.after(() => f.client.dispose());
  await f.connect();
  f.emit({ type: 'rtc.output', playbackId: 1 });
  f.emit({ type: 'playback.probe', id: 'one' });
  for (let i = 0; i < 8; i++) { f.advance(100); f.media().onPlaybackSample(0); }
  assert(!f.sent.some(event => event.type === 'playback.state'));
  f.media().onPlaybackSample(.1);
  f.advance(1200); f.media().onPlaybackSample(0);
  assert(!f.sent.some(event => event.type === 'playback.state'), 'a suspended timer cannot certify quiet');
  for (let i = 0; i < 5; i++) { f.advance(100); f.media().onPlaybackSample(0); }
  assert.deepEqual(f.sent.at(-1), { type: 'playback.state', probeId: 'one', playbackId: 1, running: true, audiblePending: false });
  f.emit({ type: 'rtc.output', playbackId: 2 });
  f.emit({ type: 'playback.probe', id: 'two' });
  for (let i = 0; i < 8; i++) { f.advance(100); f.media().onPlaybackSample(0); }
  assert.equal(f.sent.filter(event => event.type === 'playback.state').length, 1);
});

test('short speech played before its sideband ID confirms once after local quiet', async t => {
  const f = clientFixture();
  t.after(() => f.client.dispose());
  await f.connect();
  const sample = (level: number) => { f.advance(100); f.media().onPlaybackSample(level); };
  const cue = (id: number) => { f.emit({ type: 'rtc.output', playbackId: id }); f.emit({ type: 'playback.probe', id: 'probe-' + id }); };
  sample(.15); sample(.1);
  for (let i = 0; i < 3; i++) sample(0);
  cue(1); sample(0);
  assert(!f.sent.some(event => event.type === 'playback.state'));
  sample(0);
  assert.equal(f.sent.at(-1)?.playbackId, 1);
  cue(2);
  for (let i = 0; i < 8; i++) sample(0);
  assert.equal(f.sent.filter(event => event.type === 'playback.state').length, 1);
  sample(.1);
  for (let i = 0; i < 5; i++) sample(0);
  assert.equal(f.sent.at(-1)?.playbackId, 2);
  assert.equal(f.sent.filter(event => event.type === 'playback.state').length, 2);
});

test('stale, interrupted, unsampled or sustained speech cannot approve a later output twice', async t => {
  for (const reason of ['stale', 'interrupt', 'gap', 'sustained']) {
    const f = clientFixture();
    t.after(() => f.client.dispose());
    await f.connect();
    const sample = (level: number) => { f.advance(100); f.media().onPlaybackSample(level); };
    sample(.1);
    if (reason === 'stale') for (let i = 0; i < 7; i++) sample(0);
    if (reason === 'interrupt') f.emit({ type: 'interrupt', playbackId: 1 });
    if (reason === 'gap') f.advance(500);
    if (reason === 'sustained') { f.emit({ type: 'rtc.output', playbackId: 1 }); sample(.1); }
    f.emit({ type: 'rtc.output', playbackId: 2 });
    f.emit({ type: 'playback.probe', id: 'unheard' });
    if (reason === 'sustained') sample(.1);
    for (let i = 0; i < 8; i++) sample(0);
    assert(!f.sent.some(event => event.type === 'playback.state'), reason);
  }
});

test('close while ICE gathers discards a late offer and unexpected relay or premature ready fails closed', async () => {
  const f = clientFixture();
  const starting = f.client.start(); await tick();
  f.emit({ type: 'rtc.start' }); f.client.setMuted(false);
  assert.equal(f.track.enabled, false);
  f.client.dispose(); f.offers.resolve('late'); await starting; await tick();
  assert(!f.sent.some(event => event.type === 'rtc.offer'));
  assert.deepEqual(f.counts(), { stops: 1, closes: 1, activations: 0, relays: 0 });
  for (const ready of [{ type: 'ready', inputSampleRate: 24000, outputSampleRate: 24000 }, { type: 'ready', transport: 'webrtc_direct' }]) {
    const early = clientFixture(), attempt = early.client.start();
    await tick(); early.emit(ready); await assert.rejects(attempt);
    assert.equal(early.counts().activations, 0);
    assert.equal(early.counts().closes, 1);
  }
});

test('peer binds one microphone to RTP, gathers ICE, applies answer, handles temporary ICE loss and releases media', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const events: string[] = [];
  const localTrack = { kind: 'audio' }, remoteTrack = { kind: 'audio' };
  const local = { getAudioTracks: () => [localTrack] } as unknown as MediaStream;
  const remote = { getAudioTracks: () => [remoteTrack] } as unknown as MediaStream;
  const player = { autoplay: false, muted: false, setAttribute() {}, srcObject: null, play: async () => { events.push('play'); }, pause: () => events.push('pause') };
  const peer = {
    connectionState: 'new', iceGatheringState: 'gathering', localDescription: { sdp: 'initial' },
    onicegatheringstatechange: null as (() => void) | null, onconnectionstatechange: null as (() => void) | null,
    ontrack: null as ((event: { track: { kind: string }; streams: MediaStream[] }) => void) | null,
    createOffer: async () => ({ type: 'offer', sdp: 'initial' }), setLocalDescription: async () => {},
    addTrack(track: unknown, source: unknown) { assert.equal(track, localTrack); assert.equal(source, local); },
    createDataChannel(name: string) { assert.equal(name, 'oai-events'); },
    setRemoteDescription: async (answer: unknown) => { assert.deepEqual(answer, { type: 'answer', sdp: 'remote' }); },
    close: () => events.push('peer closed'),
    getStats: async () => new Map([
      ['transport', { type: 'transport', selectedCandidatePairId: 'selected' }],
      ['selected', { id: 'selected', type: 'candidate-pair', currentRoundTripTime: .15 }],
    ]),
  };
  const media = new ClassroomGptDirectMedia({
    onConnected: () => events.push('connected'), onFailure: code => events.push(code), onLevel() {}, onPlaybackSample() {},
  }, { peer: () => peer as unknown as RTCPeerConnection, player: () => player as unknown as HTMLAudioElement, context: () => { throw new Error('optional monitor unavailable'); } });
  const offer = media.offer(local);
  await tick(); peer.iceGatheringState = 'complete'; peer.localDescription.sdp = sdp; peer.onicegatheringstatechange?.();
  assert.equal(await offer, sdp);
  peer.connectionState = 'connected'; peer.onconnectionstatechange?.();
  assert.deepEqual(events, []);
  await media.answer('remote');
  peer.ontrack?.({ track: remoteTrack, streams: [remote] });
  assert.equal(player.srcObject, remote);
  assert.deepEqual(events, ['connected']);
  media.activate(); assert.deepEqual(events, ['connected', 'play']);
  assert.equal(await media.rtt(), 150);
  peer.connectionState = 'disconnected'; peer.onconnectionstatechange?.();
  t.mock.timers.tick(2000);
  assert.equal(events.at(-1), 'play');
  peer.connectionState = 'connected'; peer.onconnectionstatechange?.();
  t.mock.timers.tick(3000);
  assert.deepEqual(events, ['connected', 'play']);
  peer.connectionState = 'disconnected'; peer.onconnectionstatechange?.();
  t.mock.timers.tick(3000);
  assert.equal(events.at(-1), 'transport_error');
  media.close(); media.close();
  assert.equal(player.srcObject, null);
  assert.equal(peer.ontrack, null);
  assert.deepEqual(events.slice(-2), ['pause', 'peer closed']);
});

test('a blocked media element plays once through the click-resumed Web Audio destination', async () => {
  const output = {}, streams: unknown[] = [], failures: string[] = [];
  let connectedDestination: unknown, paused = 0;
  const analyser = { connect: (target: unknown) => { connectedDestination = target; }, disconnect() {}, fftSize: 512 };
  const context = { state: 'running', destination: output, resume: async () => {}, close: async () => {},
    createAnalyser: () => analyser, createMediaStreamSource: (stream: unknown) => { streams.push(stream); return { connect() {}, disconnect() {} }; },
  };
  const player = { autoplay: false, muted: false, srcObject: null, setAttribute() {}, pause() { paused++; }, play: async () => { throw new Error('gesture required'); } };
  const peer = { close() {}, ontrack: null as ((event: { track: { kind: string }; streams: MediaStream[] }) => void) | null };
  const media = new ClassroomGptDirectMedia({ onConnected() {}, onLevel() {}, onPlaybackSample() {}, onFailure: code => failures.push(code) },
    { peer: () => peer as unknown as RTCPeerConnection, player: () => player as unknown as HTMLAudioElement, context: () => context as unknown as AudioContext });
  try {
    const remote = {} as MediaStream;
    peer.ontrack?.({ track: { kind: 'audio' }, streams: [remote] });
    media.activate(); await tick();
    assert.equal(connectedDestination, output);
    assert.equal(player.muted, true);
    assert.equal(paused, 1);
    assert.deepEqual(streams, [remote]);
    assert.deepEqual(failures, []);
  } finally { media.close(); }
});
