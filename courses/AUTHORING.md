# Teeko 教材制作手册

Grok 把一份素材加工成课程包，通过 Teeko 教材 MCP 上传、校验并发布。第一轮选一个主题、做两页、测试一次口头翻页。可参考[两页纸飞机样例](drafts/paper-glider/1/course.json)和[鲸鱼课 v2 样例](drafts/whale-snot-drones/2/course.json)。

选题、配图和追问可参考[从一个值得讨论的问题开始做教材](../docs/course-authoring-method.md)，内含机器人课样例与试教验收表。

## 1. 交付一个课程文件夹

```text
  <course-id>/<version>/
  course.json
  AUTHOR-NOTES.md
  assets/
    cover.webp
    page-one.svg
    page-two.svg
```

- `course.json` 写首页介绍、词汇、教学目标、教材页和按顺序排列的教学环节。字段沿用应用的 [PublishedCourse](../lib/classroom-contract.ts) 和 [页面、元素、环节定义](../lib/types.ts)。
- 可以在 `course.json` 中填写 `topic.category`（`science` 科技或 `life` 生活）和 `topic.difficulty`（`starter` 基础开口或 `intermediate` 进阶表达）。省略 `topic` 时，新闻来源课归入科技，其余归入生活，难度为基础开口。
- `AUTHOR-NOTES.md` 写选题理由、目标年龄、英语难度及依据。新闻课还要写原始链接、核对日期、哪些是来源事实、哪些是教学改写，以及每张图的作者或授权。每轮修改保留简短的变更说明。
- `assets/` 放原创或已取得再分发权限的素材。每页交付静态 SVG、PNG、WebP 或 JPEG，尺寸与 `width`、`height` 一致。SVG 使用本地绘制元素和文字。课程图片的应用路径写成 `/course-assets/<course-id>/<version>/<文件名>`，应用从课程包提供这一地址的素材。
- `course-id`、页面 ID、元素 ID、环节 ID 用小写英文、数字和连字符。版本从字符串 `"1"` 开始。已发布的内容需要修改时，建立并提交新版本，旧版本的素材随历史课堂保留。
- 仓库的 `courses/drafts/` 存放可以用于预审的本地样例。`courses/topics/` 中是随旧应用打包的课程版本。

### 主题封面

为新课单独制作一张 3:2 横版静态 WebP，推荐 1536×1024。画面用一个明确的主体表现课程里的真实事物或场景，四周留出空间，低分辨率缩略图也能读懂。画面内留干净，标题、Logo、角标由应用呈现。在 `AUTHOR-NOTES.md` 记录封面的制作方式或素材授权。

把图片放在 `assets/cover.webp`，并在 `course.json` 顶层填写 `cover`。例如下方路径用于 `paper-glider` 的第 2 版。实际路径中的课程 ID 和版本，以及宽高，都要与提交值一致。

```json
{
  "cover": {
    "image": "/course-assets/paper-glider/2/cover.webp",
    "width": 1536,
    "height": 1024
  }
}
```

封面随课包一起上传、校验和发布，供主题列表、详情和学习记录显示。课堂继续使用 `pages` 中的课件。已有课包可以省略 `cover`。

## 2. 给老师一张元素地图

整页上凡是老师要指给孩子看的内容，都可以定义成元素。例如标题、一段正文、一个关键词、整张插图、图中的翅膀。按教学需要选择粒度，一段值得带读的文字可以是一个元素，其中需要单独解释的词也可以有自己的元素。

每个元素填写 `id`、英文 `label`、中文 `chinese` 和 `box`。`box` 的 `x`、`y` 是左上角，`w`、`h` 是宽高，四个数都以整页宽高为基准。例如 `x: 0.2` 代表从页面左侧起 20% 的位置。应用根据当前页及元素 ID 找到目标，按屏幕实际尺寸绘制圈选。可预留更细的元素供后续文字高亮和下划线适配。

每个环节的 `pageId` 指向当前页。`targetId` 可以填该页一个主要目标，或留为 `null`。要在一项活动中标注多个元素，写入 `reading.marks` 并在教案中交代讲解顺序。页面、目标和实际图片要一起复核。

## 3. 写给实时老师的教案

一个活动写一种意图，例如看图预测、读一段、解释一个词、讨论一个想法。每个环节交付这些内容。

| 字段 | 写什么 |
| --- | --- |
| `english` / `chinese` | 英文开场示例及简短中文环节名。用 `speak` 引导学员开口，最后的开放交流可以用 `listen` 配 `chat`。 |
| `reading.passage` | 本环节讲的短材料，用原创表达解释新闻事实。与页面可见文字核对，至多 500 字符。 |
| `reading.goal` | 本轮只做成一件事，至多 260 字符。 |
| `reading.teacherNotes` | 先讲什么、讲到哪里时标注哪个 ID、怎样接住插话并回到本环节，至多 380 字符。 |
| `reading.marks` | 可选。每条填写当前页面的 `objectId`、`speaker`（`teacher` 或 `learner`）和 `phrases`。最多 8 条，每条 1–6 个词或短句，每句最多 80 字符。 |
| `reading.usesLearnerCamera` | 可选。活动确实要讨论学生主动分享的画面时填写 `true`，并在教案中写明摄像头关闭时怎样用语音完成活动。教材提到相机或视频时省略此字段。教材字段不会开启摄像头或授予访问权限。 |
| `reading.followUp` / `hint` | 一个能用语音回答的追问，以及一句孩子沉默时可用的示范，追问至多 160 字符。示范在应用中由课堂节奏决定何时使用。适合课后复练的例句可写作 `You can say: I like apples.`，也可用引号给出多个简短回答。 |
| `expected` | 开放式口语活动填 `null`，允许合理的不同回答。 |

给 8–13 岁孩子选有画面感的材料，按英语基础决定句长和词汇。老师先简短打招呼，再主动讲一个看得见的细节，一次只问一个具体问题。学生可直接开口提问、回答或说继续。把新闻事实、预测和想象分开。学生没有开口时，可给一个短示范再邀请交流，留出思考时间。

应用管理老师人设、当前页教案、标注确认和翻页。GPT Live 会收到当前环节的教案和教师标注短句。转写匹配到当前活动的规则后，标注随浏览器的语音播放显示。省略 `reading.marks` 时，可以用 `targetId` 的元素名称触发一个基础标注，读文章的活动还匹配开头。设置 `"marks": []` 可以让这个活动没有随讲解触发的标注。

例如，老师说到 `try two flights` 或 `flight path` 时标出纸飞机的飞行路线。

```json
{
  "marks": [
    {
      "objectId": "flight-path",
      "speaker": "teacher",
      "phrases": ["try two flights", "flight path"]
    }
  ]
}
```

按实际讲解顺序排列 `steps`，同一页的活动使用同一个 `pageId`。老师先完成本页活动，到了下一张画面前才邀请说 “next page”。学生明确要求翻页时，应用进入下一张画面的第一个活动。末页可安排 `kind: "listen"` 和 `reading.phase: "chat"` 的收尾活动，用一两句回顾，邀请继续聊或结束。

## 4. 交接与验收

1. Grok 在已接入 Teeko 教材 MCP 的任务中制作课程包。在 `AUTHOR-NOTES.md` 附上标注目标、开场、追问和口头翻页场景。
2. 在仓库中制作时，也可以在项目根目录运行课程包检查。

   ```sh
   npm run courses:check -- courses/drafts/whale-snot-drones/2
   ```

3. 调用 `upload_course_package`，把 `course.json` 解析成 `course` 对象、把 `AUTHOR-NOTES.md` 文本作为 `authorNotes`，把图片作为 `assets` 的文件名映射。SVG 使用原文，PNG、JPEG 和 WebP 使用标准 base64。校验失败时按返回的 `issues` 修改后重传。
4. 校验成功后调用 `publish_course`，传入同一次上传返回的 `importId`。成功后回报公开链接和版本号。课堂以发布时记录的版本区分旧课和新课。
5. 在真实语音课堂逐项确认老师能讲到页面内容、标注出现、能接住学生插话并在应用确认后翻页。文件检查通过与真实课堂验收分别记录。

## 给 Grok 的首轮任务

> 请按本手册做一份两页的 Teeko 主题课。选一个来源可核对、适合 8–13 岁的英语新闻主题，按目标英语难度改写，并用自己的文字和可再分发的图片。第一页看图、讲一个核心事实、聊一个预测。第二页读一小段、解释一个词、聊一个开放问题。每页选一至三个老师确实会标注的元素，在 `reading.marks` 写明元素 ID、说话人和真实会说的短句。每个活动写清要讲什么、孩子没回答时怎么帮一句。学生只用语音互动。交付 `course.json`、`AUTHOR-NOTES.md` 和 `assets/`，列出两次标注、口头翻页和末页收尾的验收场景。请用 Teeko MCP 上传并校验，成功后发布，并返回链接和版本号。
