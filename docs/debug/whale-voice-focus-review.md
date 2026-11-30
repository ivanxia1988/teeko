# 主题课麦克风降噪对照

关联 TK-R-007、TK-AC-008 和 TK-AC-027。用同一段声音比较原始收音与 ai-coustics Quail Voice Focus 2.3 S。独立复测进程只在本机监听。

## 代码与数据流

- `classroom-sockets.ts` 在降噪版为正式主题课的 GPT Live 连接创建过滤器。内置和已发布主题采用同一条音频链路。24 kHz 单声道音频以每帧 100 毫秒的节奏送给模型。过滤后的样本也用于课堂的开口判断和静默提醒。
- 每条连接复用自己的处理器，失败后本连接恢复原始收音，在管理时间轴标出。出现该记录的连接应排除出降噪样本。
- 两组都显示服务端观察到的播放等待原因和时长。过滤组暂停使用浏览器原始音频做精确话轮时延配对。日志沿用原有权限，只写状态和时长。

## 本机启动

从此工作目录完成 `npm run build:node` 后，带入已有的本机复测账号和 GPT Live 服务环境。用独立的新课堂分别开始两组，结束第一组再开第二组。

原始收音和同版诊断使用 `TEEKO_VOICE_FOCUS_MODE=baseline node --import tsx scripts/serve-voice-focus-review.mjs`。默认端口 8092。

降噪版本默认端口 8091，使用固定版本 `@ai-coustics/aic-sdk@0.26.0` 和官方模型目录的 `quail-vf-2.3-s-16khz` v8 模型文件。独立安装目录可通过 `NODE_PATH` 指向其 `node_modules`。只有在同意普通 SDK 授权和用量计量后才设置 `TEEKO_VOICE_FOCUS_ALLOW_METERING=1`。将 SDK 密钥通过 `AIC_SDK_KEY` 提供，将本机模型文件通过 `TEEKO_VOICE_FOCUS_MODEL_PATH` 指定。启动器在加载 SDK 前关闭 SDK 错误上报，并关闭可选 OpenTelemetry。若密钥保存在本机私有配置文件，可运行 `node --env-file="$VOICE_FOCUS_ENV_PATH" --import tsx scripts/serve-voice-focus-review.mjs`，其中 `VOICE_FOCUS_ENV_PATH` 指向该文件。

## 验收

用同一段测试声音顺序跑两组。记录旁人讲话导致的老师误停次数、学生轻声短答的漏接、真实插话到老师停下的时间。浏览器播放完、学生继续安静时，时间轴应记录一次接话提示请求。模型是否真的接着讲需听播放确认。电脑和 iPad 内置麦克风分别复验。

现有本地回归覆盖帧长、等长静音、纯学生语音、初始化和处理失败、静默提醒以及时间轴显示。模拟语音隔离的测试只证明接线和状态更新。2026-11-30 在 8091 用真实 SDK 和 GPT Live 验证小行星主题。输入 25 秒合成风扇声和键盘声，旧音量阈值下的 250 帧经 SDK 处理后均低于阈值。课堂在环境声期间正常播放提示，随后识别并回应合成轻声回答。实际麦克风和不同类型的环境声需单独测量。
