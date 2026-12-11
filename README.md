# Teeko

Teeko 是一个面向 8–13 岁孩子的 AI 英语陪学工具。孩子选一个感兴趣的主题，用语音跟老师学。老师按当前页的教案讲解、提出问题，并在支持的课堂里标注教材。

主题课结束后会显示一封 Teeko 的课后信，结合本节有记录的表达和教案给出简短反馈与复练句。孩子可以从「我的学习」打开同一节课重读。

GPT 主题课堂中，开启摄像头可以在本机预览。浏览器默认每 2 秒检测一次画面中是否有人脸，检测可单独关闭；结果只留在浏览器，短暂无人脸不会暂停课堂。学生说“你看这个”等明确的展示请求时，课堂才向浏览器索取一张当前截图，交给现有图片模型。关闭摄像头即停止采样。

## 制作教材

从[教材制作手册](courses/AUTHORING.md)开始。课程作者把教材包提交到 `courses/topics/<course-id>/<version>/`。PR 合并并随当前版本部署后，应用自动读取目录、课件和教案。可以参考[鲸鱼课发布包](courses/topics/whale-snot-drones/1/course.json)，或先在 `courses/drafts/` 试做[两页纸飞机样例](courses/drafts/paper-glider/1/course.json)。

```sh
npm run courses:check -- courses/topics/whale-snot-drones/1
```

## 本地运行

使用 Node.js 24.15 或更新的 24.x 版本及 npm。

```sh
npm ci
npm run build:node
APP_ORIGIN=http://127.0.0.1:8080 npm run start:node
```

默认端口为 8080。主题列表在 `/topics`。公开列表和教材预览可先浏览。注册及实时课堂需要自己的 PostgreSQL、发信服务和语音服务配置。参照 [.env.example](.env.example) 建一个本地忽略的 `.env.local`，为此版本新建数据库，然后运行以下命令。

```sh
node --env-file=.env.local scripts/migrate-accounts.mjs
node --env-file=.env.local scripts/run-node-framework.mjs start
```

公开版的机器人课程采用原创带读文案。课程发布校验同一版本的内容哈希，所以请为这个快照使用新的数据库。

## 开发和协作

```sh
npm run typecheck
npm test
```

两台电脑从同一仓库克隆，分别在自己的分支工作，提交前从 `main` 更新。课程草稿和应用代码可以分开提交，开 PR 后一起复核。各机器单独配置服务凭据。工作约定见 [AGENTS.md](AGENTS.md)。

项目自有代码、制作手册及原创两页样例采用 [MIT](LICENSE)。第三方代码、字体和依赖的声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
