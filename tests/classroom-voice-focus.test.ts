import assert from 'node:assert/strict';
import test from 'node:test';
import * as voiceFocus from '../lib/server/classroom-voice-focus';

const env = {
  TEEKO_VOICE_FOCUS_ALLOW_METERING: '1',
  TEEKO_VOICE_FOCUS_MODEL_PATH: '/local/model.aicmodel',
  AIC_SDK_KEY: 'fixture-key',
};

function fakeSdk() {
  const calls: unknown[][] = [];
  const model = {};
  const sdk = {
    Model: { fromFile(path: string) { calls.push(['load', path]); return model; } },
    Processor: class {
      constructor(loadedModel: unknown, key: string, telemetry: { enable: boolean }) {
        assert.equal(loadedModel, model);
        assert.equal(key, env.AIC_SDK_KEY);
        calls.push(['telemetry', telemetry]);
      }
      initialize(rate: number, samples: number) { calls.push(['initialize', rate, samples]); }
      process(samples: Float32Array) {
        calls.push(['process', samples.length, samples[0], samples[1]]);
        samples[0] *= 0.5;
        samples[1] *= 2;
      }
      dispose() { calls.push(['dispose']); }
    },
  };
  return { sdk, calls };
}

test('Voice Focus keeps a 100 ms mono PCM frame in the classroom format', () => {
  assert.equal(typeof voiceFocus.createVoiceFocusReviewFactory, 'function');
  const { sdk, calls } = fakeSdk();
  const filter = voiceFocus.createVoiceFocusReviewFactory(env, () => sdk)();
  const frame = Buffer.alloc(4800);
  frame.writeInt16LE(-32768, 0);
  frame.writeInt16LE(16384, 2);

  const filtered = filter.process(frame);
  assert.equal(filtered.length, frame.length);
  assert.equal(filtered.readInt16LE(0), -16384);
  assert.equal(filtered.readInt16LE(2), 32767);
  assert.equal(frame.readInt16LE(0), -32768);
  assert.equal(frame.readInt16LE(2), 16384);
  assert.deepEqual(filter.process(Buffer.alloc(4800)), Buffer.alloc(4800));
  assert.throws(() => filter.process(Buffer.alloc(200)), /PCM frame/);
  filter.close();
  filter.close();
  assert.throws(() => filter.process(frame), /closed/);
  assert.deepEqual(calls, [
    ['load', env.TEEKO_VOICE_FOCUS_MODEL_PATH], ['telemetry', { enable: false }],
    ['initialize', 24000, 2400], ['process', 2400, -1, 0.5], ['process', 2400, 0, 0], ['dispose'],
  ]);
});

test('the local review requires metering permission, an SDK key and a model before loading the SDK', () => {
  const load = () => assert.fail('should not load the SDK without an explicit configuration');
  assert.throws(() => voiceFocus.createVoiceFocusReviewFactory({ ...env, TEEKO_VOICE_FOCUS_ALLOW_METERING: '0' }, load), /TEEKO_VOICE_FOCUS_ALLOW_METERING/);
  assert.throws(() => voiceFocus.createVoiceFocusReviewFactory({ ...env, AIC_SDK_KEY: ' ' }, load), /AIC_SDK_KEY/);
  assert.throws(() => voiceFocus.createVoiceFocusReviewFactory({ ...env, TEEKO_VOICE_FOCUS_MODEL_PATH: '' }, load), /TEEKO_VOICE_FOCUS_MODEL_PATH/);
});

test('a processor that cannot initialize is disposed', () => {
  const { sdk, calls } = fakeSdk();
  const createFilter = voiceFocus.createVoiceFocusReviewFactory(env, () => ({ ...sdk, Processor: class extends sdk.Processor {
    initialize() { throw new Error('fixture error'); }
  } }));
  assert.throws(() => createFilter(), /fixture error/);
  assert.deepEqual(calls.at(-1), ['dispose']);
});

test('the PCM adapter preserves quiet speech samples without applying its own volume gate', () => {
  const { sdk } = fakeSdk();
  const filter = voiceFocus.createVoiceFocusReviewFactory(env, () => ({ ...sdk, Processor: class extends sdk.Processor {
    process(samples: Float32Array) {
      assert.equal(samples[0], 1 / 32768);
      assert.equal(samples[1], -64 / 32768);
    }
  } }))();
  try {
    const input = Buffer.alloc(4800);
    for (let i = 0; i < 2400; i++) input.writeInt16LE(i % 2 ? -64 : 1, i * 2);
    assert.deepEqual(filter.process(input), input);
  } finally { filter.close(); }
});

test('non-finite SDK output is rejected instead of returning corrupted PCM', () => {
  for (const sample of [NaN, Infinity, -Infinity]) {
    const { sdk } = fakeSdk();
    const filter = voiceFocus.createVoiceFocusReviewFactory(env, () => ({ ...sdk, Processor: class extends sdk.Processor {
      process(samples: Float32Array) { samples[1200] = sample; }
    } }))();
    try { assert.throws(() => filter.process(Buffer.alloc(4800)), /Invalid Voice Focus PCM sample/); }
    finally { filter.close(); }
  }
});
