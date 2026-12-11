# 本机人脸检测

- [MediaPipe Tasks Vision](https://www.npmjs.com/package/@mediapipe/tasks-vision/v/0.10.32) 固定为 0.10.32，按 [Apache License 2.0](https://github.com/google-ai-edge/mediapipe/blob/master/LICENSE) 分发。安装项目依赖时由 `scripts/prepare-face-runtime.mjs` 复制浏览器代码到同源静态目录。
- 本目录的模型是 Google MediaPipe 发布的 [BlazeFace short-range float16，版本 1](https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite)。按[模型卡中列明的 Apache 2.0](https://huggingface.co/litert-community/MediaPipe-FaceDetector-BlazeFace-Short-Range#license-and-citation)分发，[许可全文](LICENSE.txt)随附。下载自[官方模型页](https://ai.google.dev/edge/mediapipe/solutions/vision/face_detector#models)，文件 SHA-256 为 `b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f`。
- 检测复用可见课堂的摄像头预览，最长边缩到 256 像素，交给本机 Worker 处理。连续三次未检出才提示「暂未看到人脸」。这个提示不代表孩子已离席，不暂停上课，也不向后台或老师发送状态、位置或画面。
