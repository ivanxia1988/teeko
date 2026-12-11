export const FACE_SAMPLE_MS = 2_000;
export const FACE_SWITCH_KEY = 'teeko.localFacePresence';
export type FaceState = 'starting' | 'person' | 'multiple' | 'empty' | 'away' | 'paused' | 'unavailable' | 'off';
export type FaceReading = {state: FaceState; samples: number; lastMs: number};
export const initialFaceReading: FaceReading = {state:'starting', samples:0, lastMs:0};

export function monitorFacePresence(video: HTMLVideoElement, publish: (reading:FaceReading) => void) {
  let worker: Worker | null = null;
  let interval: number | undefined;
  let watchdog: number | undefined;
  let samples = 0;
  let emptySamples = 0;
  let lastMs = 0;
  let previous: FaceState = 'starting';
  const report = (state:FaceState) => { previous = state; publish({state, samples, lastMs}); };
  const release = () => {
    window.clearInterval(interval);
    window.clearTimeout(watchdog);
    worker?.terminate();
    worker = null;
    emptySamples = 0;
  };
  const fail = () => { release(); report('unavailable'); };
  const start = () => {
    release();
    if (document.hidden) { report('paused'); return; }
    report('starting');
    if (typeof Worker === 'undefined' || typeof createImageBitmap !== 'function') { fail(); return; }
    try {
      const current = new Worker('/face-presence/worker.js', {name:'teeko-face-presence'});
      worker = current;
      let busy = false;
      const sample = async () => {
        if (worker !== current || busy || document.hidden || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
        busy = true;
        watchdog = window.setTimeout(() => { if (worker === current) fail(); }, 15_000);
        try {
          const scale = Math.min(1, 256 / Math.max(video.videoWidth,video.videoHeight));
          const bitmap = await createImageBitmap(video,{resizeWidth:Math.max(1,Math.round(video.videoWidth*scale)),resizeHeight:Math.max(1,Math.round(video.videoHeight*scale)),resizeQuality:'low'});
          if (worker !== current || document.hidden) { bitmap.close(); return; }
          try { current.postMessage({type:'sample',bitmap},[bitmap]); }
          catch (error) { bitmap.close(); throw error; }
        } catch { if (worker === current) fail(); }
      };
      current.onerror = () => { if (worker === current) fail(); };
      current.onmessage = ({data}) => {
        if (worker !== current) return;
        window.clearTimeout(watchdog);
        if (data.type === 'ready') {
          interval = window.setInterval(() => { void sample(); }, FACE_SAMPLE_MS);
          void sample();
        } else if (data.type === 'result') {
          busy = false;
          samples += 1;
          lastMs = data.ms;
          emptySamples = data.count > 0 ? 0 : emptySamples + 1;
          report(data.count > 1 ? 'multiple' : data.count === 1 ? 'person' : emptySamples >= 3 ? 'away' : previous === 'person' || previous === 'multiple' ? previous : 'empty');
        } else { fail(); }
      };
      watchdog = window.setTimeout(() => { if (worker === current) fail(); }, 30_000);
      current.postMessage({type:'init'});
    } catch { fail(); }
  };
  document.addEventListener('visibilitychange', start);
  start();
  return () => { document.removeEventListener('visibilitychange', start); release(); };
}
