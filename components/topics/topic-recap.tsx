'use client';

import Link from 'next/link';
import {ArrowRight} from 'lucide-react';
import {useEffect,useState} from 'react';
import type {ClassroomSnapshot} from '../../lib/classroom-contract';
import {TopicsHeader,useTopicAccount} from './topics-shell';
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
 const practice=result.kind==='ready'?result.evidence.practice??[]:[];
 return <article className="tk-topic-letter museum-letter" data-state={result.kind} aria-labelledby="topic-letter-title">
  <div className="tk-topic-letter-paper">
   <h2 id="topic-letter-title" className="tk-topic-letter-heading" tabIndex={-1} ref={node=>{if(node&&document.activeElement===document.body)node.focus();}}>给{state.profile.name}</h2>
   {result.kind!=='writing' ? <>
    {result.kind==='ready'&&<section className="tk-letter-practice" aria-labelledby="practice-heading">
     <h3 id="practice-heading">下次重点练</h3>
     {practice.length?<><ol>{practice.map(item=><li key={item.reference}><span>你当时说的 · 语音转写</span><p>{item.original}</p><span>可以这样说</span><strong lang="en">{item.reference}</strong></li>)}</ol><small>试着遮住参考句，用自己的话再说一次。</small></>:<p>这次记录里没有找到需要重点再练的句子。</p>}
    </section>}
    <p className="tk-topic-letter-signature">Teeko 老师</p>
    {result.kind==='fallback'&&<div className="tk-topic-letter-notice"><span role="status">课堂记录暂时无法读取。</span> <button className="tk-topic-letter-retry" type="button" onClick={retry}>重新读取</button></div>}
   </> : <p className="tk-topic-letter-status" role="status">正在打开课后信…</p>}
  </div>
 </article>;
}

export function TopicRecap({state}:{state:ClassroomSnapshot}){
 const [opened,setOpened]=useState(false);
 const account=useTopicAccount();
 return <main className="tk-product tk-topics tk-topic-recap">
  <TopicsHeader user={account.user} loading={account.loading} onAvatarSaved={account.savedAvatar}/>
  <section className="tk-topic-recap-content">
   {opened?<TeacherLetter key={state.id} state={state}/>:<div className="museum-after"><h1>Teeko 的来信</h1>
    <button className="museum-envelope" type="button" aria-label="拆开课后信" onClick={()=>setOpened(true)}><span><img src="/prototype-assets/teeko-head-icon.svg" alt=""/></span><strong>拆信</strong></button></div>}
   <div className="tk-topic-recap-actions"><Link href="/topics" className="tk-letter-next">再选一个主题<ArrowRight size={18}/></Link><Link href="/topics/me">学习记录<ArrowRight size={16}/></Link></div>
  </section>
 </main>;
}
