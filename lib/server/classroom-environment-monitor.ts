// Inspect consecutive 85 ms windows of reflected 24 kHz PCM. Frequencies above
// the analysis band are attenuated while averaging four samples down to 6 kHz.
const SAMPLE_RATE = 6000;
const FRAME_SIZE = 512;
const BIN_HZ = SAMPLE_RATE / FRAME_SIZE;
const LAST_BIN = Math.ceil(2200 / BIN_HZ);
const window = Float64Array.from({length: FRAME_SIZE}, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / (FRAME_SIZE - 1)));
const coefficient = Float64Array.from({length: LAST_BIN + 1}, (_, bin) => 2 * Math.cos(2 * Math.PI * bin / FRAME_SIZE));

export type EnvironmentReason = 'overlapping_voices' | 'background_noise';

type Peak = {hz: number; power: number};
type Evidence = {at: number; lowerHz: number; higherHz: number};

function frameSpectrum(frame: Float64Array) {
  let energy = 0;
  for (let i = 0; i < frame.length; i++) {
    frame[i] *= window[i];
    energy += frame[i] * frame[i];
  }
  if (energy / FRAME_SIZE < .000035) return {peaks: [], broadband: false};
  const powers = new Float64Array(LAST_BIN + 1);
  for (let bin = 5; bin <= LAST_BIN; bin++) {
    let previous = 0, older = 0;
    const factor = coefficient[bin];
    for (let i = 0; i < FRAME_SIZE; i++) {
      const current = frame[i] + factor * previous - older;
      older = previous;
      previous = current;
    }
    powers[bin] = Math.max(0, previous * previous + older * older - factor * previous * older);
  }
  // Broad masking noise occupies many bins. A loud single voice or a steady
  // tone concentrates power into peaks; energy alone cannot establish noise.
  const bins = powers.slice(5);
  let total = 0, logTotal = 0;
  for (const power of bins) {
    total += power;
    logTotal += Math.log(Math.max(1e-12, power));
  }
  const sorted = bins.sort();
  const flatness = Math.exp(logTotal / bins.length) / (total / bins.length || 1);
  const broadband = energy / FRAME_SIZE >= .0003 && flatness >= .19
    && sorted[sorted.length - 1] <= .18 * total;
  const floor = Math.max(sorted[sorted.length >> 1] * 15, sorted[sorted.length - 1] * .005);
  const peaks: Peak[] = [];
  for (let bin = 6; bin < LAST_BIN; bin++) {
    const left = powers[bin - 1], centre = powers[bin], right = powers[bin + 1];
    if (centre < floor || centre <= left || centre <= right) continue;
    const offset = .5 * (left - right) / (left - 2 * centre + right);
    peaks.push({hz: (bin + offset) * BIN_HZ, power: centre});
  }
  return {peaks, broadband};
}

function competingHarmonics(peaks: Peak[]) {
  const candidates = peaks.filter(peak => peak.hz >= 80 && peak.hz <= 490).map(fundamental => {
    const harmonics = [fundamental];
    for (let n = 2; n <= 6; n++) {
      const expected = n * fundamental.hz;
      const peak = peaks.find(p => Math.abs(p.hz - expected) <= Math.max(9, .018 * expected));
      if (peak) harmonics.push(peak);
    }
    return {hz: fundamental.hz, harmonics};
  }).filter(candidate => candidate.harmonics.length >= 3);

  // A single rich voice produces many candidate pitches at integer multiples.
  // Count independent peaks only, also excluding higher harmonics of its rival.
  const independent = (peaks: Peak[], rivalHz: number) => peaks.filter(p => {
    const nearest = Math.round(p.hz / rivalHz) * rivalHz;
    return Math.abs(p.hz - nearest) > Math.max(15, .035 * p.hz);
  });
  let strongest = 0, match: [number, number] | null = null;
  for (let i = 0; i < candidates.length; i++) {
    const first = candidates[i];
    for (const second of candidates.slice(i + 1)) {
      const ratio = second.hz / first.hz;
      if (ratio < 1.15 || Math.abs(ratio - Math.round(ratio)) < .07) continue;
      const a = independent(first.harmonics, second.hz);
      const b = independent(second.harmonics, first.hz);
      if (a.length < 3 || b.length < 3 || a[0] !== first.harmonics[0] || b[0] !== second.harmonics[0]) continue;
      const powerA = a.reduce((sum, p) => sum + p.power, 0);
      const powerB = b.reduce((sum, p) => sum + p.power, 0);
      const weaker = Math.min(powerA, powerB);
      if (weaker < .075 * Math.max(powerA, powerB) || weaker <= strongest) continue;
      strongest = weaker;
      match = [first.hz, second.hz];
    }
  }
  return match;
}

/** Uncertain overlap cues, scoped to one active classroom owner. No recording, identity or scoring. */
export class ClassroomEnvironmentMonitor {
  private readonly frame = new Float64Array(FRAME_SIZE);
  private phase = 0;
  private sum = 0;
  private count = 0;
  private scope: string | null = null;
  private lastChunkAt = -Infinity;
  private cooldownUntil = -Infinity;
  private pendingSince = -Infinity;
  private pendingUntil = -Infinity;
  private hits: Evidence[] = [];
  private noiseWindowsAt: number[] = [];
  private lastEvidenceAt = -Infinity;
  private reason: EnvironmentReason | null = null;
  private windows = 0;
  private overlapWindows = 0;
  private noiseWindows = 0;

  get pendingReason() { return this.reason; }

  diagnostics() {
    return {windows:this.windows, overlapWindows:this.overlapWindows, noiseWindows:this.noiseWindows};
  }

  reset() {
    this.frame.fill(0);
    this.phase = this.sum = this.count = 0;
    this.scope = null;
    this.lastChunkAt = this.pendingSince = this.pendingUntil = -Infinity;
    this.hits = [];
    this.noiseWindowsAt = [];
    this.lastEvidenceAt = -Infinity;
    this.reason = null;
  }

  observeInput(pcm: Buffer, scope: string, nowMs: number) {
    if (!scope || !Number.isFinite(nowMs) || !pcm.length || pcm.length % 2 || pcm.length > 96000) {
      this.reset();
      return;
    }
    if (nowMs < this.cooldownUntil) return;
    if (this.scope !== scope || nowMs < this.lastChunkAt || nowMs - this.lastChunkAt > 900) this.reset();
    this.scope = scope;
    this.lastChunkAt = nowMs;
    for (let offset = 0; offset < pcm.length; offset += 2) {
      this.sum += pcm.readInt16LE(offset);
      if (++this.count < 4) continue;
      this.frame[this.phase] = this.sum / (4 * 32768);
      this.count = this.sum = 0;
      if (++this.phase === FRAME_SIZE) {
        const {peaks, broadband} = frameSpectrum(this.frame);
        const pair = competingHarmonics(peaks);
        this.windows++;
        if (pair) this.overlapWindows++;
        if (broadband) this.noiseWindows++;
        this.frame.fill(0);
        this.phase = 0;
        if (pair) this.record(pair, nowMs);
        this.recordBackground(broadband, nowMs);
      }
    }
  }

  private recordBackground(broadband: boolean, nowMs: number) {
    if (!broadband) return;
    // Require at least 3.1 s of actual noisy audio inside 4.2 s of real time.
    // A packet burst or sparse noise interspersed with normal speech cannot qualify.
    this.noiseWindowsAt = this.noiseWindowsAt.filter(at => nowMs - at <= 4200);
    this.noiseWindowsAt.push(nowMs);
    if (this.noiseWindowsAt.length > 50) this.noiseWindowsAt.shift();
    if (this.noiseWindowsAt.length >= 37 && nowMs - this.noiseWindowsAt[0] >= 3100) {
      this.arm('background_noise', nowMs);
    }
  }

  private arm(reason: EnvironmentReason, nowMs: number) {
    if (nowMs > this.pendingUntil) this.pendingSince = nowMs;
    this.lastEvidenceAt = nowMs;
    this.reason = reason;
    this.pendingUntil = nowMs + 6000;
  }

  private record([lowerHz, higherHz]: [number, number], nowMs: number) {
    this.hits = this.hits.filter(hit => nowMs - hit.at <= 3800);
    const previous = this.hits.at(-1);
    if (previous && nowMs - previous.at < 100) return;
    this.hits.push({at: nowMs, lowerHz, higherHz});
    if (this.hits.length < 6 || nowMs - this.hits[0].at < 1800) return;
    // Perfectly steady harmonic machinery or a sustained chord is ambiguous.
    if (!this.hits.some(hit => Math.abs(hit.lowerHz - lowerHz) > 12 || Math.abs(hit.higherHz - higherHz) > 16)) return;
    this.arm('overlapping_voices', nowMs);
  }

  takeReminder(scope: string, nowMs: number, quiet = true): EnvironmentReason | null {
    const reason = this.reason;
    if (!reason || scope !== this.scope || !Number.isFinite(nowMs) || nowMs < this.lastChunkAt || nowMs > this.pendingUntil) return null;
    // Persistent competing voices can conceal every quiet gap. In that case
    // allow a reminder only while recent windows still contain acoustic evidence.
    if (!quiet && (nowMs - this.pendingSince < 3800 || nowMs - this.lastEvidenceAt > 650)) return null;
    this.reset();
    this.cooldownUntil = nowMs + 120000;
    return reason;
  }
}
