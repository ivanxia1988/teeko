# 本地教材同步实施计划

用户已确认在 8091 同步 Railway 已发布教材。课程、图片和教案按版本整体导入本机，开课版本仍由本地课堂绑定。同步只访问发布环境的课包接口。本地管理员身份、课堂数据和语音继续使用现有本机配置。涉及独立后台权限和验收 TK-R-030/031、TK-AC-042/043。

| 工作 | 文件归属 | 验证 |
| --- | --- | --- |
| 课包存储 | `course-publishing.ts`、`topic-content.ts` | 导出只读，导入校验和版本切换原子，已有课程内容不可覆盖 |
| HTTPS 传输 | `course-sync.ts`、`app/api/course-packages/` | 专用读取凭据，限制读取目标，支持最新版和指定版 |
| 本地后台和命令 | `admin-course-http.ts`、`admin-runtime.ts`、`app/admin/courses/`、`components/admin/courses.tsx`、`scripts/sync-course.ts` | 仅启用同步的本机管理员可以切换，重复同步结果一致 |
| 8091 复测 | 本机 Node 入口、Railway 验收站、隔离合成输入 | 同步 v2 和指定 v1 后切回 v2，真实 GPT Live 讲解并确认页面标注回执写入本地日志 |

各部分先运行定向回归，再运行 `npm run build:node`、`npm test` 和 `git diff --check`。正式站发布由独立发布流程管理。本次只更新现有 Railway 教材验收环境与 8091。
