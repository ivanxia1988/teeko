"""Review teacher-only PCM from a local Whale GPT Live test. Uses Python stdlib."""

import argparse
from array import array
import json
import math
from pathlib import Path
import sys
import wave


def read_pcm(path):
    with wave.open(str(path), 'rb') as source:
        rate, size = source.getframerate(), source.getnframes()
        if (source.getnchannels(), source.getsampwidth()) != (1, 2):
            raise ValueError(f'{path.name} must be mono PCM16')
        if not 8000 <= rate <= 96000 or not 0 < size <= 180 * rate:
            raise ValueError(f'{path.name} exceeds the expected diagnostic bounds')
        values = array('h', source.readframes(size))
    if sys.byteorder != 'little':
        values.byteswap()
    return rate, values


def milliseconds(sample, rate):
    return round(1000 * sample / rate, 2)


def adjacent_zero_samples(values, start, direction):
    end = start
    while 0 <= end < len(values) and values[end] == 0:
        end += direction
    return abs(end - start)


def clip_candidates(values, rate):
    clipped_count = sum(abs(value) >= 32767 for value in values)
    # Report only exceptional immediate jumps relative to their local waveform.
    # A sharp consonant or a deliberate stop can still produce such a jump.
    stride = max(1, rate // 400)
    spikes = []
    for start in range(1, len(values) - stride, stride):
        end = start + stride
        jumps = [abs(values[i] - values[i - 1]) for i in range(start, end)]
        largest = max(jumps)
        if largest < 8000:
            continue
        index = jumps.index(largest)
        nearby = jumps[:max(0, index - 2)] + jumps[index + 3:]
        if len(nearby) < 2:
            continue
        local_rms = math.sqrt(sum(jump * jump for jump in nearby) / len(nearby))
        if largest >= 6 * local_rms:
            spikes.append({'sample': start + index, 'atMs': milliseconds(start + index, rate),
                           'jumpPcm': largest, 'localDerivativeRms': round(local_rms, 1)})
    spikes = sorted(spikes, key=lambda item: item['jumpPcm'], reverse=True)[:20]
    for spike in spikes:
        sample = spike['sample']
        spike['zeroBeforeMs'] = milliseconds(adjacent_zero_samples(values, sample - 1, -1), rate)
        spike['zeroAfterMs'] = milliseconds(adjacent_zero_samples(values, sample, 1), rate)
    return clipped_count, spikes


def quiet_candidates(values, rate):
    frame = max(1, rate // 200)  # 5 ms blocks
    energy = [math.sqrt(sum(x * x for x in values[i:i + frame]) / frame)
              for i in range(0, len(values) - frame + 1, frame)]
    quiet = []
    start = 0
    while start < len(energy):
        if energy[start] > 10:
            start += 1
            continue
        end = start + 1
        while end < len(energy) and energy[end] <= 10:
            end += 1
        before, after = energy[max(0, start - 4):start], energy[end:end + 4]
        if 5 <= end - start <= 60 and max(before, default=0) >= 500 and max(after, default=0) >= 500:
            quiet.append({'atMs': milliseconds(start * frame, rate),
                          'durationMs': milliseconds((end - start) * frame, rate)})
        start = end
    return quiet[:40]


def packet_boundaries(path):
    if not path.exists():
        return []
    offsets = []
    with path.open(encoding='utf-8') as source:
        for line in source:
            event = json.loads(line)
            offset = event.get('startSample')
            if event.get('stage') == 'upstream_audio_chunk' and isinstance(offset, int) and offset > 0:
                offsets.append(offset)
    return offsets


def summarize(path, packet_offsets=()):
    rate, samples = read_pcm(path)
    clipped_count, spikes = clip_candidates(samples, rate)
    offsets = [offset for offset in packet_offsets if offset < len(samples)]
    if offsets:
        for spike in spikes:
            nearest = min(offsets, key=lambda offset: abs(spike['sample'] - offset))
            spike['distanceToNearestPacketBoundaryMs'] = milliseconds(spike['sample'] - nearest, rate)
    return {'file': path.name, 'sampleRate': rate, 'durationMs': milliseconds(len(samples), rate),
            'clippedSamples': clipped_count, 'candidateIsolatedJumps': spikes,
            'candidateShortQuietRuns': quiet_candidates(samples, rate)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('run', type=Path, help='Local run directory containing upstream.wav and browser.wav')
    args = parser.parse_args()
    print(json.dumps({
        'upstream': summarize(args.run / 'upstream.wav', packet_boundaries(args.run / 'events.ndjson')),
        'browser': summarize(args.run / 'browser.wav'),
        'interpretation': 'Review candidates by listening. Source times are concatenated PCM; browser times include rendered silence. Quiet runs, clipping and isolated jumps are observations, not confirmed audible glitches.'
    }, indent=2))


if __name__ == '__main__':
    main()
