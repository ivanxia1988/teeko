// Classic worker: MediaPipe's WASM loader uses importScripts internally.
let detector;
self.onmessage = async ({data}) => {
  try {
    if (data.type === 'init') {
      const {FaceDetector, FilesetResolver} = await import('/local-face-runtime/vision_bundle.mjs');
      const root = self.location.origin;
      const files = await FilesetResolver.forVisionTasks(root + '/local-face-runtime/wasm');
      detector = await FaceDetector.createFromOptions(files, {
        baseOptions: {modelAssetPath: root + '/face-presence/blaze-face-short-range-v1.tflite', delegate: 'CPU'},
        runningMode: 'VIDEO', minDetectionConfidence: 0.6,
      });
      self.postMessage({type: 'ready'});
    } else if (data.type === 'sample') {
      try {
        const start = performance.now();
        const {detections} = detector.detectForVideo(data.bitmap, start);
        self.postMessage({type: 'result', count: detections.length, ms: Math.round((performance.now() - start) * 10) / 10});
      } finally {
        data.bitmap.close();
      }
    }
  } catch {
    self.postMessage({type: 'unavailable'});
  }
};
