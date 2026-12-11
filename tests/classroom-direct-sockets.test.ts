import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket, { WebSocketServer } from 'ws';
import { refreshClassroom } from '../lib/server/classroom-events';
import { createGptDirectCall } from '../lib/server/classroom-gpt-direct';
import { attachClassroomSockets, type VoiceLease } from '../lib/server/classroom-sockets';
import { ClassroomVisionError } from '../lib/classroom-vision';
import { captureClassroomToolState } from '../lib/classroom-tool-state';
import { ROBOT_READING_COURSE } from '../lib/server/robot-reading-course';
import { sanitizeClassroomJournalEntry } from '../lib/classroom-journal';
import { teacherSnapshot } from './teacher-runtime-fixture';

const origin = 'http://localhost:8080';
const sdp = 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\n';
const sessionId = 'live_private_provider_session';
type Event = Record<string, unknown>;

async function until(check: () => boolean, message: string) {
  const deadline = Date.now() + 3000;
  while (!check()) {
    assert.ok(Date.now() < deadline, message);
    await delay(5);
  }
}

function pcm(value: number, ms: number) {
  const data = Buffer.alloc(ms * 48);
  for (let i = 0; i < data.length; i += 2) data.writeInt16LE(value, i);
  return data.toString('base64');
}

async function fixture(t: TestContext, options: {
  topicIdleNow?:()=>number;cameraResponses?:boolean;manualCameraAcknowledgement?:boolean;cameraObservation?:string;visualNow?:()=>number;onObserve?:(signal:AbortSignal)=>Promise<void>; language?:'english'|'bilingual';
  provider?: 'openai' | 'qwen'; delayCreate?: boolean; delayAttach?: boolean; responseProgressMs?: number; delayHangup?: boolean;
} = {}) {
  const id = randomUUID(), provider = options.provider ?? 'openai';
  const course=options.cameraObservation ? {...ROBOT_READING_COURSE,id:'topic-robot'} : ROBOT_READING_COURSE;
  let snapshot = teacherSnapshot({ id, course, stepIndex: 1 });
  snapshot.preferences.provider = provider;
  if(options.language)snapshot.preferences.language=options.language;
  const instructions = 'Private classroom policy fixture.';
  const app = createServer(), providerHttp = createServer();
  let observationCalls=0, configuredDelegation:unknown;
  const providerEvents: Event[] = [], browserEvents: Event[] = [], journal: unknown[] = [];
  const transcripts: Parameters<VoiceLease['transcript']>[0][] = [], started: string[] = [];
  const httpCalls: string[] = [];
  let released = 0, revoked = false, legacyConnections = 0, attaching = false;
  let peer: WebSocket | undefined;
  let allowCreate!: () => void, allowAttach!: () => void, allowHangup!: () => void;
  const createGate = new Promise<void>(resolve => { allowCreate = resolve; });
  const attachGate = new Promise<void>(resolve => { allowAttach = resolve; });
  const hangupGate = new Promise<void>(resolve => { allowHangup = resolve; });
  const vendor = new WebSocketServer({ server: providerHttp, verifyClient: (_info, done) => {
    attaching = true;
    if (options.delayAttach) void attachGate.then(() => done(true));
    else done(true);
  } });
  vendor.on('connection', socket => {
    peer = socket;
    const send = (event: Event) => socket.send(JSON.stringify(event));
    socket.on('message', data => {
      const event: Event = JSON.parse(data.toString());
      providerEvents.push(event);
      if(!options.manualCameraAcknowledgement && event.type==='session.commentary.append' && String(event.content).includes('Camera acknowledgement')){
        send({type:'session.commentary.appended',client_event_id:event.event_id});
        send({type:'session.output_transcript.delta',delta:"Okay, let me take a look."});
      }
      if (event.type === 'session.close') send({ type: 'session.closed' });
      if (event.type === 'session.update' && provider === 'qwen') send({ type: 'session.updated' });
    });
    if (provider === 'qwen') send({ type: 'session.created', session: { id: sessionId } });
    else for (let i = 0; i < 2; i++) send({ type: 'session.started', event_id: 'same-start', session: { id: sessionId, instructions } });
  });
  providerHttp.listen(0, '127.0.0.1');
  await once(providerHttp, 'listening');
  const address = providerHttp.address();
  assert.ok(address && typeof address !== 'string');
  const connect = () => new WebSocket('ws://127.0.0.1:' + address.port);
  const lease: VoiceLease = {
    id, epoch: 1, provider, instructions, initialCue: 'Greet the learner.', remainingMs: 600_000, snapshot,
    ...(options.cameraResponses?{gptRobotHighlight:{model:'fixture-backend',apply:async()=>false}}:{}),
    ...(options.cameraObservation ? {observe:async(input,signal)=>{assert.equal(input.onDemandCamera,true);observationCalls++;await options.onObserve?.(signal);return {visible:true,description:options.cameraObservation!};}} : {}),
    heartbeat: async () => revoked ? null : { snapshot, instructions },
    started: async value => { started.push(value); },
    transcript: async value => { transcripts.push(value); },
    tool: async () => ({ output: {}, snapshot }),
    point: async () => {
      snapshot = { ...snapshot, revision: snapshot.revision + 1 };
      return { accepted: true, snapshot };
    },
    journal: async entry => { journal.push(entry); },
    closed: async () => { released++; },
  };
  const owner = attachClassroomSockets(app, {
    directOpenAI: true, topicIdleNow:options.topicIdleNow,visualNow:options.visualNow, origin, open: async () => lease,
    config: () => ({ key: 'fixture-only', childDataReady: true,
      model: provider === 'qwen' ? 'qwen3.8-omni-flash-realtime' : 'gpt-live-1',
      voice: provider === 'qwen' ? 'Tina' : 'gleam', workspaceId: 'workspace', region: 'cn-beijing' }),
    connect: () => { legacyConnections++; return connect(); },
    createDirectCall: optionsForCall => {configuredDelegation=optionsForCall.session.delegation;return createGptDirectCall({
      ...optionsForCall, connect, fetcher: async input => {
        const path = new URL(String(input)).pathname;
        httpCalls.push(path);
        if (path.endsWith('/hangup')) {
          if (options.delayHangup) await hangupGate;
          return new Response(null, { status: 204 });
        }
        if (options.delayCreate) await createGate;
        return Response.json({ session: { id: sessionId }, transport: { type: 'webrtc', sdp } }, { status: 201 });
      },
    });},
    responseProgressMs: options.responseProgressMs, heartbeatMs: 60_000, startupMs: 5000, utteranceSettleMs: 20, closeMs: 25, silencePromptEnabled: false,
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const port = app.address();
  assert.ok(port && typeof port !== 'string');
  const client = new WebSocket('ws://127.0.0.1:' + port.port + '/ws/classrooms/' + id, {
    headers: { Origin: origin, Cookie: 'teeko_session=' + 't'.repeat(43) },
  });
  client.on('error', () => {});
  client.on('message', data => { browserEvents.push(JSON.parse(data.toString())); });
  let closing: Promise<void> | undefined;
  const shutdown = () => closing ??= owner.close();
  t.after(async () => {
    allowCreate(); allowAttach(); allowHangup();
    client.terminate();
    await shutdown();
    for (const socket of vendor.clients) socket.terminate();
    await new Promise<void>(resolve => vendor.close(() => resolve()));
    await new Promise<void>(resolve => providerHttp.close(() => resolve()));
    await new Promise<void>(resolve => app.close(() => resolve()));
  });
  await once(client, 'open');
  const send = (event: Event) => client.send(JSON.stringify(event));
  const fromProvider = (event: Event) => { assert.ok(peer); peer.send(JSON.stringify(event)); };
  const received = (type: string) => browserEvents.filter(event => event.type === type);
  const offer = async () => {
    await until(() => received('rtc.start').length > 0, 'No request for direct negotiation');
    send({ type: 'rtc.offer', sdp });
  };
  const connected = async () => {
    await until(() => received('rtc.answer').length > 0, 'SDP answer missing');
    send({ type: 'rtc.connected' });
    await until(() => received('ready').length > 0, 'Direct classroom did not become ready');
  };
  return {
    id, send, fromProvider, received, offer, connected, httpCalls, providerEvents, browserEvents,get observationCalls(){return observationCalls;},get delegation(){return configuredDelegation;},
    transcripts, journal, started, instructions, allowCreate, allowAttach, allowHangup, shutdown,
    get attaching() { return attaching; }, get released() { return released; },
    get legacyConnections() { return legacyConnections; },
    revoke: async () => { revoked = true; await refreshClassroom(id); },
    advance: async () => {
      snapshot = { ...snapshot, revision: snapshot.revision + 1, stepIndex: snapshot.stepIndex + 1 };
      await refreshClassroom(id, 'explicit_navigation');
    },
    point: () => {
      const captured = captureClassroomToolState(snapshot);
      assert.ok(captured.ok);
      send({ type: 'interaction.point', eventId: randomUUID(), context: captured.snapshot.context, objectId: 'wings' });
    },
    barrier: async () => {
      assert.ok(peer);
      const pong = once(peer, 'pong');
      peer.ping('test-barrier');
      await pong;
    },
  };
}

test('GPT topic sends its actual owner epoch before RTC offer and any ready snapshot',async t=>{
 const f=await fixture(t,{cameraObservation:'A test scene.'});await until(()=>f.received('rtc.start').length===1,'RTC start missing');
 assert.equal(f.received('rtc.start')[0].connectionEpoch,1);assert.equal(f.received('ready').length,0);
});

test('direct classroom requires the sideband and browser media, starts once and keeps provider controls private', async t => {
  const f = await fixture(t, { delayAttach: true });
  await f.offer();
  await until(() => f.attaching, 'Provider attachment did not start');
  assert.equal(f.received('rtc.answer').length, 0);
  assert.equal(f.received('ready').length, 0);
  f.allowAttach();
  await until(() => f.received('rtc.answer').length === 1, 'No answer after sideband opened');
  await delay(25);
  assert.deepEqual(f.started, []);
  assert.equal(f.received('ready').length, 0);
  assert.equal(f.providerEvents.some(event => event.type === 'session.commentary.append'), false);
  await f.connected();
  assert.deepEqual(f.started, [sessionId]);
  assert.equal(f.received('ready')[0].transport, 'webrtc_direct');
  assert.equal(f.legacyConnections, 0);
  assert.equal(f.providerEvents.some(event => event.type === 'session.start'), false);
  assert.equal(f.received('rtc.answer')[0].sdp, sdp);
  assert.doesNotMatch(JSON.stringify(f.browserEvents), /live_private_provider_session|Private classroom policy|fixture-only/);
  assert.ok(!JSON.stringify(f.journal).includes('RTP/SAVPF'), 'Journal must exclude SDP');
});

test('reflected audio monitors actual sample duration and commits a natural turn without application audio gating', async t => {
  const f = await fixture(t);
  await f.offer(); await f.connected();
  const reflect = (value: number, count: number) => {
    for (let i = 0; i < count; i++) f.fromProvider({ type: 'session.input_audio.append', audio: pcm(value, 20) });
  };
  const finals = () => f.transcripts.filter(row => row.role === 'child' && row.final);
  reflect(1900, 12);
  f.fromProvider({ type: 'session.input_transcript.delta', delta: 'The robot can fly.' });
  reflect(0, 12);
  f.fromProvider({ type: 'session.output_audio.delta', start_ms: 0, end_ms: 80, delta: pcm(1400, 80) });
  await delay(70);
  assert.deepEqual(finals(), [], '240 ms of silence cannot finish the answer');
  reflect(0, 48);
  await until(() => finals().length > 0, 'Missing completed input after measured silence');
  assert.equal(finals()[0].text, 'The robot can fly.');
  assert.equal(finals()[0].source, 'speech');
  assert.equal(f.received('audio').length, 0);
  assert.equal(f.providerEvents.some(event => event.type === 'session.input_audio.append'), false);
  assert.doesNotMatch(JSON.stringify(f.providerEvents), /learner is speaking now|listen without speaking over/i);
  assert.equal(f.received('interrupt').length, 0);
});

test('a delayed reflected reply leaves a healthy direct media session open', async t => {
  const f = await fixture(t, { responseProgressMs: 30 });
  await f.offer(); await f.connected();
  await until(() => f.providerEvents.some(event => event.type === 'session.commentary.append'), 'Opening cue missing');
  await delay(90);
  assert.equal(f.received('error').length, 0);
  assert.equal(f.released, 0);
  f.fromProvider({ type: 'session.output_audio.delta', delta: pcm(1400, 80) });
  await until(() => f.received('rtc.output').length === 1, 'Later teacher audio remained unobserved');
});

test('a direct client cannot submit raw microphone audio over the classroom socket', async t => {
  const f = await fixture(t);
  await f.offer(); await f.connected();
  f.send({ type: 'audio', audio: pcm(1900, 100) });
  await until(() => f.received('error').length > 0, 'Unexpected audio should be rejected');
  assert.equal(f.providerEvents.some(event => event.type === 'session.input_audio.append'), false);
  assert.deepEqual(f.transcripts, []);
});

async function sendOverlappingHarmonics(send: (event: Event) => void, chunks: number) {
  let firstPhase = 0, secondPhase = 0;
  for (let chunk = 0; chunk < chunks; chunk++) {
    const bytes = Buffer.alloc(4800);
    for (let i = 0; i < 2400; i++) {
      const seconds = chunk / 10 + i / 24000;
      firstPhase += 2 * Math.PI * (151 + 12 * Math.sin(seconds * 3)) / 24000;
      secondPhase += 2 * Math.PI * (251 + 17 * Math.sin(seconds * 4.2)) / 24000;
      let amplitude = 0;
      for (let n = 1; n <= 7; n++) amplitude += (Math.sin(n * firstPhase) + Math.sin(n * secondPhase)) / n;
      bytes.writeInt16LE(Math.round(3800 * amplitude), i * 2);
    }
    send({ type: 'session.input_audio.append', audio: bytes.toString('base64') });
    await delay(100);
  }
}

const EnglishReminder = 'let’s try a quieter spot';
const ChineseReminder = '换个安静一点的地方';
const isEnvironmentReminder = (event: Event) => event.type === 'session.commentary.append'
  && (String(event.content).includes(EnglishReminder) || String(event.content).includes(ChineseReminder));
const environmentRows = (events:unknown[]) => events.map(sanitizeClassroomJournalEntry).filter(entry=>entry.name==='voice_environment');

test('overlapping voices lead to one spoken English reminder, surviving teacher echo and tracking only the matching acknowledgement', async t => {
  const f = await fixture(t,{language:'english'});
  await f.offer(); await f.connected();
  await until(()=>environmentRows(f.journal).some(e=>e.details?.state==='sampled'&&e.details.environmentStats?.windows===0),'No fresh monitor summary');
  const hints = () => f.providerEvents.filter(isEnvironmentReminder);
  await sendOverlappingHarmonics(f.fromProvider,32);
  assert.equal(hints().length,0);
  await until(()=>environmentRows(f.journal).some(e=>e.details?.state==='candidate'),'No overlap candidate');
  f.fromProvider({type:'session.output_audio.delta',delta:pcm(3000,100)});
  await f.barrier();
  await delay(550);
  for(let i=0;i<15;i++)f.fromProvider({type:'session.input_audio.append',audio:pcm(0,100)});
  await until(()=>hints().length===1,'No spoken reminder after the teacher and learner paused');
  const hint=hints()[0],ack={type:'session.commentary.appended',client_event_id:hint.event_id};
  assert(String(hint.content).includes(EnglishReminder));
  f.fromProvider({...ack,client_event_id:'wrong'});
  f.fromProvider({type:'session.output_audio.delta',delta:pcm(2400,100)});
  await f.barrier();
  assert(!environmentRows(f.journal).some(e=>e.details?.state==='provider_acknowledged'));
  f.fromProvider(ack);f.fromProvider(ack);
  await until(()=>environmentRows(f.journal).some(e=>e.details?.state==='provider_acknowledged'),'No matched provider ACK');
  const rows=environmentRows(f.journal),accepted=rows.filter(e=>e.details?.state==='provider_acknowledged');
  assert.equal(accepted.length,1);assert.equal(accepted[0].details?.environmentReason,'overlapping_voices');
  const stats=accepted[0].details?.environmentStats;
  assert(stats&&stats.windows>=stats.overlapWindows&&stats.overlapWindows>0&&stats.candidates===1&&stats.sent===1&&stats.acknowledged===1);
  assert.equal(accepted[0].correlationId,hint.event_id);
  assert.equal(accepted[0].details?.playback,undefined);
  assert.deepEqual(f.transcripts,[]);
  assert(!JSON.stringify(f.browserEvents).includes(EnglishReminder));
});

test('continuous overlapping voices without a quiet gap produce one optional Chinese reminder after sustained evidence; mute revokes late receipts', async t => {
  const f=await fixture(t,{language:'bilingual'});
  await f.offer();await f.connected();
  await sendOverlappingHarmonics(f.fromProvider,80);
  await f.barrier();
  const hints=f.providerEvents.filter(isEnvironmentReminder);
  assert.equal(hints.length,1);
  assert(String(hints[0].content).includes(ChineseReminder));
  assert.equal(f.received('interrupt').length,0);
  f.send({type:'mute',muted:true});
  await f.barrier();await delay(20);
  f.fromProvider({type:'session.commentary.appended',client_event_id:hints[0].event_id});
  await f.barrier();
  assert.equal(environmentRows(f.journal).filter(e=>e.details?.state==='provider_acknowledged').length,0);
  assert.deepEqual(f.transcripts,[]);
});

test('sustained broadband noise uses its own reason, then an activity change revokes the reminder receipt', async t=>{
  const f=await fixture(t,{language:'english'});
  await f.offer();await f.connected();
  let seed=15;
  const bytes=Buffer.alloc(4800);
  for(let frame=0;frame<44;frame++){
    for(let sample=0;sample<bytes.length;sample+=2){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      bytes.writeInt16LE(Math.round((seed/4294967296-.5)*26000),sample);
    }
    f.fromProvider({type:'session.input_audio.append',audio:bytes.toString('base64')});await delay(100);
  }
  for(let frame=0;frame<15;frame++)f.fromProvider({type:'session.input_audio.append',audio:pcm(0,100)});
  await until(()=>environmentRows(f.journal).some(e=>e.details?.state==='sent'&&e.details.environmentReason==='background_noise'),'Missing broadband noise intervention');
  const [hint]=f.providerEvents.filter(isEnvironmentReminder);
  assert(hint);
  await f.advance();
  f.fromProvider({type:'session.commentary.appended',client_event_id:hint.event_id});
  await f.barrier();
  assert(!environmentRows(f.journal).some(e=>e.details?.state==='provider_acknowledged'));
});

test('environment audit keeps only bounded aggregate counts and a local event reference',()=>{
  const entry=sanitizeClassroomJournalEntry({eventKey:'env:1',kind:'connection',status:'recorded',actor:'application',name:'voice_environment',text:'private text',correlationId:'untrusted',details:{state:'sampled',message:'provider content',environmentReason:'identity',environmentStats:{windows:1,overlapWindows:0,noiseWindows:0,candidates:0,sent:0,acknowledged:0,raw:'private samples'}}});
  assert.deepEqual(entry.details,{state:'sampled'});assert.equal(entry.text,undefined);assert.equal(entry.correlationId,undefined);
});

test('owner shutdown waits for the pending allocation and its hangup confirmation', async t => {
  const f = await fixture(t, { delayCreate: true, delayHangup: true });
  await f.offer();
  await until(() => f.httpCalls.length === 1, 'Session allocation did not start');
  let shutDown = false;
  const close = f.shutdown().then(() => { shutDown = true; });
  await delay(40);
  assert.equal(shutDown, false, 'Shutdown abandoned an unresolved allocation');
  f.allowCreate();
  await until(() => f.httpCalls.some(path => path.endsWith('/hangup')), 'Late session was not hung up');
  assert.equal(shutDown, false, 'Shutdown abandoned an unresolved hangup');
  f.allowHangup();
  await close;
  assert.equal(f.released, 1);
  assert.equal(f.received('rtc.answer').length, 0);
});

test('an activity change during negotiation invalidates the offer and withholds the old classroom greeting', async t => {
  const f = await fixture(t, { delayCreate: true });
  await f.offer();
  await until(() => f.httpCalls.length === 1, 'Session allocation did not start');
  await f.advance();
  f.allowCreate();
  await until(() => f.httpCalls.some(path => path.endsWith('/hangup')) && f.released === 1, 'Stale session was not retired');
  assert.equal(f.received('rtc.answer').length, 0);
  assert.deepEqual(f.started, []);
  assert.equal(f.providerEvents.some(event => event.type === 'session.commentary.append'), false);
});

for (const interrupted of [false, true]) test('a direct point needs its own context acknowledgement' +
    (interrupted ? ' and is superseded by fresh speech' : ' before one spoken cue'), async t => {
  const f = await fixture(t);
  await f.offer(); await f.connected();
  f.point();
  const isCue = (event: Event) => event.type === 'session.commentary.append' && String(event.content).includes('pointer gesture');
  const context = () => f.providerEvents.find(event => event.type === 'session.thinking.append' && String(event.content).includes('learnerPoint'));
  await until(() => f.received('point.result').some(event => event.status === 'accepted') && !!context(), 'Missing confirmed point');
  const id = context()!.event_id;
  assert.equal(typeof id, 'string');
  f.fromProvider({ type: 'session.input_audio.append', audio: pcm(0, 1200) });
  f.fromProvider({ type: 'session.output_audio.delta', delta: pcm(0, 500) });
  f.fromProvider({ type: 'session.thinking.appended', client_event_id: 'different-request' });
  await f.barrier();
  assert.equal(f.providerEvents.filter(isCue).length, 0);
  if (interrupted) f.fromProvider({ type: 'session.input_audio.append', audio: pcm(1500, 200) });
  for (let i = 0; i < 2; i++) f.fromProvider({ type: 'session.thinking.appended', client_event_id: id });
  f.fromProvider({ type: 'session.input_audio.append', audio: pcm(0, 1200) });
  f.fromProvider({ type: 'session.output_audio.delta', delta: pcm(0, 500) });
  await f.barrier();
  if (!interrupted) await until(() => f.providerEvents.some(isCue), 'Accepted point did not produce its optional response');
  assert.equal(f.providerEvents.filter(isCue).length, interrupted ? 0 : 1);
  assert.deepEqual(f.transcripts, []);
});

for (const delayCreate of [false, true]) test('revocation ends the direct call ' + (delayCreate ? 'while its SDP is pending' : 'after it connects'), async t => {
  const f = await fixture(t, { delayCreate });
  await f.offer();
  await until(() => f.httpCalls.length > 0, 'Expected provider session allocation');
  if (!delayCreate) await f.connected();
  await f.revoke();
  f.allowCreate();
  await until(() => f.httpCalls.some(path => path.endsWith('/hangup')) && f.released === 1, 'Leased provider session remained active');
  assert.equal(f.httpCalls.filter(path => path.endsWith('/hangup')).length, 1);
  if (delayCreate) {
    assert.equal(f.received('rtc.answer').length, 0);
    assert.deepEqual(f.started, []);
  }
});

test('a Qwen lease still receives relayed microphone PCM when the GPT direct route is enabled', async t => {
  const f = await fixture(t, { provider: 'qwen' });
  await until(() => f.received('ready').length > 0, 'Qwen classroom did not become ready');
  f.send({ type: 'audio', audio: Buffer.alloc(3200).toString('base64') });
  await until(() => f.providerEvents.some(event => event.type === 'input_audio_buffer.append'), 'Qwen microphone was not relayed');
  assert.equal(f.received('rtc.start').length, 0);
  assert.equal(f.legacyConnections, 1);
  assert.deepEqual(f.httpCalls, []);
});

for (const mode of ['speech','typed','cancelled'] as const) test('direct topic camera answers require a fresh, acknowledged observation: '+mode,async t=>{
  const description='A red pencil is visible.';
  const jpeg=Buffer.from([255,216,255,192,0,11,8,0,240,1,64,1,1,17,0,255,217]).toString('base64');
  const f=await fixture(t,{cameraObservation:description});
  const visibleReplies=()=>f.providerEvents.filter(e=>e.type==='session.commentary.append'&&String(e.content).includes(description));
  const context=()=>f.providerEvents.find(e=>e.type==='session.thinking.append'&&String(e.content).includes(description));
  await f.offer();await f.connected();
  f.send({type:'vision.start',generation:1});
  f.send({type:'vision.frame',generation:1,sequence:1,image:jpeg});
  await f.barrier();assert.equal(f.observationCalls,0,'Unsolicited frames must never reach the image model');
  assert.equal(f.received('ready')[0]?.cameraMode,'on_demand');
  assert.equal(visibleReplies().length,0);
  assert.equal(context(),undefined,'An unauthored activity must not mention camera observations unsolicited');
  if(mode!=='typed'){
    f.fromProvider({type:'session.input_audio.append',audio:pcm(2000,300)});
    f.fromProvider({type:'session.input_transcript.delta',delta:'你看这个！'});
    f.fromProvider({type:'session.input_audio.append',audio:pcm(0,1200)});
  } else f.send({type:'text',text:'What can you see on my camera?'});
  if(mode==='typed'){
    await f.barrier();
    assert.equal(f.received('vision.capture').length,0);assert.equal(f.observationCalls,0);return;
  }
  await until(()=>f.received('vision.capture').length===1,'Spoken request did not ask for a fresh frame');
  const requestId=f.received('vision.capture')[0].requestId;
  for(const ticket of ['wrong-id',requestId,requestId])f.send({type:'vision.frame',generation:1,sequence:2,requestId:ticket,image:jpeg});
  await until(()=>!!context(),'An explicit camera question should attach its current visual reference');
  f.fromProvider({type:'session.thinking.appended',client_event_id:'unrelated-ack'});
  await f.barrier();
  assert.equal(visibleReplies().length,0);
  if(mode==='cancelled'){
    f.send({type:'vision.stop',generation:1});
    await until(()=>f.received('vision.state').some(e=>e.status==='off'),'Camera did not stop');
  }
  assert.equal(f.observationCalls,1);
  const id=context()!.event_id;
  for(let i=0;i<2;i++)f.fromProvider({type:'session.thinking.appended',client_event_id:id});
  await f.barrier();
  if(mode!=='cancelled')await until(()=>visibleReplies().length>0,'The acknowledged camera question was left unanswered');
  assert.equal(visibleReplies().length,mode==='cancelled'?0:1);
  assert.equal(f.providerEvents.some(e=>JSON.stringify(e).includes(jpeg)),false);
  assert.equal(f.journal.some(e=>JSON.stringify(e).includes(description)),false);
});

for(const outcome of ['rejected','timeout','transport','interrupted'] as const)test('on-demand camera '+outcome+' preserves the call without reusing the image',async t=>{
  let signal:AbortSignal|undefined,release!:()=>void;
  const complete=new Promise<void>(resolve=>{release=resolve;});
  const f=await fixture(t,{cameraObservation:'A private red sample.',onObserve:async current=>{signal=current;if(outcome==='rejected')throw new Error('private vendor detail');if(outcome==='timeout'||outcome==='transport')throw new ClassroomVisionError(outcome==='transport'?'vision_transport':'vision_timeout');await complete;}});
  await f.offer();await f.connected();f.send({type:'vision.start',generation:1});await f.barrier();
  const speak=(words:string)=>{
    f.fromProvider({type:'session.input_audio.append',audio:pcm(2000,300)});
    f.fromProvider({type:'session.input_transcript.delta',delta:words});
    f.fromProvider({type:'session.input_audio.append',audio:pcm(0,1200)});
  };
  speak('I love robots.');
  await until(()=>f.transcripts.some(item=>item.text==='I love robots.'),'Normal turn missing');
  assert.equal(f.received('vision.capture').length,0);
  speak('Look at this.');
  await until(()=>f.received('vision.capture').length===1,'Camera shot not requested');
  const jpeg=Buffer.from([255,216,255,192,0,11,8,0,240,1,64,1,1,17,0,255,217]).toString('base64');
  f.send({type:'vision.frame',generation:1,sequence:1,requestId:f.received('vision.capture')[0].requestId,image:jpeg});
  await until(()=>!!signal,'Requested image was not observed');
  if(outcome==='interrupted'){
    speak('Wait a moment.');
    await until(()=>!!signal?.aborted,'New learner turn did not abort old observation');release();
  }else{
    await until(()=>f.providerEvents.some(e=>e.type==='session.thinking.append'&&String(e.content).includes('authoritative camera state')&&String(e.content).includes('"cameraObservation":null')),'Missing honest fallback');
    const failed=f.journal.filter(e=>(e as Event).name==='inspect_learner_camera'&&(e as Event).status==='failed');
    assert.equal(failed.length,1);
    assert.equal(((failed[0] as Event).details as Event).visionErrorCode,outcome==='timeout'?'vision_timeout':outcome==='transport'?'vision_transport':'vision_provider_unavailable');
    if(outcome==='timeout'||outcome==='transport'){
      const state=f.providerEvents.find(e=>e.type==='session.thinking.append'&&String(e.content).includes('authoritative camera state'))!;
      f.fromProvider({type:'session.thinking.appended',client_event_id:state.event_id});
      await until(()=>f.providerEvents.some(e=>e.type==='session.commentary.append'&&String(e.content).includes(outcome==='transport'?'network connection failed':'did not arrive in time')),'Network failure or timeout is distinct from a camera being off or a blurry image');
    }
  }
  await f.barrier();assert.equal(f.observationCalls,1);
  assert(!f.received('vision.state').some(e=>e.status==='error'));
  assert(!JSON.stringify(f.providerEvents).includes('A private red sample.'));
  assert(!JSON.stringify(f.browserEvents).includes('private vendor detail'));
});

test('no idle presence probe interrupts a learner who is waiting for a camera result',async t=>{
 let now=0,release!:()=>void;
 const waiting=new Promise<void>(resolve=>{release=resolve;});
 const f=await fixture(t,{topicIdleNow:()=>now,cameraObservation:'A blue cap.',onObserve:()=>waiting});
 await f.offer();await f.connected();f.send({type:'vision.start',generation:1});
 f.fromProvider({type:'session.input_audio.append',audio:pcm(2000,300)});
 f.fromProvider({type:'session.input_transcript.delta',delta:'Mm. Okay, now can you see me?'});
 f.fromProvider({type:'session.input_audio.append',audio:pcm(0,1200)});
 await until(()=>f.received('vision.capture').length===1,'Missing camera capture');
 const image=Buffer.from([255,216,255,192,0,11,8,0,240,1,64,1,1,17,0,255,217]).toString('base64');
 f.send({type:'vision.frame',generation:1,sequence:1,requestId:f.received('vision.capture')[0].requestId,image});
 await until(()=>f.observationCalls===1,'Observer not called');
 now=31000;
 const timer=setInterval(()=>f.fromProvider({type:'session.input_audio.append',audio:pcm(0,200)}),100);
 try{
  await delay(1750);
  assert.equal(f.received('playback.probe').length,0,'Idle monitor probed while awaiting the requested picture');
  release();
  await until(()=>f.providerEvents.some(e=>e.type==='session.thinking.append'&&String(e.content).includes('authoritative camera state')),'No camera result');
  const result=f.providerEvents.find(e=>e.type==='session.thinking.append'&&String(e.content).includes('authoritative camera state'))!;
  f.fromProvider({type:'session.thinking.appended',client_event_id:result.event_id});
  await until(()=>f.received('playback.probe').length>0,'Presence checks did not resume');
 }finally{clearInterval(timer);release();}
});

for(const scenario of ['slow','expired'] as const)test('scoped camera answer after '+scenario+' inference uses one appropriate reference and permits another request',async t=>{
  let now=1000;const f=await fixture(t,{cameraObservation:'fixture-visible',...(scenario==='expired'?{visualNow:()=>now}:{}),
    onObserve:async()=>{if(scenario==='slow')await delay(7100);}});
  await f.offer();await f.connected();f.send({type:'vision.start',generation:1});await f.barrier();
  const speak=()=>{
    f.fromProvider({type:'session.input_audio.append',audio:pcm(2000,300)});
    f.fromProvider({type:'session.input_transcript.delta',delta:'你看这个！'});
    f.fromProvider({type:'session.input_audio.append',audio:pcm(0,1200)});
  };
  const frame=async(index:number)=>{
    await until(()=>f.received('vision.capture').length===index,'Expected one fresh capture request');
    if(scenario==='slow')await delay(1050);
    const image=Buffer.from([255,216,255,192,0,11,8,0,240,1,64,1,1,17,0,255,217]).toString('base64');
    f.send({type:'vision.frame',generation:1,sequence:index,requestId:f.received('vision.capture')[index-1].requestId,image});
  };
  const contexts=()=>f.providerEvents.filter(e=>e.type==='session.thinking.append'&&String(e.content).includes('authoritative camera state'));
  const answers=()=>f.providerEvents.filter(e=>e.type==='session.commentary.append'&&String(e.content).includes("Answer the learner's camera question once"));
  const ack=(event:Event)=>f.fromProvider({type:'session.thinking.appended',client_event_id:event.event_id});
  speak();await frame(1);
  if(scenario==='slow')await delay(7200);
  await until(()=>contexts().length===1&&f.received('vision.state').some(e=>e.status==='sharing'),'Expected a verified image result within its inference budget');
  if(scenario==='slow'){
    await delay(1100);ack(contexts()[0]);ack(contexts()[0]);
    await until(()=>answers().length===1,'A late ACK lost a still-valid requested image');
    assert(String(answers()[0].content).includes('fixture-visible'));return;
  }
  now+=15000;ack(contexts()[0]);
  await until(()=>contexts().length===2,'Expired reference was not replaced with an honest fallback');
  ack(contexts()[0]);ack(contexts()[1]);ack(contexts()[1]);await f.barrier();
  assert.equal(answers().length,1);assert(!String(answers()[0].content).includes('fixture-visible'));
  speak();await frame(2);
  await until(()=>contexts().length===3,'Next learner request could not obtain a new image');ack(contexts()[2]);
  await until(()=>answers().length===2,'Next fresh request was not answered');
  assert.equal(f.observationCalls,2);assert(String(answers()[1].content).includes('fixture-visible'));
});


for(const route of ['client','responses'] as const)test('appearance request announces before the single camera tool capture and returns only current evidence: '+route,async t=>{
  const f=await fixture(t,{cameraResponses:route==='responses',cameraObservation:'A blue cap is visible.',manualCameraAcknowledgement:true});
  const delegate=(id:string)=>{
    f.fromProvider({type:'session.delegation.created',delegation:{target:route,id,response_id:'resp_'+id}});
    if(route==='responses'){
      const nested=(event:object)=>f.fromProvider({type:'response.event',delegation_id:id,event});
      nested({type:'response.created',response:{id:'resp_'+id}});
      nested({type:'response.output_item.done',response_id:'resp_'+id,item:{type:'function_call',status:'completed',name:'inspect_learner_camera',call_id:'call_'+id,arguments:'{}'}});
      nested({type:'response.completed',response:{id:'resp_'+id}});
    }
  };
  await f.offer();await f.connected();f.send({type:'vision.start',generation:1});await f.barrier();
  assert(f.providerEvents.some(e=>e.type==='session.thinking.append'&&String(e.content).includes('"cameraToolAvailable":true')));
  if(route==='responses')assert.match(JSON.stringify(f.delegation),/inspect_learner_camera/);
  else assert.equal((f.delegation as Event).type,'client');
  delegate('ordinary');await f.barrier();assert.equal(f.received('vision.capture').length,0);
  f.fromProvider({type:'session.input_audio.append',audio:pcm(2000,300)});
  f.fromProvider({type:'session.input_transcript.delta',delta:'How I look'});
  f.fromProvider({type:'session.input_audio.append',audio:pcm(0,1200)});
  await until(()=>f.providerEvents.some(e=>e.type==='session.commentary.append'&&String(e.content).includes('Camera acknowledgement')),'no spoken preamble');
  const ack=f.providerEvents.find(e=>e.type==='session.commentary.append'&&String(e.content).includes('Camera acknowledgement'));
  assert.equal(f.received('vision.capture').length,0);
  delegate('camera_intent');
  f.fromProvider({type:'session.commentary.appended',client_event_id:ack!.event_id});
  await f.barrier();assert.equal(f.received('vision.capture').length,0);
  f.fromProvider({type:'session.output_transcript.delta',delta:'Sure, let me take a look.'});
  await until(()=>f.received('vision.capture').length===1,'no authorized capture');
  delegate('camera_intent');
  const requestId=f.received('vision.capture')[0].requestId;
  const image=Buffer.from([255,216,255,192,0,11,8,0,240,1,64,1,1,17,0,255,217]).toString('base64');
  f.send({type:'vision.frame',generation:1,sequence:1,requestId,image});
  await until(()=>f.received('vision.state').some(e=>e.status==='sharing'),'no observed frame');
  const context=f.providerEvents.find(e=>String(e.content).includes('A blue cap is visible.'));
  assert(context);f.fromProvider({type:'session.thinking.appended',client_event_id:context.event_id});
  await until(()=>f.providerEvents.some(e=>e.type==='session.commentary.append'&&String(e.content).includes('A blue cap is visible.')),'no camera answer');
  assert.equal(f.received('vision.capture').length,1);assert.equal(f.observationCalls,1);
  assert(f.journal.some(e=>(e as Event).name==='inspect_learner_camera'&&(e as Event).status==='confirmed'&&((e as Event).details as Event).source==='model'));
  if(route==='responses')assert(f.providerEvents.some(e=>e.type==='response.item.create'&&JSON.stringify(e.item).includes('A blue cap is visible.')));
  assert(!JSON.stringify(f.journal).includes('A blue cap'));
});

for(const input of ['PCM gap','late final'] as const)test('six recognized fragments and an acknowledgement authorize one current camera frame: '+input,async t=>{
  const f=await fixture(t,{cameraObservation:'Blue glasses.',manualCameraAcknowledgement:true});
  await f.offer();await f.connected();f.send({type:'vision.start',generation:1});await f.barrier();
  f.fromProvider({type:'session.input_audio.append',audio:pcm(2000,350)});
  for(const delta of ['你','能','看看','我','长什么','样子吗'])f.fromProvider({type:'session.input_transcript.delta',delta});
  f.fromProvider({type:'session.output_transcript.delta',delta:'好的，我来看看你现在的样子。'});
  if(input==='late final'){
    // Keep the last mirrored PCM packet fresh, with insufficient mirrored silence duration to finalize yet.
    for(let i=0;i<8;i++){await delay(180);f.fromProvider({type:'session.input_audio.append',audio:pcm(0,100)});}
  }
  await until(()=>f.received('vision.capture').length===1,'A verified spoken request was lost in the PCM gap');
  assert.equal(f.transcripts.filter(x=>x.role==='child').length,0);
  assert.equal(f.providerEvents.filter(e=>e.type==='session.commentary.append'&&String(e.content).includes('Camera acknowledgement')).length,0);
  if(input==='late final'){
    f.fromProvider({type:'session.input_audio.append',audio:pcm(0,500)});
    await until(()=>f.transcripts.filter(x=>x.role==='child').length===1,'normal classroom final did not arrive');
  }
  const req=f.received('vision.capture')[0];
  const image=Buffer.from([255,216,255,192,0,11,8,0,240,1,64,1,1,17,0,255,217]).toString('base64');
  f.send({type:'vision.frame',generation:1,sequence:1,requestId:req.requestId,image});
  await until(()=>f.providerEvents.some(e=>String(e.content).includes('Blue glasses.')),'Late final revoked the current requested image');
  assert.equal(f.received('vision.capture').length,1);
});

for(const stop of ['changed mind','unrelated','camera closed','new speech'] as const)test('incomplete input cannot authorize a stale or unwanted camera shot: '+stop,async t=>{
  const f=await fixture(t,{cameraObservation:'Private fixture.',manualCameraAcknowledgement:true});
  await f.offer();await f.connected();f.send({type:'vision.start',generation:1});await f.barrier();
  f.fromProvider({type:'session.input_audio.append',audio:pcm(2000,350)});
  f.fromProvider({type:'session.input_transcript.delta',delta:stop==='unrelated'?'The robot looks great.':'你看这个'});
  f.fromProvider({type:'session.output_transcript.delta',delta:'好的，我来看看。'});
  if(stop==='changed mind')f.fromProvider({type:'session.input_transcript.delta',delta:'不，别看了'});
  if(stop==='camera closed')f.send({type:'vision.stop',generation:1});
  if(stop==='new speech'){
    f.fromProvider({type:'session.input_audio.append',audio:pcm(1500,200)});
    f.fromProvider({type:'session.input_transcript.delta',delta:'不对，是请看课本。'});
  }
  f.fromProvider({type:'session.delegation.created',delegation:{target:'client',id:'stale_camera'}});
  await delay(1550);
  assert.equal(f.received('vision.capture').length,0);assert.equal(f.observationCalls,0);
});

test('old classroom confirmations and unrelated speech or audio cannot acknowledge a new camera request',async t=>{
  const f=await fixture(t,{cameraObservation:'Private fixture.',manualCameraAcknowledgement:true});
  await f.offer();await f.connected();f.send({type:'vision.start',generation:1});await f.barrier();
  f.fromProvider({type:'session.input_audio.append',audio:pcm(2000,200)});
  f.fromProvider({type:'session.input_transcript.delta',delta:'How'});
  f.fromProvider({type:'session.output_transcript.delta',delta:'Let me take a look.'});
  f.fromProvider({type:'session.input_transcript.delta',delta:' I look'});
  f.fromProvider({type:'session.output_transcript.delta',delta:'Let me check your answer.'});
  f.fromProvider({type:'session.input_audio.append',audio:pcm(0,1200)});
  await until(()=>f.providerEvents.some(e=>String(e.content).includes('Camera acknowledgement')),'new spoken preamble was skipped');
  const cue=f.providerEvents.find(e=>String(e.content).includes('Camera acknowledgement'))!;
  f.fromProvider({type:'session.commentary.appended',client_event_id:cue.event_id});
  f.fromProvider({type:'session.output_transcript.delta',delta:"I cannot look at you."});
  f.fromProvider({type:'session.output_audio.delta',delta:pcm(1200,100)});
  await delay(1250);
  assert.equal(f.received('vision.capture').length,0);
  f.fromProvider({type:'session.output_transcript.delta',delta:" Okay, let me take a look at you."});
  await until(()=>f.received('vision.capture').length===1,'current camera acknowledgement was ignored');
});

test('a pause within quoted speech cannot turn the quoted suffix into camera consent',async t=>{
  const f=await fixture(t,{cameraObservation:'Private fixture.',manualCameraAcknowledgement:true});
  await f.offer();await f.connected();f.send({type:'vision.start',generation:1});await f.barrier();
  const pcmEvent=(value:number,ms:number)=>f.fromProvider({type:'session.input_audio.append',audio:pcm(value,ms)});
  pcmEvent(2000,200);
  f.fromProvider({type:'session.input_transcript.delta',delta:'She asked what to say: '});
  for(let i=0;i<6;i++){await delay(175);pcmEvent(0,175);}
  pcmEvent(2000,200);
  f.fromProvider({type:'session.input_transcript.delta',delta:'How I look'});
  f.fromProvider({type:'session.output_transcript.delta',delta:'Okay, let me take a look.'});
  f.fromProvider({type:'session.delegation.created',delegation:{target:'client',id:'quoted_camera'}});
  await delay(1450);assert.equal(f.received('vision.capture').length,0);
});
