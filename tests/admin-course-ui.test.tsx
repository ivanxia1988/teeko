import React from 'react';
import assert from 'node:assert/strict';
import test, {after, afterEach} from 'node:test';
import {File} from 'node:buffer';
import {JSDOM} from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', {url: 'https://admin.example.test/admin/courses'});
for (const key of ['window', 'self', 'document', 'HTMLElement', 'HTMLInputElement', 'Node', 'Event', 'MouseEvent', 'MutationObserver', 'getComputedStyle', 'navigator']) {
  Object.defineProperty(globalThis, key, {value: (dom.window as unknown as Record<string, unknown>)[key], configurable: true});
}
const {cleanup, fireEvent, render, screen, waitFor} = await import('@testing-library/react');
const {AdminCourses} = await import('../components/admin/courses');
const originalFetch = globalThis.fetch;
afterEach(() => { cleanup(); globalThis.fetch = originalFetch; });
after(() => dom.window.close());

const importId = '524aa4a1-701d-4d82-b188-f25972ddda09';
const manifest = {id: 'whale-snot-drones', version: '2', title: '无人机收集鲸鱼鼻涕', subtitle: 'Drones and Whale Snot', description: '找出无人机的任务。', words: ['spray'], objectives: ['理解采样'], durationMinutes: 5,
  pages: [{id: 'one', image: '/course-assets/whale-snot-drones/2/page-one.svg', width: 900, height: 620, objects: []}, {id: 'two', image: '/course-assets/whale-snot-drones/2/page-two.svg', width: 900, height: 620, objects: []}],
  steps: [{id: 'one', kind: 'listen', pageId: 'one', targetId: null, english: 'Why fly a drone into the spray?', chinese: '先猜一猜', hint: 'A sample', expected: null}, {id: 'two', kind: 'listen', pageId: 'two', targetId: null, english: 'They collected a sample.', chinese: '揭晓答案', hint: 'A sample', expected: null}],
};
const draft = {importId, courseId: manifest.id, version: '2', title: manifest.title, state: 'draft', isCurrent: false, authorNotes: '来源核对记录', createdAt: '2026-11-28T00:00:00.000Z', manifest};
const upload = {course: manifest, authorNotes: draft.authorNotes, assets: {'page-one.svg': '<svg>one</svg>', 'page-two.svg': '<svg>two</svg>'}};

function attachFiles() {
  fireEvent.change(screen.getByLabelText('课程文件'), {target: {files: [new File([JSON.stringify(manifest)], 'course.json')]}});
  fireEvent.change(screen.getByLabelText('来源说明'), {target: {files: [new File([upload.authorNotes], 'AUTHOR-NOTES.md')]}});
  fireEvent.change(screen.getByLabelText('教材素材'), {target: {files: Object.entries(upload.assets).map(([name, data]) => new File([data], name))}});
}

function submitFiles() {
  fireEvent.submit(screen.getByRole('button', {name: '校验并预览'}).closest('form')!);
}

test('admin upload remains a draft until explicit confirmation, then shows its published version', async () => {
  const requests: [string, unknown][] = [];
  let courses: unknown[] = [];
  globalThis.fetch = async (input, init) => {
    const path = String(input), body = init?.body && JSON.parse(String(init.body));
    requests.push([path, body]);
    if (init?.method !== 'POST') return Response.json({ok: true, courses});
    if (path.endsWith('/publish')) {
      const course = {...draft, state: 'published', isCurrent: true, publishedAt: '2026-11-29T00:00:00.000Z'};
      courses = [course];
      return Response.json({ok: true, course});
    }
    courses = [draft];
    return Response.json({ok: true, course: draft}, {status: 201});
  };

  render(<AdminCourses />);
  await waitFor(() => assert(screen.getByText('还没有上传的教材。')));
  attachFiles();
  submitFiles();
  await waitFor(() => assert(screen.getByRole('heading', {name: draft.title})));
  assert.deepEqual(requests[1], ['/api/v1/admin/courses', upload]);
  assert(!requests.some(([path]) => path.endsWith('/publish')));
  assert.equal(screen.getByRole('img', {name: '课件第 1 页'}).getAttribute('src'), `/api/v1/admin/courses/${importId}/assets/page-one.svg`);
  fireEvent.click(screen.getByRole('button', {name: '第 2 页'}));
  assert.equal(screen.getByRole('img', {name: '课件第 2 页'}).getAttribute('src'), `/api/v1/admin/courses/${importId}/assets/page-two.svg`);
  assert(screen.getByText('They collected a sample.'));

  fireEvent.click(screen.getByRole('button', {name: '发布教材'}));
  assert.equal(document.activeElement, screen.getByRole('button', {name: '取消'}));
  fireEvent.keyDown(screen.getByRole('dialog'), {key: 'Escape'});
  assert(!screen.queryByRole('dialog'));
  fireEvent.click(screen.getByRole('button', {name: '发布教材'}));
  fireEvent.click(screen.getByRole('button', {name: '确认发布'}));
  await waitFor(() => assert(screen.getByText(/v2 已发布/)));
  assert(requests.some(([path]) => path === `/api/v1/admin/courses/${importId}/publish`));
  assert(!screen.queryByRole('button', {name: '发布教材'}));
});

test('admin previews an uploaded cover through the authenticated asset route', async () => {
  const cover = {image: '/course-assets/whale-snot-drones/2/cover.webp', width: 1536, height: 1024};
  globalThis.fetch = async () => Response.json({ok: true, courses: [{...draft, manifest: {...manifest, cover}}]});
  render(<AdminCourses />);
  const coverControl = await screen.findByRole('button', {name: '封面'});
  fireEvent.click(coverControl);
  const artwork = screen.getByRole('img', {name: '课程封面'});
  assert.equal(artwork.getAttribute('src'), `/api/v1/admin/courses/${importId}/assets/cover.webp`);
  assert.equal(artwork.getAttribute('width'), '1536');
  assert.equal(coverControl.getAttribute('aria-pressed'), 'true');
  assert(!screen.queryByRole('region', {name: '教学环节'}));
  fireEvent.click(screen.getByRole('button', {name: '第 1 页'}));
  assert(screen.getByRole('img', {name: '课件第 1 页'}));
});

test('admin shows validation details and can resubmit the same selected files', async () => {
  let uploads = 0;
  globalThis.fetch = async (_input, init) => {
    if (init?.method !== 'POST') return Response.json({ok: true, courses: []});
    uploads++;
    return uploads === 1 ? Response.json({ok: false, error: {code: 'INVALID_PACKAGE', message: '课件校验失败。', issues: ['steps.0.pageId: page does not exist']}}, {status: 422})
      : Response.json({ok: true, course: draft}, {status: 201});
  };
  render(<AdminCourses />);
  await waitFor(() => assert(screen.getByText('还没有上传的教材。')));
  attachFiles();
  submitFiles();
  await waitFor(() => assert(screen.getByRole('alert').textContent?.includes('steps.0.pageId')));
  submitFiles();
  await waitFor(() => assert(screen.getByRole('heading', {name: draft.title})));
  assert.equal(uploads, 2);
});

test('admin can switch to a prior published course and keeps the newer edition in history', async () => {
  const older = {...draft, state: 'published'};
  const newer = {...older, importId: '63b5e583-4344-4834-ac33-140126dbfb23', version: '3', isCurrent: true, manifest: {...manifest, version: '3'}};
  const writes: string[] = [];
  globalThis.fetch = async (input, init) => {
    if (init?.method !== 'POST') return Response.json({ok: true, courses: [newer, older]});
    writes.push(String(input));
    return Response.json({ok: true, course: {...older, isCurrent: true}});
  };
  render(<AdminCourses />);
  await waitFor(() => assert(screen.getByRole('button', {name: /v3 · 当前版本/})));
  fireEvent.click(screen.getByRole('button', {name: /v2 · 历史版本/}));
  fireEvent.click(screen.getByRole('button', {name: '切换到此版本'}));
  fireEvent.click(screen.getByRole('button', {name: '确认切换'}));
  await waitFor(() => assert(screen.getByRole('button', {name: /v2 · 当前版本/})));
  assert(screen.getByRole('button', {name: /v3 · 历史版本/}));
  assert.deepEqual(writes, [`/api/v1/admin/courses/${importId}/activate`]);
});

test('a local administrator can synchronize latest or a named version from the same form', async () => {
  const requests: [string, unknown][] = [];
  globalThis.fetch = async (input, init) => {
    if (init?.method !== 'POST') return Response.json({ok:true,courses:[]});
    const body = JSON.parse(String(init.body));
    requests.push([String(input),body]);
    const version = body.version ?? '2';
    return Response.json({ok:true,course:{...draft,version,manifest:{...draft.manifest,version},state:'published',isCurrent:true}});
  };
  render(<AdminCourses syncEnabled />);
  await waitFor(() => assert(screen.getByText('还没有上传的教材。')));
  fireEvent.change(screen.getByLabelText('课程 ID'), {target:{value:'whale-snot-drones'}});
  const form = screen.getByRole('button',{name:'同步教材'}).closest('form')!;
  fireEvent.submit(form);
  await waitFor(() => assert(screen.getByText('v2 已同步到本机。')));
  fireEvent.change(screen.getByLabelText('版本（可选）'), {target:{value:'1'}});
  fireEvent.submit(form);
  await waitFor(() => assert(screen.getByText('v1 已同步到本机。')));
  assert.deepEqual(requests, [
    ['/api/v1/admin/courses/sync', {courseId:'whale-snot-drones'}],
    ['/api/v1/admin/courses/sync', {courseId:'whale-snot-drones',version:'1'}],
  ]);
});
