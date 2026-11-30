/** Shared camera wire limits; provider choice is owned by the authenticated classroom. */
export const CLASSROOM_VISION_MAX_BASE64 = 192000;
export const CLASSROOM_VISION_FRAME_MS = 1000;
export const CLASSROOM_VISION_MAX_WIDTH = 640;
export const CLASSROOM_VISION_MAX_HEIGHT = 480;
export const CLASSROOM_VISION_OPENAI_INTERVAL_MS = 3000;
export const CLASSROOM_VISION_ERROR_CODES=['vision_invalid_frame','vision_authorization','vision_authentication','vision_rate_limited','vision_provider_unavailable','vision_timeout','vision_cancelled','vision_result_invalid','vision_result_rejected','vision_request_rejected','vision_transport','vision_unavailable'] as const;
export type ClassroomVisionErrorCode=typeof CLASSROOM_VISION_ERROR_CODES[number];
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
export type ClassroomVisionCommand =
 | {type:'vision.start';generation:number}
 | {type:'vision.stop';generation:number}
 | {type:'vision.frame';generation:number;sequence:number;image:string};
export type ClassroomVisionObservation = {visible:boolean;description:string};
export type ClassroomVisionObserver = (input:{image:string;contextKey:string;objective:string;source?:'camera'|'board'},signal:AbortSignal)=>Promise<ClassroomVisionObservation>;
