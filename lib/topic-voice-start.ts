import { microphoneStartError, requestClassroomMicrophone, type ClassroomVoiceStart } from './classroom-voice-client';

const HANDOFF_TIMEOUT_MS = 15_000;
let pending: { id: string; media: ClassroomVoiceStart; camera:MediaStream|null; timer: ReturnType<typeof setTimeout>; pagehide: () => void } | undefined;

export function closeTopicVoiceStart({ audioContext, stream }: ClassroomVoiceStart) {
  stream.getTracks().forEach(track => track.stop());
  void audioContext.close().catch(() => {});
}

export async function openTopicVoiceStart(signal: AbortSignal): Promise<ClassroomVoiceStart> {
  if (typeof AudioContext === 'undefined') throw new Error('当前浏览器无法播放课堂语音，请更换浏览器。');
  const audioContext = new AudioContext({ latencyHint: 'interactive' });
  // Both device requests happen inside the start click, before awaiting the classroom API.
  void audioContext.resume().catch(() => {});
  const closeAudio = () => { void audioContext.close().catch(() => {}); };
  signal.addEventListener('abort', closeAudio, { once: true });
  try {
    const stream = await requestClassroomMicrophone();
    if (signal.aborted) {
      stream.getTracks().forEach(track => track.stop());
      signal.throwIfAborted();
    }
    return { audioContext, stream };
  } catch (failure) {
    if (!signal.aborted) closeAudio();
    throw microphoneStartError(failure);
  } finally {
    signal.removeEventListener('abort', closeAudio);
  }
}

export function discardTopicVoiceStart(id: string) {
  const media = takeTopicVoiceStart(id);
  if (media) closeTopicVoiceStart(media);
}

export function offerTopicVoiceStart(id: string, media: ClassroomVoiceStart, camera:MediaStream|null=null) {
  if (pending) discardTopicVoiceStart(pending.id);
  const pagehide = () => discardTopicVoiceStart(id);
  window.addEventListener('pagehide', pagehide, { once: true });
  pending = { id, media, camera, timer: setTimeout(pagehide, HANDOFF_TIMEOUT_MS), pagehide };
}

// The shared topics layout stays mounted across the intended client-side route change.
export function discardTopicVoiceStartOutside(pathname: string | null) {
  if (pending && pathname !== `/topics/classroom/${pending.id}`) discardTopicVoiceStart(pending.id);
}

export function hasTopicVoiceStart(id: string) {
  return pending?.id === id;
}

export function takeTopicCamera(id:string){
  if(pending?.id!==id)return null;
  const stream=pending.camera;pending.camera=null;return stream;
}

export function takeTopicVoiceStart(id: string) {
  if (pending?.id !== id) return undefined;
  pending.camera?.getTracks().forEach(track=>track.stop());
  const { media, timer, pagehide } = pending;
  clearTimeout(timer);
  window.removeEventListener('pagehide', pagehide);
  pending = undefined;
  return media;
}
