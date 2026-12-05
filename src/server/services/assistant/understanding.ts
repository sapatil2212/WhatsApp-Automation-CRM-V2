/**
 * Stage 1 — understanding a patient's message.
 *
 * One AI call reads the message in the light of the conversation (what we
 * asked last, the list we showed, what is already known) and returns:
 *   - every intent in it (several are common: "is the clinic open today and
 *     is Dr. Aarav in? I want Thursday 10 AM"),
 *   - the booking details it carries (name, age, doctor, wanted / ruled-out
 *     days, time, part of day…), which the booking flow applies and checks,
 *   - the backend lookups needed to answer its questions (Stage 2 runs and
 *     validates them; the AI never sees made-up facts),
 *   - one clarifying question when the message is genuinely ambiguous.
 *
 * The prompt and the parser are pure and unit tested; the AI only reads —
 * it never decides availability or books anything. When no AI is reachable,
 * `rulesIntents` gives a keyword reading so the assistant still works.
 */

import { datesIn, type ExtractHint, type Extracted } from '../whatsapp-booking-flow';
import { INTENTS, isIntent, isLookupName, LOOKUPS, type Intent, type Lookup } from './intents';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const iso = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : undefined);

/** Two weeks of "Thursday 2026-12-10" so relative days resolve without guessing. */
function calendar(today: string): string {
  return Array.from({ length: 15 }, (_, i) => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return `${WEEKDAYS[d.getUTCDay()]} ${d.toISOString().slice(0, 10)}${i === 0 ? ' (today)' : i === 1 ? ' (tomorrow)' : ''}`;
  }).join(', ');
}

/** The Stage 1 prompt. Pure — tested for the rules it must carry. */
export function buildUnderstandingPrompt(message: string, hint: ExtractHint): string {
  return `You read ONE WhatsApp message from a patient chatting with a clinic's front desk, and work out what they MEAN — not just the words — using the conversation state below. Messages can be in English, Hindi, Marathi or a mix, in Roman or Devanagari letters, short, informal, voice-typed or misspelt, and can say several things at once.

Today is ${hint.today}. Calendar: ${calendar(hint.today)}.
${hint.awaiting ? `We just asked the patient for: ${hint.awaiting}.` : 'No booking question is pending.'}
${hint.offered?.length ? `The numbered list we showed with that question:\n${hint.offered.map((o, i) => `${i + 1}. ${o}`).join('\n')}` : ''}
${hint.known ? `Already known in this booking: ${hint.known}.` : ''}
Departments: ${hint.departments.join(', ') || 'none'}
Doctors: ${hint.doctors.join(', ') || 'none'}

Message: <<${message.slice(0, 700)}>>

1. INTENTS — list every one that applies, from: ${INTENTS.join(', ')}.
   "Aaj clinic open aahe ka ani Dr. Aarav available aahet ka?" → ASK_CLINIC_STATUS + ASK_DOCTOR_AVAILABILITY. A reply to our last question counts (a name → PROVIDE_PATIENT_DETAILS, "2" → the matching SELECT_*, "yes" to a read-back → CONFIRM_BOOKING, "no"/"nako" → DECLINE). "Actually Friday" → CHANGE_DATE. A message ending in "ka"/"kya" is a hint, not proof, of a question — read the whole message.

2. BOOKING DETAILS (only what the message actually says)
- A pick from the list ("1", "1st", "pehla wala", "dusra") → "option" = its number.
- Days they CANNOT come → "unavailable_dates" (never "date"). "Monday se Wednesday tak nahi" / "somvar te budhvar jamnar nahi" → every day of the range, and "not_before" = the day after it. "Wednesday tak busy" / "budhvar paryant nahi" → today through Wednesday, not_before = Thursday. "Monday ko nahi" → just that Monday.
- "after Monday" / "Monday ke baad" / "somvar nantar" / "सोमवारनंतर" → "not_before" = Tuesday and "not_before_is_wish": true.
- "any day except Sunday" / "Sunday sodun" → "except_weekdays": [0] (0 = Sunday … 6 = Saturday).
- "date" = the one day they WANT (YYYY-MM-DD from the calendar). "aaj nahi, udya pahije" → unavailable today, date tomorrow. A weekday means the one in our list when we showed one, else the next one. "kal" means tomorrow in a booking.
- "time" = a clock time they want (HH:MM 24h; "10 vajta" → "10:00" unless only an evening 10 makes sense). Without a clock time → "part_of_day": morning | afternoon | evening.
- Asking if a doctor is there on a day ("dr arav udya aet ka", "aaj ahet ka?") → that doctor and that "date" (the booking checks the live schedule), plus the intent ASK_DOCTOR_AVAILABILITY.
- "name" is only a person's real name, never a label or filler (naam, mera, hai, aur, umar, age, saal). "stop": true only if they clearly want to stop booking.

3. LOOKUPS — the backend facts needed to answer what they ASKED (you never answer from memory). Tools: ${LOOKUPS.join(', ')}.
- clinic open / closed on a day → getClinicStatus {date}. Weekly hours → getClinicTimings.
- a doctor available on a day → getDoctorAvailability {doctor, date} (doctor empty = all doctors that day). A specific time on a day ("Thursday 10 vajta milel ka") → getAvailableSlots {doctor, date}. Next free days → getAvailableDates {doctor}. Usual days ("which days does Dr X come") → getDoctorSchedule {doctor}.
- fee → getConsultationFees {doctor or empty}; address / directions → getClinicAddress; services / treatments / prices → getClinicServices; about a doctor → getDoctorInformation {doctor}; departments → getDepartments; list of doctors → getDoctors; their own booking → checkAppointmentStatus; anything else about the clinic (parking, insurance, policies) → getClinicInformation.
- Clinic hours and a doctor's availability are different facts: ask for each one that was asked about. No lookups for plain booking steps, greetings or thanks.

4. CLARIFICATION — only if the message is genuinely ambiguous and the answer changes what happens (e.g. two doctors match the name): one short question; else "".

Return JSON only:
{"intents":[],"lookups":[{"tool":"","doctor":"","date":""}],"clarification":"","name":"","age":"","department":"","doctor":"","option":0,"date":"","unavailable_dates":[],"not_before":"","not_before_is_wish":false,"except_weekdays":[],"time":"","part_of_day":"","none_suit":false,"stop":false,"question":"","is_question":false}
"question" = the exact part that asks something other than booking details or doctor availability (fee, address, parking, services…), else "". is_question = the message asks anything at all. Use empty values for anything not clearly said.`;
}

/** Validates the AI's JSON into booking details + intents + lookups. Never trusts a field it cannot check. Pure. */
export function parseUnderstanding(j: Record<string, unknown> | null, normalize: (s: string) => string = (s) => s): Extracted | null {
  if (!j || typeof j !== 'object') return null;
  const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? normalize(String(v)).trim() : '') || undefined;
  const option = Number(j.option);
  const part = str(j.part_of_day);
  const intents = Array.isArray(j.intents) ? Array.from(new Set(j.intents.map((i) => String(i).trim().toUpperCase()).filter(isIntent))) : [];
  const lookups: Lookup[] = Array.isArray(j.lookups)
    ? j.lookups
        .filter((l): l is Record<string, unknown> => Boolean(l) && typeof l === 'object' && isLookupName((l as Record<string, unknown>).tool))
        .slice(0, 6)
        .map((l) => ({
          tool: l.tool as Lookup['tool'],
          ...(str(l.doctor) && String(l.doctor).length <= 80 ? { doctor: str(l.doctor) } : {}),
          ...(iso(l.date) ? { date: iso(l.date) } : {}),
        }))
    : [];
  const weekdays = Array.isArray(j.except_weekdays) ? j.except_weekdays.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6) : [];
  const question = str(j.question);
  return {
    name: str(j.name),
    age: str(j.age),
    department: str(j.department),
    doctor: str(j.doctor),
    option: Number.isInteger(option) && option > 0 && option <= 30 ? option : undefined,
    date: iso(j.date),
    unavailable: Array.isArray(j.unavailable_dates) ? j.unavailable_dates.map(iso).filter((d): d is string => Boolean(d)).slice(0, 31) : undefined,
    notBefore: iso(j.not_before),
    notBeforeWanted: j.not_before_is_wish === true ? true : undefined,
    exceptWeekdays: weekdays.length ? weekdays : undefined,
    time: str(j.time) && /^\d{2}:\d{2}$/.test(str(j.time)!) ? str(j.time) : undefined,
    partOfDay: part === 'morning' || part === 'afternoon' || part === 'evening' ? part : undefined,
    noneSuit: j.none_suit === true,
    stop: j.stop === true,
    question,
    isQuestion: j.is_question === true || Boolean(question),
    intents: intents.length ? intents : undefined,
    lookups: lookups.length ? lookups : undefined,
    clarification: str(j.clarification),
  };
}

// ── keyword fallback (no AI reachable) ───────────────────────────────

const has = (t: string, re: RegExp) => re.test(t);
const W = (words: string) => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, 'iu');

const R = {
  greeting: W('hi|hii|hello|hey|namaste|namaskar|namaskaar|good morning|good evening|नमस्ते|नमस्कार'),
  book: W('book|booking|appointment|appoinment|appt|consult|अपॉइंटमेंट|अपॉईंटमेंट|बुक'),
  cancel: W('cancel|cancell?ed|रद्द|कॅन्सल|कैंसल'),
  reschedule: W('reschedule|postpone|prepone|shift|move'),
  clinicStatus: W('open|opened|close|closed|khula|khuli|band|ughad|ughada|chalu|चालू|उघड|उघडं|उघडे|खुला|बंद'),
  timings: W('timing|timings|hours|vel|velā|वेळ|समय|time table'),
  doctorAvail: W('available|availability|uplabdh|उपलब्ध|aahet|ahet|aet|astil|hain|milenge|milnar|bhetnar|free|मिळतील|आहेत|मिलेंगे'),
  fee: W('fee|fees|charge|charges|price|cost|kitna|kitni|kiti|फी|शुल्क|पैसे'),
  location: W('address|location|where|kahan|kaha|kuthe|map|directions|पत्ता|कुठे|कहाँ'),
  services: W('service|services|treatment|treatments|facility|facilities|सेवा|उपचार'),
  doctorInfo: W('qualification|experience|degree|specialist|specialisation|specialization|kon|कोण'),
  human: W('human|person|staff|receptionist|agent|call me|manager|माणूस|इंसान'),
  medical: W('pain|fever|cough|cold|bleeding|rash|tablet|medicine|dawa|dava|dukh|dukhte|dard|taap|bukhar|khokla|sardi|ulti|chakkar|ताप|दुखत|दर्द|बुखार|औषध|दवा'),
  status: W('status|confirm(?:ed)?|my appointment|maza appointment|mera appointment'),
  change: W('change|instead|actually|badal|badla|बदल'),
};

/**
 * Intents from keywords, for when the AI cannot be reached. A supplement to
 * (never a replacement for) the AI reading: deliberately broad, so a question
 * is looked up rather than missed. Pure.
 */
export function rulesIntents(text: string, ex: Pick<Extracted, 'name' | 'age' | 'doctor' | 'department' | 'date' | 'time' | 'unavailable' | 'isQuestion'> = {}): Intent[] {
  const t = (text || '').toLowerCase();
  const out = new Set<Intent>();
  if (has(t, R.greeting) && t.split(/\s+/).length <= 4) out.add('GREETING');
  if (has(t, R.cancel)) out.add('CANCEL_APPOINTMENT');
  else if (has(t, R.reschedule) && has(t, R.book)) out.add('RESCHEDULE_APPOINTMENT');
  else if (has(t, R.book)) out.add('BOOK_APPOINTMENT');
  if (has(t, R.clinicStatus) && W('clinic|hospital|dawakhana|दवाखाना|क्लिनिक').test(t)) out.add('ASK_CLINIC_STATUS');
  else if (has(t, R.clinicStatus) && ex.isQuestion && !ex.doctor) out.add('ASK_CLINIC_STATUS');
  if (has(t, R.timings) && !ex.time) out.add('ASK_CLINIC_TIMINGS');
  if ((has(t, R.doctorAvail) || (ex.isQuestion && (ex.doctor || ex.date) && !has(t, R.clinicStatus))) && (ex.doctor || W('dr|doctor|doc|डॉक्टर|डॉ').test(t) || ex.date)) out.add('ASK_DOCTOR_AVAILABILITY');
  if (has(t, R.fee)) out.add('ASK_CONSULTATION_FEE');
  if (has(t, R.location)) out.add('ASK_CLINIC_LOCATION');
  if (has(t, R.services)) out.add('ASK_CLINIC_SERVICES');
  if (has(t, R.doctorInfo) && (ex.doctor || W('dr|doctor').test(t))) out.add('ASK_DOCTOR_INFORMATION');
  if (has(t, R.human)) out.add('HUMAN_SUPPORT');
  if (has(t, R.medical)) out.add('MEDICAL_QUESTION');
  if (has(t, R.status) && W('my|maza|majha|mera|meri|माझ').test(t)) out.add('CHECK_APPOINTMENT_STATUS');
  if (ex.name || ex.age) out.add('PROVIDE_PATIENT_DETAILS');
  if (ex.department) out.add(has(t, R.change) ? 'CHANGE_DEPARTMENT' : 'SELECT_DEPARTMENT');
  if (ex.doctor && !out.has('ASK_DOCTOR_AVAILABILITY')) out.add(has(t, R.change) ? 'CHANGE_DOCTOR' : 'SELECT_DOCTOR');
  if (ex.unavailable?.length) out.add('DATE_UNAVAILABLE');
  if (ex.date) out.add(has(t, R.change) ? 'CHANGE_DATE' : 'SELECT_DATE');
  if (ex.time) out.add(has(t, R.change) ? 'CHANGE_TIME' : 'SELECT_TIME');
  if (!out.size) out.add(ex.isQuestion ? 'GENERAL_QUESTION' : 'OTHER');
  return [...out];
}

/** Sentences and "and / ani / aur / pan" parts of a message, so each question keeps its own day. */
const QUESTION_SPLIT = /[?!.\n।]|(?<!\p{L})(?:ani|aani|aur|and|also|pan|but|lekin|आणि|और|पण)(?!\p{L})/iu;
const CLINIC_WORD = W('clinic|hospital|dawakhana|davakhana|दवाखाना|क्लिनिक|हॉस्पिटल');
const DOCTOR_WORD = W('dr|doctor|doc|डॉक्टर|डॉ');

/**
 * Lookups from keywords, for when the AI cannot be reached: each question is
 * checked against the day named in its own part of the message — "aaj clinic
 * open aahe ka? … Thursday 10 vajta milel ka?" checks the clinic today and
 * the doctor on Thursday. Pure.
 */
export function rulesLookups(text: string, ex: Pick<Extracted, 'doctor' | 'date' | 'time' | 'isQuestion'>, today: string): Lookup[] {
  const out: Lookup[] = [];
  for (const part of (text || '').split(QUESTION_SPLIT)) {
    if (!part?.trim()) continue;
    const t = part.toLowerCase();
    const day = datesIn(part, today)[0];
    if (R.clinicStatus.test(t) && (CLINIC_WORD.test(t) || !DOCTOR_WORD.test(t))) out.push({ tool: 'getClinicStatus', date: day ?? today });
    else if (R.doctorAvail.test(t) && (ex.doctor || DOCTOR_WORD.test(t))) out.push({ tool: 'getDoctorAvailability', ...(ex.doctor ? { doctor: ex.doctor } : {}), date: day ?? today });
  }
  // A wanted day and time asked as a question ("Thursday 10 vajta milel ka?") is checked too.
  if (ex.isQuestion && ex.doctor && ex.date && ex.time && !out.some((l) => l.date === ex.date)) out.push({ tool: 'getAvailableSlots', doctor: ex.doctor, date: ex.date });
  return out;
}
