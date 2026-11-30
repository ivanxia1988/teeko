# 本机临时音频对照

默认不录音。此功能只由 `scripts/serve-voice-focus-review.mjs` 在明确授权的本机 8091 filtered 模式启用，不进入正式 Node 启动流程。

## 授权配置

配置只放本机私有环境文件；仓库不保存实际账号 ID、配置值或音频。

- `TEEKO_LOCAL_AUDIO_COMPARISON=1`：显式启用。
- `TEEKO_LOCAL_AUDIO_ACCOUNT_ID`：授权账号的 PG UUID。归属从已鉴权且租约有效的课堂读取，不接受浏览器自报身份。
- `TEEKO_LOCAL_AUDIO_DIRECTORY`：本机 owner-only 私有目录，不能位于 public。目录 0700，文件 0600。
- `TEEKO_LOCAL_AUDIO_CONSENT_UNTIL`：固定 Unix 毫秒截止，必须在未来 24 小时内。重启不得重算；到期后停止录制，下一次启动正常使用不录音的课堂。

## 保存范围

每个课堂连接代次使用独立随机目录：`before.pcm`、`after.pcm`、`frames.jsonl`、`manifest.json`。PCM 为 24kHz、单声道、有符号 16 位小端。索引把样本范围对应到服务端输入帧序号、收到时间和当时课堂上下文，不保存账号邮箱、转写、凭据、提示词或相机内容。

before 是浏览器已完成采集处理、送达服务器的 PCM；不是浏览器 AEC/采样处理之前的硬件原声。after 是相同帧经过 Voice Focus 的结果，模型自身约 40ms 的算法延迟需在听辨/波形对齐时考虑。

课堂静音不调用录音/降噪；关闭连接、退出、暂停按原连接释放关闭 recorder。每次最多 20 分钟音频、在途写入最多 256KB；录音背压只停止录音，不改输入声音。写入错误删除该次不完整对照，避免把错位文件当证据。

## 删除与检查

运行中的独立到期计时和每分钟清理共同执行。退出服务后，由本机 launchd 清理任务调用：

```sh
node --import tsx scripts/cleanup-local-audio-comparisons.ts /绝对路径/私有对照目录
```

清理只处理专属 UUID 子目录中有本功能 owner 标记和合法到期时间的 manifest，不跟随子目录软链。部署时需验证独立任务真实运行，不能只依赖服务器进程 timer。关机/休眠期间无法执行删除，唤醒后补清。撤销授权时关闭配置并重启本机复测服务；如用户要求立即删除，删除其专属对照记录。

普通排查台只展示输入帧范围、前后音量、过滤耗时、发送计数、转写及应用结果。没有录音 HTTP 下载接口，导出日志也不含音频。历史没有录音的课堂无法补造原声或推断用户实际说了什么。
