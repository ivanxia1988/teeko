import { getAccountPool } from '../db/postgres';
import { CoursePublishingError } from '../lib/server/course-publishing';
import { courseSyncConfigured, syncCourseFromSource } from '../lib/server/course-sync';

const [courseId, version, ...rest] = process.argv.slice(2);
let opened = false;
try {
  if (!courseId || rest.length) throw new Error('用法：node --import tsx scripts/sync-course.ts <课程 ID> [版本]');
  if (!courseSyncConfigured()) throw new Error('请配置线上教材来源、只读凭据和本机数据库。');
  opened = true;
  const synced = await syncCourseFromSource({courseId, version, actor:'local:course-sync'});
  console.log(`已同步 ${synced.courseId} v${synced.version}，当前版本：${synced.isCurrent ? '是' : '否'}`);
} catch (error) {
  console.error(error instanceof CoursePublishingError || !opened && error instanceof Error ? error.message : '教材同步未完成。');
  if (error instanceof CoursePublishingError) for (const issue of error.issues ?? []) console.error(issue);
  process.exitCode = 1;
} finally {
  if (opened) await getAccountPool().end();
}
