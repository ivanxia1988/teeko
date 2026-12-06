export const GPT_DIRECT_SDP_MAX_BYTES = 64 * 1024;

export function isGptDirectAudioSdp(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > GPT_DIRECT_SDP_MAX_BYTES ||
      !/^v=0\r?\n/.test(value) || /\x00|\r(?!\n)/.test(value) ||
      new TextEncoder().encode(value).length > GPT_DIRECT_SDP_MAX_BYTES) return false;
  const media = value.split(/\r?\n/).filter(line => line.startsWith('m='));
  return media.filter(line => line.startsWith('m=audio ')).length === 1 &&
    media.every(line => line.startsWith('m=audio ') || line.startsWith('m=application '));
}
