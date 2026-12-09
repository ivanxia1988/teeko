import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { CoursePublishingError, type CourseImportSummary, type CoursePublishingService } from './course-publishing';
import { CourseRequestError, readCourseRequestJson } from './course-request-body';

const protocolVersions = ['2025-11-25', '2025-06-18', '2025-03-26'];
const actor = 'mcp:grok';
const safeToken = /^[A-Za-z0-9_-]{32,128}$/;
const responseHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

const tools = [
  {
    name: 'upload_course_package',
    description: 'Validate a Teeko course package and stage it privately. On success, use the returned importId with publish_course to release it.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['course', 'authorNotes', 'assets'],
      properties: {
        course: { type: 'object', description: 'The parsed course.json. An optional cover object with image, width and height specifies a 3:2 WebP (recommended 1536×1024). Page and cover image paths use /course-assets/<course-id>/<version>/<file-name>.' },
        authorNotes: { type: 'string', description: 'The contents of AUTHOR-NOTES.md, including editorial sources and asset provenance.' },
        assets: { type: 'object', description: 'Map each referenced file name to its content, including the optional cover. Use raw UTF-8 SVG text, or base64 for PNG, JPEG and WebP.', additionalProperties: { type: 'string' } },
      },
    },
  },
  {
    name: 'publish_course',
    description: 'Publish a previously validated import to the Teeko course list. Returns the course version and link when current.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['importId'],
      properties: { importId: { type: 'string', format: 'uuid', description: 'The import ID returned by upload_course_package.' } },
    },
  },
];

const envelope = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number().int()]).optional(),
  method: z.string().min(1),
  params: z.record(z.unknown()).optional(),
});
const uploadInput = z.object({ course: z.record(z.unknown()), authorNotes: z.string(), assets: z.record(z.string()) }).strict();
const publishInput = z.object({ importId: z.string().uuid() }).strict();
type RequestId = string | number | null;
type Dependencies = {
  token?: string;
  publicOrigin: string;
  allowedOrigins?: readonly string[];
  service: Pick<CoursePublishingService, 'stage' | 'publish'>;
};

function rpcResponse(id: RequestId, result: unknown) {
  return Response.json({ jsonrpc: '2.0', id, result }, { headers: responseHeaders });
}

function rpcError(id: RequestId, code: number, message: string, status = 200, headers?: Record<string, string>) {
  return Response.json({ jsonrpc: '2.0', id, error: { code, message } }, { status, headers: { ...responseHeaders, ...headers } });
}

function toolResult(id: RequestId, value: Record<string, unknown>, isError = false) {
  return rpcResponse(id, { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value, isError });
}

function summarize(result: CourseImportSummary, origin: string) {
  const { importId, courseId, version, title, state, isCurrent } = result;
  const url = state === 'published' && isCurrent ? new URL(`/topics/${encodeURIComponent(courseId)}`, origin).href : undefined;
  return { ok: true, importId, courseId, version, title, state, isCurrent, ...(url ? { url } : {}) };
}

export function createCourseMcpHandler({ token, publicOrigin, allowedOrigins = [], service }: Dependencies) {
  const configured = token && safeToken.test(token) ? createHash('sha256').update(token).digest() : null;
  const origins = new Set([publicOrigin, ...allowedOrigins]);
  return async (request: Request): Promise<Response> => {
    if (!configured) return rpcError(null, -32603, '课程发布连接暂时不可用。', 503);
    const origin = request.headers.get('origin');
    if (origin !== null && !origins.has(origin)) return rpcError(null, -32600, '请求来源无效。', 403);
    const authorization = request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{32,128})$/i)?.[1];
    if (!authorization || !timingSafeEqual(configured, createHash('sha256').update(authorization).digest())) {
      return rpcError(null, -32600, '请提供课程发布凭据。', 401, { 'WWW-Authenticate': 'Bearer realm="teeko-courses"' });
    }
    if (request.method !== 'POST') {
      // This endpoint uses JSON responses, so it has no standalone SSE stream or session teardown.
      return rpcError(null, -32600, '请使用 POST 请求。', 405, { Allow: 'POST' });
    }
    const version = request.headers.get('mcp-protocol-version');
    if (version !== null && !protocolVersions.includes(version)) return rpcError(null, -32600, '不支持此 MCP 协议版本。', 400);

    let parsed;
    try {
      parsed = envelope.safeParse(await readCourseRequestJson(request));
    } catch (error) {
      if (error instanceof CourseRequestError) {
        return rpcError(null, error.code === 'INVALID_JSON' ? -32700 : -32600, error.message, error.status);
      }
      return rpcError(null, -32603, '课程发布连接暂时不可用。', 503);
    }
    if (!parsed.success) return rpcError(null, -32600, '无效的 JSON-RPC 请求。', 400);
    const { id, method, params } = parsed.data;
    if (id === undefined) {
      return method.startsWith('notifications/')
        ? new Response(null, { status: 202, headers: responseHeaders })
        : rpcError(null, -32600, '请求缺少 ID。', 400);
    }

    switch (method) {
      case 'initialize': {
        const requested = params?.protocolVersion;
        if (typeof requested !== 'string') return rpcError(id, -32602, '请求缺少协议版本。');
        return rpcResponse(id, {
          protocolVersion: protocolVersions.includes(requested) ? requested : protocolVersions[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'teeko-courses', version: '1.0.0' },
        });
      }
      case 'ping': return rpcResponse(id, {});
      case 'tools/list': return rpcResponse(id, { tools });
      case 'tools/call': break;
      default: return rpcError(id, -32601, '不支持此 MCP 方法。');
    }

    try {
      if (params?.name === 'upload_course_package') {
        const input = uploadInput.safeParse(params.arguments);
        if (!input.success) return rpcError(id, -32602, '上传需要 course、authorNotes 和 assets。');
        return toolResult(id, summarize(await service.stage(input.data, actor), publicOrigin));
      }
      if (params?.name === 'publish_course') {
        const input = publishInput.safeParse(params.arguments);
        if (!input.success) return rpcError(id, -32602, '请使用校验成功后返回的 importId。');
        return toolResult(id, summarize(await service.publish(input.data.importId, actor), publicOrigin));
      }
      return rpcError(id, -32602, '无效的课程发布工具。');
    } catch (error) {
      if (error instanceof CoursePublishingError) {
        const issues = error.issues?.slice(0, 20).map(issue => issue.slice(0, 300));
        return toolResult(id, { ok: false, code: error.code, message: error.message, ...(issues?.length ? { issues } : {}) }, true);
      }
      return toolResult(id, { ok: false, code: 'UNAVAILABLE', message: '课程发布服务暂时不可用，请重试。' }, true);
    }
  };
}
