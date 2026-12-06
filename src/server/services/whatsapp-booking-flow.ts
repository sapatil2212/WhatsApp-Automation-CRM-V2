/**
 * Conversational WhatsApp appointment booking for clinics.
 *
 * Works like a receptionist chatting, not a form: every message is mined for
 * whatever the patient already said — name, age, department, doctor, date,
 * time — and only the details still missing are asked for, in plain words.
 *
 *   "Hi, I want to book for tomorrow"      → asks name + age + doctor at once
 *   "Swapnil Patil 26"                      → name and age in one go
 *   "Dentist" / "Dr. Patil" / "2"           → list pick, name or specialty
 *   "20 nov", "kal", "5:30 pm", "shaam 6"   → dates and times in free text
 *
 * The department question appears only when the clinic has configured
 * departments with more than one choice; a single doctor is picked
 * automatically. Picking a free slot books the appointment.
 *
 * State lives in `Conversation.bookingState` ({ flow: 'wizard', ... }). Step
 * logic is pure; lookups (and the optional LLM extractor for messy
 * messages) come through the `FlowData` port, so it is unit-tested without
 * a database or network.
 */

import type { Intent, Lookup } from './assistant/intents';

export type Field = 'patient' | 'department' | 'doctor' | 'date' | 'time' | 'confirm_booking' | 'appointment' | 'confirm_cancel';
export type Lang = 'en' | 'hi';

export interface WizardState {
  flow: 'wizard';
  updatedAt: number;
  invalid: number;
  lang: Lang;
  name?: string;
  age?: string;
  departmentId?: string;
  departmentName?: string;
  doctorId?: string;
  doctorName?: string;
  date?: string;
  time?: string;
  /** Time mentioned before the slots were known ("17:00", or "05:00?" when am/pm was not said). */
  wantedTime?: string;
  /** What we asked last, and the values behind any numbered list shown. */
  awaiting?: Field;
  /** 'reschedule' / 'cancel' when managing an existing appointment. */
  mode?: 'book' | 'reschedule' | 'cancel';
  /** The existing appointment being rescheduled or cancelled. */
  targetId?: string;
  targetLabel?: string;
  options?: string[];
  /** Follow-up reminders sent while the patient was away (see booking-followup.ts). */
  reminders?: number;
  /** When the last reminder went out (ms). */
  remindedAt?: number;
  /** The patient message (createdAt ms) the reminder cycle belongs to. */
  reminderFor?: number;
  /** Dates the patient said they cannot come ("Monday se Wednesday tak nahi"). */
  excludedDates?: string[];
  /** Weekdays (0 = Sunday) the patient never wants ("any day except Sunday"). */
  excludedWeekdays?: number[];
  /** Only suggest dates from this day on (set by "busy till Wednesday"). */
  after?: string;
  /** Preferred part of the day ("Thursday morning"). */
  partOfDay?: PartOfDay;
  /** The booking was paused for a side question; the next reply may be "yes, continue". */
  paused?: boolean;
}

export type PartOfDay = 'morning' | 'afternoon' | 'evening';

export interface FlowDepartment {
  id: string;
  name: string;
  doctorCount: number;
}
export interface FlowDoctor {
  id: string;
  name: string;
  departmentIds: string[];
  specialization: string | null;
  qualification: string | null;
  experience: string | null;
  fee: number;
}
export interface FlowDay {
  date: string;
  slots: string[];
  closedReason: string | null;
}

/** Loose fields an extractor (rules or LLM) found in a message. */
export interface Extracted {
  name?: string;
  age?: string;
  department?: string;
  doctor?: string;
  date?: string;
  time?: string;
  isQuestion?: boolean;
  /** A pick from the list we showed ("1st", "pehla wala", "second one"), 1-based. */
  option?: number;
  /** Dates (YYYY-MM-DD) the patient cannot come. */
  unavailable?: string[];
  /** The patient is busy until the day before this date (YYYY-MM-DD). */
  notBefore?: string;
  partOfDay?: PartOfDay;
  /** None of the offered dates / times suit them. */
  noneSuit?: boolean;
  /** They want to stop booking. */
  stop?: boolean;
  /** A question in the same message that is not about the booking details (fee, address…). */
  question?: string;
  /** Weekdays (0 = Sunday) the patient never wants: "any day except Sunday". */
  exceptWeekdays?: number[];
  /** `notBefore` is a wish ("after Monday"), not a day ruled out. */
  notBeforeWanted?: boolean;
  /** Stage 1: everything the message means (several intents possible). */
  intents?: Intent[];
  /** Stage 1: backend lookups needed to answer it. */
  lookups?: Lookup[];
  /** Stage 1: the one question to ask when the message is genuinely ambiguous. */
  clarification?: string;
}
type Found = Extracted & { meridiem?: boolean; negated?: boolean };

export interface FlowData {
  clinicName: string;
  contactName: string | null;
  today: string;
  /** Configured, active departments only (empty when the clinic has none). */
  departments(): Promise<FlowDepartment[]>;
  doctors(): Promise<FlowDoctor[]>;
  availability(doctorId: string, from: string, days: number): Promise<FlowDay[]>;
  /** Optional AI extractor for messages the rules can't read. */
  /** The patient's upcoming scheduled appointments (for cancel / reschedule). */
  upcoming?(): Promise<UpcomingAppointment[]>;
  extract?(message: string, hint: ExtractHint): Promise<Extracted | null>;
  /** `extract` already ran for this message (Stage 1) and is cached: always use its reading. */
  understandsEveryMessage?: boolean;
}

/** What the AI reader is told about the conversation so far. */
export interface ExtractHint {
  today: string;
  departments: string[];
  doctors: string[];
  /** What we asked last. */
  awaiting?: Field;
  /** The numbered list we showed with that question, in order. */
  offered?: string[];
  /** Booking details already known (do not ask again). */
  known?: string;
}

export interface UpcomingAppointment {
  id: string;
  ref: string;
  doctorId: string | null;
  doctorName: string | null;
  departmentId: string | null;
  date: string;
  time: string;
  patientName: string | null;
  patientAge: string | null;
}

export type FlowResult =
  /** `aside`: a side question asked in the same message, to be answered before `text`. */
  | { kind: 'reply'; text: string; state: WizardState; aside?: string }
  | { kind: 'exit'; text: string }
  /** Not about the booking — let the regular AI answer (state kept when given). */
  | { kind: 'release'; state?: WizardState }
  /** Book a new appointment — or move `state.targetId` when mode is 'reschedule'. */
  | { kind: 'book'; state: WizardState; aside?: string }
  | { kind: 'cancel'; state: WizardState };

export const WIZARD_TTL_MS = 30 * 60 * 1000;
const MAX_INVALID = 3;
const DATE_LOOKAHEAD_DAYS = 21;
const SLOTS_SHOWN = 24;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NUM_EMOJI = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];
const MONTH_RE = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

// ── intent & session ─────────────────────────────────────────────────

/** "I want to book", "appointment chahiye", "doctor ko dikhana hai"… but not cancel/reschedule/fee questions. */
export function isBookingRequest(text: string): boolean {
  const t = text.toLowerCase();
  if (/\b(cancel\w*|reschedul\w*|postpon\w*|prepon\w*|change|shift|status|fees?|price|cost|charges?|timings?)\b/.test(t)) return false;
  return (
    /\b(book|booking|appointment|appoinment|apointment|appt|schedule|consult|consultation|visit)\b/.test(t) ||
    /(milna|dikhana|dikhane|checkup|check-up|check up|dakhvaycha|dakhvaych|tapasni)\b/.test(t) ||
    // Native-script spellings (Marathi/Hindi/Gujarati…): "अपॉइंटमेंट", "बुक करायची", "दाखवायचे".
    /(अपॉइ|अपॉई|अपोइ|अपाइ|एपॉइ|ऍपॉ|अपॉंट|बुक कर|बुकिंग|दाखवाय|दिखाना|दिखाने|तपासणी|चेकअप|એપોઇ|એપોઈ|બુક|অ্যাপয়|அப்பாயின்|అపాయిం|ಅಪಾಯಿಂ)/.test(text)
  );
}

const APPT_WORDS = /(appoint|appoinment|apointment|appt|booking|visit|slot)/;
/** "cancel my appointment", "appointment cancel karna hai". */
export function isCancelRequest(text: string): boolean {
  const t = text.toLowerCase();
  const cancelWord = /\bcancel\w*\b/.test(t) || /(रद्द|कॅन्सल|कैंसल)/.test(t);
  return cancelWord && (APPT_WORDS.test(t) || /(अपॉ|अपो|भेट)/.test(t) || t.split(/\s+/).length <= 4);
}
/** "reschedule", "change my appointment time", "appointment postpone karna hai". */
export function isRescheduleRequest(text: string): boolean {
  const t = text.toLowerCase();
  if (/\b(reschedul\w*|re-schedul\w*|postpon\w*|prepon\w*)\b/.test(t)) return true;
  return /\b(change|shift|move|badalna|badal)\b/.test(t) && (APPT_WORDS.test(t) || /\b(date|time|timing)\b/.test(t));
}

/** A booking we reminded the patient about can be resumed for a day (WhatsApp's reply window). */
export const REMINDED_WIZARD_TTL_MS = 24 * 60 * 60 * 1000;

export function isActiveWizard(v: unknown, now = Date.now()): v is WizardState {
  if (!v || typeof v !== 'object') return false;
  const s = v as Partial<WizardState>;
  if (s.flow !== 'wizard' || typeof s.updatedAt !== 'number') return false;
  const ttl = s.reminders ? REMINDED_WIZARD_TTL_MS : WIZARD_TTL_MS;
  return now - s.updatedAt < ttl;
}

const YES_AFTER_REMINDER = /^(yes|yeah|yep|ya|yup|ok|okay|okk|sure|continue|go ahead|haan|han|ha|ho|hoy|chalel|chalega|theek hai|thik hai|ji|ji haan|haan ji|bilkul|nakki|👍)\W*$/i;
/** A clear "yes" to the booking read-back. */
const CONFIRM_YES =
  /^(?:yes|y|yeah|yep|ya|yup|ok|okay|okk|sure|confirm|confirmed|go ahead|done|perfect|haan|han|ha|ho|hoy|ji|ji haan|haan ji|chalel|chalega|theek hai|thik hai|book|book it|book karo|book kar do|book kara|kar do|kardo|👍|✅)(?:[\s,]+(?:please|pls|plz|ji|na|kara|karo|it|book|kar do|confirm))*[\s!.।]*$/i;
const YES_AFTER_REMINDER_NATIVE = /^(हो|होय|हाँ|हां|जी|ठीक आहे|ठीक है|चालेल|चलेगा|नक्की|बिल्कुल)[\s!.।]*$/;
const NO_AFTER_REMINDER = /^(no|nope|nah|not now|later|nahi|nahin|nako|nko|rehne do|rahu de|abhi nahi|nantar)\W*$/i;
const NO_AFTER_REMINDER_NATIVE = /^(नको|नाही|नहीं|नही|नंतर|बाद में|रहने दो|राहू दे)[\s!.।]*$/;

const HINGLISH = /\b(hai|hain|kal|parso|chahiye|chaiye|karna|krna|karni|mujhe|muje|mera|meri|naam|umar|umr|saal|kab|kya|haan|nahi|aap|dikhana|baje|subah|shaam|sham|ji)\b/;
export function detectLang(text: string, fallback: Lang = 'en'): Lang {
  const t = text.toLowerCase();
  if (/[ऀ-ॿ]/.test(t) || HINGLISH.test(t)) return 'hi';
  if (/\b(the|please|want|need|my|is|am|book|appointment|tomorrow|today)\b/.test(t)) return 'en';
  return fallback;
}

const isCancel = (t: string) =>
  t.split(/\s+/).length <= 4 &&
  (/^(cancel|stop|exit|quit|no thanks|nahi chahiye|rehne do|band karo|nako|nko|rahu de|rahude|cancel kara|cancel karo)\b/.test(t) ||
    /^(नको|रद्द|राहू दे|रहने दो|नहीं चाहिए|बंद करो|कॅन्सल|कैंसल)/.test(t));
const looksLikeQuestion = (raw: string) =>
  /\?\s*$/.test(raw) ||
  /^(what|how|where|when|which|why|who|is|are|do|does|can|kya|kab|kaha|kahan|kitna|kitne|kaise)\b/i.test(raw.trim()) ||
  // Hindi / Marathi questions end in a particle: "aaj ahet ka", "kal milenge kya", "येतील का".
  /(?<!\p{L})(?:ka|kay|kya|na|का|क्या|ना)[\s?।.!]*$/iu.test(raw.trim());

/** Clinic-information words that make a message (also) a question: "…and tell me your fees". */
const INFO_ASK = /(?<!\p{L})(?:fees?|charges?|price|cost|kitna|kitni|kitne|kiti|address|location|located|where|kahan|kaha|kuthe|parking|timings?|फी|शुल्क|पत्ता|कुठे|कहाँ|कहां|पार्किंग)(?!\p{L})/iu;

/** "not", "nahi", "nako", "can't", "busy", "नाही"… — the patient rules a date out. */
const NEGATION =
  /(?<!\p{L})(?:not|nahi|nahin|nahee|nai|nhi|nako|nko|cannot|can't|cant|unavailable|busy|won't|wont|don't|dont|impossible|jamnar|नाही|नहीं|नही|नको|व्यस्त|जमणार)(?!\p{L})/iu;

/** Words that say a day is wanted: "udya pahije", "Thursday chalega", "milel ka". */
const WANT_WORDS =
  /(?<!\p{L})(?:pahije|pahijel|havi|hava|chahiye|chaiye|chahie|chalega|chalegi|chalel|chalto|milel|milega|milegi|want|need|prefer|works|book|okay|fine|theek|thik|ठीक|पाहिजे|हवी|हवा|हवे|चाहिए|चलेगा|चालेल|मिळेल|मिलेगा)(?!\p{L})/iu;
/** "any day except Sunday", "Sunday sodun", "रविवार सोडून". */
const EXCEPT_RE = /(?<!\p{L})(?:except|other than|besides|apart from|sodun|soddun|chhodke|chhod ke|chodke|chod ke|सोडून|छोड़कर|छोडकर|छोड़ के)(?!\p{L})/iu;
/** Right after a day: "Monday ke baad", "somvar nantar", "सोमवारनंतर", "Monday onwards". */
const AFTER_SUFFIX = /^\s*(?:ke\s+|ki\s+)?(?:baad|bad|nantar|नंतर|के\s+बाद|बाद|onwards?)(?!\p{L})/iu;
/** Right after a day: "Wednesday tak", "budhvar paryant", "बुधवारपर्यंत". */
const UNTIL_SUFFIX = /^\s*(?:tak|tk|paryant|paryanta|पर्यंत|तक|till|until|upto|up\s+to)(?!\p{L})/iu;

/** Clauses of a message, so "Monday nahi, Thursday chalega" reads as two statements. */
const CLAUSE_SPLIT = /[,;!?\n]|\.(?!\d)|\s(?:but|however|instead|lekin|magar|balki|पण|लेकिन|मगर|बल्कि)\s/iu;

/** Words between two dates that make them a range: "Monday se Wednesday tak", "Mon to Wed". */
const RANGE_JOIN = /^\s*(?:se|to|till|until|upto|up to|through|thru|-|–|pasun|paasun|te|से|ते|पासून)\s*$/iu;

const NONE_SUIT =
  /(none of (?:these|them|those|the above)|neither|none (?:work|works|suit|suits)|koi (?:bhi )?(?:nahi|nahin) (?:chalega|chalegi|hoga|jamega)|inme se koi (?:bhi )?nahi|yapaiki (?:ek|kuthl)\w*hi nahi|ekhi nahi|एकही नाही|कोई भी नहीं|इनमें से कोई नहीं)/iu;

const ORDINAL_WORDS: Record<string, number> = {
  first: 1, pehla: 1, pehli: 1, pehle: 1, pahla: 1, pahli: 1, pahila: 1, pahili: 1, pahile: 1, पहला: 1, पहली: 1, पहिला: 1, पहिली: 1, पहले: 1,
  second: 2, dusra: 2, doosra: 2, dusri: 2, doosri: 2, dusre: 2, dusara: 2, dusari: 2, दूसरा: 2, दूसरी: 2, दुसरा: 2, दुसरी: 2,
  third: 3, teesra: 3, tisra: 3, teesri: 3, tisri: 3, tisara: 3, tisari: 3, तीसरा: 3, तीसरी: 3, तिसरा: 3, तिसरी: 3,
  fourth: 4, chautha: 4, chauthi: 4, chotha: 4, चौथा: 4, चौथी: 4,
  fifth: 5, panchva: 5, pachva: 5, pachvi: 5, पाचवा: 5, पांचवा: 5, पाँचवा: 5,
};
const OPTION_FILLER = new Set(
  'option opt no no. number num # one wala wali wale vala vali waala waali chalega chalegi chalel please pls plz the i want take pick choose select ok okay la ko is it that will go with वाला वाली वाले चालेल चलेगा'.split(' '),
);

/** A pick from a numbered list: "2", "2️⃣", "option 2", "1st", "first one", "pehla wala", "दुसरा". */
export function optionNumber(input: string): number | null {
  const toks = input
    .trim()
    .toLowerCase()
    .replace(/[!,.)?।]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !OPTION_FILLER.has(t));
  if (toks.length !== 1) return null;
  const t = toks[0].replace(/️?⃣$/, '');
  if (/^\d{1,2}$/.test(t)) return Number(t) || null;
  const m = /^(\d{1,2})(?:st|nd|rd|th)$/.exec(t);
  if (m) return Number(m[1]) || null;
  return ORDINAL_WORDS[t] ?? null;
}

// ── formatting ───────────────────────────────────────────────────────

export function drName(n: string): string {
  return /^dr\.?\s/i.test(n.trim()) ? n.trim() : `Dr. ${n.trim()}`;
}
const num = (i: number) => NUM_EMOJI[i] ?? `${i + 1}.`;
export function prettyDate(d: string): string {
  return new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}
export function prettyTime12(t: string): string {
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}
function addDays(d: string, n: number): string {
  const dt = new Date(`${d}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}
const firstName = (n?: string) => (n ?? '').trim().split(/\s+/)[0] ?? '';
const titleCase = (s: string) => s.replace(/\S+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
function dayLabel(d: string, today: string, lang: Lang): string {
  if (d === today) return lang === 'hi' ? `aaj (${prettyDate(d)})` : `today (${prettyDate(d)})`;
  if (d === addDays(today, 1)) return lang === 'hi' ? `kal (${prettyDate(d)})` : `tomorrow (${prettyDate(d)})`;
  return prettyDate(d);
}

// ── parsing ──────────────────────────────────────────────────────────

/** Picks a numbered option ("2", "2️⃣", "option 2") or a fuzzy label match. */
export function pickOption<T>(input: string, items: T[], label: (x: T) => string): T | null {
  const t = input.trim().toLowerCase();
  const n = optionNumber(t);
  if (n !== null) return items[n - 1] ?? null;
  const clean = (s: string) => s.toLowerCase().replace(/^dr\.?\s*/, '').replace(/[^a-z0-9ऀ-ॿ ]/g, ' ').replace(/\s+/g, ' ').trim();
  const q = clean(t);
  if (q.length < 2) return null;
  const exact = items.filter((x) => clean(label(x)) === q);
  if (exact.length === 1) return exact[0];
  const partial = items.filter((x) => clean(label(x)).includes(q) || q.includes(clean(label(x))));
  return partial.length === 1 ? partial[0] : null;
}

// Day words in English, Hindi/Hinglish and Marathi (Roman + Devanagari).
const TODAY_WORDS = ['today', 'aaj', 'aj', 'आज'];
const TOMORROW_WORDS = ['tomorrow', 'tmrw', 'tmr', 'kal', 'udya', 'udyaa', 'udhya', 'udya la', 'उद्या', 'कल'];
const DAY_AFTER_WORDS = ['day after tomorrow', 'parso', 'parson', 'parva', 'parwa', 'परवा', 'परसों'];
const WEEKDAY_ALIASES: string[][] = [
  ['sunday', 'sun', 'ravivar', 'raviwar', 'ravivaar', 'itvar', 'itwar', 'itvaar', 'रविवार', 'इतवार'],
  ['monday', 'mon', 'somvar', 'somwar', 'somvaar', 'somwaar', 'सोमवार'],
  ['tuesday', 'tue', 'tues', 'mangalvar', 'mangalwar', 'mangalvaar', 'mangalwaar', 'मंगळवार', 'मंगलवार'],
  ['wednesday', 'wed', 'budhvar', 'budhwar', 'budhvaar', 'budhwaar', 'बुधवार'],
  ['thursday', 'thu', 'thur', 'thurs', 'guruvar', 'guruwar', 'guruvaar', 'guruwaar', 'brihaspativar', 'गुरुवार', 'बृहस्पतिवार'],
  ['friday', 'fri', 'shukravar', 'shukrawar', 'shukravaar', 'shukrawaar', 'शुक्रवार'],
  ['saturday', 'sat', 'shanivar', 'shaniwar', 'shanivaar', 'shaniwaar', 'शनिवार'],
];
/** 0–6 for a weekday name, also with a Marathi/Hindi case ending ("somvari", "सोमवारी", "somvar la"). */
function weekdayIndex(word: string): number {
  const w = word.trim().replace(/\s*(?:la|ला|ko|को)$/u, '');
  for (const cand of [w, w.replace(/(?:i|ी)$/u, '')]) {
    const i = WEEKDAY_ALIASES.findIndex((names) => names.includes(cand));
    if (i >= 0) return i;
  }
  return -1;
}
/** Marathi/Hindi case endings that can stick to a day word: udyachi, उद्याची, सोमवारच्या, udyala. */
const CASE_ENDINGS = 'chya|chi|cha|che|च्या|ची|चा|चे|ला';
// Letters or Devanagari vowel signs (उद्या ends in a sign, not a letter).
const DAY_CASE_END = new RegExp(`(?<=[\\p{L}\\p{M}]{3})(?:${CASE_ENDINGS})$`, 'u');
/** Postpositions written joined to the day in Devanagari: सोमवारनंतर, बुधवारपर्यंत. */
const ATTACHED = 'नंतर|पर्यंत|पासून';
const alt = (words: string[]) => words.map((w) => w.replace(/ /g, '\\s+')).sort((a, b) => b.length - a.length).join('|');
const WEEKDAY_RE = alt(WEEKDAY_ALIASES.flat().filter((w) => w.length > 3));

/** Free-text date → YYYY-MM-DD (today/aaj, tomorrow/kal/udya, parso/parva, weekday in any of those languages, "25 nov", "25/11", ISO). */
export function parseDate(input: string, today: string): string | null {
  const t = input.trim().toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, '$1').replace(/\s+/g, ' ');
  // Case endings on day words: "udyachi", "उद्याची", "सोमवारच्या".
  const bare = t.replace(DAY_CASE_END, '');
  const isWord = (list: string[]) => list.includes(t) || list.includes(bare);
  if (isWord(TODAY_WORDS)) return today;
  if (isWord(TOMORROW_WORDS)) return addDays(today, 1);
  if (isWord(DAY_AFTER_WORDS)) return addDays(today, 2);
  const pre = /^(next|this|coming|pudhchya|pudhcha|pudhil|agle|agla|पुढच्या|अगले) /.exec(bare);
  const wd = weekdayIndex(pre ? bare.slice(pre[0].length) : bare);
  if (wd >= 0) {
    const cur = new Date(`${today}T00:00:00Z`).getUTCDay();
    let diff = (wd - cur + 7) % 7;
    if (diff === 0 || (pre && pre[1] !== 'this')) diff = diff || 7;
    return addDays(today, diff);
  }
  const ty = Number(today.slice(0, 4));
  const build = (y: number, m: number, d: number): string | null => {
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) !== iso) return null;
    return iso < today && y === ty ? build(y + 1, m, d) : iso; // "5 jan" asked in Nov → next year
  };
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) return build(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/.exec(t);
  if (m) return build(m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : ty, Number(m[2]), Number(m[1]));
  m = /^(\d{1,2})\s*([a-z]{3,9})(?:\s*(\d{4}))?$/.exec(t);
  if (m) {
    const mi = MONTHS.indexOf(m[2].slice(0, 3));
    if (mi >= 0) return build(m[3] ? Number(m[3]) : ty, mi + 1, Number(m[1]));
  }
  m = /^([a-z]{3,9})\s*(\d{1,2})(?:\s*(\d{4}))?$/.exec(t);
  if (m) {
    const mi = MONTHS.indexOf(m[1].slice(0, 3));
    if (mi >= 0) return build(m[3] ? Number(m[3]) : ty, mi + 1, Number(m[2]));
  }
  return null;
}

const DATE_PATTERNS = [
  new RegExp(`(?<!\\p{L})(?:${alt(DAY_AFTER_WORDS)})(?!\\p{L})`, 'giu'),
  new RegExp(`(?<!\\p{L})(?:${alt([...TODAY_WORDS.filter((w) => w !== 'aj'), ...TOMORROW_WORDS.filter((w) => w !== 'udya la')])})(?:${CASE_ENDINGS})?(?=${ATTACHED}|(?!\\p{L}))`, 'giu'),
  new RegExp(`(?<!\\p{L})(?:(?:next|this|coming|pudhchya|pudhcha|pudhil|agle|agla|पुढच्या|अगले)\\s+)?(?:${WEEKDAY_RE})(?:i|ी)?(?:${CASE_ENDINGS})?(?=${ATTACHED}|(?!\\p{L}))`, 'giu'),
  new RegExp(`\\b\\d{1,2}\\s*${MONTH_RE}(?:\\s*\\d{4})?\\b`, 'g'),
  new RegExp(`\\b${MONTH_RE}\\s*\\d{1,2}(?:\\s*\\d{4})?\\b`, 'g'),
  /\b\d{4}-\d{2}-\d{2}\b/g,
  /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g,
];

/** Every day mentioned in a piece of text (YYYY-MM-DD), in reading order. */
export function datesIn(text: string, today: string): string[] {
  return findDates(text.toLowerCase(), today).map((f) => f.date);
}

/** Every date mentioned in a piece of text, in reading order. */
function findDates(text: string, today: string): Array<{ text: string; date: string; start: number; end: number }> {
  const hits: Array<{ text: string; date: string; start: number; end: number }> = [];
  for (const re of DATE_PATTERNS) {
    for (const m of text.matchAll(re)) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (hits.some((h) => start < h.end && end > h.start)) continue; // "day after tomorrow" beats "tomorrow"
      const date = parseDate(m[0].trim(), today);
      if (date) hits.push({ text: m[0], date, start, end });
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

/** Every day from `a` to `b`; weekdays wrap ("Friday to Monday"). At most a month. */
function expandRange(a: string, b: string): string[] {
  let end = b;
  while (end < a) end = addDays(end, 7);
  const out: string[] = [];
  for (let d = a; d <= end && out.length < 31; d = addDays(d, 1)) out.push(d);
  return out;
}

// Time-of-day and "o'clock" words in English, Hindi/Hinglish and Marathi (Roman + Devanagari).
const MORNING_WORDS = 'subah|subha|savere|sakali|sakaali|sakal|morning|सकाळी|सकाळ|सुबह|सवेरे';
const AFTERNOON_WORDS = 'dopahar|dophar|dupari|dupaari|dupar|afternoon|noon|दुपारी|दुपार|दोपहर';
const EVENING_WORDS = 'shaam|sham|saam|sandhyakali|sandhyakaali|sandhyakal|evening|संध्याकाळी|संध्याकाळ|शाम';
const NIGHT_WORDS = 'raat|rat|ratri|night|रात्री|रात';
const PERIOD_WORDS = `${MORNING_WORDS}|${AFTERNOON_WORDS}|${EVENING_WORDS}|${NIGHT_WORDS}`;
const OCLOCK_WORDS = "baje|bje|bajey|vajta|vajata|vaajta|vajle|vaje|wajta|o'?clock|वाजता|वाजे|बजे";
const hasWord = (t: string, words: string) => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, 'iu').test(t);

/**
 * "5:30 pm", "17:30", "5pm", "5.30 PM", "subah 10", "shaam 6 baje",
 * "sakali 11 vajta", "दुपारी 2 वाजता" → HH:MM.
 */
export function parseTime(input: string): string | null {
  const raw = input.trim().toLowerCase().replace(/a\.m\.?/g, 'am').replace(/p\.m\.?/g, 'pm');
  const period = hasWord(raw, MORNING_WORDS)
    ? 'am'
    : hasWord(raw, AFTERNOON_WORDS)
      ? 'afternoon'
      : hasWord(raw, EVENING_WORDS) || hasWord(raw, NIGHT_WORDS)
        ? 'pm'
        : null;
  const t = raw
    .replace(new RegExp(`(?<!\\p{L})(?:${PERIOD_WORDS}|${OCLOCK_WORDS}|ko|ke|la|ला|को|at|around|la)(?!\\p{L})`, 'giu'), ' ')
    .replace(/\s+/g, '');
  const m = /^(\d{1,2})(?:[:.](\d{2}))?(am|pm)?$/.exec(t);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ampm = m[3] ?? (period === 'afternoon' ? (h >= 1 && h <= 7 ? 'pm' : null) : period);
  if (ampm === 'pm' && h < 12) h += 12;
  if (ampm === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** "5:00" with no am/pm → the matching free slot (17:00 if only that exists). */
export function matchSlot(time: string, slots: string[], hadMeridiem: boolean): string | null {
  if (slots.includes(time)) return time;
  if (!hadMeridiem) {
    const [h, mm] = time.split(':').map(Number);
    if (h < 12) {
      const alt = `${String(h + 12).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
      if (slots.includes(alt)) return alt;
    }
  }
  return null;
}

const STOP_WORDS = new Set(
  (
    "hi hello hey hii hlo namaste good morning evening afternoon i im i'm want wanna would like to book booking an a appointment appointments appt for my me mine name is am age aged years year yrs yr old please pls plz the patient with dr doctor doc and at on of in tomorrow today day " +
    'mera meri mujhe naam nam name hai hain hu hoon hun main mai aur or evam tatha umar umr uma umer umra ummar saal sal sala ka ki ke ko se karna krna karni karwani karani chahiye chaiye ji haan ha department dept consult consultation visit sir madam mam ok okay yes thanks thank you slot time date check checkup need get ' +
    'nahi nahin nhi not available busy tak se me hu free also actually instead aahe ahe pahije hava havi ' +
    'mother father mom dad mummy papa son daughter child kid baby wife husband brother sister grandmother grandfather aai baba beta beti bhai behen mulga mulgi'
  ).split(/\s+/),
);

const norm = (s: string) => s.toLowerCase().replace(/^dr\.?\s*/, '').replace(/[^a-z0-9ऀ-ॿ ]/g, ' ').replace(/\s+/g, ' ').trim();
const words = (s: string) => norm(s).split(' ').filter(Boolean);
/** Loose word match on a shared stem ("dental" ~ "dentistry", "derma" ~ "dermatology"). */
function wordHit(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;
  return a.slice(0, 4) === b.slice(0, 4);
}

/** Rule-based extraction of booking details from one message. */
export function extractRules(raw: string, ctx: { today: string; departments: FlowDepartment[]; doctors: FlowDoctor[]; awaiting?: Field }): Found {
  const out: Found = {};
  let rest = ` ${raw.toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, '$1')} `;
  const take = (re: RegExp, fn: (m: RegExpExecArray) => boolean) => {
    const m = re.exec(rest);
    if (m && fn(m)) rest = rest.replace(m[0], ' ');
  };

  // Dates, clause by clause: a clause with "nahi / not / busy" rules its dates
  // out ("Monday se Wednesday tak me available nahi hu" → Mon, Tue, Wed are
  // excluded, not booked); otherwise the first date mentioned is the wish.
  const lowered = rest.trim();
  const wishes: Array<{ date: string; strong: boolean }> = [];
  const exclude = (dates: string[]) => {
    out.unavailable = [...(out.unavailable ?? []), ...dates];
  };
  const laterNotBefore = (d: string) => {
    if (!out.notBefore || d > out.notBefore) out.notBefore = d;
  };
  for (const clause of lowered.split(CLAUSE_SPLIT)) {
    if (!clause?.trim()) continue;
    const found = findDates(clause, ctx.today);
    if (!found.length) continue;
    for (const f of found) rest = rest.replace(f.text, ' ');
    const before = (f: { start: number }) => clause.slice(Math.max(0, f.start - 14), f.start);
    const afterText = (f: { end: number }) => clause.slice(f.end, f.end + 16);
    const left = found.filter((f) => {
      // "any day except Sunday", "Sunday sodun", "रविवार सोडून" → that weekday, every week.
      if (EXCEPT_RE.test(`${before(f)} ${afterText(f)}`) && weekdayIndex(f.text.replace(/^\S+\s+(?=\S)/, (p) => (/^(next|this|coming)\s/.test(p) ? '' : p))) >= 0) {
        out.exceptWeekdays = [...(out.exceptWeekdays ?? []), new Date(`${f.date}T00:00:00Z`).getUTCDay()];
        return false;
      }
      // "after Wednesday", "Monday ke baad", "somvar nantar", "सोमवारनंतर" → from the day after.
      if (AFTER_SUFFIX.test(afterText(f)) || /(?:after|post)\s*$/i.test(before(f))) {
        laterNotBefore(addDays(f.date, 1));
        out.notBeforeWanted = !NEGATION.test(clause);
        return false;
      }
      return true;
    });
    if (!left.length) continue;

    if (NEGATION.test(clause)) {
      out.negated = true;
      const [a, b] = left;
      const between = b ? clause.slice(a.end, b.start) : '';
      const isRange = Boolean(b) && (RANGE_JOIN.test(between) || (/\bbetween\b/.test(clause.slice(0, a.start)) && /^\s*and\s*$/.test(between)));
      if (isRange) {
        const span = expandRange(a.date, b.date);
        exclude(span);
        laterNotBefore(addDays(span[span.length - 1], 1));
      } else if (left.length === 1 && UNTIL_SUFFIX.test(afterText(a))) {
        // "Wednesday tak available nahi", "budhvar paryant busy" → busy from today through that day.
        exclude(expandRange(ctx.today, a.date));
        laterNotBefore(addDays(a.date, 1));
      } else if (left.length === 1 && /not\s+(?:available|free)\s+(?:until|till)\s*$/i.test(clause.slice(0, a.start))) {
        // "not available until Thursday" → from Thursday on.
        if (a.date > ctx.today) exclude(expandRange(ctx.today, addDays(a.date, -1)));
        laterNotBefore(a.date);
      } else if (left.length > 1) {
        // "aaj nahi udya pahije": each date belongs to the nearest "nahi" or "pahije".
        const marks = [...clause.matchAll(new RegExp(NEGATION.source, 'giu'))].map((m) => ({ at: m.index ?? 0, end: (m.index ?? 0) + m[0].length, neg: true }));
        marks.push(...[...clause.matchAll(new RegExp(WANT_WORDS.source, 'giu'))].map((m) => ({ at: m.index ?? 0, end: (m.index ?? 0) + m[0].length, neg: false })));
        // Gap between the date and a marker on either side of it.
        const gap = (f: { start: number; end: number }, m: { at: number; end: number }) => (m.at >= f.end ? m.at - f.end : f.start - m.end);
        for (const f of left) {
          // On a tie the word after the day wins: in Hindi/Marathi it says what happens to it ("udya pahije").
          const near = [...marks].sort((x, y) => gap(f, x) - gap(f, y) || Number(y.at >= f.end) - Number(x.at >= f.end))[0];
          if (near && !near.neg) wishes.push({ date: f.date, strong: true });
          else exclude([f.date]);
        }
      } else {
        exclude([a.date]);
      }
    } else {
      // A clause that wants something ("Thursday 10 vajta milel ka", "udya pahije") beats one that only mentions a day ("aaj clinic open aahe ka").
      const strong = WANT_WORDS.test(clause) || /\d\s*(?:am|pm|:|vajta|baje|वाजता|बजे)/i.test(clause);
      for (const f of left) wishes.push({ date: f.date, strong });
    }
  }
  const wish = wishes.find((w) => w.strong && !out.unavailable?.includes(w.date)) ?? wishes.find((w) => !out.unavailable?.includes(w.date));
  if (wish) out.date = wish.date;

  // Times (need am/pm, a colon, or a time-of-day / o'clock word, so "26" stays an age)
  const N = '\\d{1,2}(?:[:.]\\d{2})?';
  const timePatterns = [
    // "sakali 11 vajta", "shaam 6 baje", "दुपारी 2 वाजता"
    new RegExp(`(?<!\\p{L})(?:${PERIOD_WORDS})\\s*(?:la\\s*|ko\\s*|at\\s*)?${N}\\s*(?:${OCLOCK_WORDS})?(?!\\p{L})`, 'iu'),
    // "11 vajta sakali", "6 baje shaam", "11 sakali"
    new RegExp(`(?<![\\p{L}\\d])${N}\\s*(?:${OCLOCK_WORDS})?\\s*(?:${PERIOD_WORDS})(?!\\p{L})`, 'iu'),
    /\b\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm|a\.m\.?|p\.m\.?)(?![a-z])/,
    /\b\d{1,2}:\d{2}\b/,
    // "11 vajta", "5 baje", "11 o'clock"
    new RegExp(`(?<![\\p{L}\\d])${N}\\s*(?:${OCLOCK_WORDS})(?!\\p{L})`, 'iu'),
  ];
  for (const re of timePatterns) {
    if (out.time) break;
    take(re, (m) => {
      const tm = parseTime(m[0]);
      if (tm) {
        out.time = tm;
        out.meridiem = /(am|pm|a\.m|p\.m)/.test(m[0]) || hasWord(m[0], PERIOD_WORDS);
      }
      return Boolean(tm);
    });
  }
  // A part of the day without a clock time: "Thursday morning", "kal shaam".
  rest = rest.replace(/\bgood\s+(?:morning|afternoon|evening|night)\b/g, ' ');
  if (!out.time) {
    if (hasWord(rest, MORNING_WORDS)) out.partOfDay = 'morning';
    else if (hasWord(rest, AFTERNOON_WORDS)) out.partOfDay = 'afternoon';
    else if (hasWord(rest, EVENING_WORDS) || hasWord(rest, NIGHT_WORDS)) out.partOfDay = 'evening';
  }
  rest = rest.replace(new RegExp(`(?<!\\p{L})(?:${PERIOD_WORDS})(?!\\p{L})`, 'giu'), ' ');
  if (NONE_SUIT.test(raw)) out.noneSuit = true;

  // Doctor by name. "Dr X"/"doctor X" marks it explicitly; without the
  // marker a name only counts when we're not asking for the patient's name
  // (a patient can share a doctor's name).
  const used = new Set<string>();
  let docWords: string[] = [];
  let marked = false;
  take(/\b(?:dr\.?|doctor|doc)\s+([a-z\u0900-\u097f]+(?:\s+[a-z\u0900-\u097f]+)?)/, (m) => {
    docWords = words(m[1]);
    marked = true;
    return true;
  });
  if (!docWords.length && ctx.awaiting !== 'patient') docWords = words(rest);
  // After "Dr" a close spelling counts too ("dr arav" \u2192 Aarav, "dr riyaa" \u2192 Riya).
  const sameName = (a: string, b: string) =>
    a === b || (marked && (a.replace(/(.)\1/g, '$1') === b.replace(/(.)\1/g, '$1') || (a.length >= 4 && b.length >= 4 && a.slice(0, 4) === b.slice(0, 4))));
  const docScore = ctx.doctors
    .map((d) => {
      const hits = words(d.name).filter((w) => w.length >= 3 && docWords.some((x) => sameName(x, w)));
      docWords.filter((x) => hits.some((w) => sameName(x, w))).forEach((x) => used.add(x));
      return { d, hits, score: hits.length };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  if (docScore.length === 1 || (docScore.length > 1 && docScore[0].score > docScore[1].score)) {
    out.doctor = docScore[0].d.name;
    docScore[0].hits.forEach((w) => used.add(w));
  } else if (docScore.length > 1) {
    out.doctor = `?${docScore.filter((x) => x.score === docScore[0].score).map((x) => x.d.id).join(',')}`;
    docScore[0].hits.forEach((w) => used.add(w));
  }

  // Department (configured) — or a doctor's specialty when there are none
  const textWords = words(rest).filter((w) => !used.has(w));
  const deptHits = ctx.departments.filter((d) => words(d.name).some((dw) => textWords.some((w) => wordHit(w, dw))));
  if (deptHits.length === 1) {
    out.department = deptHits[0].name;
    textWords.filter((w) => words(deptHits[0].name).some((dw) => wordHit(w, dw))).forEach((w) => used.add(w));
  }
  if (!ctx.departments.length && (!out.doctor || out.doctor.startsWith('?'))) {
    const ids = out.doctor?.startsWith('?') ? out.doctor.slice(1).split(',') : null;
    const pool = ids ? ctx.doctors.filter((d) => ids.includes(d.id)) : ctx.doctors;
    const bySpec = pool.filter((d) => d.specialization && words(d.specialization).some((sw) => textWords.some((w) => wordHit(w, sw))));
    if (bySpec.length === 1) {
      out.doctor = bySpec[0].name;
      textWords.filter((w) => words(bySpec[0].specialization!).some((sw) => wordHit(w, sw))).forEach((w) => used.add(w));
    }
  }

  // Age: explicit ("26 years", "age 26", "26 saal")
  take(/\b(?:age|umar|umr)\s*(?:is|hai|:)?\s*(\d{1,3})\b|\b(\d{1,3})\s*(?:years?|yrs?|yr|y\/o|saal|sal)\b(?:\s*old)?/, (m) => {
    const n = Number(m[1] ?? m[2]);
    if (n >= 0 && n <= 120) out.age = String(n);
    return out.age !== undefined;
  });

  // Name: explicit phrase, or leftover words when we asked for patient details
  // "…for Swapnil Patil, age 32" names the patient too (relations like "for my mother" are filtered below).
  const explicit = /\b(?:my name is|name is|i am|i'm|this is|mera naam|mera nam|my name|naam|name|nam|patient|for)\s+(?:hai\s+)?([a-zऀ-ॿ][a-zऀ-ॿ .]{1,40}?)(?=\s*(?:,|\.|\band\b|\baur\b|\bage\b|\bum(?:a|ar|r|er|ra)\b|\d|\bhai\b|\bhu\b|\bhoon\b|$))/.exec(rest);
  const leftover = (explicit ? explicit[1] : rest).replace(/[^a-zऀ-ॿ\d ]/g, ' ').split(/\s+/).filter(Boolean);
  const nameContext = Boolean(explicit) || ctx.awaiting === 'patient';
  if (!out.age && nameContext) {
    const bare = (explicit ? rest : leftover.join(' ')).match(/\b\d{1,3}\b/g)?.map(Number).filter((n) => n > 0 && n <= 120) ?? [];
    if (bare.length === 1) out.age = String(bare[0]);
  }
  const nameWords = leftover.filter((w) => !/\d/.test(w) && !STOP_WORDS.has(w) && !used.has(w) && w.length >= 2);
  if (nameContext && nameWords.length >= 1 && nameWords.length <= 4) {
    out.name = titleCase(nameWords.join(' '));
  } else if (explicit && nameWords.length >= 1 && nameWords.length <= 4) {
    out.name = titleCase(nameWords.join(' '));
  }

  if (INFO_ASK.test(raw)) out.question = raw.trim();
  out.isQuestion = looksLikeQuestion(raw) || Boolean(out.question);
  return out;
}

// ── replies (English / Hinglish) ─────────────────────────────────────

/** "today (Thu, 19 Nov)" stays as is; "Sat, 21 Nov" becomes "on Sat, 21 Nov". */
const onDay = (d: string) => (/^(today|tomorrow)\b/.test(d) ? d : `on ${d}`);

const T = {
  askBoth: { en: 'Sure! 😊 Could you please tell me the patient\'s *name* and *age*?', hi: 'Ji zaroor! 😊 Patient ka *naam* aur *umar* bata dijiye.' },
  askName: { en: "May I have the patient's *full name*, please?", hi: 'Patient ka *poora naam* bata dijiye.' },
  askAge: { en: (n: string) => `Thanks${n ? ` ${n}` : ''}! And the patient's *age*?`, hi: (n: string) => `Shukriya${n ? ` ${n}` : ''}! Patient ki *umar* kitni hai?` },
  plusChoose: { en: ' Also, ', hi: ' Saath hi, ' },
  askDept: {
    en: (n: string) => `${n ? `Okay ${n}, ` : ''}which *department* would you like to book with?`,
    hi: (n: string) => `${n ? `Theek hai ${n}, ` : ''}kis *department* mein appointment chahiye?`,
  },
  askDoctor: {
    en: (n: string, dept?: string) => `${n ? `Okay ${n}, ` : ''}${dept ? `for *${dept}*, ` : ''}which *doctor* would you like to see?`,
    hi: (n: string, dept?: string) => `${n ? `Theek hai ${n}, ` : ''}${dept ? `*${dept}* mein ` : ''}kaunse *doctor* ko dikhana hai?`,
  },
  docAuto: { en: (doc: string) => `*${doc}* will see you. `, hi: (doc: string) => `Aapko *${doc}* dekhenge. ` },
  askDate: {
    en: (n: string, next: string, doc = '') => `${n ? `Okay ${n}! ` : ''}Which *date* works for you${doc ? ` with ${doc}` : ''}?${next ? `\nNext available: ${next}` : ''}`,
    hi: (n: string, next: string, doc = '') => `${n ? `Theek hai ${n}! ` : ''}${doc ? `${doc} ke liye ` : ''}kaunsi *date* theek rahegi?${next ? `\nAgle available din: ${next}` : ''}`,
  },
  noDate: {
    en: (doc: string, d: string) => `Sorry, ${doc} isn't available ${onDay(d)}.`,
    hi: (doc: string, d: string) => `Maaf kijiye, ${doc} ${d} ko available nahi hain.`,
  },
  /** The backend's reason for an empty day, in words (see availability.ts closedReason). */
  noDateWhy: {
    off: { en: (doc: string, d: string) => `Sorry, ${doc} doesn't consult ${onDay(d)}.`, hi: (doc: string, d: string) => `Maaf kijiye, ${doc} ${d} ko consult nahi karte.` },
    full: { en: (doc: string, d: string) => `Sorry, ${doc} has no free slots left ${onDay(d)}.`, hi: (doc: string, d: string) => `Maaf kijiye, ${d} ko ${doc} ke saare slots bhar chuke hain.` },
    leave: { en: (doc: string, d: string) => `Sorry, ${doc} is on leave ${onDay(d)}.`, hi: (doc: string, d: string) => `Maaf kijiye, ${d} ko ${doc} chhutti par hain.` },
    clinic: { en: (_doc: string, d: string) => `Sorry, the clinic is closed ${onDay(d)}.`, hi: (_doc: string, d: string) => `Maaf kijiye, ${d} ko clinic band hai.` },
  },
  cantVerify: {
    en: "Sorry, I couldn't verify the doctor's availability right now. Would you like me to help you check another date?",
    hi: 'Maaf kijiye, abhi doctor ki availability check nahi ho paayi. Kya main kisi aur date ke liye check karun?',
  },
  otherDate: { en: (next: string) => ` Could you pick another date? Next available: ${next}`, hi: (next: string) => ` Koi aur date bataiye. Agle available din: ${next}` },
  noneSoon: {
    en: (doc: string) => `Sorry, ${doc} has no free slots in the next 3 weeks. Would you like to see another doctor?`,
    hi: (doc: string) => `Maaf kijiye, ${doc} ke agle 3 hafte mein koi slot khaali nahi hai. Kisi aur doctor ko dikhana chahenge?`,
  },
  askTime: { en: (doc: string, d: string) => `Here are the available times with ${doc} on *${d}*:`, hi: (doc: string, d: string) => `${doc} ke *${d}* ke available time:` },
  yesAvailable: {
    en: (doc: string, d: string) => `Yes! ${doc} is available ${onDay(d)} 😊 `,
    hi: (doc: string, d: string) => `Haan ji, ${doc} ${d} available hain 😊 `,
  },
  freeTimes: { en: 'These times are free:', hi: 'Yeh time khaali hain:' },
  yesSlot: {
    en: (t: string, d: string) => `Yes! ${t} is free ${onDay(d)} 😊\n\n`,
    hi: (t: string, d: string) => `Haan ji, ${d} ${t} khaali hai 😊\n\n`,
  },
  confirmBooking: {
    en: (who: string, doc: string, when: string) =>
      `Please confirm your appointment:\n\n👤 ${who}\n🩺 ${doc}\n📅 ${when}\n\nReply *Yes* to book it, or tell me what to change.`,
    hi: (who: string, doc: string, when: string) =>
      `Ek baar confirm kar dijiye:\n\n👤 ${who}\n🩺 ${doc}\n📅 ${when}\n\nBook karne ke liye *Haan* likhiye, ya bataiye kya badalna hai.`,
  },
  confirmMove: {
    en: (from: string, doc: string, when: string) => `Move your appointment ${from} to:\n\n🩺 ${doc}\n📅 ${when}\n\nReply *Yes* to confirm, or tell me what to change.`,
    hi: (from: string, doc: string, when: string) =>
      `${from} wala appointment yahan shift karein?\n\n🩺 ${doc}\n📅 ${when}\n\nConfirm karne ke liye *Haan* likhiye, ya bataiye kya badalna hai.`,
  },
  whatChange: {
    en: 'No problem 😊 What would you like to change — the date, the time or the doctor?',
    hi: 'Koi baat nahi 😊 Kya badalna hai — date, time ya doctor?',
  },
  pickTime: { en: 'Just reply with the number or the time. 🙂', hi: 'Number ya time bhej dijiye. 🙂' },
  timeTaken: { en: (t: string) => `${t} isn't available. `, hi: (t: string) => `${t} khaali nahi hai. ` },
  cancelled: { en: 'No problem, I have stopped the booking. 🙏 Just message me whenever you want to book.', hi: 'Koi baat nahi, booking rok di hai. 🙏 Jab bhi appointment chahiye, message kar dijiye.' },
  noDoctors: { en: "Sorry, online booking isn't available right now. Our team will help you shortly. 🙏", hi: 'Maaf kijiye, abhi online booking available nahi hai. Hamari team jaldi aapki madad karegi. 🙏' },
  didntGet: { en: 'Just to confirm — ', hi: 'Bas confirm karne ke liye — ' },
  skipAfter: {
    en: (d: string) => `No problem! 😊 I'll check the next available dates after ${d}. `,
    hi: (d: string) => `Koi baat nahi! 😊 ${d} ke baad ki available dates dekhte hain. `,
  },
  afterDay: {
    en: (d: string) => `Sure! 😊 Looking at dates after ${d}. `,
    hi: (d: string) => `Zaroor! 😊 ${d} ke baad ki dates dekhte hain. `,
  },
  skipWeekday: {
    en: (d: string) => `Got it 😊 I'll avoid ${d}s. `,
    hi: (d: string) => `Theek hai 😊 ${d} ko chhod ke dekhte hain. `,
  },
  skipSome: {
    en: (d: string) => `No problem! 😊 I'll leave out ${d}. `,
    hi: (d: string) => `Koi baat nahi! 😊 ${d} chhod dete hain. `,
  },
  preferDates: {
    en: (list: string) => `Would you prefer ${list}?`,
    hi: (list: string) => `${list} — kaunsa din theek rahega?`,
  },
  changed: { en: (what: string) => `Sure! 😊 I'll change it to *${what}*. `, hi: (what: string) => `Zaroor! 😊 *${what}* kar dete hain. ` },
  noPart: {
    en: (p: string) => `There are no ${p} slots that day, but these are free. `,
    hi: (p: string) => `Us din ${p} ka koi slot khaali nahi hai, yeh time available hain. `,
  },
  past: { en: 'That date has already passed. ', hi: 'Woh date nikal chuki hai. ' },
  noUpcoming: {
    en: "I couldn't find any upcoming appointment booked from this number. 🤔 Would you like to book a new one? Just say *book appointment*.",
    hi: 'Is number se koi upcoming appointment nahi mila. 🤔 Naya appointment book karna ho to *book appointment* likhiye.',
  },
  cancelWhich: { en: 'Sure 🙂 Which one would you like to cancel?', hi: 'Zaroor 🙂 Kaunsa cancel karna hai?' },
  thisNewBooking: {
    en: (doc: string) => `The new booking we're making now${doc ? ` (${doc})` : ''}`,
    hi: (doc: string) => `Abhi wali nayi booking${doc ? ` (${doc})` : ''}`,
  },
  pickAppt: {
    en: (what: string) => `Which appointment would you like to ${what}?`,
    hi: (what: string) => `Kaunsa appointment ${what === 'cancel' ? 'cancel' : 'reschedule'} karna hai?`,
  },
  confirmCancel: {
    en: (label: string) => `Just to confirm, cancel your appointment with ${label}?\n\n1️⃣ Yes, cancel it\n2️⃣ No, keep it`,
    hi: (label: string) => `Confirm kar dijiye, ${label} wala appointment cancel karna hai?\n\n1️⃣ Haan, cancel karo\n2️⃣ Nahi, rehne do`,
  },
  keepAppt: { en: 'No problem, your appointment stays as it is. 🙂', hi: 'Theek hai, aapka appointment waise hi rahega. 🙂' },
  moving: {
    en: (label: string) => `Sure, let's move your appointment with ${label}. `,
    hi: (label: string) => `Zaroor, ${label} wala appointment shift karte hain. `,
  },
  more: { en: (n: number) => `\n…and ${n} more. Type a time like 6:30 PM.`, hi: (n: number) => `\n…aur ${n} slots. Time likhiye, jaise 6:30 PM.` },
};

// ── core ─────────────────────────────────────────────────────────────

interface Ctx {
  departments: FlowDepartment[];
  doctors: FlowDoctor[];
}

async function loadCtx(data: FlowData): Promise<Ctx> {
  const [departments, doctors] = await Promise.all([data.departments(), data.doctors()]);
  return { departments: departments.filter((d) => d.doctorCount > 0), doctors };
}

const needsDepartment = (ctx: Ctx) => ctx.departments.length > 1;
function doctorsIn(ctx: Ctx, s: WizardState): FlowDoctor[] {
  return s.departmentId ? ctx.doctors.filter((d) => d.departmentIds.includes(s.departmentId!)) : ctx.doctors;
}
function setDoctor(s: WizardState, ctx: Ctx, doc: FlowDoctor) {
  s.doctorId = doc.id;
  s.doctorName = doc.name;
  if (ctx.departments.length && !(s.departmentId && doc.departmentIds.includes(s.departmentId))) {
    const dep = ctx.departments.find((d) => doc.departmentIds.includes(d.id));
    s.departmentId = dep?.id;
    s.departmentName = dep?.name;
  }
}

function doctorLine(d: FlowDoctor, i: number, withSpec: boolean): string {
  const meta = [withSpec ? d.specialization : null, d.qualification, d.experience ? `${d.experience} exp.` : null, d.fee > 0 ? `₹${d.fee}` : null].filter(Boolean).join(' · ');
  return `${num(i)} *${drName(d.name)}*${meta ? ` — ${meta}` : ''}`;
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const weekdayNum = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();

const PART_NAMES: Record<Lang, Record<PartOfDay, string>> = {
  en: { morning: 'morning', afternoon: 'afternoon', evening: 'evening' },
  hi: { morning: 'subah', afternoon: 'dopahar', evening: 'shaam' },
};
const inPart = (t: string, p: PartOfDay) => (p === 'morning' ? t < '12:00' : p === 'afternoon' ? t >= '12:00' && t < '16:00' : t >= '16:00');
const isoDate = (d?: string) => Boolean(d && /^\d{4}-\d{2}-\d{2}$/.test(d));
const orList = (items: string[], lang: Lang) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} ${lang === 'hi' ? 'ya' : 'or'} ${items[items.length - 1]}`;

/**
 * Applies extracted fields to the state. `learned`: anything new; `note`: a
 * lead-in for the reply ("No problem! I'll leave out Monday."); `skipped`:
 * the patient ruled dates out, so the next date question offers alternatives.
 */
function apply(s: WizardState, ex: Found, ctx: Ctx, today: string): { learned: boolean; note: string; skipped: boolean } {
  let learned = false;
  let note = '';
  let skipped = false;

  // Dates the patient cannot come — or "none of these suit me".
  const unavailable = (ex.unavailable ?? []).filter((d) => isoDate(d) && d >= today);
  if (ex.noneSuit && s.awaiting === 'date' && s.options?.length) unavailable.push(...s.options.filter(isoDate));
  if (ex.noneSuit && s.awaiting === 'time' && s.date) unavailable.push(s.date);
  const notBefore = isoDate(ex.notBefore) && ex.notBefore! > today ? ex.notBefore : undefined;
  if (unavailable.length || notBefore) {
    s.excludedDates = Array.from(new Set([...(s.excludedDates ?? []), ...unavailable])).sort();
    if (notBefore && (!s.after || notBefore > s.after)) s.after = notBefore;
    if (s.date && (s.excludedDates.includes(s.date) || (s.after && s.date < s.after))) {
      s.date = undefined;
      s.time = undefined;
    }
    note += notBefore
      ? (ex.notBeforeWanted ? T.afterDay : T.skipAfter)[s.lang](dayLabel(addDays(notBefore, -1), today, s.lang))
      : T.skipSome[s.lang](orList(Array.from(new Set(unavailable)).sort().map((d) => dayLabel(d, today, s.lang)), s.lang).replace(/ or | ya /, s.lang === 'hi' ? ' aur ' : ' and '));
    skipped = true;
    learned = true;
  }
  // "Any day except Sunday": that weekday is never offered again.
  const weekdays = (ex.exceptWeekdays ?? []).filter((w) => Number.isInteger(w) && w >= 0 && w <= 6);
  if (weekdays.length) {
    s.excludedWeekdays = Array.from(new Set([...(s.excludedWeekdays ?? []), ...weekdays])).sort();
    if (s.date && s.excludedWeekdays.includes(weekdayNum(s.date))) {
      s.date = undefined;
      s.time = undefined;
    }
    note += T.skipWeekday[s.lang](orList(weekdays.map((w) => WEEKDAY_NAMES[w]), s.lang));
    skipped = true;
    learned = true;
  }
  if (ex.name && ex.name !== s.name) {
    s.name = ex.name;
    learned = true;
  }
  if (ex.age && ex.age !== s.age) {
    s.age = ex.age;
    learned = true;
  }
  if (ex.department) {
    const dep = pickOption(ex.department, ctx.departments, (d) => d.name);
    if (dep && dep.id !== s.departmentId) {
      // "Actually, I want Dental instead" — only that choice changes; name and age stay.
      if (s.departmentId) note += T.changed[s.lang](dep.name);
      s.departmentId = dep.id;
      s.departmentName = dep.name;
      if (s.doctorId && !ctx.doctors.find((d) => d.id === s.doctorId)?.departmentIds.includes(dep.id)) {
        s.doctorId = undefined;
        s.doctorName = undefined;
        s.date = undefined;
      }
      learned = true;
    }
  }
  if (ex.doctor && !ex.doctor.startsWith('?')) {
    const doc = pickOption(ex.doctor, doctorsIn(ctx, s), (d) => d.name) ?? pickOption(ex.doctor, ctx.doctors, (d) => d.name);
    if (doc && doc.id !== s.doctorId) {
      if (s.doctorId && !note) note += T.changed[s.lang](drName(doc.name));
      setDoctor(s, ctx, doc);
      learned = true;
    }
  } else if (ex.doctor?.startsWith('?')) {
    // Ambiguous ("Dr. Patil" with two Patils): narrow down or show just those.
    const ids = ex.doctor.slice(1).split(',');
    const inScope = doctorsIn(ctx, s).filter((d) => ids.includes(d.id));
    if (inScope.length === 1) {
      setDoctor(s, ctx, inScope[0]);
      learned = true;
    } else if (inScope.length > 1) {
      s.options = inScope.map((d) => d.id);
      s.awaiting = 'doctor';
      learned = true;
    }
  }
  if (ex.date && !unavailable.includes(ex.date)) {
    if (ex.date < today) note += T.past[s.lang];
    else if (ex.date !== s.date) {
      // Asking for a day they ruled out earlier means they changed their mind.
      if (s.excludedDates?.includes(ex.date)) s.excludedDates = s.excludedDates.filter((d) => d !== ex.date);
      s.date = ex.date;
      s.time = undefined;
      learned = true;
    }
  }
  if (ex.time) {
    s.wantedTime = ex.meridiem ? ex.time : `${ex.time}?`;
    learned = true;
  }
  if (ex.partOfDay && ex.partOfDay !== s.partOfDay) {
    s.partOfDay = ex.partOfDay;
    learned = true;
  }
  return { learned, note, skipped };
}

/** Reads an answer to the list we just showed ("2", "2️⃣", or a label). */
function answerFromOptions(s: WizardState, raw: string, ctx: Ctx): Found | null {
  if (!s.awaiting || !s.options?.length) return null;
  // "2", "2️⃣", "option 2", "1st", "first one", "pehla wala", "दुसरा".
  const isNumber = optionNumber(raw) !== null;
  switch (s.awaiting) {
    case 'department': {
      const list = s.options.map((id) => ctx.departments.find((d) => d.id === id)).filter((d): d is FlowDepartment => Boolean(d));
      const dep = pickOption(raw, list, (d) => d.name);
      return dep ? { department: dep.name } : null;
    }
    case 'doctor':
    case 'patient': {
      // The combined first question shows the doctor list next to name/age.
      if (s.awaiting === 'patient' && !isNumber) return null;
      const list = s.options.map((id) => ctx.doctors.find((d) => d.id === id)).filter((d): d is FlowDoctor => Boolean(d));
      const doc = pickOption(raw, list, (d) => d.name) ?? (isNumber ? null : pickOption(raw, list, (d) => d.specialization ?? ''));
      return doc ? { doctor: doc.name } : null;
    }
    case 'time': {
      if (!isNumber) return null;
      const t = pickOption(raw, s.options, (x) => x);
      return t ? { time: t, meridiem: true } : null;
    }
    case 'date': {
      if (!isNumber) return null;
      const d = pickOption(raw, s.options, (x) => x);
      return d ? { date: d } : null;
    }
    default:
      return null;
  }
}

/** The next free days, skipping days the patient ruled out and preferring their part of the day. */
async function nextDates(data: FlowData, s: WizardState, count: number): Promise<string[]> {
  const from = s.after && s.after > data.today ? s.after : data.today;
  const days = (await data.availability(s.doctorId!, from, DATE_LOOKAHEAD_DAYS)).filter(
    (d) => d.slots.length && !s.excludedDates?.includes(d.date) && !s.excludedWeekdays?.includes(weekdayNum(d.date)),
  );
  const part = s.partOfDay ? days.filter((d) => d.slots.some((t) => inPart(t, s.partOfDay!))) : [];
  return (part.length ? part : days).slice(0, count).map((d) => d.date);
}

function slotList(slots: string[], lang: Lang): { text: string; shown: string[] } {
  const shown = slots.slice(0, SLOTS_SHOWN);
  const groups: Array<[string, string[]]> = [
    [lang === 'hi' ? '🌅 Subah' : '🌅 Morning', shown.filter((t) => t < '12:00')],
    [lang === 'hi' ? '☀️ Dopahar' : '☀️ Afternoon', shown.filter((t) => t >= '12:00' && t < '16:00')],
    [lang === 'hi' ? '🌆 Shaam' : '🌆 Evening', shown.filter((t) => t >= '16:00')],
  ];
  let i = 0;
  const text = groups
    .filter(([, l]) => l.length)
    .map(([label, l]) => `${label}\n${l.map((t) => `${num(i++)} ${prettyTime12(t)}`).join('\n')}`)
    .join('\n\n');
  return { text: text + (slots.length > SLOTS_SHOWN ? T.more[lang](slots.length - SLOTS_SHOWN) : ''), shown };
}

/** Department list (only when configured) or doctor list, worded for chat. */
function chooser(s: WizardState, ctx: Ctx, greet = true): { field: Field; question: string; list: string; options: string[] } {
  const L = s.lang;
  const fn = greet ? firstName(s.name) : '';
  if (needsDepartment(ctx) && !s.departmentId) {
    // Each department with its doctors, so patients can pick either.
    const list = ctx.departments
      .map((d, i) => {
        const docs = ctx.doctors.filter((doc) => doc.departmentIds.includes(d.id)).map((doc) => drName(doc.name));
        return `${num(i)} *${d.name}*${docs.length ? ` — ${docs.join(', ')}` : ''}`;
      })
      .join('\n');
    return { field: 'department', question: T.askDept[L](fn), list, options: ctx.departments.map((d) => d.id) };
  }
  const narrowed = s.awaiting === 'doctor' && s.options?.length ? ctx.doctors.filter((d) => s.options!.includes(d.id)) : [];
  const pool = narrowed.length ? narrowed : doctorsIn(ctx, s);
  return {
    field: 'doctor',
    question: T.askDoctor[L](fn, s.departmentName),
    list: pool.map((d, i) => doctorLine(d, i, !s.departmentId)).join('\n'),
    options: pool.map((d) => d.id),
  };
}

/** The read-back before booking (or moving) an appointment. */
function confirmText(s: WizardState, doc: string, day: string, time: string): string {
  const when = `${day} · ${prettyTime12(time)}`;
  if (s.mode === 'reschedule' && s.targetLabel) return T.confirmMove[s.lang](s.targetLabel, doc, when);
  const who = `${s.name ?? ''}${s.age && s.age !== '0' ? ` (${s.age})` : ''}`.trim() || 'Patient';
  return T.confirmBooking[s.lang](who, doc, when);
}

/** availability.ts reasons for a day without slots → what to tell the patient. */
export function closedKind(reason: string | null | undefined): 'off' | 'full' | 'leave' | 'clinic' | null {
  const r = (reason ?? '').toLowerCase();
  if (/clinic is closed/.test(r)) return 'clinic';
  if (/does not consult|not consult/.test(r)) return 'off';
  if (/unavailable on this date|on leave/.test(r)) return 'leave';
  if (/no slots remain|fully booked/.test(r)) return 'full';
  return null;
}

/**
 * Decides what to ask next — or books — from everything known so far.
 * Doctor availability comes only from `data.availability` (the booking
 * engine). When that check fails, the patient is told it could not be
 * verified — never that the doctor is unavailable.
 */
async function respond(s: WizardState, ctx: Ctx, data: FlowData, opener: string, combined: boolean, skipped = false, askedAvailability = false): Promise<FlowResult> {
  try {
    return await respondFrom(s, ctx, data, opener, combined, skipped, askedAvailability);
  } catch {
    return { kind: 'reply', text: T.cantVerify[s.lang], state: { ...s, date: undefined, time: undefined, wantedTime: undefined, awaiting: 'date', options: [] } };
  }
}

async function respondFrom(s: WizardState, ctx: Ctx, data: FlowData, opener: string, combined: boolean, skipped: boolean, askedAvailability: boolean): Promise<FlowResult> {
  const L = s.lang;
  // After a lead-in ("No problem! …") a second "Okay Riya!" reads oddly.
  const fn = opener ? '' : firstName(s.name);

  if (!ctx.doctors.length) return { kind: 'exit', text: T.noDoctors[L] };

  // A single department / doctor needs no question.
  if (!s.departmentId && ctx.departments.length === 1) {
    s.departmentId = ctx.departments[0].id;
    s.departmentName = ctx.departments[0].name;
  }
  let auto = '';
  if (!s.doctorId && (!needsDepartment(ctx) || s.departmentId)) {
    const pool = doctorsIn(ctx, s);
    if (pool.length === 1) {
      setDoctor(s, ctx, pool[0]);
      auto = T.docAuto[L](drName(pool[0].name));
    }
  }

  // Patient name & age — on a detailed first message, also offer the doctor/department list.
  if (!s.name || !s.age) {
    const ask = !s.name && !s.age ? T.askBoth[L] : !s.name ? T.askName[L] : T.askAge[L](fn);
    if (combined && !s.doctorId) {
      const c = chooser(s, ctx, !opener);
      const q = c.question.replace(/^(Okay|Theek hai)[^,]*,\s*/, '');
      return {
        kind: 'reply',
        text: `${opener}${ask}${T.plusChoose[L]}${q}\n\n${c.list}`,
        state: { ...s, awaiting: 'patient', options: c.options },
      };
    }
    return { kind: 'reply', text: `${opener}${ask}`, state: { ...s, awaiting: 'patient', options: s.awaiting === 'patient' ? s.options : [] } };
  }

  if (!s.doctorId) {
    const c = chooser(s, ctx, !opener);
    return { kind: 'reply', text: `${opener}${c.question}\n\n${c.list}`, state: { ...s, awaiting: c.field, options: c.options } };
  }

  const doc = drName(s.doctorName!);

  if (!s.date) {
    const next = await nextDates(data, s, 3);
    if (next.length && skipped) {
      // "Monday se Wednesday tak nahi" → "…after Wednesday. Would you prefer Thu or Fri?"
      return {
        kind: 'reply',
        text: `${opener}${auto}${T.preferDates[L](orList(next.map((d) => `*${dayLabel(d, data.today, L)}*`), L))}`,
        state: { ...s, awaiting: 'date', options: next },
      };
    }
    if (!next.length) {
      return { kind: 'reply', text: `${opener}${T.noneSoon[L](doc)}\n\n${chooser({ ...s, doctorId: undefined }, ctx).list}`, state: { ...s, doctorId: undefined, doctorName: undefined, awaiting: 'doctor', options: doctorsIn(ctx, s).map((d) => d.id) } };
    }
    return {
      kind: 'reply',
      text: `${opener}${auto}${T.askDate[L](auto ? '' : fn, next.map((d) => dayLabel(d, data.today, L)).join(', '), auto ? '' : doc)}`,
      state: { ...s, awaiting: 'date', options: next },
    };
  }

  const [day] = await data.availability(s.doctorId, s.date, 1);
  const slots = day?.slots ?? [];
  if (!slots.length) {
    const next = await nextDates(data, s, 3);
    // Say why, in the backend's own terms — never a guess.
    const why = closedKind(day?.closedReason);
    const label = dayLabel(s.date, data.today, L);
    const said = why ? T.noDateWhy[why][L](doc, label) : T.noDate[L](doc, label);
    const text = `${opener}${auto}${said}${next.length ? T.otherDate[L](next.map((d) => dayLabel(d, data.today, L)).join(', ')) : ` ${T.noneSoon[L](doc)}`}`;
    return { kind: 'reply', text, state: { ...s, date: undefined, awaiting: 'date', options: next } };
  }

  let lead = `${opener}${auto}`;
  // A chosen time that is still free → read everything back and ask for a
  // clear "yes" before booking (the booking engine checks the slot again then).
  const confirm = (time: string, extra = ''): FlowResult => ({
    kind: 'reply',
    text: `${lead}${extra}${confirmText(s, doc, dayLabel(s.date!, data.today, L), time)}`,
    state: { ...s, time, wantedTime: undefined, awaiting: 'confirm_booking', options: [] },
  });
  if (s.wantedTime) {
    const hadMeridiem = !s.wantedTime.endsWith('?');
    const wanted = s.wantedTime.replace('?', '');
    const hit = matchSlot(wanted, slots, hadMeridiem);
    // "Thursday 10 vajta milel ka?" → "Yes, 10 AM is free …" before the read-back.
    if (hit) return confirm(hit, askedAvailability ? T.yesSlot[L](prettyTime12(hit), dayLabel(s.date, data.today, L)) : '');
    lead += T.timeTaken[L](prettyTime12(wanted));
  } else if (s.time && slots.includes(s.time)) {
    return confirm(s.time);
  }

  // "Thursday morning" → only the morning slots (all of them when there are none).
  let shown = slots;
  if (s.partOfDay) {
    const part = slots.filter((t) => inPart(t, s.partOfDay!));
    if (part.length) shown = part;
    else lead += T.noPart[L](PART_NAMES[L][s.partOfDay]);
  }
  const list = slotList(shown, L);
  // "Is the doctor there tomorrow?" → "Yes! … 😊" first, then the free times.
  const intro = askedAvailability ? `${T.yesAvailable[L](doc, dayLabel(s.date, data.today, L))}${T.freeTimes[L]}` : T.askTime[L](doc, dayLabel(s.date, data.today, L));
  return {
    kind: 'reply',
    text: `${lead}${intro}\n\n${list.text}\n\n${T.pickTime[L]}`,
    state: { ...s, wantedTime: undefined, awaiting: 'time', options: list.shown },
  };
}

async function extractAll(raw: string, s: WizardState, ctx: Ctx, data: FlowData, first: boolean): Promise<Found> {
  const fromList = answerFromOptions(s, raw, ctx);
  if (fromList) return fromList;

  const rules = extractRules(raw, { today: data.today, departments: ctx.departments, doctors: ctx.doctors, awaiting: s.awaiting });
  const foundCount = (['name', 'age', 'department', 'doctor', 'date', 'time'] as const).filter((k) => rules[k]).length;
  const wordCount = raw.trim().split(/\s+/).length;
  const awaitedMissing =
    (s.awaiting === 'patient' && !rules.name && !rules.age) ||
    (s.awaiting === 'date' && !rules.date) ||
    (s.awaiting === 'time' && !rules.time) ||
    ((s.awaiting === 'doctor' || s.awaiting === 'department') && !rules.doctor && !rules.department);
  // The AI reads the patient's own words (any language, script or typo), so it leads whenever
  // patient details are expected or this is the opening message. Word rules are the fallback
  // for when the AI is unavailable and for the other wizard steps unless they miss something.
  const patientStep = s.awaiting === 'patient';
  // A reply can carry more than the one detail we asked for ("1 december
  // sakali 11 vajta" answers date AND time). When the rules found little in a
  // longer message, or it is written in a non-Latin script the rules only
  // partly read, the AI reads the whole message so nothing is asked twice.
  const nativeScript = /(?![a-z])\p{L}/iu.test(raw);
  const moreToRead = wordCount >= 3 && foundCount <= 1;
  // Ruling days out, or a question riding along with booking details, needs the
  // meaning, not keywords: "Monday is not a problem" is not "not Monday".
  const nuanced = NEGATION.test(raw) || Boolean(rules.question && foundCount) || Boolean(rules.noneSuit);
  // When the message was already understood up front (Stage 1), its reading is always used.
  const useAi = Boolean(data.extract) && (data.understandsEveryMessage || patientStep || first || nativeScript || moreToRead || nuanced || (awaitedMissing && !rules.isQuestion));
  if (!useAi) return rules;

  const ai = await data.extract!(raw, hintFor(s, ctx, data.today)).catch(() => null);
  if (!ai) return rules;

  // "1st" / "pehla wala" read by the AI as a pick from the list we showed.
  if (ai.option && s.options?.length) {
    const picked = answerFromOptions(s, String(ai.option), ctx);
    if (picked) return { ...picked, question: ai.question || undefined, isQuestion: Boolean(ai.question), intents: ai.intents, lookups: ai.lookups };
  }

  const merged: Found = { ...rules };
  const validName = (n?: string) => Boolean(n) && /\p{L}/u.test(n!) && n!.length <= 60;
  const validAge = (a?: string) => Boolean(a) && /^\d{1,3}$/.test(String(a)) && Number(a) <= 120;
  // AI wins over the word rules for name and age when it found them.
  if (validName(ai.name)) merged.name = titleCase(ai.name!.trim());
  if (validAge(ai.age)) merged.age = String(Number(ai.age));
  if (!merged.department && ai.department) merged.department = ai.department;
  if ((!merged.doctor || merged.doctor.startsWith('?')) && ai.doctor) merged.doctor = ai.doctor.replace(/\s*\(.*\)$/, '');
  const aiDates = (ai.unavailable ?? []).filter(isoDate);
  if (nuanced) {
    // The AI judges what was ruled out and what was asked for.
    merged.unavailable = aiDates;
    merged.notBefore = isoDate(ai.notBefore) ? ai.notBefore : undefined;
    merged.date = isoDate(ai.date) && !aiDates.includes(ai.date!) ? ai.date : undefined;
    merged.noneSuit = Boolean(ai.noneSuit);
    merged.question = ai.question?.trim() || undefined;
  } else {
    if (!merged.date && isoDate(ai.date)) merged.date = ai.date;
    if (aiDates.length) merged.unavailable = Array.from(new Set([...(merged.unavailable ?? []), ...aiDates]));
    if (!merged.notBefore && isoDate(ai.notBefore)) merged.notBefore = ai.notBefore;
    merged.noneSuit = Boolean(merged.noneSuit || ai.noneSuit);
    if (!merged.question && ai.question?.trim()) merged.question = ai.question.trim();
  }
  if (merged.date && merged.unavailable?.includes(merged.date)) merged.date = undefined;
  if (!merged.time && ai.time && /^\d{2}:\d{2}$/.test(ai.time)) {
    merged.time = ai.time;
    merged.meridiem = true;
  }
  if (!merged.partOfDay && ai.partOfDay && ['morning', 'afternoon', 'evening'].includes(ai.partOfDay)) merged.partOfDay = ai.partOfDay;
  if (ai.stop) merged.stop = true;
  if (ai.exceptWeekdays?.length) merged.exceptWeekdays = Array.from(new Set([...(merged.exceptWeekdays ?? []), ...ai.exceptWeekdays]));
  if (ai.notBeforeWanted !== undefined && merged.notBefore === ai.notBefore) merged.notBeforeWanted = ai.notBeforeWanted;
  // Stage 1's reading of the whole message travels with the booking details.
  if (ai.intents?.length) merged.intents = ai.intents;
  if (ai.lookups?.length) merged.lookups = ai.lookups;
  if (ai.clarification) merged.clarification = ai.clarification;
  merged.isQuestion = Boolean(rules.isQuestion || ai.isQuestion || merged.question);
  return merged;
}

/** What the AI reader is told: the clinic's departments and doctors, and where the booking stands. */
function hintFor(s: WizardState | null, ctx: Ctx, today: string): ExtractHint {
  return {
    today,
    departments: ctx.departments.map((d) => d.name),
    doctors: ctx.doctors.map((d) => `${drName(d.name)}${d.specialization ? ` (${d.specialization})` : ''}`),
    awaiting: s?.awaiting,
    offered: s ? offeredLabels(s, ctx, today) : undefined,
    known: s ? knownDetails(s, today) : undefined,
  };
}

/** The word-rule reading of a message (no AI): the fallback for routing and lookups. */
export async function readMessageRules(raw: string, state: WizardState | null, data: FlowData): Promise<Extracted> {
  const ctx = await loadCtx(data);
  return extractRules(raw, { today: data.today, departments: ctx.departments, doctors: ctx.doctors, awaiting: state?.awaiting });
}

/** The same hint, for reading a message before the booking flow runs (Stage 1 for every message). */
export async function extractHint(state: WizardState | null, data: FlowData): Promise<ExtractHint> {
  return hintFor(state, await loadCtx(data), data.today);
}

/** The labels of the numbered list we showed last, in order (for the AI reader). */
function offeredLabels(s: WizardState, ctx: Ctx, today: string): string[] | undefined {
  if (!s.options?.length) return undefined;
  switch (s.awaiting) {
    case 'department':
      return s.options.map((id) => ctx.departments.find((d) => d.id === id)?.name ?? id);
    case 'doctor':
    case 'patient':
      return s.options.map((id) => {
        const d = ctx.doctors.find((x) => x.id === id);
        return d ? drName(d.name) : id;
      });
    case 'date':
      return s.options.map((d) => `${d} (${dayLabel(d, today, 'en')})`);
    case 'time':
      return s.options.map((t) => `${t} (${prettyTime12(t)})`);
    default:
      return undefined;
  }
}

/** What the patient already told us, in one line. Also used by the main AI while a booking is paused. */
export function knownDetails(s: WizardState, today: string): string {
  return [
    s.name ? `patient ${s.name}` : '',
    s.age ? `age ${s.age}` : '',
    s.departmentName ? `department ${s.departmentName}` : '',
    s.doctorName ? `doctor ${drName(s.doctorName)}` : '',
    s.date ? `date ${s.date} (${dayLabel(s.date, today, 'en')})` : '',
    s.partOfDay ? `prefers the ${s.partOfDay}` : '',
    s.excludedDates?.length ? `cannot come on ${s.excludedDates.join(', ')}` : '',
    s.after ? `busy until before ${s.after}` : '',
  ]
    .filter(Boolean)
    .join('; ');
}

/** What we were waiting for when the booking paused, as a question to ask again. */
export function pendingQuestion(s: WizardState): string {
  switch (s.awaiting) {
    case 'patient':
      return s.name ? "the patient's age" : "the patient's name and age";
    case 'department':
      return 'which department they would like';
    case 'doctor':
      return 'which doctor they would like to see';
    case 'date':
      return 'which date suits them';
    case 'time':
      return 'which time slot suits them';
    case 'appointment':
      return 'which appointment they mean';
    case 'confirm_cancel':
      return 'whether to go ahead and cancel the appointment';
    default:
      return 'whether to continue the booking';
  }
}

/** Attaches a side question (fee, address…) asked in the same message as booking details. */
function withAside(r: FlowResult, ex: Found): FlowResult {
  return ex.question && (r.kind === 'reply' || r.kind === 'book') ? { ...r, aside: ex.question } : r;
}

/**
 * "Dr Aarav udya aet ka?", "aaj ahet ka?", "kal milenge?" — asking whether
 * the doctor is there on a day is part of booking: the booking reply answers
 * it from the live schedule (yes + the free times, or no + why). It must not
 * also go to the side-question answerer, which cannot see availability and
 * would say "yes" about the clinic right before "no" about the doctor.
 * A question about something else on that day ("kal fees kitni?",
 * "parking tomorrow?") stays a side question.
 */
export function asksAvailability(raw: string, ex: Pick<Found, 'isQuestion' | 'date' | 'doctor' | 'partOfDay' | 'question'>): boolean {
  if (!ex.isQuestion || !(ex.date || ex.doctor || ex.partOfDay)) return false;
  return !INFO_ASK.test(ex.question ?? '') && !INFO_ASK.test(raw);
}

// ── cancel / reschedule an existing appointment ─────────────────────

function apptLabel(a: UpcomingAppointment, lang: Lang, today: string): string {
  return `${a.doctorName ? `*${drName(a.doctorName)}* ` : ''}on *${dayLabel(a.date, today, lang)} at ${prettyTime12(a.time)}*`;
}

async function beginManage(s: WizardState, a: UpcomingAppointment, data: FlowData, extra?: Found): Promise<FlowResult> {
  const label = apptLabel(a, s.lang, data.today);
  if (s.mode === 'cancel') {
    return { kind: 'reply', text: T.confirmCancel[s.lang](label), state: { ...s, targetId: a.id, targetLabel: label, awaiting: 'confirm_cancel', options: [] } };
  }
  const ctx = await loadCtx(data);
  const doc = a.doctorId ? ctx.doctors.find((d) => d.id === a.doctorId) : undefined;
  const next: WizardState = {
    ...s,
    targetId: a.id,
    targetLabel: label,
    name: a.patientName ?? s.name ?? data.contactName ?? 'Patient',
    age: a.patientAge ?? s.age ?? '0',
    doctorId: doc?.id,
    doctorName: doc?.name,
    departmentId: a.departmentId ?? undefined,
    awaiting: undefined,
    options: [],
  };
  if (extra) apply(next, { ...extra, name: undefined, age: undefined }, ctx, data.today);
  return respond(next, ctx, data, T.moving[s.lang](label), false);
}

/** "Cancel my appointment" / "reschedule" — finds the patient's upcoming bookings. */
export async function startManage(data: FlowData, mode: 'cancel' | 'reschedule', message = '', now = Date.now()): Promise<FlowResult> {
  const s: WizardState = { ...newWizard(detectLang(message), now), mode };
  const list = (await data.upcoming?.()) ?? [];
  if (!list.length) return { kind: 'exit', text: T.noUpcoming[s.lang] };
  let extra: Found | undefined;
  if (mode === 'reschedule' && message) {
    const ctx = await loadCtx(data);
    extra = extractRules(message, { today: data.today, departments: ctx.departments, doctors: ctx.doctors });
  }
  if (list.length === 1) return beginManage(s, list[0], data, extra);
  const lines = list.map((a, i) => `${num(i)} ${apptLabel(a, s.lang, data.today)} · ${a.ref}`);
  return {
    kind: 'reply',
    text: `${T.pickAppt[s.lang](mode)}\n\n${lines.join('\n')}`,
    state: { ...s, awaiting: 'appointment', options: list.map((a) => a.id) },
  };
}

async function continueManage(s: WizardState, raw: string, data: FlowData): Promise<FlowResult | null> {
  const t = raw.trim().toLowerCase();
  if (s.awaiting === 'confirm_cancel') {
    if (/^(1|1️⃣|y|yes|yeah|ok|okay|confirm|haan|han|ha|ho|hoy|ji|cancel|cancel it|cancel karo|cancel kara)(?![\p{L}])/iu.test(t) || /^(हो|होय|हाँ|हां|जी)/.test(t)) return { kind: 'cancel', state: s };
    if (/^(2|2️⃣|n|no|nope|nahi|nahin|nako|keep|rehne do|rahu de)(?![\p{L}])/iu.test(t) || /^(नको|नाही|नहीं)/.test(t)) return { kind: 'exit', text: T.keepAppt[s.lang] };
    return { kind: 'reply', text: `${T.didntGet[s.lang]}${T.confirmCancel[s.lang](s.targetLabel ?? '')}`, state: s };
  }
  const list = (await data.upcoming?.()) ?? [];
  // "Which one to cancel?" also offered the new booking in progress.
  const n = optionNumber(raw);
  if (s.options?.includes(NEW_BOOKING) && ((n !== null && s.options[n - 1] === NEW_BOOKING) || NEW_BOOKING_WORDS.test(t))) {
    return { kind: 'exit', text: T.cancelled[s.lang] };
  }
  const ordered = (s.options ?? []).map((id) => list.find((a) => a.id === id)).filter((a): a is UpcomingAppointment => Boolean(a));
  const pick = n !== null ? (list.find((a) => a.id === s.options?.[n - 1]) ?? null) : pickOption(raw, ordered, (a) => `${a.ref} ${a.doctorName ?? ''}`);
  if (!pick) return null;
  return beginManage(s, pick, data);
}

/** Option id for "the new booking I'm making now" in the which-to-cancel list. */
const NEW_BOOKING = 'new-booking';
const NEW_BOOKING_WORDS = /(?<!\p{L})(?:new|this booking|navin|navi|nayi|naya|abhi wali|aatachi|hi booking|ही बुकिंग|नवीन|नई)(?!\p{L})/iu;

/**
 * "Appointment cancel karaychi ahe" in the middle of a booking. With
 * upcoming appointments it is ambiguous — one of those, or the booking being
 * made now? — so ask once, listing both. Without any, stop the booking.
 */
async function cancelDuringBooking(s: WizardState, data: FlowData): Promise<FlowResult> {
  const list = (await data.upcoming?.()) ?? [];
  if (!list.length) return { kind: 'exit', text: T.cancelled[s.lang] };
  const lines = list.map((a, i) => `${num(i)} ${apptLabel(a, s.lang, data.today)} · ${a.ref}`);
  lines.push(`${num(list.length)} ${T.thisNewBooking[s.lang](s.doctorName ? drName(s.doctorName) : '')}`);
  return {
    kind: 'reply',
    text: `${T.cancelWhich[s.lang]}\n\n${lines.join('\n')}`,
    state: { ...s, mode: 'cancel', awaiting: 'appointment', options: [...list.map((a) => a.id), NEW_BOOKING] },
  };
}

// ── public API ───────────────────────────────────────────────────────

export function newWizard(lang: Lang = 'en', now = Date.now()): WizardState {
  return { flow: 'wizard', updatedAt: now, invalid: 0, lang };
}

/** First booking message — picks up anything already said ("…for tomorrow at 5pm with Dr. Patil"). */
export async function startWizard(data: FlowData, message = '', now = Date.now()): Promise<FlowResult> {
  const ctx = await loadCtx(data);
  const s = newWizard(detectLang(message), now);
  const ex: Found = message ? await extractAll(message, s, ctx, data, true) : {};
  const { skipped } = apply(s, { ...ex, noneSuit: false }, ctx, data.today);
  const rich = Boolean(s.date || s.doctorId || s.departmentId || s.wantedTime);
  const asked = asksAvailability(message, ex);
  return withAside(await respond(s, ctx, data, '', rich, skipped, asked), asked ? { ...ex, question: undefined } : ex);
}

/** Shows fresh times after the chosen slot was taken at the last moment. */
export async function retryTime(state: WizardState, data: FlowData, reason: string): Promise<FlowResult> {
  const ctx = await loadCtx(data);
  return respond({ ...state, time: undefined, wantedTime: undefined, invalid: 0 }, ctx, data, `😔 ${reason.trim()} `, false);
}

/** Handles the patient's next message in an ongoing booking chat. */
export async function advance(state: WizardState, input: string, data: FlowData, now = Date.now()): Promise<FlowResult> {
  const raw = input.trim();
  const afterReminder = Boolean(state.reminders);
  // We answered a side question and invited them back ("shall we continue?").
  const resumed = Boolean(state.paused);
  // The patient is back: the reminder cycle ends with this reply.
  const s: WizardState = { ...state, updatedAt: now, lang: detectLang(raw, state.lang), reminders: undefined, remindedAt: undefined, reminderFor: undefined, paused: undefined };

  if ((afterReminder || resumed) && s.awaiting !== 'appointment' && s.awaiting !== 'confirm_cancel') {
    // "Yes" to "shall we continue?" → ask the pending question again; "no" → stop.
    if (NO_AFTER_REMINDER.test(raw) || NO_AFTER_REMINDER_NATIVE.test(raw)) {
      return { kind: 'exit', text: s.mode === 'reschedule' ? T.keepAppt[s.lang] : T.cancelled[s.lang] };
    }
    if (YES_AFTER_REMINDER.test(raw) || YES_AFTER_REMINDER_NATIVE.test(raw)) {
      return respond({ ...s, invalid: 0 }, await loadCtx(data), data, '', false);
    }
  }

  if (s.awaiting === 'appointment' || s.awaiting === 'confirm_cancel') {
    const managed = await continueManage(s, raw, data);
    if (managed) return managed;
  }

  // The read-back: only a clear "yes" books; "no" asks what to change.
  if (s.awaiting === 'confirm_booking' && s.time) {
    if (CONFIRM_YES.test(raw) || YES_AFTER_REMINDER_NATIVE.test(raw)) return { kind: 'book', state: { ...s, awaiting: undefined, options: [], invalid: 0 } };
    if (NO_AFTER_REMINDER.test(raw) || NO_AFTER_REMINDER_NATIVE.test(raw) || /^(no|nahi|nako|change|badlo|badla)\W*$/i.test(raw)) {
      return { kind: 'reply', text: T.whatChange[s.lang], state: s };
    }
  }

  // "Cancel" while booking: an existing appointment, or this new booking?
  const booking = s.mode !== 'reschedule' && s.mode !== 'cancel';
  if (booking && (isCancel(raw.toLowerCase()) || isCancelRequest(raw))) return cancelDuringBooking(s, data);
  if (isCancel(raw.toLowerCase())) return { kind: 'exit', text: s.mode === 'reschedule' ? T.keepAppt[s.lang] : T.cancelled[s.lang] };

  const ctx = await loadCtx(data);
  const ex = await extractAll(raw, s, ctx, data, false);
  if (booking && ex.intents?.includes('CANCEL_APPOINTMENT')) return cancelDuringBooking(s, data);
  if (ex.stop) return { kind: 'exit', text: s.mode === 'reschedule' ? T.keepAppt[s.lang] : T.cancelled[s.lang] };
  const { learned, note, skipped } = apply(s, ex, ctx, data.today);

  if (!learned && !note && s.awaiting === 'confirm_booking' && s.time) {
    // Stage 1 read the reply as a yes / no to the read-back ("haan theek aahe, kara book").
    if (ex.intents?.includes('CONFIRM_BOOKING') && !ex.intents.includes('DECLINE')) return { kind: 'book', state: { ...s, awaiting: undefined, options: [], invalid: 0 } };
    if (ex.intents?.includes('DECLINE')) return { kind: 'reply', text: T.whatChange[s.lang], state: s };
  }
  if (!learned && !note) {
    // A side question ("what are your timings?") goes to the regular AI, which
    // answers it and invites them back; the booking resumes where it was.
    if (ex.isQuestion) return { kind: 'release', state: { ...s, paused: true } };
    const invalid = s.invalid + 1;
    if (invalid >= MAX_INVALID) return { kind: 'release' };
    const again = await respond({ ...s, invalid }, ctx, data, T.didntGet[s.lang], false);
    return again.kind === 'reply' ? { ...again, state: { ...again.state, invalid } } : again;
  }
  // Details and a question in one message ("can't come Monday — and what's the fee?"): both are handled.
  const asked = asksAvailability(raw, ex);
  return withAside(await respond({ ...s, invalid: 0 }, ctx, data, note, false, skipped, asked), asked ? { ...ex, question: undefined } : ex);
}
