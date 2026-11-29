import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { getAccountPool } from '../../db/postgres';
import { courseIdPattern, courseVersionPattern } from './course-package';
import { CoursePublishingError, CoursePublishingService, type CourseImportSummary, type CoursePackageUpload } from './course-publishing';
import { COURSE_REQUEST_MAX_BYTES, readCourseRequestJson } from './course-request-body';
import { readRuntimeEnv } from './runtime-env';

const tokenPattern = /^[A-Za-z0-9_-]{32,128}$/;
const headers = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Vary': 'Authorization',
};
const digest = (token: string) => createHash('sha256').update(token).digest();
const isCourseId = (id: string) => id.length <= 80 && courseIdPattern.test(id);
const isCourseVersion = (version: string) => version.length <= 30 && courseVersionPattern.test(version);

const packageResponse = z.object({
  ok: z.literal(true),
  package: z.object({
    course: z.object({ id: z.string(), version: z.string() }).passthrough(),
    authorNotes: z.string(),
    assets: z.record(z.string()),
  }).strict(),
}).strict();

function exportProblem(code: string, message: string, status: number, extra: Record<string, string> = {}) {
  return Response.json({ ok: false, error: { code, message } }, { status, headers: { ...headers, ...extra } });
}

export function createCourseExportHandler({ token, exportPublished }: {
  token?: string;
  exportPublished: (courseId: string, version?: string) => Promise<CoursePackageUpload | null>;
}) {
  const expected = token && tokenPattern.test(token) ? digest(token) : null;
  return async function exportCourse(request: Request, courseId: string) {
    if (!expected) return exportProblem('COURSE_EXPORT_UNAVAILABLE', '教材下载暂时不可用。', 503);
    const supplied = request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{32,128})$/i)?.[1];
    if (!supplied || !timingSafeEqual(expected, digest(supplied))) {
      return exportProblem('UNAUTHORIZED', '请提供教材下载凭据。', 401, { 'WWW-Authenticate': 'Bearer realm="teeko-course-download"' });
    }
    if (request.method !== 'GET') return exportProblem('METHOD', '只支持 GET 下载。', 405, { Allow: 'GET' });

    const query = new URL(request.url).searchParams;
    const versions = query.getAll('version');
    const version = versions[0];
    if (!isCourseId(courseId) || versions.length > 1 || [...query.keys()].some(name => name !== 'version') ||
        (version !== undefined && !isCourseVersion(version))) {
      return exportProblem('INVALID_COURSE_VERSION', '教材编号或版本无效。', 400);
    }

    try {
      const coursePackage = await exportPublished(courseId, version);
      if (!coursePackage) return exportProblem('NOT_FOUND', '找不到此已发布教材版本。', 404);
      const body = JSON.stringify({ ok: true, package: coursePackage });
      if (Buffer.byteLength(body) > COURSE_REQUEST_MAX_BYTES) {
        return exportProblem('BODY_TOO_LARGE', '教材包超出下载大小限制。', 413);
      }
      return new Response(body, { headers });
    } catch {
      return exportProblem('COURSE_EXPORT_UNAVAILABLE', '教材下载暂时不可用。', 503);
    }
  };
}

function courseSyncSettings() {
  const source = readRuntimeEnv('TEEKO_COURSE_SYNC_SOURCE');
  const token = readRuntimeEnv('TEEKO_COURSE_SYNC_TOKEN');
  const database = readRuntimeEnv('DATABASE_URL');
  if (!source || !database || !token || !tokenPattern.test(token)) return null;

  try {
    const origin = new URL(source);
    const db = new URL(database);
    if (origin.protocol !== 'https:' || origin.origin !== source) return null;
    if (!['postgres:', 'postgresql:'].includes(db.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(db.hostname)) return null;
    // pg accepts host overrides from the query string, ahead of the URL host.
    if ([...db.searchParams.keys()].some(name => ['host', 'hostaddr'].includes(name.toLowerCase()))) return null;
    return { origin: origin.origin, token, database };
  } catch {
    return null;
  }
}

export function courseSyncConfigured(): boolean {
  return !!courseSyncSettings();
}

type SyncInput = { courseId: string; version?: string; actor: string };
type SyncDependencies = {
  fetcher?: typeof fetch;
  install?: (coursePackage: CoursePackageUpload, actor: string) => Promise<CourseImportSummary>;
};

export async function syncCourseFromSource({ courseId, version, actor }: SyncInput, deps: SyncDependencies = {}): Promise<CourseImportSummary> {
  const settings = courseSyncSettings();
  if (!settings) throw new CoursePublishingError('COURSE_SYNC_UNAVAILABLE', 503, '教材同步仅在配置来源的本机测试服务上开放。');
  if (!isCourseId(courseId) || (version !== undefined && !isCourseVersion(version))) {
    throw new CoursePublishingError('INVALID_COURSE_VERSION', 400, '教材编号或版本无效。');
  }

  const url = new URL(`/api/course-packages/${encodeURIComponent(courseId)}`, settings.origin);
  if (version !== undefined) url.searchParams.set('version', version);
  let response: Response;
  try {
    response = await (deps.fetcher ?? fetch)(url, {
      method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20_000),
      headers: { Accept: 'application/json', Authorization: `Bearer ${settings.token}` },
    });
  } catch {
    throw new CoursePublishingError('COURSE_SYNC_SOURCE_FAILED', 502, '暂时无法连接教材来源，请稍后重试。');
  }
  if (!response.ok || response.redirected) {
    void response.body?.cancel().catch(() => {});
    if (!response.redirected && response.status === 404) {
      throw new CoursePublishingError('COURSE_SYNC_NOT_FOUND', 404, '线上找不到此已发布教材版本。');
    }
    if (!response.redirected && (response.status === 401 || response.status === 403)) {
      throw new CoursePublishingError('COURSE_SYNC_AUTH', 502, '线上教材下载授权不可用，请检查配置。');
    }
    throw new CoursePublishingError('COURSE_SYNC_SOURCE_FAILED', 502, '线上教材下载暂时不可用，请稍后重试。');
  }

  let raw: unknown;
  try {
    raw = await readCourseRequestJson(response);
  } catch {
    void response.body?.cancel().catch(() => {});
    throw new CoursePublishingError('COURSE_SYNC_INVALID_PACKAGE', 502, '线上教材格式无效或超出下载大小限制。');
  }
  const parsed = packageResponse.safeParse(raw);
  if (!parsed.success || parsed.data.package.course.id !== courseId || !isCourseVersion(parsed.data.package.course.version) ||
      (version !== undefined && parsed.data.package.course.version !== version)) {
    throw new CoursePublishingError('COURSE_SYNC_INVALID_PACKAGE', 502, '线上教材响应与请求的教材或版本不符。');
  }
  if (deps.install) return deps.install(parsed.data.package, actor);
  return new CoursePublishingService(getAccountPool(settings.database)).installSynced(parsed.data.package, actor);
}
