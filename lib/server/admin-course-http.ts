import { z } from 'zod';
import { accountResponse } from './account-http';
import { AccountError } from './account-service';
import { hasAdminHost } from './admin-origin';
import { courseAssetPattern, courseIdPattern, courseVersionPattern } from './course-package';
import { CoursePublishingError, type CourseImportSummary, type CoursePublishingService } from './course-publishing';
import { CourseRequestError, readCourseRequestJson } from './course-request-body';

const endpoint = '/api/v1/admin/courses';
const uuid = z.string().uuid();
const syncBody = z.object({
  courseId: z.string().max(80).regex(courseIdPattern),
  version: z.string().max(30).regex(courseVersionPattern).optional(),
}).strict();
type CourseService = Pick<CoursePublishingService, 'list' | 'stage' | 'publish' | 'activate' | 'getDraftAsset'>;

export function isAdminCourseApi(path: string): boolean {
  return path === endpoint || path.startsWith(`${endpoint}/`);
}

export function createAdminCourseHandler({origin, authenticate, limit, service, sync}: {
  origin: string;
  authenticate: (request: Request) => Promise<{id: string} | null>;
  limit: (id: string, isWrite: boolean) => Promise<void>;
  service: CourseService;
  sync?: (input: {courseId: string; version?: string; actor: string}) => Promise<CourseImportSummary>;
}) {
  const problem = (code: string, message: string, status: number, issues?: string[]) =>
    accountResponse({ok: false, error: {code, message, ...(issues?.length ? {issues} : {})}}, status);

  return async (request: Request): Promise<Response> => {
    try {
      const pathname = new URL(request.url).pathname;
      if (!hasAdminHost(request, origin)) return problem('ORIGIN', '管理后台地址不正确。', 403);
      const user = await authenticate(request);
      if (!user) return problem('UNAUTHORIZED', '请先登录后台。', 401);

      const isWrite = request.method === 'POST';
      if (isWrite && (request.headers.get('origin') !== origin || request.headers.get('sec-fetch-site') === 'cross-site')) {
        return problem('ORIGIN', '请求来源无效，请刷新后重试。', 403);
      }
      if (request.method !== 'GET' && !isWrite) return problem('METHOD', '不支持此请求方式。', 405);
      await limit(user.id, isWrite);

      const actor = `admin:${user.id}`;
      if (isWrite && sync && pathname === `${endpoint}/sync`) {
        const body = syncBody.safeParse(await readCourseRequestJson(request, 2048));
        if (!body.success) return problem('INVALID_INPUT', '请填写有效的课程 ID 和版本。', 400);
        return accountResponse({ok: true, course: await sync({...body.data, actor})});
      }
      if (pathname === endpoint) {
        if (isWrite) return accountResponse({ok: true, course: await service.stage(await readCourseRequestJson(request), actor)}, 201);
        return accountResponse({ok: true, courses: await service.list()});
      }
      const target = pathname.startsWith(`${endpoint}/`) ? pathname.slice(endpoint.length + 1).split('/') : [];
      const [importId, action, name] = target;
      if (uuid.safeParse(importId).success) {
        if (isWrite && target.length === 2 && action === 'publish') return accountResponse({ok: true, course: await service.publish(importId, actor)});
        if (isWrite && target.length === 2 && action === 'activate') return accountResponse({ok: true, course: await service.activate(importId, actor)});
        if (!isWrite && target.length === 3 && action === 'assets' && courseAssetPattern.test(name)) {
          const asset = await service.getDraftAsset(importId, name);
          if (asset) return new Response(asset.bytes, {headers: {
            'Content-Type': asset.contentType,
            'Cache-Control': 'private, no-store, max-age=0',
            'Content-Security-Policy': "sandbox; default-src 'none'",
            'Cross-Origin-Resource-Policy': 'same-origin',
            'X-Content-Type-Options': 'nosniff',
            'Vary': 'Cookie',
          }});
        }
      }
      return problem('NOT_FOUND', '此教材版本或素材不存在。', 404);
    } catch (error) {
      if (error instanceof CoursePublishingError) return problem(error.code, error.message, error.status, error.issues);
      if (error instanceof CourseRequestError || error instanceof AccountError) return problem(error.code, error.message, error.status);
      return problem('UNAVAILABLE', '教材管理暂时不可用，请稍后重试。', 503);
    }
  };
}
