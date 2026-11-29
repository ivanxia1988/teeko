import { getAccountPool } from '../../../../db/postgres';
import { CoursePublishingService } from '../../../../lib/server/course-publishing';
import { createCourseExportHandler } from '../../../../lib/server/course-sync';
import { readRuntimeEnv } from '../../../../lib/server/runtime-env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = await params;
  return createCourseExportHandler({
    token: readRuntimeEnv('TEEKO_COURSE_EXPORT_TOKEN'),
    exportPublished: (id, version) => new CoursePublishingService(getAccountPool(readRuntimeEnv('DATABASE_URL'))).exportPublished(id, version),
  })(request, courseId);
}
