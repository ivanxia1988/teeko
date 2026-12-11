'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { StudyAccount } from './study-account';
import type { ChildAvatarId } from '../../lib/child-avatar';
import { ArrowRight, BookOpen, RotateCcw } from 'lucide-react';
import { accountRequest, accountState, errorMessage } from '../product/account-request';

export type TopicUser = { id: string; email: string; profileComplete: boolean; avatarId?: ChildAvatarId };
export const navigateTopic = (path: string) => { window.location.assign(path); };
export const topicLoginPath = (next: string) => `/topics/login?next=${encodeURIComponent(next)}`;

export function useTopicAccount(initialUser?:TopicUser) {
  const [user, setUser] = useState<TopicUser | null>(initialUser??null);
  const [loading, setLoading] = useState(!initialUser), [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if(initialUser && attempt===0)return;
    const controller = new AbortController();
    accountRequest('/auth/state', accountState, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) { setUser(result.user); setLoading(false); }
    }).catch(failure => {
      if (!controller.signal.aborted) { setError(errorMessage(failure)); setLoading(false); }
    });
    return () => controller.abort();
  }, [attempt,initialUser]);
  function savedAvatar(avatarId?: ChildAvatarId) { setUser(previous=>previous ? {...previous, avatarId} : previous); }
  return { user, loading, error, savedAvatar, retry: () => { setLoading(true); setError(''); setAttempt(value => value + 1); } };
}

export function TopicsHeader({ active, user, loading = false, onAvatarSaved, navigate=navigateTopic }: { onAvatarSaved?:(id?:ChildAvatarId)=>void; navigate?:(path:string)=>void; active?: 'home' | 'me'; user?: TopicUser | null; loading?: boolean }) {
  return <header className="tk-topic-header">
    <Link className="tk-topic-logo" href="/topics" aria-label="Teeko 主题首页"><img src="/prototype-assets/teeko-head-icon.svg" alt=""/><span>Tee<b>ko</b></span></Link>
    <nav aria-label="主题学习导航"><Link href="/topics" aria-current={active === 'home' ? 'page' : undefined}>找个主题</Link><Link href="/topics/me" aria-current={active === 'me' ? 'page' : undefined}>学习记录</Link></nav>
    {loading ? <span className="tk-topic-account-state" role="status">连接账号…</span> : user ? <StudyAccount key={user.id} user={user} onSaved={value=>onAvatarSaved?.(value.avatarId)} navigate={navigate}/> : <Link href="/topics/login" className="tk-topic-button is-small is-outline">登录 / 注册</Link>}
  </header>;
}

export function TopicMessage({ title, children, retry }: { title: string; children?: React.ReactNode; retry?: () => void }) {
  return <section className="tk-topic-message"><BookOpen size={34} strokeWidth={1.4}/><h2>{title}</h2>{children}{retry && <button type="button" className="tk-topic-button" onClick={retry}><RotateCcw size={16}/>重新读取</button>}</section>;
}

export function TopicCover({ image, className = '' }: { image: string; className?: string }) {
  return <div className={`tk-topic-cover ${className}`}><img src={image} alt="" loading="lazy" decoding="async"/></div>;
}

export function TopicBackLink() { return <Link className="tk-topic-back" href="/topics"><ArrowRight size={15}/>回到主题</Link>; }
