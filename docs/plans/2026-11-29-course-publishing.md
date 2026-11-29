# 教材发布实施计划

已确认的流程为 Grok 上传并校验教材包，随后通过 MCP 发布。网页后台复用同一服务。主题目录和新课堂读取当前发布版本，已有课堂继续引用开课时的版本。关联 TK-R-030/031、TK-AC-042/043 的独立后台权限与验收。

| 工作 | 文件归属与依赖 | 验证 |
| --- | --- | --- |
| 存储与校验 | `lib/server/course-package.ts`、`lib/server/course-publishing.ts`、新增 PostgreSQL 迁移 | 扩展现有课包校验，隔离库核验草稿可见性、幂等发布、版本切换和旧素材 |
| Grok MCP | `app/api/mcp/courses/route.ts`、`lib/server/course-mcp.ts`、有界请求解析 | 匿名拒绝，`initialize`、`tools/list`、上传和发布使用标准协议 |
| 教材后台 | `app/admin/courses/`、管理员 HTTP 路由、`components/admin/` 教材面板 | 管理员登录、草稿图片、发布与版本回退 |
| 学生端加载 | `lib/server/topic-content.ts`、课堂服务和运行时、主题详情与素材入口 | 同一个运行进程两次读取目录，发布前后得到不同版本，已有课堂继续取旧版本 |

先补目标行为的回归并观察失败，再实现对应入口。在隔离 PostgreSQL 上启动 Node 服务，通过 MCP 上传并发布 `courses/drafts/whale-snot-drones/2/`。检查目录、图片、网页后台记录以及新旧课堂版本。最后运行 `npm run build:node`、`npm test` 和 `git diff --check`。
