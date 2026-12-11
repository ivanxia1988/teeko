'use client';
import {useCallback,useEffect,useRef,useState,type RefObject} from 'react';
import {Camera,CameraOff,ScanFace} from 'lucide-react';
import {ClassroomCamera,type ClassroomCameraState} from '../../lib/classroom-camera';
import {cameraVisionStatusText,type ClassroomVisionState} from '../../lib/classroom-vision';

import {FACE_SWITCH_KEY,initialFaceReading,monitorFacePresence,type FaceState} from '../../lib/classroom-face-presence';

const faceLabels:Record<FaceState,string> = {
 starting:'检测中', person:'已入镜', multiple:'多人入镜', empty:'检测中', away:'暂未看到人脸',
 paused:'检测已暂停', unavailable:'检测不可用', off:'检测已关',
};
function FacePresenceControl({video,stream}:{video:RefObject<HTMLVideoElement|null>;stream:MediaStream|null}){
 const [enabled,setEnabled]=useState(()=>{try{return window.localStorage.getItem(FACE_SWITCH_KEY)!=='off';}catch{return true;}});
 const [reading,setReading]=useState(initialFaceReading);
 useEffect(()=>{
  if(!enabled||!stream||!video.current)return;
  return monitorFacePresence(video.current,setReading);
 },[enabled,stream,video]);
 const state=enabled?reading.state:'off';
 const toggle=()=>{const next=!enabled;setEnabled(next);setReading(initialFaceReading);try{window.localStorage.setItem(FACE_SWITCH_KEY,next?'on':'off');}catch{/* Storage is optional. */}};
 return <button type="button" className="tk-face-presence" aria-label="本机人脸检测" aria-pressed={enabled}
  data-face-state={state} data-face-samples={reading.samples} data-face-last-ms={reading.lastMs}
  title={`本机人脸检测 · ${faceLabels[state]}（点击${enabled?'关闭':'开启'}）`} onClick={toggle}>
  <ScanFace size={14} aria-hidden="true"/>{faceLabels[state]}
 </button>;
}

export function useClassroomCamera(classroomId:string,enabled:boolean){
 const [entry,setEntry]=useState<{id:string;value:ClassroomCameraState}>({id:classroomId,value:{status:'off',stream:null,message:''}});
 const state:ClassroomCameraState=entry.id===classroomId?entry.value:{status:'off',stream:null,message:''};
 const owner=useRef<ClassroomCamera|null>(null);
 useEffect(()=>{const camera=new ClassroomCamera(value=>setEntry({id:classroomId,value}));owner.current=camera;return()=>{owner.current=null;camera.dispose();};},[classroomId]);
 useEffect(()=>{if(!enabled)owner.current?.stop();},[enabled,classroomId]);
 const stop=useCallback(()=>owner.current?.stop(),[]);
 const toggle=useCallback(()=>{if(!enabled)return;const camera=owner.current;if(!camera)return;if(camera.state.status==='on'||camera.state.status==='requesting')camera.stop();else void camera.start();},[enabled]);
 return{state,stop,toggle,enabled};
}
export type CameraVisionControls={state:ClassroomVisionState;enabled:boolean;toggle():void;stop():void};
export function ClassroomCameraButton({camera,vision,compact=false}:{camera:ReturnType<typeof useClassroomCamera>;vision?:CameraVisionControls;compact?:boolean}){
 const on=camera.state.status==='on',requesting=camera.state.status==='requesting';
 const label=on?'关闭摄像头':requesting?'取消摄像头授权':'开启摄像头';
 return <button type="button" className={`tk-camera-toggle ${compact?'is-compact':''}`} disabled={!camera.enabled} onClick={()=>{if(on||requesting)vision?.stop();camera.toggle();}} aria-pressed={on} aria-label={label} title={label}>{on?<Camera size={18}/>:<CameraOff size={18}/>} {!compact&&(requesting?'取消':label)}</button>;
}
export function ClassroomCameraPreview({camera,name,vision,controls=true}:{camera:ReturnType<typeof useClassroomCamera>;name:string;vision?:CameraVisionControls;controls?:boolean}){
 const video=useRef<HTMLVideoElement>(null);
 useEffect(()=>{const element=video.current;if(!element)return;element.srcObject=camera.state.stream;return()=>{element.srcObject=null;};},[camera.state.stream]);
 const on=camera.state.status==='on',requesting=camera.state.status==='requesting';
 const failed=vision?.state.status==='error'||vision?.state.status==='unavailable';
 return <div className={`tk-camera-preview ${on?'is-on':''} ${controls?'':'without-controls'}`}>
  {on?<video ref={video} autoPlay muted playsInline aria-label={`${name}的摄像头预览`}/>:<><span className="tk-real-child-avatar">{Array.from(name.trim())[0]?.toUpperCase()||'T'}</span><small><CameraOff size={14}/>{requesting?'等待浏览器授权':'摄像头未开启'}</small></>}
  {on&&<FacePresenceControl video={video} stream={camera.state.stream}/>}
  <div className="tk-camera-actions">
   {on&&vision&&failed&&<button type="button" className="tk-vision-toggle" disabled={!vision.enabled} onClick={vision.toggle}>重试画面分享</button>}
   {controls&&<ClassroomCameraButton camera={camera} vision={vision}/>}
  </div>
  {on&&vision&&(failed||(vision.state.status==='starting'&&vision.state.errorCode))&&<p className="tk-vision-message" role="status">{cameraVisionStatusText(vision.state.status,vision.state.errorCode)}</p>}
  {camera.state.message&&!requesting&&<p className="tk-camera-message" role="status">{camera.state.message}</p>}
 </div>;
}
