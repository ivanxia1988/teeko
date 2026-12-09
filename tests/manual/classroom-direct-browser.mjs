// Run from the repository root: node tests/manual/classroom-direct-browser.mjs
// CHROME_BIN may point to an installed Chromium executable. All audio is synthetic.
import {spawn} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {build} from 'esbuild';

async function exercise(ClassroomVoiceClient, ClassroomGptDirectMedia) {
  // Grant access to the synthetic device so Chrome exposes usable local ICE candidates.
  const permission = await navigator.mediaDevices.getUserMedia({audio:true,video:false});
  permission.getTracks().forEach(track => track.stop());
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async (predicate, label) => {
    const deadline = performance.now() + 8000;
    while (!await predicate()) {
      if (performance.now() > deadline) throw new Error(label);
      await wait(40);
    }
  };
  const check = (condition, label) => { if (!condition) throw new Error(label); };
  const ctx = new AudioContext(), localPeer = new RTCPeerConnection(), remotePeer = new RTCPeerConnection();
  const player = document.createElement('audio');
  const tone = hz => {
    const oscillator = ctx.createOscillator(), gain = ctx.createGain(), destination = ctx.createMediaStreamDestination();
    oscillator.frequency.value = hz;
    gain.gain.value = .25;
    oscillator.connect(gain).connect(destination);
    oscillator.start();
    return {gain, stream: destination.stream};
  };
  const mic = tone(331), teacher = tone(553), micTrack = mic.stream.getAudioTracks()[0];
  await ctx.resume();
  remotePeer.addTrack(teacher.stream.getAudioTracks()[0], teacher.stream);
  const listener = ctx.createAnalyser(), samples = new Uint8Array(listener.fftSize);
  let source;
  remotePeer.ontrack = event => {
    source = ctx.createMediaStreamSource(new MediaStream([event.track]));
    source.connect(listener);
  };
  const heardAtPeer = () => {
    listener.getByteTimeDomainData(samples);
    return Math.max(...samples) - Math.min(...samples);
  };
  const sent = [], states = [];
  let micWasGated = false, nativeOffer = false, teacherHeard = false, errorCode = null;
  let answerCandidates = -1;
  const signal = event => socket.onmessage({data: JSON.stringify(event)});
  const socket = {
    readyState: 1, bufferedAmount: 0, onmessage: null, onclose: null,
    close() { this.readyState = 3; this.onclose?.(); },
    send(raw) {
      const event = JSON.parse(raw);
      sent.push({type: event.type, probeId: event.probeId, playbackId: event.playbackId});
      if (event.type === 'rtc.offer') {
        nativeOffer = event.sdp.includes('m=audio ') && event.sdp.includes('a=candidate:');
        void (async () => {
          await remotePeer.setRemoteDescription({type: 'offer', sdp: event.sdp});
          await remotePeer.setLocalDescription(await remotePeer.createAnswer());
          await until(() => remotePeer.iceGatheringState === 'complete', 'answer ICE gathering');
          answerCandidates = remotePeer.localDescription.sdp.split('a=candidate:').length - 1;
          signal({type: 'rtc.answer', sdp: remotePeer.localDescription.sdp});
        })().catch(() => { errorCode = 'loopback_answer'; });
      }
      if (event.type === 'rtc.connected') {
        micWasGated = !micTrack.enabled;
        signal({type: 'ready', transport: 'webrtc_direct'});
      }
      if (event.type === 'ping') queueMicrotask(() => signal({type: 'pong', nonce: event.nonce}));
    },
  };
  const replacement = tone(725);
  let opens = 0;
  const client = new ClassroomVoiceClient({
    classroomId: 'synthetic', provider: 'openai', directOpenAI: true, onSnapshot() {}, onError() {},
    onState(state) { states.push(state); }, onFailure(error) { errorCode = error.code; },
    onLevel(role, level) { if (role === 'teacher' && level > .03) teacherHeard = true; },
  }, {
    media: async () => ++opens === 1 ? mic.stream : replacement.stream, socket: () => socket,
    directMedia: callbacks => new ClassroomGptDirectMedia(callbacks, {
      peer: () => localPeer, player: () => player, context: () => new AudioContext(),
    }),
    audio() { throw new Error('unexpected PCM relay'); },
  });
  try {
    const started = client.start();
    await until(() => socket.onmessage, 'control start');
    signal({type: 'rtc.start'});
    try {
      await started;
    } catch {
      const details = {events:sent.map(event => event.type), nativeOffer, answerCandidates,
        localICE:localPeer.iceConnectionState, remoteICE:remotePeer.iceConnectionState, errorCode};
      throw new Error('Loopback handshake failed: ' + JSON.stringify(details));
    }
    check(nativeOffer && micWasGated && micTrack.enabled && states.includes('connected'), 'handshake and mic gate');
    await until(() => teacherHeard && !player.paused && heardAtPeer() > 12, 'bidirectional playback');
    signal({type:'rtc.output', playbackId: 1});
    signal({type:'playback.probe', id:'browser'});
    await wait(500);
    check(!sent.some(event => event.type === 'playback.state'), 'premature playback completion');
    teacher.gain.gain.value = 0;
    await until(() => sent.some(event => event.type === 'playback.state' && event.probeId === 'browser' && event.playbackId === 1), 'local playback completion');
    client.setMuted(true);
    check(!micTrack.enabled, 'mic mute');
    await until(() => heardAtPeer() < 3, 'mute at receiving peer');
    client.setMuted(false);
    await until(() => micTrack.enabled && heardAtPeer() > 12, 'unmute at receiving peer');
    micTrack.stop();
    micTrack.dispatchEvent(new Event('ended'));
    const newTrack = replacement.stream.getAudioTracks()[0];
    await until(() => localPeer.getSenders().some(s => s.track === newTrack) && newTrack.enabled && heardAtPeer() > 12, 'audio after device loss');
    check(opens === 2 && sent.filter(e => e.type === 'rtc.offer').length === 1, 'same call after input replacement');
    client.dispose();
    check(newTrack.readyState === 'ended', 'release replacement');
    check(micTrack.readyState === 'ended' && localPeer.connectionState === 'closed' && player.srcObject === null, 'resource release');
    check(!errorCode && !sent.some(event => event.type === 'audio'), 'control traffic');
    return {ok:true, checks:['ICE and SDP','microphone gate','bidirectional RTP','playback acknowledgment','remote mute and unmute','audio after microphone disconnect','closed tracks and peer']};
  } finally {
    client.dispose();
    source?.disconnect();
    remotePeer.close();
    for (const track of [...teacher.stream.getTracks(), ...mic.stream.getTracks()]) track.stop();
    await ctx.close();
  }
}

const chrome = process.env.CHROME_BIN || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'chromium');
const bundled = await build({
  stdin: {contents: `import {ClassroomVoiceClient} from './lib/classroom-voice-client';
    import {ClassroomGptDirectMedia} from './lib/classroom-gpt-direct-media';
    (${exercise})(ClassroomVoiceClient,ClassroomGptDirectMedia)
      .catch(error => ({ok:false, error:error.message}))
      .then(result => fetch('/result', {method:'POST', body:JSON.stringify(result)}));`,
    resolveDir: process.cwd()},
  bundle: true, format: 'iife', platform: 'browser', write: false,
});
const profile = await mkdtemp(path.join(tmpdir(), 'teeko-webrtc-browser-'));
const {promise: result, resolve, reject} = Promise.withResolvers();
const server = createServer(async (req,res) => {
  if (req.url === '/result' && req.method === 'POST') {
    const body = [];
    for await (const chunk of req) body.push(chunk);
    res.writeHead(204).end();
    try { resolve(JSON.parse(Buffer.concat(body).toString())); } catch { reject(new Error('invalid browser result')); }
  } else if (req.url === '/test.js') res.writeHead(200, {'Content-Type':'text/javascript'}).end(bundled.outputFiles[0].contents);
  else if (req.url === '/') res.writeHead(200, {'Content-Type':'text/html'}).end(`<!doctype html><body><script>
    onerror = message => fetch('/result', {method:'POST',body:JSON.stringify({ok:false,error:String(message)})});
    onunhandledrejection = e => onerror(String(e.reason));
    </script><script src="/test.js"></script></body>`);
  else res.writeHead(404).end();
});
let browser, exitPromise;
const timeout = setTimeout(() => reject(new Error('browser smoke timeout')), 45000);
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/`;
  browser = spawn(chrome, [`--user-data-dir=${profile}`, '--headless=new','--autoplay-policy=no-user-gesture-required',
    '--no-proxy-server','--mute-audio','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-sync',
    '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--disable-features=WebRtcHideLocalIpsWithMdns','--disable-extensions','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1',url], {stdio:'ignore'});
  exitPromise = once(browser,'exit').catch(() => {});
  browser.on('error',reject);
  browser.once('exit',() => reject(new Error('browser exited before completing smoke')));
  const outcome = await result;
  if (!outcome.ok) throw new Error(outcome.error);
  console.log(outcome.checks.join(', '));
} finally {
  clearTimeout(timeout);
  if (browser?.pid && browser.exitCode === null) { browser.kill(); await exitPromise; }
  server.closeAllConnections();
  server.close();
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
