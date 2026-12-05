import { beforeEach, describe, expect, it, vi } from 'vitest';

const llm = vi.hoisted(() => ({
  callLLM: vi.fn(),
  uploadGeminiFile: vi.fn(),
  deleteGeminiFile: vi.fn(),
}));

vi.mock('@/lib/ai/llm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/llm')>();
  return { ...actual, callLLM: llm.callLLM, uploadGeminiFile: llm.uploadGeminiFile, deleteGeminiFile: llm.deleteGeminiFile };
});

import { GEMINI_INLINE_MAX_BYTES } from '@/lib/ai/llm';
import { MAX_AUDIO_BASE64_CHARS } from '@/lib/healthcare/audio';
import { buildExtractionPrompt, buildTranscriptionPrompt, clipTranscript, transcribeAudio } from './consultation.service';

const ok = { success: true, text: 'Doctor: What happened?\nPatient: बुखार है तीन दिन से.', debugLogs: [], tokensUsed: 1, model: 'gemini-pro-latest' };

describe('voice prescription transcription', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    llm.callLLM.mockResolvedValue(ok);
    llm.uploadGeminiFile.mockResolvedValue({ uri: 'https://files/x', name: 'files/x' });
    llm.deleteGeminiFile.mockResolvedValue(undefined);
  });

  it('asks for every speaker, labelled doctor / patient, quiet voices included', () => {
    const p = buildTranscriptionPrompt();
    expect(p).toContain('Transcribe EVERY speaker');
    expect(p).toMatch(/"Doctor:", "Patient:"/);
    expect(p).toContain('farther from the microphone');
    expect(p).not.toContain("doctor's clinical dictation");
  });

  it('sends a short recording inline with room for a long conversation', async () => {
    const out = await transcribeAudio({ audioBase64: 'A'.repeat(4000), mimeType: 'audio/wav' });
    expect(out.text).toContain('Patient:');
    const [, opts] = llm.callLLM.mock.calls[0];
    expect(opts.attachments).toEqual([{ mimeType: 'audio/wav', data: 'A'.repeat(4000) }]);
    expect(opts.maxTokens).toBeGreaterThanOrEqual(12_000);
    expect(llm.uploadGeminiFile).not.toHaveBeenCalled();
  });

  it('sends a recording over the inline limit through the File API and deletes it', async () => {
    const big = 'A'.repeat(Math.ceil((GEMINI_INLINE_MAX_BYTES * 4) / 3) + 400);
    await transcribeAudio({ audioBase64: big, mimeType: 'audio/wav;codec=1' });
    expect(llm.uploadGeminiFile).toHaveBeenCalledWith(expect.any(Buffer), 'audio/wav', 'consultation-recording');
    expect(llm.callLLM.mock.calls[0][1].attachments).toEqual([{ mimeType: 'audio/wav', fileUri: 'https://files/x' }]);
    expect(llm.deleteGeminiFile).toHaveBeenCalledWith('files/x');
  });

  it('rejects a recording longer than the limit before calling the AI', async () => {
    await expect(transcribeAudio({ audioBase64: 'A'.repeat(MAX_AUDIO_BASE64_CHARS + 4), mimeType: 'audio/wav' })).rejects.toThrow('up to 15 minutes');
    expect(llm.callLLM).not.toHaveBeenCalled();
  });
});

describe('voice prescription extraction prompt', () => {
  it("uses the patient's words for the complaint, but only the doctor's for medicines", () => {
    const p = buildExtractionPrompt('Doctor: Kya hua?\nPatient: Teen din se bukhar hai.\nDoctor: Paracetamol 650 twice daily for 3 days.');
    expect(p).toContain('from what the PATIENT or attendant says');
    expect(p).toContain('come ONLY from the DOCTOR');
    expect(p).toContain('Patient: Teen din se bukhar hai.');
  });

  it('keeps the start and the end of a long conversation (the prescription comes last)', () => {
    const long = `Patient: fever since Monday. ${'filler talk. '.repeat(5000)}Doctor: Paracetamol 650 mg twice daily.`;
    const clipped = clipTranscript(long);
    expect(clipped.length).toBeLessThan(40_100);
    expect(clipped.startsWith('Patient: fever since Monday.')).toBe(true);
    expect(clipped.endsWith('Doctor: Paracetamol 650 mg twice daily.')).toBe(true);
    expect(clipTranscript('short')).toBe('short');
  });
});
