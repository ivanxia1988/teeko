import { isGptDirectAudioSdp } from './classroom-gpt-direct-sdp';
import type { ClassroomVoiceErrorCode } from './classroom-voice-errors';

export type DirectMediaCallbacks = {
  onConnected(): void;
  onFailure(code: ClassroomVoiceErrorCode): void;
  onLevel(role: 'child' | 'teacher', level: number): void;
  onPlaybackSample(level: number): void;
};

export type ClassroomDirectMedia = {
  offer(stream: MediaStream): Promise<string>;
  replaceMicrophone(stream: MediaStream): Promise<void>;
  answer(sdp: string): Promise<void>;
  activate(): void;
  rtt(): Promise<number | null>;
  close(): void;
};

type Dependencies = {
  peer(): RTCPeerConnection;
  player(): HTMLAudioElement;
  context(): AudioContext;
};

const defaults: Dependencies = {
  peer: () => new RTCPeerConnection(),
  player: () => document.createElement('audio'),
  context: () => new AudioContext({ latencyHint: 'interactive' }),
};

/** The application WebSocket carries SDP and classroom events. This peer owns audio only. */
export class ClassroomGptDirectMedia implements ClassroomDirectMedia {
  private readonly peer: RTCPeerConnection;
  private readonly player: HTMLAudioElement;
  private sender: RTCRtpSender | null = null;
  private eventsChannel: RTCDataChannel | null = null;
  private readonly context: AudioContext | null;
  private readonly meters = new Map<'child' | 'teacher', { node: MediaStreamAudioSourceNode; analyser: AnalyserNode; samples: Uint8Array<ArrayBuffer> }>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private finishIce: (() => void) | null = null;
  private disconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private contextPlayback = false;
  private closed = false;
  private active = false;
  private hasAnswer = false;
  private connected = false;

  constructor(private readonly callbacks: DirectMediaCallbacks, deps: Dependencies = defaults, preparedContext?: AudioContext) {
    this.player = deps.player();
    this.player.autoplay = true;
    this.player.muted = true;
    this.player.setAttribute('playsinline', '');
    this.peer = deps.peer();
    try {
      this.context = preparedContext ?? deps.context();
      void this.context.resume().catch(() => {});
    } catch { this.context = null; }
    this.peer.onconnectionstatechange = () => this.connectionChanged();
    this.peer.ontrack = event => {
      if (this.closed || event.track.kind !== 'audio') return;
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      this.contextPlayback = false;
      this.player.muted = !this.active;
      this.player.srcObject = stream;
      this.meter('teacher', stream);
      this.play();
    };
  }

  private play() {
    if (!this.player.srcObject || !this.active || this.closed) return;
    const stream = this.player.srcObject;
    void this.player.play().catch(() => {
      if (this.closed || this.player.srcObject !== stream || this.contextPlayback) return;
      // A browser may permit the click-resumed AudioContext but block the later media-element play.
      const meter = this.meters.get('teacher');
      if (this.context?.state === 'running' && meter) {
        try {
          this.player.muted = true;
          this.player.pause();
          meter.analyser.connect(this.context.destination);
          this.contextPlayback = true;
          return;
        } catch { /* Surface a retry if neither authorized output is available. */ }
      }
      this.callbacks.onFailure('audio_playback_failed');
    });
  }

  private connectionChanged() {
    if (this.closed) return;
    const state = this.peer.connectionState;
    if (state === 'disconnected') {
      if (!this.disconnectTimer) this.disconnectTimer = setTimeout(() => {
        this.disconnectTimer = null;
        if (!this.closed && this.peer.connectionState !== 'connected') this.callbacks.onFailure('transport_error');
      }, 3000);
    } else if (state === 'failed' || state === 'closed') {
      this.callbacks.onFailure('transport_error');
    } else if (state === 'connected') {
      if (this.disconnectTimer) clearTimeout(this.disconnectTimer);
      this.disconnectTimer = null;
      if (this.hasAnswer && !this.connected) {
        this.connected = true;
        this.callbacks.onConnected();
      }
    }
  }

  async offer(stream: MediaStream) {
    const tracks = stream.getAudioTracks();
    if (tracks.length !== 1 || this.closed) throw new Error('audio_track_unavailable');
    this.sender = this.peer.addTrack(tracks[0], stream);
    // Live uses the events channel in SDP; all application commands use the authenticated sideband.
    this.eventsChannel = this.peer.createDataChannel('oai-events');
    this.meter('child', stream);
    const offer = await this.peer.createOffer();
    if (this.closed) throw new Error('peer_closed');
    await this.peer.setLocalDescription(offer);
    if (!this.closed && this.peer.iceGatheringState !== 'complete') {
      await new Promise<void>(resolve => {
        this.finishIce = resolve;
        this.peer.onicegatheringstatechange = () => {
          if (this.peer.iceGatheringState === 'complete') resolve();
        };
      });
      this.peer.onicegatheringstatechange = null;
      this.finishIce = null;
    }
    const sdp = this.peer.localDescription?.sdp;
    if (this.closed || !isGptDirectAudioSdp(sdp)) throw new Error('offer_unavailable');
    return sdp;
  }

  async replaceMicrophone(stream: MediaStream) {
    const track = stream.getAudioTracks()[0];
    if (this.closed || !this.sender || !track) throw new Error('audio_track_unavailable');
    await this.sender.replaceTrack(track);
    if (!this.closed) this.meter('child', stream);
  }

  async answer(sdp: string) {
    if (this.closed) return;
    await this.peer.setRemoteDescription({ type: 'answer', sdp });
    this.hasAnswer = true;
    this.connectionChanged();
  }

  activate() {
    if (this.closed) return;
    this.active = true;
    this.player.muted = false;
    this.play();
  }

  private meter(role: 'child' | 'teacher', stream: MediaStream) {
    if (!this.context) return;
    try {
      const previous = this.meters.get(role);
      previous?.node.disconnect();
      previous?.analyser.disconnect();
      const node = this.context.createMediaStreamSource(stream);
      const analyser = this.context.createAnalyser();
      analyser.fftSize = 512;
      node.connect(analyser);
      this.meters.set(role, { node, analyser, samples: new Uint8Array(analyser.fftSize) });
      if (!this.timer) this.timer = setInterval(() => {
        if (!this.active || this.closed || this.context?.state !== 'running') return;
        for (const [speaker, { analyser, samples }] of this.meters) {
          analyser.getByteTimeDomainData(samples);
          const silent = speaker === 'teacher' && !this.contextPlayback && (this.player.paused || this.player.muted);
          const level = silent ? 0 : Math.sqrt(samples.reduce((sum, sample) => sum + ((sample - 128) / 128) ** 2, 0) / samples.length);
          this.callbacks.onLevel(speaker, level);
          if (speaker === 'teacher' && !silent && (this.contextPlayback || this.player.readyState >= 2 && !this.player.ended)) this.callbacks.onPlaybackSample(level);
        }
      }, 80);
    } catch { /* Playback and microphone transmission do not depend on avatar meters. */ }
  }

  async rtt() {
    if (this.closed || !this.connected) return null;
    const report = await this.peer.getStats();
    let selected: string | null = null;
    const pairs: { id: string; nominated?: boolean; state?: string; currentRoundTripTime?: number }[] = [];
    report.forEach(row => {
      if (row.type === 'transport' && typeof row.selectedCandidatePairId === 'string') selected = row.selectedCandidatePairId;
      if (row.type === 'candidate-pair') pairs.push(row);
    });
    const candidates = pairs.filter(row => selected ? row.id === selected : row.nominated && row.state === 'succeeded');
    const seconds = candidates.length === 1 ? candidates[0].currentRoundTripTime : null;
    return typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0 && seconds <= 60 ? seconds * 1000 : null;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.finishIce?.();
    if (this.timer) clearInterval(this.timer);
    if (this.disconnectTimer) clearTimeout(this.disconnectTimer);
    this.peer.onicegatheringstatechange = null;
    this.peer.onconnectionstatechange = null;
    this.peer.ontrack = null;
    this.player.pause();
    this.player.srcObject = null;
    this.eventsChannel?.close();
    this.eventsChannel = null;
    this.peer.close();
    for (const meter of this.meters.values()) { meter.node.disconnect(); meter.analyser.disconnect(); }
    this.meters.clear();
    if (this.context) void this.context.close().catch(() => {});
  }
}
