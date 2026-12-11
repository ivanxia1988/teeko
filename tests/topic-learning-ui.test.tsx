import React from 'react';
import { version } from '../package.json';
import test, { after, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { TOPIC_CATALOG, encodeTopicHistoryCursor } from '../lib/topic-learning';
import { TOPIC_ROBOT_COURSE } from '../lib/server/topic-courses';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/topics' });
for (const key of ['window', 'self', 'document', 'HTMLElement', 'HTMLInputElement', 'Node', 'Event', 'MouseEvent', 'MutationObserver', 'getComputedStyle', 'navigator']) Object.defineProperty(globalThis, key, { value: (dom.window as unknown as Record<string, unknown>)[key], configurable: true });
const { render, screen, fireEvent, cleanup, waitFor, act } = await import('@testing-library/react');
const { TopicCatalog } = await import('../components/topics/topic-catalog');
const { TopicDetail } = await import('../components/topics/topic-detail');
const { TopicProfile } = await import('../components/topics/topic-profile');
const { discardTopicVoiceStart, takeTopicVoiceStart, closeTopicVoiceStart, offerTopicVoiceStart, hasTopicVoiceStart, discardTopicVoiceStartOutside } = await import('../lib/topic-voice-start');

const id = '10000000-0000-4000-8000-000000000001';
const user = { id: 'learner', email: 'learner@example.com', profileComplete: true };
const profile = { name: 'Mia', ageRange: '10–11', level: 'sentences' };
const preferences = { provider: 'qwen', language: 'bilingual', style: 'gentle', voice: 'female', soundEffects: true };
const options = { providers: [{ id: 'qwen', name: '通义', configured: true }, { id: 'openai', name: 'GPT Live', configured: false }], preferences };
const snapshot = { id, course: TOPIC_ROBOT_COURSE, profile, preferences, status: 'preflight', revision: 0, connectionEpoch: 0, stepIndex: 0, elapsedSeconds: 0, remainingSeconds: 1200, maxSeconds: 1200, outcomes: [], teacherObjectIds: [], feedback: null, endReason: null, startedAt: '2026-11-21T00:00:00Z', endedAt: null, reportStatus: 'unavailable' };
type Call = { path: string; method: string; body?: Record<string, unknown> };
let calls: Call[];
let handler: (call: Call) => Response | Promise<Response>;
const ok = (value: Record<string, unknown>) => Response.json({ ok: true, ...value });
const emptyHistory = { records: [], nextCursor: null, activeClassroom: null };
const historyRecord = { id, courseId: 'topic-robot', courseTitle: '会飞又会游的机器人', startedAt: '2026-11-21T00:00:00Z', endedAt: '2026-11-21T00:04:15Z', elapsedSeconds: 255, endReason: 'manual', adviceStatus: 'ready', noteCount: 1 };
beforeEach(() => {
  calls = [];
  Object.defineProperty(globalThis, 'AudioContext', { configurable: true, value: class { async resume() {} async close() {} } });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [] }) } });
  handler = ({ path }) => {
    if (path.endsWith('/auth/state')) return ok({ user: null, flow: null });
    if (path.endsWith('/topics')) return ok({ topics: TOPIC_CATALOG });
    if (path.endsWith('/profile')) return ok({ profile });
    if (path.includes('/topics/history')) return ok(emptyHistory);
    if (path.endsWith('/classroom-options')) return ok(options);
    if (path.endsWith('/preferences')) return ok({ preferences });
    if (path.endsWith('/classrooms')) return ok({ classroom: snapshot });
    throw new Error(`Unexpected test request ${path}`);
  };
  globalThis.fetch = async (input, init) => {
    const call = { path: String(input), method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : undefined };
    calls.push(call); return handler(call);
  };
});
afterEach(() => { cleanup(); discardTopicVoiceStart(id); });
after(() => dom.window.close());

test('public catalog reads published topics, filters them, and never creates a classroom or opens devices', async () => {
  let mediaCalls = 0;
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => { mediaCalls++; throw new Error('must not open'); } } });
  render(<TopicCatalog/>);
  assert(screen.getByRole('link',{name:'Teeko 主题首页'}));
  assert.equal(screen.queryByText(new RegExp('v'+version.replaceAll('.', '\\.'))),null);
  await waitFor(() => assert(screen.getByRole('heading', { name: '水陆机器人' })));
  const robot = screen.getByRole('link', { name: '水陆机器人' });
  assert.equal(robot.getAttribute('href'), '/topics/topic-robot');
  assert.equal(robot.querySelector('img')?.getAttribute('src'), '/topic-assets/museum/robot.webp');
  assert(!screen.queryByText('看看教材'));
  assert(screen.getByRole('heading', { name: '一起准备一次野餐' }));
  assert(!screen.queryByText('选一个感兴趣的主题，和 Teeko 一起读、一起聊。'));
  assert(!screen.queryByText('每个主题都可以独立开始，聊到哪里，由你和 Teeko 一起决定。'));
  assert(!screen.queryByText('企鹅为什么不怕冷？'));
  assert(!screen.queryByRole('searchbox'), 'search is absent from the public catalog');
  assert(!screen.queryByRole('combobox'), 'difficulty filtering is absent from the public catalog');
  const life = screen.getByRole('button', { name: '生活' });
  fireEvent.click(life);
  assert.equal(life.getAttribute('aria-pressed'), 'true');
  assert(!screen.queryByRole('heading', { name: '水陆机器人' }));
  assert(screen.getByRole('heading', { name: '一起准备一次野餐' }));
  fireEvent.click(screen.getByRole('button', { name: '全部' }));
  assert(screen.getByRole('heading', { name: '水陆机器人' }));
  assert(screen.getByRole('heading', { name: '一起准备一次野餐' }));
  assert(calls.every(call => call.method === 'GET')); assert.equal(mediaCalls, 0);
});

test('preview is public and beginning conversation preserves the chosen topic through login', async () => {
  const paths: string[] = [];
  render(<TopicDetail topicId="topic-robot" navigate={path => paths.push(path)}/>);
  await waitFor(() => assert(!(screen.getByRole('button', { name: '开始上课' }) as HTMLButtonElement).disabled));
  assert(screen.getByRole('heading', { level: 1, name: '水陆机器人' }));
  const start = screen.getByRole('button', { name: '开始上课' });
  assert.equal(screen.queryByRole('heading',{name:'这次我们会…'}),null);
  assert(screen.getByText('同一双机翼，怎样既能飞又能游？'));
  assert(screen.getByRole('figure', { name: '教材预览' }));
  assert.equal(screen.getByRole('img', { name: '水陆机器人教材插画' }).getAttribute('src'), '/topic-assets/museum/robot.webp');
  assert(!screen.queryByRole('link', { name: /素材来源/ }));
  assert(!screen.queryByText('READ & DISCOVER'));
  assert(!screen.queryByText('和 Teeko 一起读，再聊聊自己的想法。'));
  assert(!screen.queryByText('开始交流前，登录或注册账号。'));
  assert(!screen.queryByText('查看教师提示词'));
  assert(!screen.queryByRole('heading', { name: 'GPT Live 工具注册' }));
  fireEvent.click(start);
  assert.deepEqual(paths, ['/topics/login?next=%2Ftopics%2Ftopic-robot%3Fstart%3D1']);
  assert(!calls.some(call => call.path.endsWith('/classrooms') || call.path.endsWith('/profile')));
});

test('catalog and detail display the cover supplied by the published topic', async () => {
  const original = handler;
  const cover = { image: '/course-assets/whale-snot-drones/2/cover.webp', width: 1536, height: 1024 };
  const published = { ...TOPIC_CATALOG[0], id: 'example-sea-lesson', title: '无人机收集鲸鱼鼻涕', coverImage: cover.image, preview: { ...TOPIC_CATALOG[0].preview, ...cover } };
  handler = call => call.path.endsWith('/topics') ? ok({ topics: [published] }) : original(call);

  const catalog = render(<TopicCatalog/>);
  const link = await screen.findByRole('link', { name: published.title });
  assert.equal(link.querySelector('img')?.getAttribute('src'), cover.image);
  catalog.unmount();

  render(<TopicDetail topicId={published.id}/>);
  const preview = await screen.findByRole('img', { name: `${published.title}教材插画` });
  assert.equal(preview.getAttribute('src'), cover.image);


});

test('the authorized preview leads with the wire registration and preserves each prompt verbatim', async () => {
  const promptPreview = {
    voiceModel: 'gpt-live-1',
    registrationJson: '{\n  "type": "responses",\n  "responses": { "tools": [{ "name": "highlight_objects" }] }\n}',
    silenceCue: 'Offer a short example after waiting.',
    activities: [
      { id: 'robot-welcome', label: '第 1 页 · 认识机器', instructions: '# Role\n\n  Explain **one** idea.\nInvite a response.\n', opening: 'Explain what wings do.', backendInstructions: 'Call highlight_objects.\nThen describe the wings.' },
      { id: 'robot-read', label: '第 2 页 · 一起读短文', instructions: '# Role\n\nRead the excerpt.', opening: 'Read the excerpt.', contextUpdate: '{"current":"robot-read"}', advance: 'Introduce the next activity.' },
    ],
  };
  render(<TopicDetail topicId="topic-robot" promptPreview={promptPreview}/>);
  const section = (await screen.findByText('查看教师提示词')).closest('details');
  assert(section?.open);
  assert(screen.getByRole('heading', { name: 'GPT Live 工具注册' }));
  assert.equal(section.querySelector('pre code')?.textContent, promptPreview.registrationJson);
  const prompts = [...section.querySelectorAll('pre code')].map(code => code.textContent);
  assert(prompts.includes(promptPreview.activities[0].instructions));
  assert(prompts.includes(promptPreview.activities[0].opening));
  assert(prompts.includes(promptPreview.activities[0].backendInstructions!));
  assert(prompts.includes(promptPreview.silenceCue));
  const next = screen.getByText('第 2 页 · 一起读短文');
  assert.equal(next.closest('details')?.open, false);
  fireEvent.click(next);
  assert.equal(next.closest('details')?.open, true);
  assert(screen.getByText('{"current":"robot-read"}', { selector: 'pre code' }));
  assert(screen.getByText('Introduce the next activity.'));
  assert(calls.every(call => call.method === 'GET' && !call.path.includes('prompt')));
});

test('a returning learner uses account saved preferences and requests the microphone once from the start click', async () => {
  const paths: string[] = [];
  const original = handler;
  let requests = 0, resumed = 0;
  Object.defineProperty(globalThis, 'AudioContext', { configurable: true, value: class { async resume() { resumed++; } async close() {} } });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async (constraints: MediaStreamConstraints) => {
    assert.equal(resumed, 1);
    assert.equal(constraints.video, false);
    requests++;
    return { getTracks: () => [] };
  } } });
  handler = call => call.path.endsWith('/auth/state') ? ok({ user, flow: null }) : original(call);
  render(<TopicDetail topicId="topic-robot" navigate={path => paths.push(path)}/>);
  const start = await screen.findByRole('button', { name: '开始上课' });
  await waitFor(() => assert.equal(start.hasAttribute('disabled'), false));
  assert.equal(requests, 0);
  assert.equal(screen.queryByLabelText('语音老师'), null);
  fireEvent.click(start);
  assert.equal(requests, 1);
  fireEvent.click(start);
  await waitFor(() => assert.deepEqual(paths, [`/topics/classroom/${id}`]));
  assert.equal(requests, 1);
  const media = takeTopicVoiceStart(id);
  assert.equal(Boolean(media), true);
  if (media) closeTopicVoiceStart(media);
  assert.equal(takeTopicVoiceStart(id), undefined);
  assert(!calls.some(call => call.path.endsWith('/preferences')));
  assert.deepEqual(calls.filter(call => call.path.endsWith('/classrooms')).map(call => call.body), [{ courseId: 'topic-robot' }]);
});

test('microphone permission denial offers recovery without allocating a classroom', async () => {
  const original = handler;
  handler = call => call.path.endsWith('/auth/state') ? ok({ user, flow: null }) : original(call);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => {
    throw new DOMException('vendor permission string', 'NotAllowedError');
  } } });
  render(<TopicDetail topicId="topic-robot" navigate={() => { assert.fail('must not navigate'); }}/>);
  const start = await screen.findByRole('button', { name: '开始上课' });
  await waitFor(() => assert.equal(start.hasAttribute('disabled'), false));
  fireEvent.click(start);
  await waitFor(() => assert.match(screen.getByRole('alert').textContent ?? '', /请允许浏览器使用麦克风/));
  assert(!calls.some(call => call.path.endsWith('/classrooms')));
  assert(!start.hasAttribute('disabled'));
});

test('leaving while the microphone permission is pending closes any late stream', async () => {
  const original = handler;
  let complete!: (stream: MediaStream) => void;
  let tracksStopped = 0, contextsClosed = 0;
  handler = call => call.path.endsWith('/auth/state') ? ok({ user, flow: null }) : original(call);
  Object.defineProperty(globalThis, 'AudioContext', { configurable: true, value: class { async resume() {} async close() { contextsClosed++; } } });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: () => new Promise<MediaStream>(resolve => { complete = resolve; }) } });
  const detail = render(<TopicDetail topicId="topic-robot" navigate={() => assert.fail('cannot navigate after leaving')}/>);
  const start = await screen.findByRole('button', { name: '开始上课' });
  await waitFor(() => assert.equal(start.hasAttribute('disabled'), false));
  fireEvent.click(start);
  detail.unmount();
  assert.equal(contextsClosed, 1);
  await act(async () => complete({ getTracks: () => [{ stop() { tracksStopped++; } }] } as unknown as MediaStream));
  assert.equal(tracksStopped, 1);
  assert(!calls.some(call => call.path.endsWith('/classrooms')));
});

function unclaimedMedia() {
  let tracksStopped=0, contextsClosed=0;
  const media = {
    stream: { getTracks: () => [{ stop() { tracksStopped++; } }] } as unknown as MediaStream,
    audioContext: { async close() { contextsClosed++; } } as AudioContext,
  };
  return { media, get tracksStopped() { return tracksStopped; }, get contextsClosed() { return contextsClosed; } };
}

test('pagehide promptly closes audio still awaiting classroom handoff', () => {
  const fixture = unclaimedMedia();
  offerTopicVoiceStart(id, fixture.media);
  window.dispatchEvent(new dom.window.Event('pagehide'));
  assert.equal(hasTopicVoiceStart(id), false);
  assert.equal(fixture.tracksStopped, 1);
  assert.equal(fixture.contextsClosed, 1);
});

test('a superseding route releases the prepared stream and preserves the intended classroom route', () => {
  const fixture = unclaimedMedia();
  offerTopicVoiceStart(id, fixture.media);
  discardTopicVoiceStartOutside(`/topics/classroom/${id}`);
  assert.equal(hasTopicVoiceStart(id), true);
  assert.equal(fixture.tracksStopped, 0);
  discardTopicVoiceStartOutside('/topics/me');
  assert.equal(hasTopicVoiceStart(id), false);
  assert.equal(fixture.tracksStopped, 1);
  assert.equal(fixture.contextsClosed, 1);
});

test('a new account saves its profile before reading classroom preferences and starts the selected topic once', async () => {
  const paths: string[] = []; let saved = false; const original = handler;
  handler = call => {
    if (call.path.endsWith('/auth/state')) return ok({ user: { ...user, profileComplete: false }, flow: null });
    if (call.path.endsWith('/profile')) { if (call.method === 'PATCH') saved = true; return ok({ profile: saved ? profile : null }); }
    if (call.path.endsWith('/classroom-options')) assert(saved, 'must save the real profile first');
    return original(call);
  };
  render(<TopicDetail topicId="topic-robot" start navigate={path => paths.push(path)}/>);
  await waitFor(() => assert(screen.getByLabelText('孩子的称呼')));
  assert(!calls.some(call => call.path.endsWith('/classroom-options')));
  fireEvent.change(screen.getByLabelText('孩子的称呼'), { target: { value: 'Mia' } });
  assert.equal(screen.getAllByRole('radio').length,6);
  fireEvent.click(screen.getByRole('radio',{name:'圆眼镜黄毛衣'}));
  fireEvent.click(screen.getByRole('button', { name: '保存并继续' }));
  assert.equal(calls.find(call=>call.method==='PATCH')?.body?.avatarId,'glasses');
  const start = await screen.findByRole('button', { name: '开始上课' });
  await waitFor(() => assert.equal(start.hasAttribute('disabled'), false));
  assert.equal(screen.queryByLabelText('语音老师'), null);
  fireEvent.click(start);
  fireEvent.click(screen.getByRole('button', { name: '正在准备课堂…' }));
  await waitFor(() => assert.deepEqual(paths, [`/topics/classroom/${id}`]));
  assert.equal(calls.filter(call => call.path.endsWith('/classrooms')).length, 1);
  assert.deepEqual(calls.find(call => call.path.endsWith('/classrooms'))?.body, { courseId: 'topic-robot' });
});

for(const scenario of ['success','mic-denied','save-failed'] as const){
 test('switching topics explicitly saves the old session before starting the new one: '+scenario,async()=>{
  const original=handler,paths:string[]=[];const oldId='10000000-0000-4000-8000-000000000009';
  const oldCourse=TOPIC_CATALOG.find(c=>c.id!=='topic-robot')!;let ended=false;
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{
    if(scenario==='mic-denied')throw new DOMException('denied','NotAllowedError');return {getTracks:()=>[]};}}});
  handler=call=>{
   if(call.path.endsWith('/auth/state'))return ok({user,flow:null});
   if(call.path.includes('/topics/history'))return ok({...emptyHistory,activeClassroom:ended?null:{id:oldId,courseId:oldCourse.id,status:'paused',provider:'qwen'}});
   const prior={...snapshot,id:oldId,course:{...snapshot.course,id:oldCourse.id},status:'paused',revision:7,connectionEpoch:2};
   if(call.path.endsWith('/classrooms/'+oldId))return ok({classroom:prior});
   if(call.path.endsWith('/actions')){
    assert.equal(call.body?.type,'end');assert.equal(call.body?.expectedConnectionEpoch,2);
    if(scenario==='save-failed')return Response.json({ok:false,error:{code:'CONFLICT',message:'状态已变化'}},{status:409});
    ended=true;return ok({classroom:{...prior,status:'ended',revision:8,endReason:'manual',endedAt:'2026-11-21T00:01:00Z'}});
   }
   if(call.path.endsWith('/classrooms'))assert(ended);
   return original(call);
  };
  render(<TopicDetail topicId="topic-robot" navigate={p=>paths.push(p)}/>);
  const start=await screen.findByRole('button',{name:'结束上节课，开始本课'});
  assert(!calls.some(c=>c.method==='POST'));fireEvent.click(start);
  if(scenario==='success'){await waitFor(()=>assert.deepEqual(paths,[`/topics/classroom/${id}`]));assert(ended);}
  else{await screen.findByRole('alert');assert(!ended);assert.equal(paths.length,0);assert(!calls.some(c=>c.path.endsWith('/classrooms')));}
 });
}

test('an unfinished original classroom is offered for recovery and never replaced with a new topic session', async () => {
  const original = handler;
  handler = call => call.path.endsWith('/auth/state') ? ok({ user, flow: null }) : call.path.includes('/topics/history') ? ok({ ...emptyHistory, activeClassroom: { id, courseId: 'picnic', status: 'paused', provider: 'qwen' } }) : original(call);
  render(<TopicDetail topicId="topic-robot" start/>);
  await waitFor(() => assert(screen.getByRole('link', { name: '回到上节课' })));
  assert.equal(screen.getByRole('link', { name: '回到上节课' }).getAttribute('href'), `/topics/classroom/${id}`);
  assert.equal(screen.queryByRole('button', { name: '开始上课' }), null);
  assert(!calls.some(call => call.path.endsWith('/classrooms') || call.path.endsWith('/actions')));
});

test('a course package uses the same topic catalog and resume URLs as built-in topics', async () => {
  const idFromPackage = 'seabird-flights';
  const card = {...TOPIC_CATALOG[0], id: idFromPackage, title: '海鸟为什么会飞？'};
  const original = handler;
  handler = call => {
    if (call.path.endsWith('/auth/state')) return ok({user, flow: null});
    if (call.path.endsWith('/topics')) return ok({topics: [card]});
    if (call.path.includes('/topics/history')) return ok({...emptyHistory, activeClassroom: {id, courseId: idFromPackage, status: 'paused', provider: 'qwen'}});
    return original(call);
  };
  const catalog = render(<TopicCatalog/>);
  assert.equal((await screen.findByRole('link', {name: /海鸟为什么会飞/})).getAttribute('href'), `/topics/${idFromPackage}`);
  catalog.unmount();
  const detail = render(<TopicDetail topicId={idFromPackage} start/>);
  assert.equal((await screen.findByRole('link', {name: '继续上课'})).getAttribute('href'), `/topics/classroom/${id}`);
  detail.unmount();
  render(<TopicProfile/>);
  assert.equal((await screen.findByRole('link', {name: '继续学习'})).getAttribute('href'), `/topics/classroom/${id}`);
});

test('no configured voice service prevents classroom creation and honestly explains availability', async () => {
  const original = handler;
  handler = call => call.path.endsWith('/auth/state') ? ok({ user, flow: null }) : call.path.endsWith('/classroom-options') ? ok({ ...options, providers: [{ id: 'qwen', name: '通义', configured: false }] }) : original(call);
  render(<TopicDetail topicId="topic-robot" start/>);
  await screen.findByText('上次选择的语音老师暂不可用。');
  assert.equal(screen.queryByRole('link', { name: '教学偏好' }),null);
  assert(screen.getByRole('button',{name:'重新检查'}));
  assert.equal(screen.queryByRole('button', { name: '开始上课' }), null);
  assert(!calls.some(call => call.path.endsWith('/classrooms')));
});

test('catalog avatar opens three account actions in place and updates only the chosen name',async()=>{
  const original=handler;
  handler=call=>call.path.endsWith('/auth/state')?ok({user,flow:null}):call.path.endsWith('/profile')?ok({profile:{...profile,avatarId:'stripes',...(call.method==='PATCH'?{name:call.body?.name}:{})}}):original(call);
  render(<TopicCatalog/>);
  const trigger=await screen.findByRole('button',{name:'账号菜单'});
  assert(!screen.queryByRole('link',{name:'个人中心'}));
  fireEvent.click(trigger);
  const actions=screen.getByRole('region',{name:'账号操作'});
  assert.deepEqual([...actions.querySelectorAll('button')].map(b=>b.textContent),['设置名字','更换头像','退出登录']);
  fireEvent.click(screen.getByRole('button',{name:'设置名字'}));
  fireEvent.change(await screen.findByLabelText('名字'),{target:{value:'  Leo  '}});
  fireEvent.click(screen.getByRole('button',{name:'保存名字'}));
  await waitFor(()=>assert.equal(trigger.getAttribute('aria-expanded'),'false'));
  assert.deepEqual(calls.find(c=>c.method==='PATCH')?.body,{...profile,name:'Leo',avatarId:'stripes'});
  assert.equal(screen.getByRole('link',{name:'学习记录'}).getAttribute('href'),'/topics/me');
  assert(!calls.some(c=>c.path.endsWith('/classroom-options')));
});
test('a learner without a profile can set a name from the catalog without guessing an age',async()=>{
  const original=handler;
  handler=call=>call.path.endsWith('/auth/state')?ok({user:{...user,profileComplete:false},flow:null}):call.path.endsWith('/profile')?ok({profile:call.method==='PATCH'?call.body:null}):original(call);
  render(<TopicCatalog/>);
  fireEvent.click(await screen.findByRole('button',{name:'账号菜单'}));
  fireEvent.click(screen.getByRole('button',{name:'设置名字'}));
  fireEvent.change(await screen.findByLabelText('名字'),{target:{value:'Mia'}});
  assert((screen.getByRole('button',{name:'保存名字'}) as HTMLButtonElement).disabled);
  fireEvent.change(screen.getByLabelText('年龄'),{target:{value:'10–11'}});
  fireEvent.click(screen.getByRole('button',{name:'保存名字'}));
  await waitFor(()=>assert.equal(screen.getByRole('button',{name:'账号菜单'}).getAttribute('aria-expanded'),'false'));
  assert.equal(calls.find(call=>call.method==='PATCH')?.body?.name,'Mia');
});

test('personal history is paginated from saved records and links to the same session without reconnecting', async () => {
  const original = handler, cursor = encodeTopicHistoryCursor({ endedAt: historyRecord.endedAt, id });
  handler = call => call.path.endsWith('/auth/state') ? ok({ user, flow: null }) : call.path.includes('/topics/history') ? ok({ ...emptyHistory, records: [{ ...historyRecord, ...(call.path.includes('cursor=') ? { courseTitle: '另一条真实记录' } : {}) }], nextCursor: call.path.includes('cursor=') ? null : cursor }) : original(call);
  render(<TopicProfile/>);
  await waitFor(() => assert(screen.getByRole('link', { name: /会飞又会游的机器人/ })));
  assert.equal(screen.getByRole('link', { name: /会飞又会游的机器人/ }).getAttribute('href'), `/topics/classroom/${id}`);
  assert.equal(screen.queryByRole('link',{name:'找个新主题'}),null);
  assert.equal(screen.getByRole('link',{name:'找个主题'}).getAttribute('href'),'/topics');
  assert(screen.getByText('4 分 15 秒'));
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  await waitFor(() => assert(screen.getByText('另一条真实记录')));
  assert(calls.some(call => call.path.includes(`cursor=${encodeURIComponent(cursor)}`)));
  fireEvent.click(screen.getByRole('button', { name: '上一页' }));
  await waitFor(() => assert(screen.getByRole('link', { name: /会飞又会游的机器人/ })));
  assert(calls.every(call => call.method === 'GET'));
});

test('personal history shows the matching topic artwork for a published course', async () => {
  const original = handler;
  const record = { ...historyRecord, courseId: 'whale-snot-drones', courseTitle: '无人机收集鲸鱼鼻涕' };
  handler = call => call.path.endsWith('/auth/state') ? ok({ user, flow: null }) : call.path.includes('/topics/history') ? ok({ ...emptyHistory, records: [record] }) : original(call);
  render(<TopicProfile/>);
  const link = await screen.findByRole('link', { name: /无人机收集鲸鱼鼻涕/ });
  assert.equal(link.querySelector('img')?.getAttribute('src'), '/topic-assets/whale-snot-drones-cover.webp');
});

test('personal history uses the recorded course version cover before static artwork', async () => {
  const original = handler;
  const record = { ...historyRecord, courseId: 'whale-snot-drones', courseTitle: '无人机收集鲸鱼鼻涕', coverImage: '/course-assets/whale-snot-drones/1/cover.webp' };
  handler = call => call.path.endsWith('/auth/state') ? ok({ user, flow: null }) : call.path.includes('/topics/history') ? ok({ ...emptyHistory, records: [record] }) : original(call);
  render(<TopicProfile/>);
  const link = await screen.findByRole('link', { name: /无人机收集鲸鱼鼻涕/ });
  assert.equal(link.querySelector('img')?.getAttribute('src'), record.coverImage);
});

test('history empty state contains no demo progress or invented advice and account expiry returns to the personal area', async () => {
  const original = handler, paths: string[] = [];
  handler = call => call.path.endsWith('/auth/state') ? ok({ user, flow: null }) : original(call);
  render(<TopicProfile navigate={path => paths.push(path)}/>);
  await waitFor(() => assert(screen.getByRole('heading', { name: '第一封课后信' })));
  assert(!screen.queryByText('课堂表达与建议可查看'));
  cleanup(); handler = original;
  render(<TopicProfile navigate={path => paths.push(path)}/>);
  await waitFor(() => assert.deepEqual(paths, ['/topics/login?next=%2Ftopics%2Fme']));
});

test('a history record remains openable without exposing the expression notes job status', async () => {
  const original = handler;
  handler = call => call.path.endsWith('/auth/state') ? ok({ user, flow: null }) : call.path.includes('/topics/history') ? ok({ ...emptyHistory, records: [{ ...historyRecord, adviceStatus: 'pending', noteCount: 0 }] }) : original(call);
  render(<TopicProfile/>);
  const record = await screen.findByRole('link', { name: /会飞又会游的机器人/ });
  assert.equal(record.getAttribute('href'), `/topics/classroom/${id}`);
  assert(!screen.queryByText(/建议整理中/));
});

test('catalog network failure offers a retry rather than displaying static example courses as published', async () => {
  let unavailable = true; const original = handler;
  handler = call => call.path.endsWith('/topics') && unavailable ? Response.json({ ok: false, error: { code: 'UNAVAILABLE', message: '主题暂时无法读取。' } }, { status: 503 }) : original(call);
  render(<TopicCatalog/>);
  await waitFor(() => assert(screen.getByRole('alert')));
  assert(!screen.queryByRole('heading', { name: '水陆机器人' }));
  unavailable = false; fireEvent.click(screen.getByRole('button', { name: '重新读取' }));
  await waitFor(() => assert(screen.getByRole('heading', { name: '水陆机器人' })));
});

test('changing a saved portrait updates profile and navigation together', async()=>{
  const original=handler;
  handler=call=>call.path.endsWith('/auth/state')?ok({user,flow:null}):call.method==='PATCH'?ok({profile:{...profile,avatarId:call.body?.avatarId}}):original(call);
  render(<TopicProfile/>);
  fireEvent.click(await screen.findByRole('button',{name:'账号菜单'}));
  fireEvent.click(await screen.findByRole('button',{name:'更换头像'}));
  fireEvent.click(await screen.findByRole('radio',{name:'双发髻青衬衫'}));
  fireEvent.click(screen.getByRole('button',{name:'保存头像'}));
  await waitFor(()=>assert.equal(screen.getByRole('button',{name:'账号菜单'}).querySelector('[data-avatar]')?.getAttribute('data-avatar'),'buns'));
  assert.equal(screen.queryByRole('button',{name:'保存头像'}),null);
});

test('an original lesson bookmark never opens media or ends a lesson without a click',async()=>{
  const {LegacyLessonNotice}=await import('../components/topics/legacy-lesson-notice');
  const legacy={...snapshot,course:{...snapshot.course,id:'picnic',topic:undefined},revision:9,connectionEpoch:3};
  let media=0;Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:()=>{media++;throw Error('unexpected');}}});
  handler=call=>{
    if(call.path.endsWith('/actions')){
      assert.equal(call.body?.expectedRevision,9);assert.equal(call.body?.expectedConnectionEpoch,undefined);assert.equal(call.body?.type,'end');
      return ok({classroom:{...legacy,status:'ended'}});
    }
    return ok({classroom:legacy});
  };
  render(<LegacyLessonNotice id={id} title="野餐" ended={false}/>);
  assert.equal(calls.length,0);
  fireEvent.click(screen.getByRole('button',{name:'结束旧版课堂'}));
  assert.equal((await screen.findByRole('link',{name:'去选主题'})).getAttribute('href'),'/topics');
  assert.equal(calls.filter(c=>c.path.endsWith('/actions')).length,1);assert.equal(media,0);
});

test('server-read learning history shows the first page without an account or record loading frame',async()=>{
 render(<TopicProfile initialUser={user} initialHistory={{ok:true,activeClassroom:null,nextCursor:null,records:[]}}/>);
 assert(screen.getByRole('heading',{name:'学习记录'}));
 assert(!screen.queryByText('连接账号…'));assert(!screen.queryByText('正在读取学习记录…'));
 await waitFor(()=>assert.equal(calls.length,0));
});

test('one camera switch click requests video only and denial does not block starting',async()=>{
 const original=handler,inputs:MediaStreamConstraints[]=[];
 handler=call=>call.path.endsWith('/auth/state')?ok({user,flow:null}):original(call);
 Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async (constraints:MediaStreamConstraints)=>{
  inputs.push(constraints);throw new DOMException('denied','NotAllowedError');
 }}});
 render(<TopicDetail topicId="topic-robot"/>);
 const toggle=await screen.findByRole('switch',{name:'摄像头'});
 assert.equal(toggle.getAttribute('aria-checked'),'false');assert.equal(inputs.length,0);
 fireEvent.click(toggle);assert.equal(inputs.length,1);assert.equal(inputs[0].audio,false);assert(inputs[0].video);
 await screen.findByText(/摄像头未获授权/);assert(!screen.getByRole('button',{name:'开始上课'}).hasAttribute('disabled'));
 assert.equal(screen.queryByRole('button',{name:'开启摄像头'}),null);
});
