# 鲸鱼课语音复测

## 本机启动

安装依赖后，从仓库根目录运行。脚本通过 macOS 的 `say` 和 `afconvert` 生成固定的成人合成语音。

```sh
node --import tsx tests/manual/whale-debug-server.ts
```

打开 `http://127.0.0.1:8097`，选择缓冲对比或两页课堂。模拟课堂按顺序播放开场、英语提问、“下一页”和第二页讲读。浏览器使用实际 AudioWorklet 采集与 WebAudio 播放，上游识别和教师语音由本机模拟。

启动真实模式时，提供已授权的 Teeko 环境配置，其中包括 `OPENAI_API_KEY` 和 `OPENAI_CHILD_DATA_READY=true`。打开 `http://127.0.0.1:8098`，运行两页课堂。

```sh
TEEKO_WHALE_LIVE=1 node --env-file=/path/to/authorized-teeko.env \
  --import tsx tests/manual/whale-debug-server.ts
```

两个模式均使用一次性内存课堂和固定的合成输入。真实模式通过 Teeko 的 WebSocket 协议连接 GPT Live。鲸鱼课使用同一课堂标注链路。

## 复测结果

相同 104 个 PCM 包按相同的重建到包轨迹输入真实浏览器，最长到包间隔约为 237ms。

| WebAudio 播放 | 15ms 基线 | 180ms 预缓冲 |
|---|---:|---:|
| 首个有声音样本 | 38ms | 204ms |
| 到包时缓冲归零 | 1 次 | 0 次 |
| 最长排程缺口 | 135ms | 0ms |

在约 60 秒的模拟课堂中，确认翻页后 806ms 播放第二页。两页标注均有渲染帧记录。浏览器录音中有 8 处波形骤变紧邻 1.33–3.33ms 的全零片段。用同一阈值筛查模拟上游音频，没有发现同类骤变。

鲸鱼 v1 在进入活动时提供教案上下文。GPT Live 的当前转写匹配教材目标后，浏览器到达对应语音附近的播放位置才显示圈选。插话或切换活动会取消旧标注。实时转写有晚于主音频到达的情况，播放位置按当前音频流计算。最后一个实体页面的各活动统一使用末页提示。

8091 降噪版真实验收使用隔离账户和合成学生音频，教师由 GPT Live 实时生成。预检屏没有标注，浏览器在播放后显示了水雾、无人机、新闻短文、`sample` 词卡和讨论题，五处均收到播放位置回执。第 2 页三个活动的教师转写均未再邀请翻页。验收脚本通过常规课堂操作推进未自动进入的活动。

## 复核录音和时间点

启用 `TEEKO_WHALE_CAPTURE=1` 可保存模拟录音及事件。真实模式自动保存同样格式的证据。运行目录分别由 `.private/whale-debug/mock-capture/latest-run.json` 和 `.private/whale-debug/real/latest-run.json` 指向。`.private/` 是本地忽略目录。

- `events.ndjson` 包含识别片段、应用决策、上游首声、浏览器首播、标注候选和实际显示。
- `upstream.wav` 包含供应端生成的教师 PCM。`browser.wav` 包含 WebAudio 渲染后的教师 PCM 和静音。两者起点不同，需结合事件时间校对。
- 波形脚本列出削波、孤立骤变和短静音候选。用两端的录音和插话时间核对候选。浏览器采样点位于音频图，系统音频和扬声器仍需听检。

```sh
python3 tests/manual/whale-audio-review.py /path/to/run-directory
node --import tsx --test tests/voice-audio.test.ts tests/topic-speech-mark.test.ts \
  tests/classroom-voice-client.test.ts tests/classroom-gpt-flow-sockets.test.ts
node node_modules/typescript/bin/tsc --noEmit
```
