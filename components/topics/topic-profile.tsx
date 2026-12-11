'use client';

import {LoadingStatus} from '../ui/loading-status';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { topicCoverArtwork, topicHistoryResponseSchema } from '../../lib/topic-learning';
import { z } from 'zod';
import { AccountRequestError, accountRequest, errorMessage } from '../product/account-request';
import { FirstLetter } from './study-first-letter';
import { TopicCover, TopicMessage, TopicsHeader, navigateTopic, type TopicUser, topicLoginPath, useTopicAccount } from './topics-shell';

type History = z.infer<typeof topicHistoryResponseSchema>;
const time = (seconds: number) => seconds < 60 ? `${Math.round(seconds)} 秒` : `${Math.floor(seconds / 60)} 分 ${Math.floor(seconds % 60)} 秒`;
const date = (value: string) => new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' }).format(new Date(value));

export function TopicProfile({ navigate = navigateTopic, initialUser, initialHistory }: { initialUser?:TopicUser; initialHistory?:History; navigate?: (path: string) => void }) {
  const account = useTopicAccount(initialUser);
  const [history, setHistory] = useState<History | null>(initialHistory??null);
  const [loading, setLoading] = useState(!initialHistory), [error, setError] = useState(''), [attempt, setAttempt] = useState(0), [page, setPage] = useState(0), [cursors, setCursors] = useState<(string | null)[]>([null]);
  const cursor = cursors[page];
  useEffect(() => {
    if (account.loading || account.error) return;
    if (!account.user) { navigate(topicLoginPath('/topics/me')); return; }
    if(initialHistory && !cursor && !attempt){setHistory(initialHistory);setLoading(false);return;}
    const controller = new AbortController();
    accountRequest(`/topics/history?pageSize=6${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, topicHistoryResponseSchema, { signal: controller.signal })
      .then(records => { if (!controller.signal.aborted) { setHistory(records); setLoading(false); } }).catch(failure => {
      if (controller.signal.aborted) return;
      if (failure instanceof AccountRequestError && failure.status === 401) navigate(topicLoginPath('/topics/me'));
      else { setError(errorMessage(failure)); setLoading(false); }
    });
    return () => controller.abort();
  }, [account.loading, account.error, account.user?.id, attempt, cursor, navigate, initialHistory]);
  function nextPage() { if (!history?.nextCursor) return; setLoading(true); setError(''); setCursors(values => [...values.slice(0, page + 1), history.nextCursor]); setPage(value => value + 1); }
  const months=new Map<string,History['records'][number][]>();
  for(const record of history?.records??[]){
    const ended=new Date(record.endedAt);
    const month=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'long'}).format(ended);
    const rows=months.get(month)??[];rows.push(record);months.set(month,rows);
  }
  return <main className="tk-product tk-topics study-page">
    <TopicsHeader active="me" user={account.user} loading={account.loading} onAvatarSaved={account.savedAvatar} navigate={navigate}/>
    <div className="study-content">
      <section aria-labelledby="study-heading"><h1 id="study-heading">学习记录</h1>
        {account.error ? <TopicMessage title="账号暂时无法连接" retry={account.retry}><p role="alert">{account.error}</p></TopicMessage> : loading || account.loading ? <LoadingStatus className="tk-topic-loading">正在读取学习记录…</LoadingStatus> : error ? <TopicMessage title="学习记录暂时无法读取" retry={() => { setLoading(true); setError(''); setAttempt(value => value + 1); }}><p role="alert">{error}</p></TopicMessage> : <>
          {history?.activeClassroom && <div className="tk-topic-active"><strong>还有一次学习可以继续</strong><p>回来继续和老师聊，结束后就能查看这次记录。</p><Link className="tk-topic-button is-small" href={`/topics/classroom/${history.activeClassroom.id}`}>继续学习<ArrowRight size={15}/></Link></div>}
          {!history?.records.length ? page ? <TopicMessage title="这一页暂时没有记录"/> : <FirstLetter/> : [...months].map(([month,records])=><section key={month} className="study-month">
            <h2>{month}</h2><ul>{records.map(record=>{
              const image=record.coverImage??topicCoverArtwork(record.courseId)?.image??'/prototype-assets/teeko-head-icon.svg';
              return <li key={record.id}><Link className="study-row" href={`/topics/classroom/${record.id}`}><TopicCover image={image}/><div><h3>{record.courseTitle}</h3><p><time dateTime={record.endedAt}>{date(record.endedAt)}</time> · <span>{time(record.elapsedSeconds)}</span></p></div><span className="study-read">查看课后信 <ArrowRight size={14}/></span></Link></li>;
            })}</ul></section>)}
          {(page > 0 || history?.nextCursor) && <nav className="tk-topic-pagination" aria-label="学习记录分页"><button type="button" disabled={page === 0} onClick={() => { setLoading(true); setError(''); setPage(value => value - 1); }}><ArrowLeft size={15}/>上一页</button><span>第 {page + 1} 页</span><button type="button" disabled={!history?.nextCursor} onClick={nextPage}>下一页<ArrowRight size={15}/></button></nav>}
        </>}
      </section>
    </div>
  </main>;
}
