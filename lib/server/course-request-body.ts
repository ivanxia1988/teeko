export const COURSE_REQUEST_MAX_BYTES = 16 * 1024 * 1024;

export class CourseRequestError extends Error {
  constructor(public code: string, public status: number, message: string) { super(message); }
}

function bodyTooLarge() {
  return new CourseRequestError('BODY_TOO_LARGE', 413, '课程包请求超出大小限制。');
}

export async function readCourseRequestJson(request: Pick<Request, 'headers' | 'body'>, maxBytes = COURSE_REQUEST_MAX_BYTES): Promise<unknown> {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new CourseRequestError('CONTENT_TYPE', 415, '请使用 JSON 请求。');
  }
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (!Number.isSafeInteger(declared) || declared < 0 || declared > maxBytes) throw bodyTooLarge();
  const reader = request.body?.getReader();
  if (!reader) throw new CourseRequestError('INVALID_JSON', 400, '请提供有效的 JSON。');

  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        void reader.cancel().catch(() => {});
        throw bodyTooLarge();
      }
      chunks.push(value);
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size));
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof CourseRequestError) throw error;
    throw new CourseRequestError('INVALID_JSON', 400, '请提供有效的 JSON。');
  } finally {
    reader.releaseLock();
  }
}
