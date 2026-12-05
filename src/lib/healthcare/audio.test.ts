import { describe, expect, it } from 'vitest';

import { encodeWav, MAX_AUDIO_BASE64_CHARS, MAX_RECORDING_SECONDS, normalizePeak, ROOM_AUDIO_CONSTRAINTS, SPEECH_SAMPLE_RATE } from './audio';

describe('room recording settings', () => {
  it('keeps the patient: no browser noise suppression or echo cancellation, auto gain on', () => {
    expect(ROOM_AUDIO_CONSTRAINTS).toMatchObject({ noiseSuppression: false, echoCancellation: false, autoGainControl: true });
  });

  it('accepts a full-length recording as base64 WAV', () => {
    const wavBytes = 44 + MAX_RECORDING_SECONDS * SPEECH_SAMPLE_RATE * 2;
    expect(Math.ceil(wavBytes / 3) * 4).toBeLessThanOrEqual(MAX_AUDIO_BASE64_CHARS);
  });
});

describe('normalizePeak', () => {
  it('lifts a quiet recording to the target peak', () => {
    const out = normalizePeak(Float32Array.from([0.1, -0.2, 0.05]));
    expect(Math.max(...Array.from(out, Math.abs))).toBeCloseTo(0.95, 5);
    expect(out[0]).toBeCloseTo(0.475, 5); // relative levels kept
  });

  it('caps the gain so near-silence is not blown up into hiss', () => {
    const out = normalizePeak(Float32Array.from([0.001, -0.002]));
    expect(out[1]).toBeCloseTo(-0.02, 6);
  });

  it('leaves silence and already-normal audio alone', () => {
    const silence = new Float32Array(4);
    expect(normalizePeak(silence)).toBe(silence);
    const loud = Float32Array.from([0.95, -0.5]);
    expect(normalizePeak(loud)).toBe(loud);
  });
});

describe('encodeWav', () => {
  it('writes a 16 kHz mono 16-bit PCM WAV', () => {
    const buf = encodeWav(Float32Array.from([0, 1, -1, 2]));
    const v = new DataView(buf);
    const tag = (o: number) => String.fromCharCode(...new Uint8Array(buf, o, 4));
    expect(tag(0)).toBe('RIFF');
    expect(tag(8)).toBe('WAVE');
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getUint32(24, true)).toBe(16_000);
    expect(v.getUint16(34, true)).toBe(16);
    expect(v.getUint32(40, true)).toBe(8);
    expect([0, 1, 2, 3].map((i) => v.getInt16(44 + i * 2, true))).toEqual([0, 32767, -32767, 32767]); // clipped, not wrapped
  });
});
