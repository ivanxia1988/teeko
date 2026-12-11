'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import type {TeacherAvatarInput} from '../product/teacher-avatar-state';
import {clayAssets,ClayTeacherMotion,type ClayPose} from './clay-teacher-motion';

type GesturePose='think'|'handoff';

// The return clips reverse the moving part of the approved 30 fps takes, omitting the hold.
const lastMovingFrame={handoff:42,think:30} as const;

function Gesture({pose,returning,done}:{pose:GesturePose;returning:boolean;done:()=>void}){
  const forward=useRef<HTMLVideoElement>(null),back=useRef<HTMLVideoElement>(null);
  const [failed,setFailed]=useState(false),[showBack,setShowBack]=useState(false),[fading,setFading]=useState(false);
  useEffect(()=>{
    const el=forward.current;
    if(!el||returning)return;
    let live=true;
    void el.play().catch(()=>{if(live)setFailed(true);});
    return ()=>{live=false;};
  },[returning]);
  useEffect(()=>{
    if(!returning)return;
    const el=forward.current,rev=back.current;
    el?.pause();
    let live=true,fadeTimer:number|undefined;
    function fade(){
      if(!live||fadeTimer!==undefined)return;
      setFading(true);
      fadeTimer=window.setTimeout(done,140);
    }
    function start(){
      if(!live||!rev||!el)return;
      rev.currentTime=Math.max(0,lastMovingFrame[pose]-Math.round(el.currentTime*30))/30;
      rev.playbackRate=2;
      void rev.play().catch(fade);
    }
    if(failed||!rev||!el)fade();
    else if(rev.readyState>=1)start();
    else rev.addEventListener('loadedmetadata',start,{once:true});
    rev?.addEventListener('error',fade);
    const timeout=window.setTimeout(fade,1250);
    return ()=>{live=false;window.clearTimeout(timeout);window.clearTimeout(fadeTimer);rev?.removeEventListener('loadedmetadata',start);rev?.removeEventListener('error',fade);};
  },[returning,pose,failed,done]);
  return <div className="tk-clay-gesture" data-phase={returning?'return':'reach'} data-fading={fading}>
    {failed?<img src={`${clayAssets}/${pose}.webp`} alt=""/>:
      <video ref={forward} muted playsInline preload="auto" poster={`${clayAssets}/closed.webp`}
        src={`${clayAssets}/${pose}.mp4`} onError={()=>setFailed(true)} aria-hidden="true"/>}
    <video ref={back} muted playsInline preload="auto" data-visible={showBack} src={`${clayAssets}/${pose}-return.mp4`}
      onPlaying={()=>setShowBack(true)} onEnded={returning?done:undefined} aria-hidden="true"/>
  </div>;
}

function GestureLayer({wanted}:{wanted:GesturePose|null}){
  const [clip,setClip]=useState<{pose:GesturePose;returning:boolean}|null>(null);
  const done=useCallback(()=>setClip(null),[]);
  useEffect(()=>{
    if(!clip&&wanted)setClip({pose:wanted,returning:false});
    else if(clip&&!clip.returning&&clip.pose!==wanted)setClip({...clip,returning:true});
  },[wanted,clip]);
  return clip?<Gesture key={clip.pose} pose={clip.pose} returning={clip.returning} done={done}/>:null;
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
      {active&&(reduced?(gesture&&<img src={`${clayAssets}/${state}.webp`} alt=""/>):<GestureLayer wanted={gesture?state:null}/>)}
    </div>
  </div>;
}
