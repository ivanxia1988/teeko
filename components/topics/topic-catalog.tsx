'use client';

import {LoadingStatus} from '../ui/loading-status';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import {orderShelf,shelfCard} from '../../lib/topic-shelf';
import { topicCatalogResponseSchema, type TopicCard } from '../../lib/topic-learning';
import { accountRequest, errorMessage } from '../product/account-request';
import { TopicCover, TopicMessage, TopicsHeader, useTopicAccount } from './topics-shell';

export function TopicCatalog() {
  const account = useTopicAccount();
  const [topics, setTopics] = useState<TopicCard[]>([]), [loading, setLoading] = useState(true), [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  const [category, setCategory] = useState('all');
  useEffect(() => {
    const controller = new AbortController();
    accountRequest('/topics', topicCatalogResponseSchema, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) { setTopics(orderShelf(result.topics)); setLoading(false); }
    }).catch(failure => { if (!controller.signal.aborted) { setError(errorMessage(failure)); setLoading(false); } });
    return () => controller.abort();
  }, [attempt]);
  const categories = Array.from(new Set(topics.map(topic=>shelfCard(topic).group)));
  const visible = category === 'all' ? topics : topics.filter(topic => shelfCard(topic).group === category);
  const editorial = category === 'all' && visible.length >= 4;
  return <main className="tk-product tk-topics">
    <TopicsHeader active="home" user={account.user} loading={account.loading} onAvatarSaved={account.savedAvatar}/>
    <div className="tk-topic-content tk-topic-catalog">
      <div className="tk-topic-catalog-heading">
        <h1>选一节课</h1>
        <div className="tk-topic-filters" role="group" aria-label="主题分类">
          <button type="button" aria-pressed={category === 'all'} onClick={() => setCategory('all')}>全部</button>
          {categories.map((value) => <button key={value} type="button" aria-pressed={category === value} onClick={() => setCategory(value)}>{value}</button>)}
        </div>
      </div>
      {account.error && <p className="tk-topic-inline-note">账号连接暂未完成，仍可浏览教材。<button type="button" onClick={account.retry}>重新连接账号</button></p>}
      {loading ? <LoadingStatus className="tk-topic-loading">正在读取主题…</LoadingStatus> : error ? <TopicMessage title="主题暂时无法读取" retry={() => { setLoading(true); setError(''); setAttempt(value => value + 1); }}><p role="alert">{error}</p></TopicMessage> : !topics.length ? <TopicMessage title="暂无主题"/> : !visible.length ? <TopicMessage title="这个分类暂无主题"><button type="button" className="tk-topic-button is-outline" onClick={() => setCategory('all')}>查看全部主题</button></TopicMessage> : <section className={"museum-shelf"+(editorial?" featured":"")} aria-label="可学习的主题">
        {visible.map((topic, index) => {
          const item=shelfCard(topic), lead=editorial && index===0;
          return <Link href={`/topics/${topic.id}`} key={topic.id} className={lead?"museum-card is-lead":"museum-card"} aria-labelledby={`topic-title-${topic.id}`}>
            <TopicCover image={item.image}/>
            <div className="museum-caption">
              {lead&&<small>{topic.durationMinutes} 分钟</small>}
              <h2 id={`topic-title-${topic.id}`}>{item.name}</h2>

            </div>
          </Link>;
        })}
      </section>}
    </div>
  </main>;
}
