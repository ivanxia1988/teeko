'use client';

import { ProductVersion } from '../product/product-version';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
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
      if (!controller.signal.aborted) { setTopics(result.topics); setLoading(false); }
    }).catch(failure => { if (!controller.signal.aborted) { setError(errorMessage(failure)); setLoading(false); } });
    return () => controller.abort();
  }, [attempt]);
  const categories = Array.from(new Map(topics.map(topic => [topic.category, topic.categoryLabel])).entries());
  const visible = category === 'all' ? topics : topics.filter(topic => topic.category === category);
  const editorial = category === 'all' && visible.length >= 4;
  return <main className="tk-product tk-topics">
    <TopicsHeader active="home" user={account.user} loading={account.loading}/>
    <div className="tk-topic-content tk-topic-catalog">
      <div className="tk-topic-catalog-heading">
        <h1>今天，想聊点什么？</h1>
        <div className="tk-topic-filters" role="group" aria-label="主题分类">
          <button type="button" aria-pressed={category === 'all'} onClick={() => setCategory('all')}>全部</button>
          {categories.map(([value, label]) => <button key={value} type="button" aria-pressed={category === value} onClick={() => setCategory(value)}>{label}</button>)}
        </div>
      </div>
      {account.error && <p className="tk-topic-inline-note">账号连接暂未完成，仍可浏览教材。<button type="button" onClick={account.retry}>重新连接账号</button></p>}
      {loading ? <p className="tk-topic-loading" role="status">正在读取主题…</p> : error ? <TopicMessage title="主题暂时无法读取" retry={() => { setLoading(true); setError(''); setAttempt(value => value + 1); }}><p role="alert">{error}</p></TopicMessage> : !topics.length ? <TopicMessage title="暂无主题"/> : !visible.length ? <TopicMessage title="这个分类暂无主题"><button type="button" className="tk-topic-button is-outline" onClick={() => setCategory('all')}>查看全部主题</button></TopicMessage> : <section className="tk-topic-grid" aria-label="可学习的主题">
        {visible.map((topic, index) => {
          const variant = editorial && index < 4 ? (index === 0 ? ' is-lead' : ' is-brief') : '';
          return <Link href={`/topics/${topic.id}`} key={topic.id} className={`tk-topic-card${variant}`} aria-labelledby={`topic-title-${topic.id}`}>
            <TopicCover image={topic.coverImage}/>
            <div className="tk-topic-card-copy">
              <h2 id={`topic-title-${topic.id}`}>{topic.title}</h2>
              <p>{topic.description}</p>
              <div className="tk-topic-meta"><span>{topic.categoryLabel}</span><span>{topic.difficultyLabel}</span><span>{topic.durationMinutes} 分钟</span></div>
              <span className="tk-topic-card-arrow" aria-hidden="true"><ArrowRight size={18}/></span>
            </div>
          </Link>;
        })}
      </section>}
      <footer className="tk-topic-version"><ProductVersion /></footer>
    </div>
  </main>;
}
