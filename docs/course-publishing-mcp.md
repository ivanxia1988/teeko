# Teeko 教材发布

管理员入口为 `/admin/courses`。可上传 `course.json`、`AUTHOR-NOTES.md` 和教材素材，校验后预览、发布、查看已导入版本。管理员可以切回先前通过后台或 MCP 发布的版本。旧课堂保留其开课版本和素材。

独立封面填写在 `course.cover`，与课件图片一起提交到 `assets`。上传校验会检查版本化路径、WebP 格式、实际图片尺寸及 3:2 比例。草稿封面可在后台预览，发布后随该课程版本显示。导出和本机同步也包含这张图。示例和制作规范见[主题封面](../courses/AUTHORING.md#主题封面)。

## Grok Bot 接入

1. 打开 **Connect apps**，选择 **Add a custom connector**，类型选 **Remote HTTPS**。
2. **Server URL** 填 `https://<Teeko 环境域名>/api/mcp/courses`。
3. **HTTP Headers** 添加 `Authorization`，值为 `Bearer <该环境的教材发布令牌>`。凭据由私有配置提供。
4. 测试连接后，让 Grok 参考 [教材制作手册](../courses/AUTHORING.md)。`upload_course_package` 校验并创建私有草稿，`publish_course` 将返回的 `importId` 发布到公开目录。

[Grok Bot 官方配置说明](https://docs.x.ai/grok-bot/computer-and-apps)

## 服务初始化

Node 服务需要 PostgreSQL 和迁移 `0009_course_publishing.sql`。对全新环境运行 `node --import tsx scripts/prepare-production.ts`。管理员使用已有登录体系，MCP 使用单独的 `TEEKO_COURSE_MCP_TOKEN`，权限仅覆盖教材上传和发布。令牌用 32–128 字符的 base64url 字符串，通过环境变量注入。`APP_ORIGIN` 决定回执返回的学生课程链接。自有浏览器客户端如果发出 `Origin`，可用 `TEEKO_COURSE_MCP_ORIGINS` 配置允许的来源，用逗号分隔。

预览流程验证了首次服务和数据库初始化。后续课程通过数据库发布，目录和新课堂会读取新的发布指针。鲸鱼课 v2 位于 [验收课包](../courses/drafts/whale-snot-drones/2/course.json)，便于在不同验收环境重放同一流程。

## 本地同步线上教材

本机服务配置 `TEEKO_COURSE_SYNC_SOURCE` 和 `TEEKO_COURSE_SYNC_TOKEN` 后，`/admin/courses` 显示「同步线上教材」。填写课程 ID。版本留空时读取线上当前发布版本，也可以填写正整数版本号。同步在本机重新校验课包和图片，通过后才切换新课堂使用的版本。原有课堂继续使用开课版本。

本机也可以执行 `node --import tsx scripts/sync-course.ts whale-snot-drones`。要取指定版本，在课程 ID 后附版本号。同步只接受 loopback PostgreSQL。线上配置专用 `TEEKO_COURSE_EXPORT_TOKEN` 后，通过 HTTPS 的 `/api/course-packages/<课程 ID>` 导出已发布课包，指定版使用 `?version=2`。导出凭据只包含读取权限，保存在服务端私有配置中。
