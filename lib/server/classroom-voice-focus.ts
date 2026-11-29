import { createRequire } from 'node:module';

const sampleRate = 24_000;
const frameSamples = 2_400;
const frameBytes = frameSamples * 2;
const sdkVersion = '0.26.0';
const require = createRequire(import.meta.url);

type VoiceFocusProcessor = {
  initialize(rate: number, samples: number): void;
  process(samples: Float32Array): void;
  dispose(): void;
};

type VoiceFocusSdk = {
  Model: { fromFile(path: string): unknown };
  Processor: new (model: unknown, key: string, telemetry: { enable: false }) => VoiceFocusProcessor;
};

export class VoiceFocusReviewConfigError extends Error {}

function loadOptionalSdk(): VoiceFocusSdk {
  try {
    const metadata = require('@ai-coustics/aic-sdk/package.json') as { version: string };
    if (metadata.version !== sdkVersion) throw new Error('Unexpected version');
    return require('@ai-coustics/aic-sdk') as VoiceFocusSdk;
  } catch {
    throw new VoiceFocusReviewConfigError(`Install @ai-coustics/aic-sdk@${sdkVersion} for the local review.`);
  }
}

type VoiceFocusEnvironment = Readonly<Partial<Record<
  'TEEKO_VOICE_FOCUS_ALLOW_METERING' | 'AIC_SDK_KEY' | 'TEEKO_VOICE_FOCUS_MODEL_PATH',
  string
>>>;

export function createVoiceFocusReviewFactory(env: VoiceFocusEnvironment, loadSdk = loadOptionalSdk) {
  if (env.TEEKO_VOICE_FOCUS_ALLOW_METERING !== '1') {
    throw new VoiceFocusReviewConfigError('Set TEEKO_VOICE_FOCUS_ALLOW_METERING=1 only after authorizing SDK license and usage metering.');
  }
  const licenseKey = env.AIC_SDK_KEY?.trim();
  if (!licenseKey) throw new VoiceFocusReviewConfigError('Set AIC_SDK_KEY in the server environment.');
  const modelPath = env.TEEKO_VOICE_FOCUS_MODEL_PATH?.trim();
  if (!modelPath) throw new VoiceFocusReviewConfigError('Set TEEKO_VOICE_FOCUS_MODEL_PATH to the local .aicmodel file.');

  const sdk = loadSdk();
  let model: unknown;
  try {
    model = sdk.Model.fromFile(modelPath);
  } catch {
    throw new VoiceFocusReviewConfigError('Unable to load the configured local Voice Focus model.');
  }

  return () => {
    const processor = new sdk.Processor(model, licenseKey, { enable: false });
    try {
      processor.initialize(sampleRate, frameSamples);
    } catch (error) {
      try { processor.dispose(); } finally { throw error; }
    }

    const samples = new Float32Array(frameSamples);
    let closed = false;
    return {
      process(pcm: Buffer) {
        if (closed) throw new Error('Voice Focus processor is closed.');
        if (pcm.length !== frameBytes) throw new Error('Unexpected Voice Focus PCM frame size.');
        for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768;
        processor.process(samples);

        const output = Buffer.allocUnsafe(frameBytes);
        for (let i = 0; i < samples.length; i++) {
          const value = Math.round(samples[i] * 32768);
          if (!Number.isFinite(value)) throw new Error('Invalid Voice Focus PCM sample.');
          output.writeInt16LE(Math.max(-32768, Math.min(32767, value)), i * 2);
        }
        return output;
      },
      close() {
        if (closed) return;
        closed = true;
        processor.dispose();
      },
    };
  };
}
