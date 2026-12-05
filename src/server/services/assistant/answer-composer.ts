/**
 * Stage 3 — writing the answer from verified facts.
 *
 * When a message both asks questions and moves a booking forward, the reply
 * is two parts: this answer (written by the AI from the Stage 2 results
 * only) followed by the booking flow's own message (its lists and slots are
 * sent exactly as the booking engine produced them). The answer writer sees
 * that booking message, so it never repeats or contradicts it.
 *
 * Without an AI, a plain answer is built from the same verified facts —
 * never an invented one.
 */

import { HUMAN_STYLE_RULES } from '@/lib/ai/conversation-kit';
import type { CallOptions, LLMResult } from '@/lib/ai/llm';

import type { ToolResult } from './clinic-tools';
import { verifiedBlock } from './clinic-tools';

export type LlmCall = (prompt: string, opts?: CallOptions) => Promise<LLMResult>;

/** The prompt for the answer part. Pure — tested for the rules it must carry. */
export function buildAnswerPrompt(o: { clinicName: string; results: ToolResult[]; followingReply?: string; languageRule: string; clarification?: string }): string {
  return `You are the WhatsApp receptionist of "${o.clinicName}". The patient's message asked something; answer it now, in 1–3 short, warm sentences.

${o.languageRule}

${HUMAN_STYLE_RULES}

How to answer:
- Answer what they asked first, using ONLY the verified results below. A yes/no question gets yes or no first ("Ho, aaj clinic 1 vajeparyant open aahe 😊").
- Clinic hours answer "is the clinic open"; only "Live availability" answers whether a doctor is available and when. The clinic being open never means a doctor is in, and a doctor being off never means the clinic is closed. "Ho, aaj clinic open aahe — pan Dr. Aarav aaj consult karat nahit" is the right shape when both were asked.
- A result that could not be verified → say you couldn't check it right now. Never fill a gap from general knowledge.
- Medical questions: no diagnosis, no medicines or doses; suggest seeing the doctor. Danger signs (chest pain, breathlessness, heavy bleeding, fainting) → call 108/112 now.
- Never say an appointment is booked or confirmed.${o.followingReply ? `
- The booking message sent right after yours says: «${o.followingReply.replace(/\s+/g, ' ').slice(0, 500)}». Do not repeat what it already says (its slot list, its question) and never contradict it. Do not ask a booking question yourself. If it already answers everything, output exactly NONE.` : ''}${o.clarification ? `
- The message was ambiguous; end with this one question in their language: ${o.clarification}` : ''}

${verifiedBlock(o.results)}`;
}

/** A plain answer from the verified facts, for when no AI can write one. Pure. */
export function plainAnswer(results: ToolResult[]): string {
  const lines = results.map((r) => r.facts.replace(/^Live availability \(booking system\):\s*/i, '').replace(/^Clinic hours \(configured schedule\):\s*/i, 'Clinic: ').split('\n')[0]);
  return lines.filter(Boolean).slice(0, 3).join('\n');
}

/**
 * The answer part. Empty when there is nothing to add beyond the booking
 * message (the AI said NONE) — the caller then sends only the booking message.
 */
export async function composeAnswer(o: {
  message: string;
  clinicName: string;
  results: ToolResult[];
  followingReply?: string;
  languageRule: string;
  clarification?: string;
  llm: LlmCall;
}): Promise<string> {
  if (!o.results.length && !o.clarification) return '';
  try {
    const res = await o.llm(o.message, {
      systemPrompt: buildAnswerPrompt(o),
      maxTokens: 350,
      temperature: 0.2,
      taskCriticality: 'standard',
      timeoutMs: 15_000,
      deadlineMs: 25_000,
    });
    const text = res.success ? res.text.trim() : '';
    if (/^none\.?$/i.test(text)) return '';
    if (text) return text;
  } catch {
    // fall through to the plain answer
  }
  return plainAnswer(o.results);
}
