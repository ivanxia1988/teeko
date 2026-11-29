import { getAccountPool } from '../../../../db/postgres';
import { accountOrigin } from '../../../../lib/server/account-runtime';
import { createCourseMcpHandler } from '../../../../lib/server/course-mcp';
import { CoursePublishingService } from '../../../../lib/server/course-publishing';
import { readRuntimeEnv } from '../../../../lib/server/runtime-env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const publishing = () => new CoursePublishingService(getAccountPool(readRuntimeEnv('DATABASE_URL')));

async function handle(request: Request): Promise<Response> {
  try {
    const allowedOrigins = readRuntimeEnv('TEEKO_COURSE_MCP_ORIGINS')?.split(',').map(origin => origin.trim()).filter(Boolean);
    return await createCourseMcpHandler({
      token: readRuntimeEnv('TEEKO_COURSE_MCP_TOKEN'),
      publicOrigin: accountOrigin(),
      allowedOrigins,
      service: {
        stage: (input, actor) => publishing().stage(input, actor),
        publish: (id, actor) => publishing().publish(id, actor),
      },
    })(request);
  } catch {
    return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: '课程发布连接暂时不可用。' } }, {
      status: 503, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    });
  }
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
