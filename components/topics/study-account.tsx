'use client';

import {LoadingStatus} from '../ui/loading-status';
import {useEffect,useRef,useState} from 'react';
import {ChildAvatar,ChildAvatarPicker} from './child-avatar';
import type {TopicUser} from './topics-shell';
import {defaultChildAvatar,type ChildAvatarId} from '../../lib/child-avatar';
import {accountRequest,childProfile,destination,errorMessage,profileResponse,type ChildProfile} from '../product/account-request';

type Panel='menu'|'avatar'|'name';
export function StudyAccount({user,onSaved,navigate}:{user:TopicUser;onSaved(value:ChildProfile):void;navigate(path:string):void}){
  const [panel,setPanel]=useState<Panel|null>(null),[draft,setDraft]=useState<ChildAvatarId>(defaultChildAvatar),[name,setName]=useState('');
  const [profile,setProfile]=useState<ChildProfile|null>(null),[loaded,setLoaded]=useState(false),[attempt,setAttempt]=useState(0);
  const [age,setAge]=useState<ChildProfile['ageRange']|''>(''),[level,setLevel]=useState<ChildProfile['level']>('unsure');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),locked=useRef(false),mounted=useRef(false);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  function close(){if(locked.current)return;setPanel(null);setError('');trigger.current?.focus();}
  const editing=panel==='avatar'||panel==='name';
  useEffect(()=>{
    if(!editing)return;
    const controller=new AbortController();
    setLoaded(false);setError('');
    accountRequest('/profile',profileResponse,{signal:controller.signal}).then(({profile:p})=>{
      if(controller.signal.aborted)return;
      setProfile(p);setName(p?.name??'');setDraft(p?.avatarId??user.avatarId??defaultChildAvatar);
      setAge(p?.ageRange??'');setLevel(p?.level??'unsure');setLoaded(true);
    }).catch(e=>{if(!controller.signal.aborted)setError(errorMessage(e));});
    return()=>controller.abort();
  },[editing,user.avatarId,attempt]);
  useEffect(()=>{
    if(!panel)return;
    root.current?.querySelector<HTMLElement>('[data-panel-focus]')?.focus();
    const outside=(e:PointerEvent)=>{if(!locked.current&&!root.current?.contains(e.target as Node)){setPanel(null);setError('');}};
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();close();}};
    document.addEventListener('pointerdown',outside);document.addEventListener('keydown',key);
    return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',key);};
  },[panel]);
  async function persist(logout=false){
    if(locked.current||(!logout&&!loaded))return;
    locked.current=true;setBusy(true);setError('');
    try{
      if(logout){await accountRequest('/auth/logout',destination,{body:{}});if(mounted.current)navigate('/topics');}
      else {
        const input=childProfile.safeParse({name:name.trim(),ageRange:age,level,avatarId:draft});
        if(!input.success)throw new Error('请填写 1–20 个字符的名字，并选择年龄。');
        const saved=await accountRequest('/profile',profileResponse,{method:'PATCH',body:input.data});
        if(!saved.profile)throw new Error('未能保存，请重试。');
        if(mounted.current){setProfile(saved.profile);onSaved(saved.profile);setPanel(null);trigger.current?.focus();}
      }
    }catch(e){if(mounted.current)setError(errorMessage(e));}
    finally{locked.current=false;if(mounted.current)setBusy(false);}
  }
  return <div className="study-account" ref={root}>
    <button ref={trigger} type="button" aria-label="账号菜单" aria-controls={panel?'study-account-panel':undefined} aria-expanded={!!panel} className="tk-topic-avatar" onClick={()=>panel?close():setPanel('menu')}><ChildAvatar id={user.avatarId??profile?.avatarId}/></button>
    {panel&&<section id="study-account-panel" aria-label="账号操作" className={'study-pop '+(editing?'study-form-pop':'')}>
      {panel==='menu'?<><strong>{profile?.name||'我的账号'}</strong>
        <button type="button" disabled={busy} data-panel-focus onClick={()=>setPanel('name')}>设置名字</button>
        <button type="button" disabled={busy} onClick={()=>setPanel('avatar')}>更换头像</button>
        <button type="button" className="study-logout" disabled={busy} onClick={()=>void persist(true)}>{busy?'正在退出…':'退出登录'}</button></>:<>
        <div className="study-panel-title"><h2>{panel==='avatar'?'更换头像':'设置名字'}</h2><button data-panel-focus type="button" onClick={close} disabled={busy}>关闭</button></div>
        {loaded?<form className="tk-avatar-edit" onSubmit={e=>{e.preventDefault();void persist();}}><fieldset disabled={busy}>
          {panel==='avatar'&&<ChildAvatarPicker value={draft} onChange={setDraft}/>}
          {(panel==='name'||!profile)&&<label className="study-field">名字<input autoComplete="nickname" value={name} maxLength={20} required onChange={e=>setName(e.target.value)}/></label>}
          {!profile&&<><label className="study-field">年龄<select required value={age} onChange={e=>setAge(e.target.value as ChildProfile['ageRange'])}><option value="">请选择</option>{(['8–9','10–11','12–13'] as const).map(a=><option value={a} key={a}>{a} 岁</option>)}</select></label>
            <label className="study-field">英语基础<select value={level} onChange={e=>setLevel(e.target.value as ChildProfile['level'])}><option value="unsure">不确定</option><option value="starter">刚开始学</option><option value="sentences">能说简单句</option><option value="conversation">能简单聊天</option></select></label></>}
          <button type="submit" disabled={!name.trim()||!age}>{busy?'正在保存…':panel==='name'?'保存名字':'保存头像'}</button></fieldset></form>
          :error?<button type="button" onClick={()=>setAttempt(n=>n+1)}>重新读取</button>:<LoadingStatus>正在读取…</LoadingStatus>}</>}
      {error&&<p role="alert" className="tk-topic-error">{error}</p>}
    </section>}
  </div>;
}
