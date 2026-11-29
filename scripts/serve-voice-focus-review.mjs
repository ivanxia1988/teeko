import { createVoiceFocusReviewFactory, VoiceFocusReviewConfigError } from '../lib/server/classroom-voice-focus.ts';

try {
  const mode = process.env.TEEKO_VOICE_FOCUS_MODE ?? 'filtered';
  if (!['baseline', 'filtered'].includes(mode)) {
    throw new VoiceFocusReviewConfigError('Invalid TEEKO_VOICE_FOCUS_MODE.');
  }
  const port = Number(process.env.TEEKO_VOICE_FOCUS_PORT ?? (mode === 'baseline' ? '8092' : '8091'));
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new VoiceFocusReviewConfigError('Invalid TEEKO_VOICE_FOCUS_PORT.');
  }
  process.env.DO_NOT_TRACK = '1';
  const createInputFilter = mode === 'filtered' ? createVoiceFocusReviewFactory(process.env) : undefined;
  const origin = `http://localhost:${port}`;
  process.env.APP_ORIGIN = origin;
  process.env.NODE_ENV = 'production';
  process.env.TEEKO_NODE_RUNTIME = '1';
  process.env.NEXT_TELEMETRY_DISABLED = '1';

  const { startNodeClassroomServer } = await import('./serve-node.mjs');
  const instance = await startNodeClassroomServer({ origin, port, hostname: '127.0.0.1', socketOptions: { createInputFilter } });
  console.log(`Teeko Voice Focus review (${mode}) listening at ${origin}.`);
  const stop = () => {
    const force = setTimeout(() => process.exit(1), 12000);
    force.unref();
    void instance.close().then(() => process.exit(0), () => process.exit(1));
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  console.error(error instanceof VoiceFocusReviewConfigError
    ? error.message
    : 'Unable to start the Teeko Voice Focus review. Check service configuration and build output.');
  process.exitCode = 1;
}
