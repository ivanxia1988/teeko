'use client';

import {useEffect, useRef, useState, type FormEvent} from 'react';
import Link from 'next/link';
import {ArrowLeft, RefreshCw} from 'lucide-react';
import {z} from 'zod';
import type {CoursePackageUpload} from '../../lib/server/course-publishing';
import {adminLoginHref} from '../../lib/admin-return-target';
import {publishedCourseSchema} from '../product/classroom-request';
import {AdminConfirmDialog, type AdminConfirmation} from './confirm-dialog';

const path = '/api/v1/admin/courses';
const adminLogin = adminLoginHref('/admin/courses');
const mib = 1024 * 1024;
const supportedAsset = /^[a-z0-9]+(?:-[a-z0-9]+)*\.(?:svg|png|webp|jpe?g)$/;
const entrySchema = z.object({
  importId: z.string().uuid(), courseId: z.string(), version: z.string(), title: z.string(),
  state: z.enum(['draft', 'published']), isCurrent: z.boolean(), manifest: publishedCourseSchema,
  authorNotes: z.string(), createdAt: z.string(), publishedAt: z.string().nullish(),
});
const listSchema = z.object({ok: z.literal(true), courses: z.array(entrySchema)});
const changeSchema = z.object({ok: z.literal(true), course: entrySchema});
const problemSchema = z.object({error: z.object({message: z.string(), issues: z.array(z.string()).optional()})});
type Entry = z.infer<typeof entrySchema>;
type Problem = {message: string; issues?: string[]};
type ReleaseAction = 'publish' | 'activate';

class CourseRequestFailure extends Error {
  constructor(readonly status: number, readonly detail: Problem) { super(detail.message); }
}

async function courseRequest<T extends z.ZodTypeAny>(suffix: string, schema: T, options: {body?: unknown; signal?: AbortSignal} = {}): Promise<z.infer<T>> {
  let response: Response;
  try {
    response = await fetch(`${path}${suffix}`, {credentials: 'same-origin', cache: 'no-store', signal: options.signal, ...(options.body === undefined ? {} : {
      method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(options.body),
    })});
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new Error('连接未成功，请检查网络后重试。');
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const failure = problemSchema.safeParse(payload);
    throw new CourseRequestFailure(response.status, failure.success ? failure.data.error : {message: '教材管理暂时不可用。'});
  }
  const result = schema.safeParse(payload);
  if (!result.success) throw new Error('教材管理响应异常，请刷新后重试。');
  return result.data;
}

function readImage(file: File): Promise<string> {
  if (file.name.endsWith('.svg')) return file.text();
  return file.arrayBuffer().then(buffer => {
    const bytes = new Uint8Array(buffer);
    const parts: string[] = [];
    for (let offset = 0; offset < bytes.length; offset += 4096) parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 4096)));
    return btoa(parts.join(''));
  });
}

async function packageFrom(form: HTMLFormElement): Promise<CoursePackageUpload> {
  const manifest = (form.elements.namedItem('course') as HTMLInputElement).files?.[0];
  const notes = (form.elements.namedItem('notes') as HTMLInputElement).files?.[0];
  const assets = Array.from((form.elements.namedItem('assets') as HTMLInputElement).files ?? []);
  if (!manifest || !notes || !assets.length) throw new Error('请选择课程文件、来源说明和教材素材。');
  if (manifest.size > 512 * 1024 || notes.size > 128 * 1024) throw new Error('课程文件最多 512 KiB，来源说明最多 128 KiB。');
  if (assets.length > 20 || assets.some(asset => asset.size > 5 * mib) || assets.reduce((sum, asset) => sum + asset.size, 0) > 10 * mib) {
    throw new Error('最多上传 20 张素材，单张最多 5 MiB，合计最多 10 MiB。');
  }
  if (new Set(assets.map(asset => asset.name)).size !== assets.length || assets.some(asset => !supportedAsset.test(asset.name))) {
    throw new Error('教材素材文件名必须唯一，只用小写英文、数字和连字符，格式为 SVG、PNG、JPEG 或 WebP。');
  }
  let course: unknown;
  try { course = JSON.parse(await manifest.text()); } catch { throw new Error('课程文件不是有效的 JSON。'); }
  return {course, authorNotes: await notes.text(), assets: Object.fromEntries(await Promise.all(assets.map(async asset => [asset.name, await readImage(asset)])))};
}

function status(entry: Entry): string {
  if (entry.isCurrent) return '当前版本';
  return entry.state === 'published' ? '历史版本' : '草稿';
}

function timestamp(date: string): string {
  return new Date(date).toLocaleString('zh-CN', {timeZone:'Asia/Shanghai', year:'numeric', month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit'});
}

export function AdminCourses({syncEnabled = false}: {syncEnabled?: boolean}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [selection, setSelection] = useState<string | null>(null);
  const [pageIndex, setPageIndex] = useState<number | 'cover'>(0);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<Problem | null>(null);
  const [notice, setNotice] = useState('');
  const [signedOut, setSignedOut] = useState(false);
  const [confirm, setConfirm] = useState<AdminConfirmation | null>(null);
  const running = useRef(false);
  const active = useRef(false);

  function showError(failure: unknown) {
    if (failure instanceof CourseRequestFailure && (failure.status === 401 || failure.status === 403)) {
      setSignedOut(true);
      setEntries([]);
      setSelection(null);
      setConfirm(null);
      setNotice('');
    }
    setError(failure instanceof CourseRequestFailure ? failure.detail : {message: failure instanceof Error ? failure.message : '操作未完成，请稍后重试。'});
  }

  useEffect(() => {
    const controller = new AbortController();
    active.current = true;
    void courseRequest('', listSchema, {signal: controller.signal}).then(result => {
      if (controller.signal.aborted) return;
      setEntries(result.courses);
      setSelection(previous => result.courses.some(item => item.importId === previous) ? previous : result.courses[0]?.importId ?? null);
      setSignedOut(false);
    }).catch(failure => {
      if (!controller.signal.aborted) showError(failure);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => { active.current = false; controller.abort(); };
  }, [attempt]);

  function refresh() {
    setLoading(true);
    setError(null);
    setAttempt(value => value + 1);
  }

  async function mutate(operation: () => Promise<{course: Entry}>, success: (course: Entry) => string): Promise<boolean> {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setError(null);
    setNotice('');
    try {
      const {course} = await operation();
      if (!active.current) return false;
      setEntries(items => [course, ...items.filter(item => item.importId !== course.importId).map(item => course.isCurrent && item.courseId === course.courseId ? {...item, isCurrent: false} : item)]);
      setSelection(course.importId);
      setConfirm(null);
      setNotice(success(course));
      return true;
    } catch (failure) {
      if (active.current) showError(failure);
      return false;
    } finally {
      running.current = false;
      if (active.current) setBusy(false);
    }
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const saved = await mutate(async () => courseRequest('', changeSchema, {body: await packageFrom(form)}), () => '校验通过，可以预览教材。');
    if (saved) { form.reset(); setPageIndex(0); }
  }

  async function syncOnline(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = event.currentTarget.elements;
    const courseId = (fields.namedItem('courseId') as HTMLInputElement).value.trim();
    const version = (fields.namedItem('version') as HTMLInputElement).value.trim();
    setSyncing(true);
    try {
      const saved = await mutate(() => courseRequest('/sync', changeSchema, {body: {courseId, ...(version ? {version} : {})}}), course => `v${course.version} 已同步到本机。`);
      if (saved) setPageIndex(0);
    } finally { if (active.current) setSyncing(false); }
  }

  const selected = entries.find(entry => entry.importId === selection);
  const page = selected?.manifest.pages[typeof pageIndex === 'number' ? pageIndex : 0] ?? selected?.manifest.pages[0];
  const previewCover = pageIndex === 'cover' ? selected?.manifest.cover : undefined;
  const artwork = previewCover ?? page;
  function requestRelease(entry: Entry, action: ReleaseAction) {
    const announce = action === 'publish';
    setError(null);
    setConfirm({
      title: announce ? '发布教材' : '切换教材版本',
      message: `新开课堂将使用《${entry.title}》v${entry.version}。`,
      label: announce ? '确认发布' : '确认切换',
      action: () => mutate(() => courseRequest(`/${entry.importId}/${action}`, changeSchema, {body: {}}), course => `v${course.version} ${announce ? '已发布' : '已切换为当前版本'}`),
    });
  }

  return <main className="tk-product ta-app ta-courses">
    <div className="ta-workspace" inert={!!confirm} aria-hidden={!!confirm || undefined}>
      <header className="ta-header"><div><h1>教材管理</h1></div><Link className="ta-courses-back" href="/admin"><ArrowLeft size={16}/>返回后台</Link><button type="button" className="ta-icon-button" aria-label="刷新教材" onClick={refresh} disabled={loading || busy}><RefreshCw size={18}/></button></header>
      {error && !confirm && <div className="ta-error ta-banner" role="alert"><p>{error.message}</p>{error.issues?.length ? <ul>{error.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul> : null}</div>}
      {notice && <p className="ta-notice ta-banner" role="status">{notice}</p>}
      <section className="ta-section ta-courses-body">
        {signedOut ? <Link href={adminLogin}>重新登录后台</Link> : <>
          {syncEnabled && <form className="ta-card ta-course-sync" onSubmit={event => { void syncOnline(event); }}>
            <h2>同步线上教材</h2>
            <fieldset disabled={busy || loading}>
              <label>课程 ID<input name="courseId" placeholder="whale-snot-drones" maxLength={80} required /></label>
              <label>版本（可选）<input name="version" inputMode="numeric" pattern="[1-9][0-9]*" maxLength={30} placeholder="留空同步最新版" /></label>
              <button type="submit" className="ta-primary">{syncing ? '正在同步…' : '同步教材'}</button>
            </fieldset>
          </form>}
          <form className="ta-card ta-course-upload" onSubmit={event => { void upload(event); }}>
            <h2>上传教材</h2>
            <fieldset disabled={busy || loading}>
              <label>课程文件<input name="course" type="file" accept=".json,application/json" required /></label>
              <label>来源说明<input name="notes" type="file" accept=".md,.markdown,text/markdown,text/plain" required /></label>
              <label>教材素材<input name="assets" type="file" accept=".svg,.png,.jpg,.jpeg,.webp" multiple required /></label>
              <button type="submit" className="ta-primary">{busy && !syncing && !confirm ? '正在校验…' : '校验并预览'}</button>
            </fieldset>
          </form>
          <div className="ta-course-versions">
            <section className="ta-card ta-course-list" aria-label="教材版本">
              <h2>教材版本</h2>
              {loading && <p role="status">正在读取教材…</p>}
              {!loading && !entries.length && !error && <p>还没有上传的教材。</p>}
              <div className="ta-record-list">
                {entries.map(entry => <button type="button" key={entry.importId} className="ta-course-record" aria-current={entry.importId === selection ? 'true' : undefined} disabled={busy} onClick={() => {setSelection(entry.importId); setPageIndex(0); setError(null);}}>
                  <strong>{entry.title}</strong><small>v{entry.version} · {status(entry)}</small>
                </button>)}
              </div>
            </section>
            {selected && page && artwork && <section className="ta-card ta-course-preview" aria-label="教材预览">
              <header><div><h2>{selected.title}</h2><p>{`v${selected.version} · ${status(selected)} · ${timestamp(selected.publishedAt ?? selected.createdAt)}`}</p></div>
                {selected.state === 'draft' && <button type="button" className="ta-primary" disabled={busy} onClick={() => requestRelease(selected, 'publish')}>发布教材</button>}
                {selected.state === 'published' && !selected.isCurrent && <button type="button" disabled={busy} onClick={() => requestRelease(selected, 'activate')}>切换到此版本</button>}
              </header>
              <div className="ta-segments" role="group" aria-label="预览图片">
                {selected.manifest.cover && <button type="button" aria-pressed={!!previewCover} onClick={() => setPageIndex('cover')}>封面</button>}
                {selected.manifest.pages.map((item, index) => <button type="button" key={item.id} aria-pressed={!previewCover && page.id === item.id} onClick={() => setPageIndex(index)}>第 {index + 1} 页</button>)}
              </div>
              {/* The authenticated endpoint serves validated images; an optimizer would drop the admin cookie. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="ta-course-artwork" src={`${path}/${selected.importId}/assets/${encodeURIComponent(artwork.image.slice(artwork.image.lastIndexOf('/') + 1))}`} alt={previewCover ? '课程封面' : `课件第 ${selected.manifest.pages.indexOf(page) + 1} 页`} width={artwork.width} height={artwork.height} />
              {!previewCover && <section className="ta-course-steps" aria-label="教学环节">
                {selected.manifest.steps.filter(step => step.pageId === page.id).map(step => <details key={step.id}>
                  <summary>{step.chinese}</summary><div><p lang="en">{step.english}</p>{step.reading && <p lang="en">{step.reading.teacherNotes}</p>}</div>
                </details>)}
              </section>}
              <details className="ta-course-notes"><summary>来源和素材说明</summary><pre>{selected.authorNotes}</pre></details>
            </section>}
          </div>
        </>}
      </section>
    </div>
    {confirm && <AdminConfirmDialog value={confirm} busy={busy} error={error?.message ?? ''} onClose={() => {setConfirm(null); setError(null);}} />}
  </main>;
}
