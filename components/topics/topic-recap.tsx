'use client';

import {LoadingStatus} from '../ui/loading-status';
import Link from 'next/link';
import {ArrowLeft} from 'lucide-react';
import {useEffect,useState} from 'react';
import type {ClassroomSnapshot} from '../../lib/classroom-contract';
import {TopicsHeader,useTopicAccount,type TopicUser} from './topics-shell';
import {topicLetterEvidenceResponseSchema,type TopicLetterEvidence} from '../../lib/topic-letter-evidence';
import {accountRequest} from '../product/account-request';

const letterDate=new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',timeZone:'Asia/Shanghai'});
type LetterContext={id:string;endedAt:ClassroomSnapshot['endedAt'];course:Pick<ClassroomSnapshot['course'],'id'|'version'>;profile:Pick<ClassroomSnapshot['profile'],'name'>};
type LetterRead =
 | {kind:'writing'}
 | {kind:'ready';evidence:Pick<TopicLetterEvidence,'practice'>}
 | {kind:'fallback'};

function useTeacherLetter(state:LetterContext,initial?:LetterRead){
 const [result,setResult]=useState<LetterRead>(initial??{kind:'writing'});
 const [attempt,setAttempt]=useState(0);
 const classroomId=state.id,courseVersion=`${state.course.id}:${state.course.version}`;
 useEffect(()=>{
  if(initial && attempt===0)return;
  const controller=new AbortController();
  void accountRequest(`/classrooms/${encodeURIComponent(classroomId)}/topic-letter`,topicLetterEvidenceResponseSchema,{signal:controller.signal})
   .then(evidence=>{
    if(controller.signal.aborted)return;
    if(evidence.classroomId!==classroomId||evidence.courseVersion!==courseVersion)throw new Error('课后信版本不匹配。');
    setResult({kind:'ready',evidence});
   })
   .catch(()=>{if(!controller.signal.aborted)setResult({kind:'fallback'});});
  return()=>controller.abort();
 },[classroomId,courseVersion,attempt,initial]);
 function retry(){
  setResult({kind:'writing'});
  setAttempt(value=>value+1);
 }
 return {result,retry};
}

function TeacherLetter({state,result,retry}:{state:LetterContext;result:LetterRead;retry:()=>void}){
 const practice=result.kind==='ready'?result.evidence.practice??[]:[];
 return <article className="tk-topic-letter museum-letter" data-state={result.kind} aria-labelledby="topic-letter-title">
  <div className="tk-topic-letter-paper">
   <div className="tk-airmail-letterhead">
    <span className="tk-airmail-mark" aria-hidden="true"><svg width="19" height="25" viewBox="0 0 30 39" fill="none"><path d="M5 31C4 22 9 8 24 3c1 9-1 15-7 20l-4 1 2 1-8 7Z" fill="currentColor"/><path d="M4 37c2-9 8-19 15-27" stroke="currentColor" strokeWidth="1.4"/><path d="M7 30c2-7 7-15 12-20" stroke="#f7ecdc" strokeWidth=".9"/></svg>AIR MAIL</span>
    {state.endedAt&&<time dateTime={state.endedAt}>{letterDate.format(new Date(state.endedAt))}</time>}
   </div>
   <h2 id="topic-letter-title" className="tk-topic-letter-heading" tabIndex={-1} ref={node=>{if(node&&document.activeElement===document.body)node.focus({preventScroll:true});}}>给<span>{state.profile.name}</span></h2>
   {result.kind!=='writing' ? <>
    {result.kind==='fallback'?<div className="tk-topic-letter-notice"><span role="status">课堂记录暂时无法读取。</span> <button className="tk-topic-letter-retry" type="button" onClick={retry}>重新读取</button></div>
     :practice.length?<section className="tk-letter-practice" aria-labelledby="practice-heading">
      <h3 id="practice-heading" className="sr-only">下次重点练</h3>
      <ol>{practice.map(item=><li key={item.reference}><span>你当时说的 · 语音转写</span><p>{item.original}</p><span>下次试试这样说</span><strong lang="en">{item.reference}</strong></li>)}</ol>
     </section>:<div className="tk-letter-empty"><p>这次没有记下需要再练的句子。</p><p>下节课见！</p></div>}
    <p className="tk-topic-letter-signature"><i lang="en">Teeko</i> 老师</p>
   </> : <LoadingStatus className="tk-topic-letter-status">正在打开课后信…</LoadingStatus>}
  </div>
 </article>;
}

export function TopicRecap({state,justEnded=false,initial,initialUser}:{state:LetterContext;justEnded?:boolean;initial?:LetterRead;initialUser?:TopicUser}){
 const [opened,setOpened]=useState(!justEnded);
 const {result,retry}=useTeacherLetter(state,initial);
 const account=useTopicAccount(initialUser);
 return <main className="tk-product tk-topics tk-topic-recap" data-unseal={justEnded || undefined}>
  <TopicsHeader user={account.user} loading={account.loading} onAvatarSaved={account.savedAvatar}/>
  <section className="tk-topic-recap-content" data-letter-open={opened||undefined}>
   <Link href="/topics/me" className="tk-letter-back"><ArrowLeft size={16} aria-hidden="true"/>返回</Link>
   {opened?<TeacherLetter state={state} result={result} retry={retry}/>:<div className="museum-after"><h1>Teeko 的来信</h1>
    <button className="museum-envelope" type="button" aria-label="拆开课后信" onClick={()=>setOpened(true)}><span><img src="/prototype-assets/teeko-head-icon.svg" alt=""/></span><strong>拆信</strong></button></div>}
  </section>
 </main>;
}
