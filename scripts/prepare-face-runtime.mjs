// Serve both MediaPipe WASM variants locally. The browser only loads the one it can run.
import {copyFileSync, mkdirSync} from 'node:fs';
const root = 'node_modules/@mediapipe/tasks-vision';
const target = 'public/local-face-runtime';
mkdirSync(target + '/wasm', {recursive: true});
for (const file of ['vision_bundle.mjs', ...['internal','nosimd_internal'].flatMap(variant =>
  ['js','wasm'].map(ext => 'wasm/vision_wasm_' + variant + '.' + ext))]) {
  copyFileSync(root + '/' + file, target + '/' + file);
}
