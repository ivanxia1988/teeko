import assert from 'node:assert/strict';
import test from 'node:test';
import { requestClassroomMicrophone } from '../lib/classroom-microphone';

const phone = { kind: 'audioinput', label: 'iPhone 14 Microphone', deviceId: 'phone' };
const mac = { kind: 'audioinput', label: 'MacBook Air麦克风', deviceId: 'mac' };
for (const mode of ['visible', 'hidden', 'phone-only', 'ipad']) {
  test('classroom microphone selection: ' + mode, async t => {
    const requests: (string | undefined)[] = [], stopped: string[] = [];
    t.mock.getter(globalThis, 'navigator', () => ({
      platform: 'MacIntel', maxTouchPoints: mode === 'ipad' ? 5 : 0,
      mediaDevices: {
        enumerateDevices: async () => mode === 'hidden' && !requests.length ? [] : mode === 'phone-only' ? [phone] : [{ ...phone, deviceId: 'default' }, phone, mac],
        getUserMedia: async ({audio, video}: {audio: {deviceId?: {exact: string}}; video: boolean}) => {
          assert.equal(video, false);
          const id = audio.deviceId?.exact;
          requests.push(id);
          const d = id === 'mac' ? mac : phone;
          const track = { label: d.label, getSettings: () => ({deviceId: d.deviceId}), stop: () => stopped.push(d.deviceId) };
          return {getAudioTracks: () => [track], getTracks: () => [track]};
        },
      },
    }) as unknown as Navigator);
    if (mode === 'phone-only') {
      await assert.rejects(requestClassroomMicrophone(), /电脑输入/);
      assert.deepEqual(requests, []);
      return;
    }
    const stream = await requestClassroomMicrophone();
    assert.equal(stream.getAudioTracks()[0].label, mode === 'ipad' ? phone.label : mac.label);
    assert.deepEqual(requests, mode === 'hidden' ? [undefined,'mac'] : [mode === 'ipad' ? undefined : 'mac']);
    assert.deepEqual(stopped, mode === 'hidden' ? ['phone'] : []);
  });
}
