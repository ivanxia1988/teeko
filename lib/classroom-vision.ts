/** Shared camera wire limits; provider choice is owned by the authenticated classroom. */
export const CLASSROOM_VISION_MAX_BASE64 = 192000;
export const CLASSROOM_VISION_FRAME_MS = 1000;
export const CLASSROOM_VISION_MAX_WIDTH = 640;
export const CLASSROOM_VISION_MAX_HEIGHT = 480;
export const CLASSROOM_VISION_OPENAI_INTERVAL_MS = 3000;
// Separate HTTP inference, the session's delivery deadline and the lifetime of the captured frame.
export const REQUESTED_CAMERA_TIMING={captureMs:3500,httpMs:14000,observeMs:15500,evidenceMs:19000,delegationMs:32000} as const;
export const CLASSROOM_VISION_ERROR_CODES=['vision_invalid_frame','vision_authorization','vision_authentication','vision_rate_limited','vision_provider_unavailable','vision_timeout','vision_cancelled','vision_result_invalid','vision_result_rejected','vision_request_rejected','vision_transport','vision_unavailable'] as const;
export type ClassroomVisionErrorCode=typeof CLASSROOM_VISION_ERROR_CODES[number];
export function isClassroomVisionErrorCode(value:unknown): value is ClassroomVisionErrorCode {
 return typeof value==='string' && (CLASSROOM_VISION_ERROR_CODES as readonly string[]).includes(value);
}
export class ClassroomVisionError extends Error{
 constructor(readonly code:ClassroomVisionErrorCode){super('画面观察暂时不可用，请稍后重试。');}
}
export function classroomVisionErrorCode(error:unknown):ClassroomVisionErrorCode{return error instanceof ClassroomVisionError?error.code:'vision_provider_unavailable';}
export type ClassroomVisionState = {
 status:'off'|'starting'|'sharing'|'error'|'unavailable';
 generation:number;
 message?:string;
 errorCode?:ClassroomVisionErrorCode;
};
export function cameraVisionStatusText(status:ClassroomVisionState['status'],errorCode?:ClassroomVisionErrorCode):string {
 if(status==='off')return '';
 if(status==='sharing')return '画面分享中';
 if(status==='starting')return errorCode?'刚才的画面暂时不可用，正在等下一帧。':'正在开启画面分享…';
 if(status==='unavailable')return '当前课堂暂不支持画面分享，可以继续语音上课。';
 switch(errorCode){
  case 'vision_timeout':return '画面处理超时，可以重试画面分享。';
  case 'vision_rate_limited':
  case 'vision_provider_unavailable':return '画面服务暂时繁忙，稍后可以重试。';
  case 'vision_transport':return '画面连接中断，可以重试画面分享。';
  case 'vision_authentication':
  case 'vision_unavailable':return '画面服务暂时不可用，可以继续语音上课。';
  case 'vision_invalid_frame':
  case 'vision_result_invalid':
  case 'vision_result_rejected':return '老师暂时看不清画面，可以重试画面分享。';
  default:return '画面分享已停止，可重试；语音课堂可以继续。';
 }
}
export type ClassroomVisionCommand =
 | {type:'vision.start';generation:number}
 | {type:'vision.stop';generation:number}
 | {type:'vision.frame';generation:number;sequence:number;image:string};
export type ClassroomVisionObservation = {visible:boolean;description:string};
export type ClassroomVisionObserver = (input:{image:string;contextKey:string;objective:string;source?:'camera'|'board';onDemandCamera?:true;canReconnect?:()=>Promise<boolean>},signal:AbortSignal)=>Promise<ClassroomVisionObservation>;
