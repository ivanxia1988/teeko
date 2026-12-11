'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { accountRequest, errorMessage } from '../product/account-request';
import { classroomResponse, readClassroom } from '../product/classroom-request';
import { isTopicCourse } from '../../lib/topic-learning';

export function LegacyLessonNotice({id,title,ended}:{id:string;title:string;ended:boolean}){
  const locked=useRef(false);
  const [done,setDone]=useState(ended),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function finish(){
    if(locked.current||done)return;
    locked.current=true;setBusy(true);setError('');
    try{
      const {classroom}=await readClassroom(id);
      if(classroom.id!==id||isTopicCourse(classroom.course))throw Error('课堂记录不匹配，请重新打开。');
      if(classroom.status!=='ended'){
        const result=await accountRequest(`/classrooms/${id}/actions`,classroomResponse,{body:{
          type:'end',eventId:crypto.randomUUID(),expectedRevision:classroom.revision,
        }});
        if(result.classroom.id!==id||result.classroom.status!=='ended')throw Error('课堂尚未结束，请重试。');
      }
      setDone(true);
    }catch(failure){setError(errorMessage(failure));}
    finally{locked.current=false;setBusy(false);}
  }
  return <main className="tk-product tk-topics"><div className="tk-topic-content">
    <section className="tk-topic-message"><h1>{title}</h1>
      <p role="status">{done?'这节旧版课堂已结束，学习记录已保留。':'这是旧版课堂。要开始主题学习，请先结束这节课，学习记录会保留。'}</p>
      {!done&&<button type="button" className="tk-topic-button" disabled={busy} onClick={()=>void finish()}>{busy?'正在结束…':'结束旧版课堂'}</button>}
      {error&&<p role="alert">{error}</p>}
      <Link className={'tk-topic-button'+(done?'':' is-outline')} href="/topics">{done?'去选主题':'先浏览主题'}</Link>
    </section></div></main>;
}
