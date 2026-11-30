# 8091 音频链路修复

按用户确认顺序集成：输出积压 → 输入/无转写证据 → 提示冲突。全主题共用应用逻辑，不修改教材。
关联 TK-R-007/011/023 与 TK-AC-008/015/027；临时音频对照以本轮明确授权为限。

## 文件所有权

- `codex/8091-output-pacer`：`classroom-audio.ts` 和对应测试。
- `codex/8091-input-measure`：SDK 独立测量及必要适配测试。
- `codex/8091-prompt-serial`：`classroom-sockets.ts` 的恢复/静默编排及 socket 测试。
- `codex/8091-audio-pipeline-repair`：依次集成，输入测量契约、私有对照、启动脚本及最终验证。收到编排提交后才改 socket 的诊断接点。

真实验证补充：复合求助句 `I am still here. Please give me a hint.` 在口头答复后仍被自动送去答题评估，retry 又更新教学上下文。由 `classroom-teaching.ts` 复用现有支持请求分类，在 `classroom-service.ts` 保留转写后提前分流；供应商误提交同一证据也不能产生 retry、评分或改教学进度。已授权该两文件及相应单测/隔离 PG 测试，不改变课程包。

## 证据与边界

14:30 月壤土豆课堂收到音频但 ASR 片段为零；用户确认实际开口。旧记录没有录音，不能倒推具体说了什么或认定降噪误滤。

30 秒连续音频的确定性测试中，每秒一次 200ms 调度停顿使旧 pacer 积压约 5.8 秒。先修累计漂移，严重停顿仍需如实暴露。

用户 2026-11-30 明确同意：仅其本机复测账号、8091、临时降噪前后对照、24 小时删除、不进普通日志/仓库。此例外不允许其他账号、生产服务或摄像头录制。默认关闭，配置中必须有固定到期时间，不因重启续期。服务器清理和本机独立清理任务共同覆盖重启；电脑休眠/关机期间无法执行删除，唤醒后补清。

普通轨迹保存计数、耗时、关联编号和有限状态；不保存音频、凭据、原始供应商报文。前后录音是同一份浏览器送达服务端的 PCM 在 SDK 前后对照，浏览器自身 AEC/降噪/采集之前的原始硬件声波不在此证据范围。

## 验证

先行为红测，相关回归、类型检查、完整测试、隔离 PG 和 Node 构建。再切换 8091，用独立测试账号及合成语音跑真实 GPT/SDK；将合成链路证据与真人麦克风效果分开。不得覆盖复测账号、清空验收库、推送或部署生产。

## 已完成的改动

- 输出调度：`lib/server/classroom-audio.ts` 使用 250ms 有界前送窗口。每秒一次 200ms 停顿的 30 秒确定性回归中，旧实现累计 5750ms 积压，新实现结束时无积压；另测 1.5/5 秒严重停顿，防止恢复时倾倒整段音频。
- 输入链路：`lib/classroom-voice-client.ts`、`lib/server/classroom-input-diagnostics.ts`、`lib/classroom-input-diagnostics.ts`、`lib/server/classroom-sockets.ts` 补充帧编号、采集间隔、降噪耗时、实际连接写入/失败、轻声与转写接纳/丢弃计数；`lib/classroom-timeline.ts` 区分发送成功与模型识别。
- 提示编排：`classroom-sockets.ts` 的空转写恢复留在当前暖场阶段；在场提示等待同一播放代次连续 8 秒无实际声音，新的播放重置等待；90 秒有效输入超时仍暂停并释放语音。
- 求助分流：`lib/server/classroom-teaching.ts`、`lib/server/classroom-service.ts` 让明确求提示的复合句保留原始转写后直接走沟通，避免自动评分/重试重复提问。只在判断时规范化口头词前缀重启，不改保存的识别原文。
- 私有对照：`lib/server/local-audio-comparison.ts`、`lib/server/local-voice-focus-capture.ts`、`scripts/serve-voice-focus-review.mjs`、`scripts/cleanup-local-audio-comparisons.ts`。只在授权账号的本地有效课堂租约下启用，静音不录、断线关闭，存储背压不能阻塞语音；详见 [本机音频对照](../debug/local-audio-comparison.md)。
- 回归测试：对应 audio、voice-client、input-diagnostics、socket、teaching、topic-classrooms、local-audio-comparison 与 local-voice-focus-capture 测试文件。

## 实际验证记录

首轮真实 GPT Live + Voice Focus 使用独立账号和合成轻声（每 100ms 最大 RMS 0.007），三句均获得转写接纳及同一 turnId 的浏览器实际播放。1645 帧全部写入语音连接，缺帧和发送失败均为零，SDK 最慢 15ms；服务端最大队列 550ms。90.234 秒没有新的有效输入后自动暂停并释放租约。浏览器仍记录 5 次短间隙（最大 268ms，包含静音 PCM），不能写成完全无断续，也不是与历史真人课堂的受控 A/B。

复验发现同一句求提示被 ASR 写成 `I am still here. Please gi- give me a hint`，导致首版只匹配标准文本的分流漏判；因此补充真实转写变体的回归。真实复验发现的问题与修后证据分别保存，不能用合成输入发送成功替代回答验收。

最终修复版再次跑真实 GPT Live + SDK：三句轻声全部接纳且各自关联到实际播放，831 帧全部写入语音连接，无缺帧、发送失败、转写丢弃或浏览器错误；SDK 最慢 67ms，服务端最大队列 300ms。求提示后约 30 秒观察窗口内无 `submit_spoken_answer` 或 `assessment_phase`，课堂正常结束保存。真实转写为正常完整句，`gi- give` 变体由精确文本的单测和隔离 PG 回归覆盖。浏览器仍有 5 次短间隙（合计约 1 秒，包含静音 PCM），不宣称完全消除音频断续。本次 filtered 路线没有可靠的端到端 `waitMs`，未用服务器日志时间差冒充孩子实际等待时长。

最终完整回归 1874 项：1757 通过、117 环境依赖跳过、0 失败（并发数 4）。相关隔离 PG 首轮 21 项通过，口头停顿补丁后的 topic 集成 8 项再次通过；类型检查、Node 构建和 8093 候选健康检查通过，随后安全切换 8091。一次与构建同时运行的测试进程未退出，被终止后单文件 246 项通过，再以并发数 4 完整运行通过；没有将那次终止运行描述为通过。

本机独立清理任务已安装并实测删除到期探针，最近运行成功；合成测试账号未生成私有录音。原复测账号、验收库和用户页面保留。

**仍需真人复验的边界：** 旧课堂只有收到音频但没有转写的计数，没有原声，不能确定是麦克风/浏览器、降噪还是供应商识别造成。新录音和帧轨迹用于下一次实际复测定位；合成轻声通过不能代替真实环境验证。以上为本地修改和 8091 验证，不是生产发布。
