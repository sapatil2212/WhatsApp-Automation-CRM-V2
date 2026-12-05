/**
 * Conversation scenarios for the appointment assistant: 100+ realistic patient
 * messages in English, Hindi, Marathi and Hinglish (Roman and Devanagari),
 * checked against a mocked clinic with fixed data. Each case checks what was
 * understood (intents, details, dates), the booking state, which backend
 * lookups run and what they say — not just that something was returned.
 *
 * Clinic: Sunrise Clinic. Today is Sunday 6 Dec 2026, 9:15 AM.
 *   Hours: Mon–Sat 10 AM – 9 PM (break 2–3 PM), Sunday 10 AM – 1 PM; closed 25 Dec.
 *   Dr. Riya Shah (OPD) and Dr. Aarav Mehta (Dental): no Sunday consultations.
 *   Dr. Aarav is fully booked on Wed 9 Dec; Dr. Riya is on leave Tue 8 Dec.
 */
import { describe, expect, it, vi } from 'vitest';

import { buildMemory } from '@/lib/ai/conversation-kit';
import type { LLMResult } from '@/lib/ai/llm';

import {
  advance,
  extractRules,
  isBookingRequest,
  parseDate,
  parseTime,
  retryTime,
  startWizard,
  type Extracted,
  type FlowData,
  type FlowDay,
  type FlowDoctor,
  type FlowResult,
  type WizardState,
} from '../whatsapp-booking-flow';
import { buildAnswerPrompt, composeAnswer, plainAnswer } from './answer-composer';
import { planLookups, resolveDoctor, runLookup, runLookups, type ClinicToolsData } from './clinic-tools';
import type { Intent } from './intents';
import { buildUnderstandingPrompt, parseUnderstanding, rulesIntents, rulesLookups } from './understanding';

// ── fixed clinic ─────────────────────────────────────────────────────

const TODAY = '2026-12-06'; // Sunday
const DEPTS = [
  { id: 'opd', name: 'OPD', doctorCount: 1 },
  { id: 'dental', name: 'Dental', doctorCount: 1 },
];
const DOCS: FlowDoctor[] = [
  { id: 'riya', name: 'Riya Shah', departmentIds: ['opd'], specialization: 'General Physician', qualification: 'MBBS', experience: '10 years', fee: 400 },
  { id: 'aarav', name: 'Aarav Mehta', departmentIds: ['dental'], specialization: 'Dentist', qualification: 'BDS', experience: '6 years', fee: 500 },
];
const SLOTS = ['09:00', '09:30', '10:00', '10:30', '11:00', '16:00', '16:30'];

function addDays(d: string, n: number) {
  const dt = new Date(`${d}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}
function dayFor(doctorId: string, date: string): FlowDay {
  if (new Date(`${date}T00:00:00Z`).getUTCDay() === 0) return { date, slots: [], closedReason: 'This doctor does not consult on this day.' };
  if (date === '2026-12-25') return { date, slots: [], closedReason: 'The clinic is closed on this date.' };
  if (doctorId === 'aarav' && date === '2026-12-09') return { date, slots: [], closedReason: 'No slots remain on this day.' };
  if (doctorId === 'riya' && date === '2026-12-08') return { date, slots: [], closedReason: 'This doctor is unavailable on this date.' };
  return { date, slots: SLOTS, closedReason: null };
}
const availability = async (doctorId: string, from: string, days: number) => Array.from({ length: days }, (_, i) => dayFor(doctorId, addDays(from, i)));

function flow(over: Partial<FlowData> = {}): FlowData {
  return { clinicName: 'Sunrise Clinic', contactName: null, today: TODAY, departments: async () => DEPTS, doctors: async () => DOCS, availability, ...over };
}

const TIMINGS = [
  ...['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((dayName) => ({ dayName, openingTime: '10:00', closingTime: '21:00', lunchBreakStart: '14:00', lunchBreakEnd: '15:00' })),
  { dayName: 'Sunday', openingTime: '10:00', closingTime: '13:00' },
];
function tools(over: Partial<ClinicToolsData> = {}): ClinicToolsData {
  return {
    today: TODAY,
    now: '09:15',
    clinic: {
      name: 'Sunrise Clinic',
      address: '12 MG Road, Pune',
      phone: '+91 90000 00000',
      mapLink: 'https://maps.example/sunrise',
      knowledge: 'Free parking behind the building. Cashless insurance accepted.',
      exceptions: [{ date: '2026-12-25', is_closed: true, reason: 'Christmas' }],
    },
    timings: TIMINGS,
    services: [
      { name: 'Root canal', price: 3500, durationMinutes: 60 },
      { name: 'Teeth cleaning', price: 800 },
    ],
    faqs: [{ question: 'Is parking available?', answer: 'Yes, free parking behind the building.' }],
    departments: [
      { id: 'opd', name: 'OPD' },
      { id: 'dental', name: 'Dental' },
    ],
    doctors: DOCS.map((d) => ({ ...d, usualDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], usualHours: '09:00–17:00' })),
    availability,
    myAppointments: async () => [
      { id: 'a1', ref: 'APT-261207-AB12C', doctorId: 'aarav', doctorName: 'Aarav Mehta', departmentId: 'dental', date: '2026-12-07', time: '10:00', patientName: 'Swapnil', patientAge: '32' },
    ],
    ...over,
  };
}

const rulesCtx = { today: TODAY, departments: DEPTS, doctors: DOCS };
const read = (text: string): Extracted => extractRules(text, rulesCtx);
const intentsOf = (text: string): Intent[] => rulesIntents(text, read(text));
const reply = (r: FlowResult) => {
  if (r.kind !== 'reply') throw new Error(`expected a reply, got ${r.kind}`);
  return r;
};
async function chat(first: string, replies: string[], d = flow()) {
  const transcript: string[] = [];
  let r = await startWizard(d, first);
  transcript.push(r.kind === 'reply' || r.kind === 'exit' ? r.text : r.kind);
  for (const m of replies) {
    if (r.kind !== 'reply') throw new Error(`conversation ended early with ${r.kind} before "${m}"`);
    r = await advance(r.state, m, d);
    transcript.push(r.kind === 'reply' || r.kind === 'exit' ? r.text : r.kind);
  }
  return { last: r, transcript };
}
const llmReturning = (text: string, success = true) => vi.fn(async (): Promise<LLMResult> => ({ text, success, debugLogs: [], tokensUsed: 1 }));

// ── A. general conversation ──────────────────────────────────────────

describe('A. general conversation — intent', () => {
  it.each<[string, Intent]>([
    ['hi', 'GREETING'],
    ['namaskar', 'GREETING'],
    ['Mujhe appointment book karna hai', 'BOOK_APPOINTMENT'],
    ['Mala appointment book karaychi aahe', 'BOOK_APPOINTMENT'],
    ['I need to book an appointment', 'BOOK_APPOINTMENT'],
    ['What services do you offer?', 'ASK_CLINIC_SERVICES'],
    ['consultation fees kitni hai?', 'ASK_CONSULTATION_FEE'],
    ['clinic kuthe aahe?', 'ASK_CLINIC_LOCATION'],
    ['aaj clinic open aahe ka?', 'ASK_CLINIC_STATUS'],
    ['clinic timings?', 'ASK_CLINIC_TIMINGS'],
    ['mala taap aahe', 'MEDICAL_QUESTION'],
    ['cancel my appointment', 'CANCEL_APPOINTMENT'],
    ['I want to talk to a person', 'HUMAN_SUPPORT'],
    ['what is my appointment status?', 'CHECK_APPOINTMENT_STATUS'],
  ])('"%s" → %s', (text, intent) => {
    expect(intentsOf(text)).toContain(intent);
  });
});

// ── B. appointment booking ───────────────────────────────────────────

describe('B. appointment booking', () => {
  it('complete details in one message → one read-back, nothing asked again', async () => {
    const r = reply(await startWizard(flow(), 'Book Dr. Aarav Mehta on Thursday at 10 am for Swapnil Patil, age 32'));
    expect(r.state).toMatchObject({ name: 'Swapnil Patil', age: '32', doctorId: 'aarav', date: '2026-12-10', time: '10:00', awaiting: 'confirm_booking' });
    expect(r.text).toContain('👤 Swapnil Patil (32)');
    expect(r.text).toContain('📅 Thu, 10 Dec · 10:00 AM');
  });

  it.each([
    ['1', 'opd'],
    ['2', 'dental'],
    ['1st', 'opd'],
    ['pehla wala', 'opd'],
    ['दुसरा', 'dental'],
    ['the second one', 'dental'],
  ])('number / ordinal pick "%s" → %s', async (pick, dept) => {
    const { last } = await chat('book appointment', ['Swapnil 32', pick]);
    expect(reply(last).state.departmentId).toBe(dept);
  });

  it.each([
    ['udya', '2026-12-07'],
    ['उद्या', '2026-12-07'],
    ['parva', '2026-12-08'],
    ['Thursday', '2026-12-10'],
    ['guruvaar', '2026-12-10'],
  ])('natural date "%s" → %s', async (said, date) => {
    const { last } = await chat('book appointment', ['Swapnil 32', '2', said]);
    expect(reply(last).state).toMatchObject({ date, awaiting: 'time' });
  });

  it.each([
    ['10 AM', '10:00'],
    ['10 vajta', '10:00'],
    ['sakali 10', '10:00'],
    ['4 pm', '16:00'],
    ['3', '10:00'],
  ])('natural time "%s" → read-back at %s', async (said, time) => {
    const { last } = await chat('book appointment', ['Swapnil 32', '2', 'udya', said]);
    expect(reply(last).state).toMatchObject({ time, awaiting: 'confirm_booking' });
  });

  it.each(['yes', 'ho', 'होय', 'haan ji', 'ok book it', 'chalel'])('"%s" at the read-back books', async (yes) => {
    const { last } = await chat('book appointment', ['Swapnil 32', '2', 'udya', '10 am', yes]);
    expect(last.kind).toBe('book');
    if (last.kind === 'book') expect(last.state).toMatchObject({ name: 'Swapnil', doctorId: 'aarav', date: '2026-12-07', time: '10:00' });
  });

  it('"no" at the read-back books nothing and asks what to change', async () => {
    const { last } = await chat('book appointment', ['Swapnil 32', '2', 'udya', '10 am', 'no']);
    expect(reply(last).text).toContain('What would you like to change');
    expect(reply(last).state.awaiting).toBe('confirm_booking');
  });

  it('duplicate prevention: "yes" anywhere but the read-back never books', async () => {
    const { last } = await chat('book appointment', ['Swapnil 32', '2', 'yes']);
    expect(last.kind).not.toBe('book');
  });

  it('slot taken at the last moment → fresh slots with the reason, no booking', async () => {
    const { last } = await chat('book appointment', ['Swapnil 32', '2', 'udya', '10 am']);
    const retry = reply(await retryTime(reply(last).state, flow(), 'That time was just booked by someone else.'));
    expect(retry.text).toContain('That time was just booked');
    expect(retry.state.awaiting).toBe('time');
  });

  it('a misspelt doctor ("dr arav") is still Dr. Aarav', async () => {
    const r = reply(await startWizard(flow(), 'appointment with dr arav udya'));
    expect(r.state).toMatchObject({ doctorId: 'aarav', date: '2026-12-07' });
  });
});

// ── C. availability: clinic hours vs doctor availability ─────────────

describe('C. availability — backend lookups', () => {
  it('clinic status today comes from the configured schedule, with where "now" falls', async () => {
    const r = await runLookup(tools(), { tool: 'getClinicStatus', date: TODAY });
    expect(r.facts).toContain('Clinic hours (configured schedule)');
    expect(r.facts).toContain('Sunday 6 Dec: OPEN 10 AM – 1 PM');
    expect(r.facts).toContain('it has not opened yet');
  });

  it('a holiday is closed', async () => {
    expect((await runLookup(tools(), { tool: 'getClinicStatus', date: '2026-12-25' })).facts).toContain('CLOSED all day (Christmas)');
  });

  it('doctor off on Sunday: NOT available with the reason and the next free days', async () => {
    const r = await runLookup(tools(), { tool: 'getDoctorAvailability', doctor: 'Dr. Aarav', date: TODAY });
    expect(r.facts).toContain('Live availability (booking system)');
    expect(r.facts).toContain('Dr. Aarav Mehta on Sun 6 Dec (today): NOT available — This doctor does not consult on this day.');
    expect(r.facts).toContain('Next free days: Mon 7 Dec (tomorrow) from 9 AM');
  });

  it('doctor available on Thursday, with the real free times', async () => {
    const r = await runLookup(tools(), { tool: 'getAvailableSlots', doctor: 'aarav', date: '2026-12-10' });
    expect(r.facts).toContain('Dr. Aarav Mehta on Thu 10 Dec: AVAILABLE');
    expect(r.facts).toContain('10 AM');
  });

  it.each([
    ['aarav', '2026-12-09', 'No slots remain on this day.'],
    ['riya', '2026-12-08', 'This doctor is unavailable on this date.'],
    ['riya', '2026-12-25', 'The clinic is closed on this date.'],
  ])('%s on %s → not available: %s', async (doctor, date, reason) => {
    expect((await runLookup(tools(), { tool: 'getDoctorAvailability', doctor, date })).facts).toContain(reason);
  });

  it('no doctor named → every doctor that day', async () => {
    const r = await runLookup(tools(), { tool: 'getDoctorAvailability', date: '2026-12-07' });
    expect(r.facts).toContain('Dr. Riya Shah on Mon 7 Dec (tomorrow): AVAILABLE');
    expect(r.facts).toContain('Dr. Aarav Mehta on Mon 7 Dec (tomorrow): AVAILABLE');
  });

  it('booking system down → "could not be verified", never a guess', async () => {
    const down = tools({
      availability: async () => {
        throw new Error('timeout');
      },
    });
    const r = await runLookup(down, { tool: 'getDoctorAvailability', doctor: 'aarav', date: '2026-12-10' });
    expect(r.ok).toBe(false);
    expect(r.facts).toContain('could not be verified');
    expect(r.facts).not.toMatch(/AVAILABLE|NOT available/);
  });

  it('a doctor not at this clinic is never invented', async () => {
    const r = await runLookup(tools(), { tool: 'getDoctorAvailability', doctor: 'Dr. Kulkarni', date: TODAY });
    expect(r.facts).toContain('No doctor called "Dr. Kulkarni" was found at Sunrise Clinic');
    expect(r.facts).toContain('Dr. Riya Shah, Dr. Aarav Mehta');
  });

  it.each([
    ['2026-12-01', 'is in the past'],
    ['2027-06-01', 'more than 90 days ahead'],
    ['2026-13-40', 'not a valid date'],
  ])('date %s is rejected (%s)', async (date, problem) => {
    expect((await runLookup(tools(), { tool: 'getDoctorAvailability', doctor: 'aarav', date })).facts).toContain(problem);
  });

  it('usual schedule is labelled general information, not availability', async () => {
    const r = await runLookup(tools(), { tool: 'getDoctorSchedule', doctor: 'Aarav' });
    expect(r.facts).toContain('usually consults on: Monday, Tuesday');
    expect(r.facts).toContain('general schedule');
  });

  it.each<[Parameters<typeof runLookup>[1], string]>([
    [{ tool: 'getConsultationFees', doctor: 'Aarav' }, 'Dr. Aarav Mehta consultation fee: ₹500'],
    [{ tool: 'getConsultationFees' }, 'Dr. Riya Shah ₹400; Dr. Aarav Mehta ₹500'],
    [{ tool: 'getClinicAddress' }, '12 MG Road, Pune. Google Maps: https://maps.example/sunrise'],
    [{ tool: 'getClinicServices' }, 'Root canal (from ₹3500), 60 min'],
    [{ tool: 'getClinicInformation' }, 'Free parking behind the building'],
    [{ tool: 'getClinicTimings' }, 'Sunday: 10 AM – 1 PM'],
    [{ tool: 'getClinicTimings' }, 'Fri 25 Dec closed (Christmas)'],
    [{ tool: 'getDoctorInformation', doctor: 'riya' }, 'Dr. Riya Shah: General Physician, MBBS, 10 years experience; department OPD'],
    [{ tool: 'getDepartments' }, 'Departments: OPD, Dental'],
    [{ tool: 'getAvailableDates', doctor: 'Aarav' }, 'next free days: Mon 7 Dec (tomorrow)'],
    [{ tool: 'checkAppointmentStatus' }, 'APT-261207-AB12C: Dr. Aarav Mehta on Mon 7 Dec (tomorrow) at 10 AM'],
  ])('%o → %s', async (lookup, fact) => {
    expect((await runLookup(tools(), lookup)).facts).toContain(fact);
  });

  it('the booking flow says it could not verify — never "unavailable" — when the engine fails', async () => {
    const down = flow({
      availability: async () => {
        throw new Error('db down');
      },
    });
    const { last } = await chat('book appointment', ['Swapnil 32', '2', 'udya'], down);
    expect(reply(last).text).toContain("couldn't verify the doctor's availability");
  });

  it.each([
    ['Dr. Aarav', 'aarav'],
    ['arav', 'aarav'],
    ['Riya', 'riya'],
    ['dr riya shah', 'riya'],
  ])('doctor "%s" resolves to %s at this clinic', (name, id) => {
    expect(resolveDoctor(name, tools().doctors)?.id).toBe(id);
  });
});

// ── D. interruptions ─────────────────────────────────────────────────

describe('D. interruptions keep the booking', () => {
  it('fee question at the date step pauses the booking; "ok" comes back to the date', async () => {
    const d = flow();
    const { last } = await chat('book appointment', ['Swapnil 32', '2', 'What are your consultation charges?'], d);
    expect(last.kind).toBe('release');
    if (last.kind !== 'release' || !last.state) throw new Error('state kept');
    expect(last.state).toMatchObject({ paused: true, awaiting: 'date', doctorId: 'aarav', name: 'Swapnil' });
    const back = reply(await advance(last.state, 'ok', d));
    expect(back.state.awaiting).toBe('date');
  });

  it('"Monday nahi aa sakta, aur clinic ka address bhi batao" → Monday excluded, address looked up, date still pending', async () => {
    const msg = 'Monday nahi aa sakta, aur clinic ka address bhi batao';
    const { last } = await chat('book appointment', ['Swapnil 32', '2', msg]);
    const r = reply(last);
    expect(r.state.excludedDates).toEqual(['2026-12-07']);
    expect(r.state.awaiting).toBe('date');
    expect(r.aside).toBe(msg);
    expect(planLookups({ ...read(msg), intents: intentsOf(msg) }, { today: TODAY }).map((l) => l.tool)).toContain('getClinicAddress');
  });

  it('a medical question mid-booking goes to the safe AI answer and keeps the booking', async () => {
    const { last } = await chat('book appointment', ['Swapnil 32', '2', 'mujhe bukhar hai, kya dawa lu?']);
    expect(last.kind).toBe('release');
    if (last.kind === 'release') expect(last.state?.doctorId).toBe('aarav');
  });

  it('doctor availability asked mid-booking is answered by the booking itself', async () => {
    const { last } = await chat('book appointment', ['Swapnil 32', '2', 'aaj ahet ka?']);
    const r = reply(last);
    expect(r.aside).toBeUndefined();
    expect(r.text).toContain("Dr. Aarav Mehta doesn't consult today (Sun, 6 Dec)");
  });

  it('a question at the time step keeps the time step', async () => {
    const { last } = await chat('book appointment', ['Swapnil 32', '2', 'udya', 'where is your clinic?']);
    if (last.kind !== 'release') throw new Error(last.kind);
    expect(last.state).toMatchObject({ awaiting: 'time', date: '2026-12-07' });
  });

  it('after the pause, "haan" resumes at the pending step without asking anything again', async () => {
    const d = flow();
    const paused = await chat('book appointment', ['Swapnil 32', '2', 'udya', 'parking hai kya?'], d);
    if (paused.last.kind !== 'release' || !paused.last.state) throw new Error('paused');
    const back = reply(await advance(paused.last.state, 'haan', d));
    expect(back.state).toMatchObject({ awaiting: 'time', name: 'Swapnil', age: '32' });
    expect(back.text).not.toContain('*name*');
  });
});

// ── E. language understanding ────────────────────────────────────────

describe('E. language understanding', () => {
  it.each([
    'I want to book an appointment',
    'Mujhe kal appointment chahiye',
    'Mala udya appointment pahije',
    'मला उद्या अपॉइंटमेंट पाहिजे',
    'मुझे कल अपॉइंटमेंट चाहिए',
    'appointment book karaychi aahe',
    'doctor ko dikhana hai',
  ])('booking request: "%s"', (text) => {
    expect(isBookingRequest(text) || intentsOf(text).includes('BOOK_APPOINTMENT')).toBe(true);
  });

  it.each<[string, Intent]>([
    ['Dr. Aarav available aahet ka?', 'ASK_DOCTOR_AVAILABILITY'],
    ['Doctor kal milenge kya?', 'ASK_DOCTOR_AVAILABILITY'],
    ['आज क्लिनिक चालू आहे का?', 'ASK_CLINIC_STATUS'],
    ['clinic aaj khula hai?', 'ASK_CLINIC_STATUS'],
    ['फी किती आहे?', 'ASK_CONSULTATION_FEE'],
    ['पत्ता काय आहे?', 'ASK_CLINIC_LOCATION'],
  ])('"%s" → %s', (text, intent) => {
    expect(intentsOf(text)).toContain(intent);
  });

  it('"Thursday ko appointment milega kya?" → booking for Thursday', () => {
    const ex = read('Thursday ko appointment milega kya?');
    expect(ex.date).toBe('2026-12-10');
    expect(intentsOf('Thursday ko appointment milega kya?')).toContain('BOOK_APPOINTMENT');
  });
});

// ── F. dates and times ───────────────────────────────────────────────

describe('F. dates and times (clinic time zone, never hard-coded)', () => {
  it.each([
    ['aaj', TODAY],
    ['today', TODAY],
    ['आज', TODAY],
    ['udya', '2026-12-07'],
    ['उद्या', '2026-12-07'],
    ['kal', '2026-12-07'],
    ['tomorrow', '2026-12-07'],
    ['parva', '2026-12-08'],
    ['परवा', '2026-12-08'],
    ['parso', '2026-12-08'],
    ['day after tomorrow', '2026-12-08'],
    ['this friday', '2026-12-11'],
    ['agle monday', '2026-12-07'],
    ['somvari', '2026-12-07'],
    ['Mangalvari', '2026-12-08'],
    ['guruvaar', '2026-12-10'],
    ['Shukravari', '2026-12-11'],
    ['मंगळवारी', '2026-12-08'],
    ['बुधवारी', '2026-12-09'],
    ['गुरुवारी', '2026-12-10'],
    ['शुक्रवारी', '2026-12-11'],
    ['शनिवारी', '2026-12-12'],
    ['रविवारी', '2026-12-13'],
    ['udyachi', '2026-12-07'],
  ])('"%s" → %s', (said, date) => {
    expect(parseDate(said, TODAY)).toBe(date);
  });

  it.each<[string, Partial<Extracted>]>([
    ['Mala udya appointment pahije', { date: '2026-12-07' }],
    ['उद्याची अपॉइंटमेंट पाहिजे', { date: '2026-12-07' }],
    ['Monday ke baad', { notBefore: '2026-12-08', notBeforeWanted: true }],
    ['somvar nantar chalel', { notBefore: '2026-12-08', notBeforeWanted: true }],
    ['सोमवारनंतर', { notBefore: '2026-12-08' }],
    ['after Wednesday', { notBefore: '2026-12-10' }],
    ['Wednesday tak available nahi hu', { unavailable: ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09'], notBefore: '2026-12-10' }],
    ['budhvar paryant available nahi', { unavailable: ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09'], notBefore: '2026-12-10' }],
    ['not available until Thursday', { unavailable: ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09'], notBefore: '2026-12-10' }],
    ['Somvar te Budhvar nahi', { unavailable: ['2026-12-07', '2026-12-08', '2026-12-09'], notBefore: '2026-12-10' }],
    ['Monday se Wednesday tak me available nahi hu', { unavailable: ['2026-12-07', '2026-12-08', '2026-12-09'] }],
    ['Aaj nahi, udya pahije', { unavailable: [TODAY], date: '2026-12-07' }],
    ['aaj nahi udya pahije', { unavailable: [TODAY], date: '2026-12-07' }],
    ['any day except Sunday', { exceptWeekdays: [0] }],
    ['Sunday sodun kadhi pan', { exceptWeekdays: [0] }],
    ['Actually Friday chalega', { date: '2026-12-11' }],
    ['Thursday 10 vajta milel ka?', { date: '2026-12-10', time: '10:00' }],
  ])('"%s"', (said, expected) => {
    expect(read(said)).toMatchObject(expected);
  });

  it.each([
    ['10 AM', '10:00'],
    ['10 vajta', '10:00'],
    ['sakali 10 vajta', '10:00'],
    ['shaam 5 baje', '17:00'],
    ['दुपारी 3 वाजता', '15:00'],
    ['5:30 pm', '17:30'],
    ['17:30', '17:30'],
  ])('time "%s" → %s', (said, time) => {
    expect(parseTime(said)).toBe(time);
  });
});

// ── G. preference changes ────────────────────────────────────────────

describe('G. preference changes keep everything else', () => {
  it('department change keeps name and age', async () => {
    const { last } = await chat('book appointment', ['Swapnil 32', '1', 'actually Dental instead']);
    expect(reply(last).state).toMatchObject({ name: 'Swapnil', age: '32', departmentId: 'dental', doctorId: 'aarav' });
    expect(reply(last).text).toContain("I'll change it to *Dental*");
  });

  it('doctor change', async () => {
    const { last } = await chat('book appointment', ['Swapnil 32', '2', 'udya', 'Dr. Riya instead']);
    expect(reply(last).state).toMatchObject({ doctorId: 'riya', name: 'Swapnil' });
  });

  it('date change at the time step ("Actually Friday chalega")', async () => {
    const { last } = await chat('book appointment', ['Swapnil 32', '2', 'udya', 'Actually Friday chalega']);
    expect(reply(last).state).toMatchObject({ date: '2026-12-11', awaiting: 'time', name: 'Swapnil' });
  });

  it('time change at the read-back gives a new read-back', async () => {
    const { last } = await chat('book appointment', ['Swapnil 32', '2', 'udya', '10 am', 'make it 11 am']);
    expect(reply(last).state).toMatchObject({ time: '11:00', awaiting: 'confirm_booking' });
  });

  it('excluded dates are never offered again', async () => {
    const { last } = await chat('book appointment', ['Swapnil 32', '2', 'Monday se Wednesday tak me available nahi hu']);
    const r = reply(last);
    expect(r.state.options).toEqual(['2026-12-10', '2026-12-11', '2026-12-12']);
    // Only the days after the busy stretch are offered as choices.
    expect(r.text).toContain('Wed, 9 Dec ke baad');
    expect(r.text).toContain('*Thu, 10 Dec*, *Fri, 11 Dec* ya *Sat, 12 Dec*');
    expect(r.text).not.toMatch(/\*Mon, 7 Dec\*|\*Tue, 8 Dec\*|\*Wed, 9 Dec\*/);
  });

  it('"any day except Saturday" removes Saturdays from the offers', async () => {
    const { last } = await chat('book appointment', ['Swapnil 32', '2', 'any day except Monday']);
    expect(reply(last).state.excludedWeekdays).toEqual([1]);
    expect(reply(last).state.options).not.toContain('2026-12-07');
  });
});

// ── H. context and consistency ───────────────────────────────────────

describe('H. context and consistency', () => {
  const BIG =
    'Aaj clinic open aahe ka? Ani Dr. Aarav available aahet ka? Mala appointment book karaychi aahe pan Monday te Wednesday mi busy aahe. Thursday 10 vajta milel ka?';

  it('the big message: every intent is found', () => {
    expect(intentsOf(BIG)).toEqual(expect.arrayContaining(['ASK_CLINIC_STATUS', 'ASK_DOCTOR_AVAILABILITY', 'BOOK_APPOINTMENT', 'DATE_UNAVAILABLE', 'SELECT_DATE', 'SELECT_TIME']));
  });

  it('the big message: each question is checked against its own day', () => {
    expect(rulesLookups(BIG, read(BIG), TODAY)).toEqual([
      { tool: 'getClinicStatus', date: TODAY },
      { tool: 'getDoctorAvailability', doctor: 'Aarav Mehta', date: TODAY },
      { tool: 'getAvailableSlots', doctor: 'Aarav Mehta', date: '2026-12-10' },
    ]);
  });

  it('the big message: verified answers never contradict each other', async () => {
    const results = await runLookups(tools(), rulesLookups(BIG, read(BIG), TODAY));
    expect(results[0].facts).toContain('OPEN 10 AM – 1 PM'); // the clinic is open today…
    expect(results[1].facts).toContain('NOT available — This doctor does not consult on this day.'); // …Dr. Aarav is not in today…
    expect(results[2].facts).toContain('Thu 10 Dec: AVAILABLE — free times 9 AM, 9:30 AM, 10 AM'); // …and Thursday 10 AM is free.
  });

  it('the big message: booking keeps everything, asks only for the name and age, then books after "yes"', async () => {
    const d = flow();
    const first = reply(await startWizard(d, BIG));
    // "10 vajta" without am/pm is kept as "10:00?" until matched against the free slots.
    expect(first.state).toMatchObject({ doctorId: 'aarav', date: '2026-12-10', wantedTime: '10:00?', excludedDates: ['2026-12-07', '2026-12-08', '2026-12-09'] });
    expect(first.text).toContain("*name* and *age*");
    const readBack = reply(await advance(first.state, 'Swapnil Patil 32', d));
    expect(readBack.state).toMatchObject({ awaiting: 'confirm_booking', date: '2026-12-10', time: '10:00' });
    expect(readBack.text).not.toContain('Which *date*'); // nothing asked twice
    const booked = await advance(readBack.state, 'ho', d);
    expect(booked.kind).toBe('book');
    if (booked.kind === 'book') expect(booked.state).toMatchObject({ name: 'Swapnil Patil', age: '32', doctorId: 'aarav', date: '2026-12-10', time: '10:00' });
  });

  it('the big message read by the AI (Stage 1): same booking state and lookups', async () => {
    const understood = parseUnderstanding({
      intents: ['ASK_CLINIC_STATUS', 'ASK_DOCTOR_AVAILABILITY', 'BOOK_APPOINTMENT', 'DATE_UNAVAILABLE', 'SELECT_DATE', 'SELECT_TIME'],
      lookups: [
        { tool: 'getClinicStatus', date: TODAY },
        { tool: 'getDoctorAvailability', doctor: 'Dr. Aarav Mehta', date: TODAY },
        { tool: 'getAvailableSlots', doctor: 'Dr. Aarav Mehta', date: '2026-12-10' },
      ],
      doctor: 'Dr. Aarav Mehta',
      date: '2026-12-10',
      unavailable_dates: ['2026-12-07', '2026-12-08', '2026-12-09'],
      not_before: '2026-12-10',
      time: '10:00',
      is_question: true,
    })!;
    const d = flow({ extract: async () => understood, understandsEveryMessage: true });
    const r = reply(await startWizard(d, BIG));
    expect(r.state).toMatchObject({ doctorId: 'aarav', date: '2026-12-10', excludedDates: ['2026-12-07', '2026-12-08', '2026-12-09'] });
    expect(planLookups(understood, { today: TODAY }).map((l) => l.tool)).toEqual(['getClinicStatus', 'getDoctorAvailability', 'getAvailableSlots']);
  });

  it('Stage 1 output is validated: unknown intents, tools, bad dates and times are dropped', () => {
    const u = parseUnderstanding({
      intents: ['ask_clinic_status', 'MAKE_COFFEE', 'BOOK_APPOINTMENT'],
      lookups: [{ tool: 'dropTable' }, { tool: 'getClinicStatus', date: 'tomorrow' }, ...Array.from({ length: 9 }, () => ({ tool: 'getDoctors' }))],
      date: '07/12/2026',
      time: '10am',
      except_weekdays: [0, 9, 'x'],
      option: 99,
    })!;
    expect(u.intents).toEqual(['ASK_CLINIC_STATUS', 'BOOK_APPOINTMENT']);
    expect(u.lookups?.[0]).toEqual({ tool: 'getClinicStatus' });
    expect(u.lookups).toHaveLength(6);
    expect(u.date).toBeUndefined();
    expect(u.time).toBeUndefined();
    expect(u.exceptWeekdays).toEqual([0]);
    expect(u.option).toBeUndefined();
    expect(parseUnderstanding(null)).toBeNull();
  });

  it('the Stage 1 prompt carries the calendar, the list shown and the key reading rules', () => {
    const p = buildUnderstandingPrompt('1st', { today: TODAY, departments: ['OPD', 'Dental'], doctors: ['Dr. Riya Shah', 'Dr. Aarav Mehta'], awaiting: 'department', offered: ['OPD', 'Dental'] });
    expect(p).toContain('Sunday 2026-12-06 (today)');
    expect(p).toContain('1. OPD\n2. Dental');
    expect(p).toContain('unavailable_dates');
    expect(p).toContain('Clinic hours and a doctor');
    expect(p).toContain('ASK_CLINIC_STATUS + ASK_DOCTOR_AVAILABILITY');
  });

  it('Stage 3: the answer prompt holds the verified facts, the booking message and the hours ≠ availability rule', async () => {
    const results = await runLookups(tools(), [{ tool: 'getClinicStatus', date: TODAY }, { tool: 'getDoctorAvailability', doctor: 'aarav', date: TODAY }]);
    const p = buildAnswerPrompt({ clinicName: 'Sunrise Clinic', results, followingReply: 'Patient ka naam aur umar?', languageRule: 'Reply in Marathi.' });
    expect(p).toContain('OPEN 10 AM – 1 PM');
    expect(p).toContain('NOT available');
    expect(p).toContain('The clinic being open never means a doctor is in');
    expect(p).toContain('Patient ka naam aur umar?');
  });

  it('Stage 3: nothing to add → no answer part; AI down → a plain answer from the verified facts only', async () => {
    const results = await runLookups(tools(), [{ tool: 'getClinicStatus', date: TODAY }]);
    expect(await composeAnswer({ message: 'x', clinicName: 'Sunrise Clinic', results, languageRule: '', llm: llmReturning('NONE') })).toBe('');
    const plain = await composeAnswer({ message: 'x', clinicName: 'Sunrise Clinic', results, languageRule: '', llm: llmReturning('', false) });
    expect(plain).toBe(plainAnswer(results));
    expect(plain).toContain('Clinic: Sunday 6 Dec: OPEN 10 AM – 1 PM');
  });

  it('short answers are read against the question just asked', async () => {
    const { last } = await chat('book appointment', ['Swapnil 32', '2', 'udya', '3']);
    expect(reply(last).state.time).toBe('10:00');
  });

  it('restart: "cancel" ends the booking, a new request starts clean', async () => {
    const { last } = await chat('book appointment', ['Swapnil 32', 'cancel']);
    expect(last.kind).toBe('exit');
    const fresh = reply(await startWizard(flow(), 'book appointment'));
    expect(fresh.state.name).toBeUndefined();
  });

  it('long history: older messages are condensed, recent ones kept as turns', () => {
    const at = (i: number) => new Date(Date.UTC(2026, 11, 6, 3, 0) + i * 60_000);
    const msgs = Array.from({ length: 40 }, (_, i) => ({ senderType: i % 2 ? 'bot' : 'customer', contentText: `message ${i}`, createdAt: at(i) }));
    const m = buildMemory(msgs, 'latest');
    expect(m.history.length).toBeLessThanOrEqual(24);
    expect(m.earlierSummary).toContain('Customer: message 14');
    expect(m.earlierSummary.split('\n')).toHaveLength(12);
  });

  it('a stale or ambiguous message never books: a wanted time only reaches the read-back', async () => {
    const state: WizardState = { flow: 'wizard', updatedAt: Date.now(), invalid: 0, lang: 'en', name: 'Swapnil', age: '32', doctorId: 'aarav', doctorName: 'Aarav Mehta', date: '2026-12-07', awaiting: 'time', options: SLOTS };
    const r = await advance(state, '10 am', flow());
    expect(r.kind).toBe('reply');
  });
});
