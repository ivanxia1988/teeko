'use client';

import Link from 'next/link';
import {ArrowRight} from 'lucide-react';
import {useEffect,useState} from 'react';
import type {ClassroomSnapshot} from '../../lib/classroom-contract';
import {buildTopicLetter} from '../../lib/topic-letter';
import {topicLetterEvidenceResponseSchema,type TopicLetterEvidence} from '../../lib/topic-letter-evidence';
import {accountRequest} from '../product/account-request';

type LetterRead =
 | {kind:'writing'}
 | {kind:'ready';evidence:TopicLetterEvidence}
 | {kind:'fallback'};

function TeacherLetter({state}:{state:ClassroomSnapshot}){
 const [result,setResult]=useState<LetterRead>({kind:'writing'});
 const [attempt,setAttempt]=useState(0);
 const classroomId=state.id,courseVersion=`${state.course.id}:${state.course.version}`;
 useEffect(()=>{
  const controller=new AbortController();
  void accountRequest(`/classrooms/${encodeURIComponent(classroomId)}/topic-letter`,topicLetterEvidenceResponseSchema,{signal:controller.signal})
   .then(evidence=>{
    if(controller.signal.aborted)return;
    if(evidence.classroomId!==classroomId||evidence.courseVersion!==courseVersion)throw new Error('课后信版本不匹配。');
    setResult({kind:'ready',evidence});
   })
   .catch(()=>{if(!controller.signal.aborted)setResult({kind:'fallback'});});
  return()=>controller.abort();
 },[classroomId,courseVersion,attempt]);
 function retry(){
  setResult({kind:'writing'});
  setAttempt(value=>value+1);
 }
 const letter=result.kind==='writing'?null:buildTopicLetter(state,result.kind==='ready'?result.evidence:undefined);
 return <article className="tk-topic-letter" data-state={result.kind} aria-labelledby="topic-letter-title">
  <div className="tk-topic-letter-envelope" aria-hidden="true"/>
  <div className="tk-topic-letter-paper">
   <h2 id="topic-letter-title" className="tk-topic-letter-heading">Teeko 的课后信</h2>
   {letter ? <>
    <p className="tk-topic-letter-greeting">{letter.greeting}</p>
    <div className="tk-topic-letter-body">
     {letter.paragraphs.map((paragraph,index)=><p key={index}>{paragraph}</p>)}
     {letter.practice.length>0&&<ul className="tk-topic-letter-practice" role="list">{letter.practice.map(phrase=><li key={phrase} lang="en">{phrase}</li>)}</ul>}
    </div>
    <p className="tk-topic-letter-signature">{letter.signature}</p>
    {result.kind==='fallback'&&<div className="tk-topic-letter-notice"><span role="status">课堂记录暂时无法读取。</span> <button className="tk-topic-letter-retry" type="button" onClick={retry}>重新读取</button></div>}
   </> : <p className="tk-topic-letter-status" role="status">Teeko 正在写信…</p>}
  </div>
 </article>;
}

export function TopicRecap({state}:{state:ClassroomSnapshot}){
 const date=new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',timeZone:'Asia/Shanghai'}).format(new Date(state.endedAt??state.startedAt));
 const duration=`${Math.floor(state.elapsedSeconds/60)} 分 ${Math.floor(state.elapsedSeconds%60)} 秒`;
 return <main className="tk-product tk-topic-recap">
  <header className="tk-product-header"><Link href="/topics" className="tk-wordmark">Tee<span>ko</span><img src="/prototype-assets/teeko-head-icon.svg" alt=""/></Link><nav><Link href="/topics">主题首页</Link><Link href="/topics/me">我的学习</Link></nav></header>
  <section className="tk-topic-recap-content">
   <div className="tk-topic-recap-heading"><h1>{state.course.title}</h1><p><time dateTime={state.endedAt??state.startedAt}>{date}</time> · {duration}</p></div>
   <TeacherLetter key={`${state.id}:${state.course.id}:${state.course.version}`} state={state}/>
   <div className="tk-topic-recap-actions"><Link href="/topics" className="tk-submit">再选一个感兴趣的主题<ArrowRight size={18}/></Link><Link href="/topics/me">查看我的学习记录<ArrowRight size={16}/></Link></div>
  </section>
 </main>;
}
