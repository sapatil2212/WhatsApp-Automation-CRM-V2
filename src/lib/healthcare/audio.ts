/**
 * Audio helpers for the voice prescription (consultation room recording).
 * Pure functions, shared by the browser recorder and the server checks.
 */

/** Speech is sent to the transcriber as 16 kHz mono 16-bit WAV. */
export const SPEECH_SAMPLE_RATE = 16_000;

/** Longest consultation recording accepted (15 minutes). */
export const MAX_RECORDING_SECONDS = 15 * 60;

/** Largest base64 WAV the server accepts: MAX_RECORDING_SECONDS of 16 kHz 16-bit mono, plus slack. */
export const MAX_AUDIO_BASE64_CHARS = Math.ceil(((MAX_RECORDING_SECONDS + 30) * SPEECH_SAMPLE_RATE * 2 + 44) / 3) * 4;

/**
 * Microphone settings for a doctor and a patient talking across a desk.
 * Browser noise suppression is tuned for one close speaker (a video call)
 * and treats a quieter voice further away as noise, so it is off. Echo
 * cancellation only matters when a speaker plays the far end of a call;
 * here it only adds ducking, so it is off too. Auto gain stays on to lift
 * the quieter voice.
 */
export const ROOM_AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: true,
  channelCount: 1,
};

/**
 * Scales a recording so its loudest sample reaches `target`, with the gain
 * capped at `maxGain` so near-silence is not blown up into hiss. Runs after
 * the compressor, which already brought the quieter speaker closer to the
 * louder one.
 */
export function normalizePeak(pcm: Float32Array, target = 0.95, maxGain = 10): Float32Array {
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) {
    const a = Math.abs(pcm[i]);
    if (a > peak) peak = a;
  }
  if (peak === 0) return pcm;
  const gain = Math.min(target / peak, maxGain);
  if (Math.abs(gain - 1) < 0.01) return pcm;
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] * gain;
  return out;
}

/** Encodes mono float samples (-1..1) as a 16-bit PCM WAV file. */
export function encodeWav(pcm: Float32Array, rate = SPEECH_SAMPLE_RATE): ArrayBuffer {
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF');
  v.setUint32(4, 36 + pcm.length * 2, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, 'data');
  v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, pcm[i])) * 0x7fff), true);
  return buf;
}
