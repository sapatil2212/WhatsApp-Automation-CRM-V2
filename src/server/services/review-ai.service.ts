/**
 * AI review drafting for the Google Review module.
 *
 * Uses the shared `callLLM` (same provider cascade as every other AI
 * feature). The AI only helps the customer put their OWN experience into
 * words: it must not invent experiences, inflate sentiment or add claims the
 * customer did not make. Low ratings stay critical.
 */

import { callLLM, parseJSONFromLLM } from '@/lib/ai/llm';
import { LANGUAGE_NAME, MAX_REVIEW_CHARS, type ReviewLanguage } from '@/lib/reviews/constants';

export interface DraftBusiness {
  /** Used to keep drafts unique across customers of the same business. */
  id?: string;
  name: string;
  category?: string | null;
  description?: string | null;
  services?: string[];
}

export interface AiOutcome<T> {
  value: T;
  tokensUsed: number;
}

/** A generated draft is 3 to 4 sentences: roughly this many characters. */
export const DRAFT_MIN_CHARS = 120;
export const DRAFT_MAX_CHARS = 480;
/** Drafts sharing more than this share of word pairs count as repeats. */
const MAX_SIMILARITY = 0.45;
/** Recent drafts remembered per business, so the next customer gets different ones. */
const HISTORY_SIZE = 40;

const POSITIVE_WORDS = /\b(excellent|amazing|fantastic|perfect|outstanding|best ever|highly recommend|wonderful|superb|love(?:d)? it|five stars?)\b/i;
const BAD_CONTENT = /(https?:\/\/|www\.|@\w+\.\w+|\+?\d[\d\s-]{8,}|#\w+)/i;

function sentimentRule(rating: number): string {
  if (rating <= 2) return `The customer rated ${rating} out of 5. This is a NEGATIVE experience. Write honestly and politely about what went wrong, using only what they said. Do NOT add praise, thanks or recommendations.`;
  if (rating === 3) return `The customer rated 3 out of 5. This is a MIXED experience. Keep the tone balanced: mention good and not-so-good points only if the customer said them.`;
  if (rating === 4) return `The customer rated 4 out of 5. This is a POSITIVE experience with room for improvement. Do not oversell.`;
  return `The customer rated 5 out of 5. This is a very positive experience, but do not exaggerate beyond what they said.`;
}

/** How each draft should differ, so three drafts never read alike. */
const ANGLES = [
  'open with how the customer felt overall, then why',
  'open with why they came to this business, then how it went',
  'open with the part that stood out most to them',
  'open with a short, casual remark, as people talk to a friend',
  'open with the outcome, then a word about the place or the people',
  'open with whether they would come back or tell others, then why',
];

/** Extra guidance per language, so drafts read like a real local customer. */
const LANGUAGE_STYLE: Partial<Record<ReviewLanguage, string>> = {
  hinglish:
    'Write the way people in India actually type reviews on their phone: everyday Hindi in Roman letters mixed naturally with common English words (for example "experience", "staff", "service", "appointment"). Casual and warm, like "Bahut accha experience raha" or "Staff ne properly guide kiya". Not formal or shuddh Hindi, not Devanagari, not a word-by-word translation of English, no "Namaste" openings.',
  hi: 'Simple everyday Hindi, as people speak it, not formal or literary.',
  mr: 'Simple everyday Marathi, as people speak it, not formal or literary.',
  en: 'Plain, simple Indian English, as people type it on a phone.',
};

/** Picks `count` different angles, in a random order. */
export function pickAngles(count: number, random: () => number = Math.random): string[] {
  const pool = [...ANGLES];
  const out: string[] = [];
  while (out.length < count && pool.length) out.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
  return out;
}

export function buildDraftPrompt(input: {
  business: DraftBusiness;
  rating: number;
  feedback: string;
  language: ReviewLanguage;
  count: number;
  /** Recent drafts for this business: the new ones must not resemble them. */
  avoid?: string[];
  angles?: string[];
}): string {
  const { business, rating, feedback, language, count } = input;
  const services = (business.services ?? []).slice(0, 12).join(', ');
  const angles = input.angles ?? pickAngles(count);
  const avoid = (input.avoid ?? []).slice(-6);
  return `You help a real customer write their OWN Google review. You are not writing marketing copy.
Business: ${business.name}${business.category ? ` (${business.category})` : ''}
${business.description ? `About: ${business.description.slice(0, 400)}\n` : ''}${services ? `Services: ${services}\n` : ''}
${sentimentRule(rating)}
Customer's own words:
"""${feedback.trim().slice(0, 1200) || '(no details given, rating only)'}"""

RULES (strict):
- Write in ${LANGUAGE_NAME[language]}. ${LANGUAGE_STYLE[language] ?? ''}
- Each draft is 3 to 4 sentences (about ${DRAFT_MIN_CHARS} to ${DRAFT_MAX_CHARS} characters), so it reads as 3 to 4 lines on a phone.
- Make it clearly about THIS business: refer to what kind of place it is${business.category ? ` (${business.category})` : ''} in your own words, and to a service from the list only if the customer mentioned it.
- Use the customer's own words for every specific fact. Never invent a staff name, price, date, treatment, product, result or event they did not state. If they gave few details, fill the lines with their overall impression and the rating's feeling (for example whether they would visit again), not with made-up specifics.
- Sound like a real person: first person, simple words, varied sentence length, one small personal touch. No keyword stuffing, no hashtags, no emojis, no links, no phone numbers, no list formatting.
- Do not copy the business description. Mention the business name at most once, and only if it reads naturally.
- Every draft must be unique in opening words, structure and vocabulary:
${angles.map((a, i) => `  Draft ${i + 1}: ${a}.`).join('\n')}
${avoid.length ? `- Other customers already got these drafts. Do NOT reuse their openings, phrases or structure:\n${avoid.map((d) => `  - "${d.slice(0, 160)}"`).join('\n')}\n` : ''}- Keep the customer's sentiment exactly. Do not make it more positive or more negative.
Return JSON only: {"drafts":[${Array.from({ length: count }, () => '""').join(',')}]}`;
}

/** Word-pair overlap between two texts (0 = nothing shared, 1 = same). */
export function draftSimilarity(a: string, b: string): number {
  const pairs = (t: string) => {
    const w = t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
    const set = new Set<string>();
    for (let i = 0; i < w.length - 1; i++) set.add(`${w[i]} ${w[i + 1]}`);
    return set;
  };
  const x = pairs(a);
  const y = pairs(b);
  if (!x.size || !y.size) return a.trim().toLowerCase() === b.trim().toLowerCase() ? 1 : 0;
  let shared = 0;
  for (const p of x) if (y.has(p)) shared++;
  return shared / Math.min(x.size, y.size);
}

// ── per-business memory of recent drafts ─────────────────────────────

interface HistoryStore {
  __reviewDraftHistory?: Map<string, string[]>;
}

function history(): Map<string, string[]> {
  const g = globalThis as unknown as HistoryStore;
  if (!g.__reviewDraftHistory) g.__reviewDraftHistory = new Map();
  return g.__reviewDraftHistory;
}

function historyKey(business: DraftBusiness): string {
  return business.id || business.name.toLowerCase();
}

export function recentDrafts(business: DraftBusiness): string[] {
  return history().get(historyKey(business)) ?? [];
}

export function rememberDrafts(business: DraftBusiness, drafts: string[]): void {
  const key = historyKey(business);
  const list = [...(history().get(key) ?? []), ...drafts].slice(-HISTORY_SIZE);
  history().set(key, list);
}

/** Test hook. */
export function __clearDraftHistory(): void {
  history().clear();
}

export function cleanDrafts(
  raw: unknown,
  rating: number,
  limit: number,
  options: { minChars?: number; avoid?: string[] } = {},
): string[] {
  const list = Array.isArray(raw) ? raw : [];
  const minChars = options.minChars ?? 8;
  const avoid = options.avoid ?? [];
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const text = item.replace(/\s+/g, ' ').trim().slice(0, MAX_REVIEW_CHARS);
    if (text.length < minChars) continue;
    if (BAD_CONTENT.test(text)) continue;
    if (rating <= 2 && POSITIVE_WORDS.test(text)) continue; // never turn a bad experience into praise
    // Unique: not a repeat of another draft here or of one another customer got.
    if ([...out, ...avoid].some((other) => draftSimilarity(text, other) > MAX_SIMILARITY)) continue;
    out.push(text);
    if (out.length >= limit) break;
  }
  return out;
}

export async function generateDrafts(input: { business: DraftBusiness; rating: number; feedback: string; language: ReviewLanguage; count?: number }): Promise<AiOutcome<string[]>> {
  const count = Math.min(Math.max(input.count ?? 3, 1), 3);
  const avoid = recentDrafts(input.business);
  const res = await callLLM(buildDraftPrompt({ ...input, count, avoid }), { jsonMode: true, maxTokens: 1400, temperature: 0.9, taskCriticality: 'standard' });
  if (!res.success) throw new Error('The AI assistant is unavailable right now. You can write your review yourself.');
  const parsed = parseJSONFromLLM<{ drafts?: unknown }>(res.text);
  // Prefer full-length drafts unlike recent ones; relax step by step rather than show nothing.
  let drafts = cleanDrafts(parsed?.drafts, input.rating, count, { minChars: DRAFT_MIN_CHARS, avoid });
  if (!drafts.length) drafts = cleanDrafts(parsed?.drafts, input.rating, count, { minChars: DRAFT_MIN_CHARS });
  if (!drafts.length) drafts = cleanDrafts(parsed?.drafts, input.rating, count);
  if (!drafts.length) throw new Error('The AI could not prepare a draft. Please add a few more words or try again.');
  rememberDrafts(input.business, drafts);
  return { value: drafts, tokensUsed: res.tokensUsed ?? 0 };
}

export type TransformKind = 'translate' | 'shorten' | 'expand';

export async function transformDraft(input: { kind: TransformKind; text: string; language: ReviewLanguage; rating: number }): Promise<AiOutcome<string>> {
  const task =
    input.kind === 'translate'
      ? `Translate the review into ${LANGUAGE_NAME[input.language]}. Keep the meaning and sentiment exactly.`
      : input.kind === 'shorten'
        ? `Shorten the review to about half its length in ${LANGUAGE_NAME[input.language]}. Keep every fact and the same sentiment.`
        : `Expand the review slightly in ${LANGUAGE_NAME[input.language]} for readability (at most 2 more sentences). Do NOT add any new fact, detail or feeling that is not already in the text.`;
  const prompt = `${task}
${sentimentRule(input.rating)}
Review:
"""${input.text.slice(0, MAX_REVIEW_CHARS)}"""
Rules: first person, natural, no emojis, no links, no hashtags, at most ${MAX_REVIEW_CHARS} characters.
Return JSON only: {"text":""}`;
  const res = await callLLM(prompt, { jsonMode: true, maxTokens: 900, temperature: 0.4, taskCriticality: 'standard' });
  if (!res.success) throw new Error('The AI assistant is unavailable right now.');
  const parsed = parseJSONFromLLM<{ text?: unknown }>(res.text);
  const cleaned = cleanDrafts([parsed?.text], input.rating, 1);
  if (!cleaned.length) throw new Error('The AI could not process that text. Please try again.');
  return { value: cleaned[0], tokensUsed: res.tokensUsed ?? 0 };
}