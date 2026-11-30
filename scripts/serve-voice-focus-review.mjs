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
  const createFilter = mode === 'filtered' ? createVoiceFocusReviewFactory(process.env) : undefined;
  const origin = `http://localhost:${port}`;
  process.env.APP_ORIGIN = origin;
  process.env.NODE_ENV = 'production';
  process.env.TEEKO_NODE_RUNTIME = '1';
  process.env.NEXT_TELEMETRY_DISABLED = '1';

  let capture,open;
  if(process.env.TEEKO_LOCAL_AUDIO_COMPARISON==='1'&&port===8091&&Number(process.env.TEEKO_LOCAL_AUDIO_CONSENT_UNTIL)>Date.now()){
    if(port!==8091||mode!=='filtered'||!['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.DATABASE_URL).hostname))throw new VoiceFocusReviewConfigError('Temporary audio capture requires the local 8091 review.');
    const {getAccountPool}=await import('../db/postgres.ts');
    const {openClassroomVoice}=await import('../lib/server/classroom-runtime.ts');
    const {createLocalVoiceFocusCapture}=await import('../lib/server/local-voice-focus-capture.ts');
    capture=await createLocalVoiceFocusCapture({root:process.env.TEEKO_LOCAL_AUDIO_DIRECTORY,origin,accountId:process.env.TEEKO_LOCAL_AUDIO_ACCOUNT_ID,consentUntil:Number(process.env.TEEKO_LOCAL_AUDIO_CONSENT_UNTIL),owner:async(id,epoch)=>{
      const result=await getAccountPool().query("SELECT account_id FROM teeko_classrooms WHERE id=$1 AND connection_epoch=$2 AND status='active' AND lease_until>now()",[id,epoch]);return result.rows[0]?.account_id??null;
    }});
    open=async(request,id)=>{const lease=await openClassroomVoice(request,id);await capture.prepare(lease);return lease;};
  }
  const createInputFilter=createFilter?(lease)=>capture?capture.wrap(lease,createFilter):createFilter():undefined;

  const { startNodeClassroomServer } = await import('./serve-node.mjs');
  const instance = await startNodeClassroomServer({ origin, port, hostname: '127.0.0.1', ...(open?{open}:{}),socketOptions: { createInputFilter } });
  console.log(`Teeko Voice Focus review (${mode}) listening at ${origin}.`);
  const stop = () => {
    const force = setTimeout(() => process.exit(1), 12000);
    force.unref();
    void instance.close().then(async() => {await capture?.close();process.exit(0);}, () => process.exit(1));
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  console.error(error instanceof VoiceFocusReviewConfigError
    ? error.message
    : 'Unable to start the Teeko Voice Focus review. Check service configuration and build output.');
  process.exitCode = 1;
}
