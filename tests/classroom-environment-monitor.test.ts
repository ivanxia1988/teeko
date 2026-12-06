import assert from 'node:assert/strict';
import test from 'node:test';
import {ClassroomEnvironmentMonitor} from '../lib/server/classroom-environment-monitor';

type Hz = (seconds: number) => number;
const low: Hz = t => 151 + 12 * Math.sin(t * 3);
const high: Hz = t => 251 + 17 * Math.sin(t * 4.2);
const scope = 'class-a/epoch-1/activity-2';

function source(pitches: Hz[], gain = .15) {
  const phase = pitches.map(() => 0);
  return (seconds: number) => pitches.reduce((sum, pitch, i) => {
    phase[i] += 2 * Math.PI * pitch(seconds) / 24000;
    for (let harmonic = 1; harmonic <= 7; harmonic++) {
      sum += gain * Math.sin(harmonic * phase[i]) / harmonic;
    }
    return sum;
  }, 0);
}

function feed(monitor: ClassroomEnvironmentMonitor, signal: (t: number) => number, options: {
  start?: number; duration?: number; scope?: string; chunkMs?: number; replay?: boolean
} = {}) {
  const start = options.start ?? 0, duration = options.duration ?? 5200, chunkMs = options.chunkMs ?? 100;
  for (let elapsed = 0; elapsed < duration; elapsed += chunkMs) {
    const samples = Math.min(chunkMs, duration - elapsed) * 24;
    const pcm = Buffer.alloc(samples * 2);
    for (let sample = 0; sample < samples; sample++) {
      const signalValue = signal(elapsed / 1000 + sample / 24000);
      pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, signalValue)) * 32767), sample * 2);
    }
    monitor.observeInput(pcm, options.scope ?? scope, options.replay ? start : start + elapsed);
  }
  return start + duration;
}

test('sustained independent harmonic series schedule one optional quiet-place suggestion', () => {
  for (const chunkMs of [20, 100, 350]) {
    const monitor = new ClassroomEnvironmentMonitor();
    const end = feed(monitor, source([low, high]), {chunkMs});
    assert.equal(monitor.pendingReason, 'overlapping_voices');
    const cue = monitor.takeReminder(scope, end);
    assert.equal(cue, 'overlapping_voices');
    assert.equal(monitor.takeReminder(scope, end), null);
    monitor.reset();
    feed(monitor, source([low, high]), {start: end + 2000});
    assert.equal(monitor.takeReminder(scope, end + 8000), null);
    const later = feed(monitor, source([low, high]), {start: end + 121000});
    assert.ok(monitor.takeReminder(scope, later));
  }
});

test('silence, loud single speakers with many harmonics, hum, stationary mixture and brief overlap are ambiguous', () => {
  let seed = 7;
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return .5 * (seed / 0x100000000 - .5);
  };
  for (const signal of [
    () => 0,
    (t: number) => t > .5 && t < 1.0 ? noise() : 0,
    source([low], .48),
    source([high], .45),
    source([low, t => 2 * low(t)]),
    source([() => 146, () => 241]),
    (t: number) => .35 * Math.sin(2 * Math.PI * t * 239),
    (() => {
      const overlap = source([low, high]);
      return (t: number) => t > 2 && t < 2.6 ? overlap(t) : 0;
    })(),
  ]) {
    const monitor = new ClassroomEnvironmentMonitor();
    const end = feed(monitor, signal);
    assert.equal(monitor.takeReminder(scope, end), null);
  }
});

test('a burst of replayed audio, sparse samples, an expired cue or an old task cannot trigger a suggestion', () => {
  const monitor = new ClassroomEnvironmentMonitor();
  feed(monitor, source([low, high]), {replay: true});
  assert.equal(monitor.takeReminder(scope, 0), null);
  for (let i = 0; i < 10; i++) {
    feed(monitor, source([low, high]), {duration: 300, start: 10000 + i * 2000});
  }
  assert.equal(monitor.takeReminder(scope, 30000), null);
  const end = feed(monitor, source([low, high]), {start: 31000});
  assert.equal(monitor.takeReminder('other activity', end), null);
  assert.equal(monitor.takeReminder(scope, end + 6001), null);
  feed(monitor, source([low, high]), {start: 50000});
  monitor.observeInput(Buffer.alloc(960), 'other activity', 55200);
  assert.equal(monitor.takeReminder(scope, 55200), null);
  assert.equal(monitor.takeReminder('other activity', 55200), null);
});

test('explicit reset and malformed reflected input discard pending evidence', () => {
  const monitor = new ClassroomEnvironmentMonitor();
  const end = feed(monitor, source([low, high]));
  monitor.reset();
  assert.equal(monitor.takeReminder(scope, end), null);
  feed(monitor, source([low, high]), {start: end});
  monitor.observeInput(Buffer.alloc(1), scope, end * 2);
  assert.equal(monitor.takeReminder(scope, end * 2), null);
});

// Deterministic airflow fixture: low-pass a broadband source and add weak fan hum.
function airflow(gain = 1) {
  let seed = 19, lowPass = 0;
  return (t: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    lowPass = .84 * lowPass + .16 * (2 * seed / 0x100000000 - 1);
    return gain * (lowPass + .019 * Math.sin(2 * Math.PI * 137 * t));
  };
}

test('persistent broadband fan-like noise yields a distinct reason and diagnostic counts even without a turn gap', () => {
  const monitor = new ClassroomEnvironmentMonitor();
  const end = feed(monitor, airflow(), {duration:8500});
  const totals = monitor.diagnostics();
  assert.deepEqual(Object.keys(totals).sort(), ['noiseWindows','overlapWindows','windows']);
  assert.ok(totals.noiseWindows >= 37 && totals.noiseWindows <= totals.windows);
  assert.equal(monitor.pendingReason, 'background_noise');
  assert.ok(monitor.takeReminder(scope, end, false));
  assert.equal(monitor.pendingReason, null);
  assert.deepEqual(monitor.diagnostics(), totals);
  const later = feed(monitor, source([low, high]), {start:end + 1000});
  assert.equal(monitor.takeReminder(scope, later), null);
});

test('low noise floor, short or sparse bursts and accelerated replay do not qualify as a continuous noisy environment', () => {
  const fixture = airflow();
  for (const signal of [airflow(.035), (t: number) => t % 1 < .35 ? fixture(t) : 0]) {
    const monitor = new ClassroomEnvironmentMonitor();
    const end = feed(monitor, signal, {duration:8500});
    assert.equal(monitor.takeReminder(scope, end), null);
  }
  const burst = new ClassroomEnvironmentMonitor();
  feed(burst, airflow(), {duration:10000,replay:true});
  assert.equal(burst.takeReminder(scope, 0), null);
  const sparse = new ClassroomEnvironmentMonitor();
  for(let i = 0; i < 55; i++) feed(sparse, fixture, {start:i * 300,duration:100});
  assert.equal(sparse.takeReminder(scope, 16500), null);
});

test('normal voice and a quiet noise floor count analyzed windows without triggering', () => {
  const monitor = new ClassroomEnvironmentMonitor();
  const voice = source([low], .23), room = airflow(.04);
  const end = feed(monitor, t => voice(t) + room(t));
  assert.ok(monitor.diagnostics().windows >= 40);
  assert.equal(monitor.pendingReason, null);
  assert.equal(monitor.takeReminder(scope, end), null);
});
