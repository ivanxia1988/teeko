import type { TopicMarkCue } from './topic-speech-mark';

type DirectCue = TopicMarkCue & { playbackId: number };

/** A browser can observe this RTP output near a cue, but cannot attest the backend PCM sample. */
export class DirectTopicMarkReceipts {
  private pending = new Map<string, { cue: DirectCue; issued: number }>();
  constructor(private readonly now = () => performance.now()) {}

  offer(cue: TopicMarkCue, playbackId: number, send: (event: DirectCue) => boolean) {
    if (!Number.isSafeInteger(playbackId) || playbackId < 1) return;
    const direct = { ...cue, playbackId };
    if (send(direct)) this.pending.set(cue.objectId, { cue: direct, issued: this.now() });
  }

  accept(event: Record<string, unknown>, currentContext: string, playbackId: number): DirectCue | null {
    if (event.type !== 'topic.mark.observed' || Object.keys(event).length !== 6 || typeof event.objectId !== 'string') return null;
    const pending = this.pending.get(event.objectId);
    if (!pending) return null;
    const { cue, issued } = pending;
    if (cue.contextKey !== currentContext || cue.playbackId !== playbackId || this.now() - issued > 3000) {
      this.pending.delete(cue.objectId);
      return null;
    }
    if (event.contextKey !== cue.contextKey || event.streamId !== cue.streamId || event.sample !== cue.sample || event.playbackId !== cue.playbackId) return null;
    this.pending.delete(cue.objectId);
    return cue;
  }

  clear() { this.pending.clear(); }
}
