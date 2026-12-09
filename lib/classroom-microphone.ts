const processing = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
const phone = /iphone|continuity|连续互通|接力麦克风/i;
const builtIn = /macbook|imac|built[ -]?in|internal mic|内[置建]/i;

async function localInput(media: MediaDevices) {
  const devices = await media.enumerateDevices();
  const inputs = devices.filter(d => d.kind === 'audioinput' && d.label);
  const physical = inputs.filter(d => d.deviceId && !['default', 'communications'].includes(d.deviceId) && !phone.test(d.label));
  const preferred = physical.find(d => builtIn.test(d.label)) ?? physical[0];
  if (!preferred && inputs.some(d => phone.test(d.label))) {
    throw new Error('当前浏览器只识别到手机麦克风，请在浏览器的麦克风设置中选择电脑输入设备后再试。');
  }
  return preferred?.deviceId;
}

export async function requestClassroomMicrophone(): Promise<MediaStream> {
  const media = navigator.mediaDevices;
  if (!media?.getUserMedia) throw new Error('当前浏览器无法使用麦克风，请使用 HTTPS 或本机页面。');
  const open = (id?: string) => media.getUserMedia({
    audio: id ? { ...processing, deviceId: { exact: id } } : processing,
    video: false,
  });
  if (!/Mac/i.test(navigator.platform) || navigator.maxTouchPoints > 1 || !media.enumerateDevices) return open();
  const id = await localInput(media);
  if (id) return open(id);

  // Browsers may hide device labels until the first permission grant.
  const initial = await open();
  try {
    const target = await localInput(media);
    const track = initial.getAudioTracks()[0];
    if (target && target !== track?.getSettings().deviceId) {
      initial.getTracks().forEach(t => t.stop());
      return await open(target);
    }
    if (phone.test(track?.label ?? '')) throw new Error('当前浏览器使用了手机麦克风，请选择电脑麦克风后再试。');
    return initial;
  } catch (error) {
    initial.getTracks().forEach(t => t.stop());
    throw error;
  }
}
