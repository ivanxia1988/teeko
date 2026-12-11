'use client';

import {LoadingStatus} from '../ui/loading-status';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {shelfCard} from '../../lib/topic-shelf';
import { ArrowRight } from 'lucide-react';
import { isTopicCourse, topicCatalogResponseSchema, topicHistoryResponseSchema, type TopicCard, type TopicHistoryResponse } from '../../lib/topic-learning';
import type { TopicPromptPreview } from '../../lib/topic-prompt-preview';
import type { ClassroomVoiceStart } from '../../lib/classroom-voice-client';
import { closeTopicVoiceStart, discardTopicVoiceStart, offerTopicVoiceStart, openTopicVoiceStart } from '../../lib/topic-voice-start';
import { AccountRequestError, accountRequest, childProfile, errorMessage, profileResponse, type ChildProfile } from '../product/account-request';
import { classroomOptionsResponse, classroomResponse, readClassroom } from '../product/classroom-request';
import { TopicBackLink, TopicMessage, TopicsHeader, navigateTopic, topicLoginPath, useTopicAccount } from './topics-shell';
import { defaultChildAvatar } from '../../lib/child-avatar';
import { ChildAvatarPicker, ChildAvatar } from './child-avatar';
import {useClassroomCamera} from '../product/classroom-camera';
import { TopicPromptPanel } from './topic-prompt-preview';

type Readiness = { status: 'profile' } | { status: 'ready'; configured: boolean; provider:string; active: TopicHistoryResponse['activeClassroom'] } | { status: 'unavailable'; message: string };
type TopicDetailProps = { topicId: string; start?: boolean; navigate?: (path: string) => void; promptPreview?: TopicPromptPreview | null };
const initialProfile: ChildProfile = { avatarId: defaultChildAvatar, name: '', ageRange: '10–11', level: 'unsure' };

export function TopicDetailRoute(props: Omit<TopicDetailProps, 'navigate'>) {
  const router = useRouter();
  const navigate = useCallback((path: string) => {
    if (path.startsWith('/topics/classroom/')) router.push(path);
    else navigateTopic(path);
  }, [router]);
  return <TopicDetail {...props} navigate={navigate}/>;
}

export function TopicDetail({ topicId, start = false, navigate = navigateTopic, promptPreview }: TopicDetailProps) {
  const account = useTopicAccount();
  const mounted = useRef(false), locked = useRef(false), operation = useRef<AbortController | null>(null);
  const [topic, setTopic] = useState<TopicCard | null>(null), [loading, setLoading] = useState(true), [loadError, setLoadError] = useState(''), [attempt, setAttempt] = useState(0);
  const [profileOpen, setProfileOpen] = useState(start), [profile, setProfile] = useState<ChildProfile>(initialProfile);
  const [readiness, setReadiness] = useState<Readiness | null>(null), [prepAttempt, setPrepAttempt] = useState(0);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const publishedTopics = useRef(new Set<string>());
  const active=readiness?.status==='ready'?readiness.active:null;
  const switching=!!active && active.courseId!==topicId && publishedTopics.current.has(active.courseId) && readiness?.status==='ready' && readiness.configured;
  const camera=useClassroomCamera(topicId,readiness?.status==='ready' && readiness.configured && (!active||switching));
  useEffect(()=>{window.addEventListener('pagehide',camera.stop);return()=>window.removeEventListener('pagehide',camera.stop);},[camera.stop]);
  const next = `/topics/${encodeURIComponent(topicId)}?start=1`;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; operation.current?.abort(); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    accountRequest('/topics', topicCatalogResponseSchema, { signal: controller.signal }).then(result => { if (!controller.signal.aborted) { publishedTopics.current = new Set(result.topics.map(item => item.id)); setTopic(result.topics.find(item => item.id === topicId) ?? null); setLoading(false); } }).catch(failure => { if (!controller.signal.aborted) { setLoadError(errorMessage(failure)); setLoading(false); } });
    return () => controller.abort();
  }, [topicId, attempt]);
  useEffect(() => {
    if (account.loading || account.error || !topic) return;
    if (!account.user) { if (start) navigate(topicLoginPath(next)); return; }
    const controller = new AbortController(), signal = controller.signal;
    void (async () => {
      const saved = await accountRequest('/profile', profileResponse, { signal });
      if (signal.aborted) return;
      if (!saved.profile) { setReadiness({ status: 'profile' }); return; }
      const [options, history] = await Promise.all([
        accountRequest('/classroom-options', classroomOptionsResponse, { signal }),
        accountRequest('/topics/history?pageSize=1', topicHistoryResponseSchema, { signal }),
      ]);
      if (!signal.aborted) setReadiness({
        status: 'ready',
        provider:options.preferences.provider,
        configured: options.providers.some(provider => provider.id === options.preferences.provider && provider.configured),
        active: history.activeClassroom,
      });
    })().catch(failure => {
      if (signal.aborted) return;
      if (failure instanceof AccountRequestError && failure.status === 401) navigate(topicLoginPath(next));
      else setReadiness({ status: 'unavailable', message: errorMessage(failure) });
    });
    return () => controller.abort();
  }, [account.loading, account.error, account.user, topic, start, prepAttempt, next, navigate]);

  function refreshReadiness() {
    setReadiness(null);
    setPrepAttempt(value => value + 1);
  }

  async function saveProfile() {
    if (locked.current) return;
    const parsed = childProfile.safeParse(profile);
    if (!parsed.success) { setError('请填写孩子的称呼（1–20 个字符）。'); return; }
    locked.current = true; setBusy(true); setError('');
    try {
      const saved = await accountRequest('/profile', profileResponse, { method: 'PATCH', body: parsed.data });
      if (!saved.profile) throw new Error('档案尚未保存，请重试。');
      if (mounted.current) { account.savedAvatar(saved.profile.avatarId); setProfileOpen(false); refreshReadiness(); }
    } catch (failure) {
      if (!mounted.current) return;
      if (failure instanceof AccountRequestError && failure.status === 401) navigate(topicLoginPath(next));
      else setError(errorMessage(failure));
    } finally {
      locked.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function begin() {
    if (locked.current || account.loading || !topic) return;
    if (account.error) { account.retry(); return; }
    if (!account.user) { navigate(topicLoginPath(next)); return; }
    if (readiness?.status === 'profile') { setProfileOpen(true); return; }
    if (readiness?.status !== 'ready' || !readiness.configured || (active && !switching)) return;

    const controller = new AbortController();
    operation.current = controller;
    const pagehide = () => controller.abort();
    window.addEventListener('pagehide', pagehide, { once: true });
    locked.current = true; setBusy(true); setError('');
    let media: ClassroomVoiceStart | undefined, handedOff = false, endingPrevious = false;
    try {
      media = await openTopicVoiceStart(controller.signal);
      if(active && switching){
        endingPrevious=true;
        const {classroom}=await readClassroom(active.id,controller.signal);
        if(!isTopicCourse(classroom.course)||classroom.course.id!==active.courseId)throw new Error('上节课的状态已变化，请重试。');
        if(classroom.status!=='ended'){
          const saved=await accountRequest(`/classrooms/${active.id}/actions`,classroomResponse,{signal:controller.signal,body:{
            type:'end',eventId:crypto.randomUUID(),expectedRevision:classroom.revision,expectedConnectionEpoch:classroom.connectionEpoch,
          }});
          if(saved.classroom.status!=='ended')throw new Error('上节课还没有保存，请重试。');
        }
      }
      const result = await accountRequest('/classrooms', classroomResponse, { body: { courseId: topic.id }, signal: controller.signal });
      if (!mounted.current || controller.signal.aborted) return;
      const id = result.classroom.id;
      offerTopicVoiceStart(id, media, camera.release());
      media = undefined;
      try { navigate(`/topics/classroom/${id}`); }
      catch (failure) { discardTopicVoiceStart(id); throw failure; }
      handedOff = true;
    } catch (failure) {
      if (!mounted.current || controller.signal.aborted) return;
      if (failure instanceof AccountRequestError && failure.status === 401) navigate(topicLoginPath(next));
      else {
        setError(errorMessage(failure));
        if (endingPrevious || (failure instanceof AccountRequestError && (failure.status === 409 || failure.status === 503))) refreshReadiness();
      }
    } finally {
      window.removeEventListener('pagehide', pagehide);
      if (media) closeTopicVoiceStart(media);
      operation.current = null;
      if (!handedOff) {
        locked.current = false;
        if (mounted.current) setBusy(false);
      }
    }
  }

  const needsProvider = readiness?.status === 'ready' && !readiness.configured;
  return <main className="tk-product tk-topics">
    <TopicsHeader user={account.user} loading={account.loading} onAvatarSaved={account.savedAvatar}/>
    <div className="tk-topic-content">
      {profileOpen && <TopicBackLink/>}
      {loading ? <LoadingStatus className="tk-topic-loading">正在打开教材…</LoadingStatus>
        : loadError ? <TopicMessage title="教材暂时无法读取" retry={() => { setLoading(true); setLoadError(''); setAttempt(value => value + 1); }}><p role="alert">{loadError}</p></TopicMessage>
        : !topic ? <TopicMessage title="这个主题暂未开放"><Link href="/topics" className="tk-topic-button">看看其他主题</Link></TopicMessage>
        : profileOpen && account.user && readiness?.status === 'profile' ? <section className="tk-topic-prepare" aria-labelledby="topic-prepare-title">
          <div className="tk-topic-prepare-heading"><h1 id="topic-prepare-title">先认识一下</h1><p>{topic.title}</p></div>
          <div className="tk-topic-prepare-grid">
            <aside className="tk-topic-ready-portrait" aria-label="课堂头像预览"><ChildAvatar id={profile.avatarId}/></aside>
            <form className="tk-topic-setup" onSubmit={event => { event.preventDefault(); void saveProfile(); }}>
              {error && <p className="tk-topic-error" role="alert">{error}</p>}
              <fieldset disabled={busy} className="tk-topic-fields">
                <ChildAvatarPicker value={profile.avatarId} onChange={avatarId=>setProfile(current=>({...current,avatarId}))}/>
                <label>孩子的称呼<input autoComplete="nickname" maxLength={20} value={profile.name} onChange={event => setProfile(current => ({ ...current, name: event.target.value }))}/></label>
                <label>年龄<select value={profile.ageRange} onChange={event => setProfile(current => ({ ...current, ageRange: event.target.value as ChildProfile['ageRange'] }))}>{(['8–9', '10–11', '12–13'] as const).map(age => <option value={age} key={age}>{age} 岁</option>)}</select></label>
                <label>英语基础<select value={profile.level} onChange={event => setProfile(current => ({ ...current, level: event.target.value as ChildProfile['level'] }))}><option value="unsure">不确定，聊一聊再了解</option><option value="starter">刚开始学，认识 Hello、apple</option><option value="sentences">能说简单句，例如 I like apples.</option><option value="conversation">能用英语聊兴趣、学校或周末</option></select></label>
                <button type="submit" className="tk-topic-button">{busy ? '正在保存…' : '保存并继续'}<ArrowRight size={17}/></button>
              </fieldset>
              <button type="button" className="tk-topic-text-button" disabled={busy} onClick={() => setProfileOpen(false)}>回看教材</button>
            </form>
          </div>
        </section> : <div className="museum-detail">
          <section className="tk-topic-detail-copy">
            <div className="tk-topic-meta">{shelfCard(topic).group} · {topic.durationMinutes} 分钟</div>
            <h1>{shelfCard(topic).name}</h1>
            <p>{shelfCard(topic).question}</p>
            {(account.error || error) && <p role="alert" className="tk-topic-error">{account.error || error}</p>}
            {active && !switching ? <Link href={`/topics/classroom/${active.id}`} className="tk-topic-button is-start">{active.courseId===topicId?'继续上课':'回到上节课'}<ArrowRight size={17}/></Link> : readiness?.status === 'unavailable' ? <div className="tk-topic-error">
              <p role="alert">{readiness.message}</p>
              <button type="button" className="tk-topic-button is-outline" onClick={refreshReadiness}>重新读取</button>
            </div> : needsProvider ? <>
              <p role="status">上次选择的语音老师暂不可用。</p>
              <button type="button" className="tk-topic-button is-outline" onClick={refreshReadiness}>重新检查</button>
            </> : <button className="tk-topic-button is-start" type="button" disabled={busy || account.loading || (!!account.user && !readiness)} onClick={() => { void begin(); }}>
              {busy ? '正在准备课堂…' : account.error ? '重新连接账号' : switching ? '结束上节课，开始本课' : '开始上课'}<ArrowRight size={17}/>
            </button>}
            {camera.enabled&&<div className="topic-entry-camera">
              <button type="button" role="switch" aria-label="摄像头" aria-checked={camera.state.status==='on'} aria-describedby="topic-camera-help" disabled={busy} onClick={camera.toggle}><i aria-hidden="true"/>{camera.state.status==='on'?'摄像头开启':camera.state.status==='requesting'?'取消摄像头授权':'摄像头关闭'}</button>
              <small id="topic-camera-help">{readiness?.status==='ready'&&readiness.provider==='grok'?'开启后可以预览自己的画面，老师只听声音。':readiness?.status==='ready'&&readiness.provider==='openai'?'开启后，说「你看这个」，老师就能看图指导你。':'开启后，老师可以看到你展示的内容，给你具体指导。'}</small>
              {camera.state.message&&<small role="status">{camera.state.message}</small>}
            </div>}
          </section>
          <figure aria-label="教材预览"><img src={shelfCard(topic).image} alt={`${shelfCard(topic).name}教材插画`}/></figure>
        </div>}
      {promptPreview && <TopicPromptPanel preview={promptPreview}/>}
    </div>
  </main>;
}
