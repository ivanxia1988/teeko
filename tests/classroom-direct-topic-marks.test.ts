import assert from 'node:assert/strict';
import test from 'node:test';
import { DirectTopicMarkReceipts } from '../lib/server/classroom-direct-topic-marks';

test('only the displayed current RTP cue can acknowledge observed audio once', () => {
  let now = 0;
  const receipts = new DirectTopicMarkReceipts(() => now);
  const cue = { type:'topic.mark' as const, contextKey:'lesson:1:0', objectId:'whale', streamId:'stream', sample:2400 };
  const event = { ...cue, type: 'topic.mark.observed', playbackId: 2 };
  for (const mode of ['unsent','expired','scope','interrupt','forged','exact','clear']) {
    receipts.offer(cue, 2, () => mode !== 'unsent');
    if (mode === 'clear') receipts.clear();
    if (mode === 'expired') now += 3001;
    const result = receipts.accept(mode === 'forged' ? { ...event, sample: 1500 } : event, mode === 'scope' ? 'lesson:1:1' : cue.contextKey, mode === 'interrupt' ? 3 : 2);
    assert.equal(result?.objectId ?? null, mode === 'exact' ? 'whale' : null, mode);
    if (mode === 'exact') assert.equal(receipts.accept(event,cue.contextKey,2),null);
    receipts.clear();
  }
});
