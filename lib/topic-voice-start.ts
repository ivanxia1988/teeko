import { microphoneStartError, requestClassroomMicrophone, type ClassroomVoiceStart } from './classroom-voice-client';

const HANDOFF_TIMEOUT_MS = 15_000;
let pending: { id: string; media: ClassroomVoiceStart; timer: ReturnType<typeof setTimeout> } | undefined;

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

export function offerTopicVoiceStart(id: string, media: ClassroomVoiceStart) {
  if (pending) discardTopicVoiceStart(pending.id);
  pending = { id, media, timer: setTimeout(() => discardTopicVoiceStart(id), HANDOFF_TIMEOUT_MS) };
}

export function hasTopicVoiceStart(id: string) {
  return pending?.id === id;
}

export function takeTopicVoiceStart(id: string) {
  if (pending?.id !== id) return undefined;
  const { media, timer } = pending;
  clearTimeout(timer);
  pending = undefined;
  return media;
}
