'use client';

import {useEffect,useRef,useState} from 'react';
import type {TeacherAvatarInput} from '../product/teacher-avatar-state';
import {clayAssets,ClayTeacherMotion,type ClayPose} from './clay-teacher-motion';

function Gesture({pose,reduced}:{pose:'think'|'handoff';reduced:boolean}){
  const video=useRef<HTMLVideoElement>(null);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    const el=video.current;
    if(!el||reduced||failed)return;
    let live=true;
    void el.play().catch(()=>{if(live)setFailed(true);});
    return ()=>{live=false;};
  },[pose,reduced,failed]);
  if(reduced||failed)return <img src={`${clayAssets}/${pose}.webp`} alt=""/>;
  return <video ref={video} muted playsInline preload="auto" poster={`${clayAssets}/closed.webp`}
    src={`${clayAssets}/${pose}.mp4`} onError={()=>setFailed(true)} aria-hidden="true"/>;
}

export function ClayTeacherStage({level,connected,childSpeaking,celebrating,paused=false,allowHandoff=true}:TeacherAvatarInput){
  const [pose,setPose]=useState<ClayPose>('listen');
  const [reduced,setReduced]=useState(false);
  const controller=useRef(new ClayTeacherMotion());
  useEffect(()=>{
    const media=window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if(!media)return;
    const change=()=>setReduced(media.matches);change();
    media.addEventListener('change',change);return ()=>media.removeEventListener('change',change);
  },[]);
  const active=connected&&!paused;
  const input=useRef({level,connected,childSpeaking,celebrating,paused,allowHandoff});
  useEffect(()=>{
    input.current={level,connected,childSpeaking,celebrating,paused,allowHandoff};
    setPose(controller.current.sample(input.current,performance.now()));
  },[level,connected,childSpeaking,celebrating,paused,allowHandoff]);
  useEffect(()=>{
    if(!active)return;
    const timer=window.setInterval(()=>setPose(controller.current.sample(input.current,performance.now())),60);
    return ()=>window.clearInterval(timer);
  },[active]);
  const state=!active||childSpeaking?'listen':pose;
  const gesture=state==='think'||state==='handoff';
  const talking=!gesture&&state!=='listen';
  const label=state==='handoff'?'Teeko 老师，轮到你开口':state==='think'?'Teeko 老师在思考':talking?'Teeko 老师正在说话':'Teeko 老师在听';
  return <div className="tk-clay-stage" role="img" aria-label={label} data-pose={state}>
    <div className="tk-clay-portrait">
      <img src={clayAssets+'/closed.webp'} alt=""/>
      {talking&&<img className="tk-clay-mouth" src={`${clayAssets}/${state}.webp`} alt=""/>}
      {state==='listen'&&active&&!reduced&&<img className="tk-clay-blink" src={clayAssets+'/blink.webp'} alt=""/>}
      {gesture&&<Gesture key={state} pose={state} reduced={reduced}/>}
    </div>
  </div>;
}
