/**
 * Stage 2 — backend lookups that answer a patient's questions.
 *
 * Every fact the assistant states comes from here: the clinic's own
 * configuration (hours, address, services, fees, FAQs, doctors) and the live
 * booking engine (which days and times a doctor is actually free). Each
 * lookup validates its arguments — the doctor must belong to THIS clinic,
 * the date must be real and in range — and reports failures as "could not
 * be verified", never as a guess. Clinic hours and doctor availability are
 * separate lookups with separate wording, so one is never passed off as the
 * other.
 *
 * Read-only by design: booking, moving and cancelling go through the booking
 * flow, which re-checks the slot with the booking engine before writing.
 * The data port (`ClinicToolsData`) is built per clinic by the caller, so a
 * lookup can only ever see the clinic whose conversation it is answering.
 */

import { clinicDayStatus, time12, type TimingRow } from '@/lib/healthcare/today-status';

import type { Extracted, FlowDay, UpcomingAppointment } from '../whatsapp-booking-flow';
import type { Intent, Lookup, LookupName } from './intents';

export interface ToolDoctor {
  id: string;
  name: string;
  specialization: string | null;
  qualification: string | null;
  experience: string | null;
  fee: number;
  departmentIds: string[];
  /** Configured usual working days — general information, NOT availability. */
  usualDays: string[];
  usualHours?: string | null;
}

/** Everything the lookups may read, for ONE clinic. */
export interface ClinicToolsData {
  /** YYYY-MM-DD in the clinic's time zone. */
  today: string;
  /** HH:MM in the clinic's time zone. */
  now: string;
  clinic: {
    name: string;
    address: string | null;
    phone: string | null;
    whatsapp?: string | null;
    email?: string | null;
    website?: string | null;
    mapLink?: string | null;
    knowledge?: string | null;
    /** Clinic date exceptions (holidays, special timings). */
    exceptions?: unknown;
  };
  timings: TimingRow[];
  services: Array<{ name: string; description?: string | null; price?: number | null; durationMinutes?: number | null }>;
  faqs: Array<{ question: string; answer: string }>;
  departments: Array<{ id: string; name: string; description?: string | null }>;
  doctors: ToolDoctor[];
  /** The live booking engine (leave, closures, weekly slots and existing bookings). */
  availability(doctorId: string, from: string, days: number): Promise<FlowDay[]>;
  /** This patient's own upcoming appointments (never anyone else's). */
  myAppointments?(): Promise<UpcomingAppointment[]>;
}

export interface ToolResult {
  tool: LookupName;
  args: Lookup;
  /** False when the lookup itself failed: the facts then say it could not be verified. */
  ok: boolean;
  /** Verified facts for the reply writer (English, one fact per line). */
  facts: string;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MAX_LOOKAHEAD_DAYS = 90;

export const drName = (n: string) => (/^dr\.?\s/i.test(n.trim()) ? n.trim() : `Dr. ${n.trim()}`);
function addDays(d: string, n: number): string {
  const dt = new Date(`${d}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}
/** "Sun 6 Dec (today)". */
export function dayText(date: string, today: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const tag = date === today ? ' (today)' : date === addDays(today, 1) ? ' (tomorrow)' : '';
  return `${WEEKDAYS[d.getUTCDay()].slice(0, 3)} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${tag}`;
}

const norm = (s: string) => s.toLowerCase().replace(/^dr\.?\s*/, '').replace(/\(.*\)/, '').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();

/**
 * The clinic's doctor a name refers to: exact, then whole words, then a
 * close spelling ("arav" → "Aarav"). Null when none or more than one fit.
 */
export function resolveDoctor(name: string | undefined, doctors: ToolDoctor[]): ToolDoctor | null {
  const q = norm(name ?? '');
  if (q.length < 2) return null;
  const exact = doctors.filter((d) => norm(d.name) === q);
  if (exact.length === 1) return exact[0];
  const words = q.split(' ').filter((w) => w.length >= 3);
  const close = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b.slice(0, 4)) || b.startsWith(a.slice(0, 4)))) || a.replace(/(.)\1/g, '$1') === b.replace(/(.)\1/g, '$1');
  const scored = doctors
    .map((d) => ({ d, hits: words.filter((w) => norm(d.name).split(' ').some((dw) => close(w, dw))).length }))
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits);
  if (scored.length === 1 || (scored.length > 1 && scored[0].hits > scored[1].hits)) return scored[0].d;
  return null;
}

function checkDate(date: string | undefined, today: string): { date?: string; problem?: string } {
  const d = date ?? today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) return { problem: `"${date}" is not a valid date.` };
  if (d < today) return { problem: `${dayText(d, today)} is in the past.` };
  if (d > addDays(today, MAX_LOOKAHEAD_DAYS)) return { problem: `${dayText(d, today)} is more than ${MAX_LOOKAHEAD_DAYS} days ahead; bookings open closer to the date.` };
  return { date: d };
}

const slotList = (slots: string[], max = 16) => `${slots.slice(0, max).map(time12).join(', ')}${slots.length > max ? ` (+${slots.length - max} more)` : ''}`;
const doctorNames = (d: ClinicToolsData) => d.doctors.map((x) => drName(x.name)).join(', ') || 'none';

async function doctorDay(d: ClinicToolsData, doc: ToolDoctor, date: string, withNext: boolean): Promise<string> {
  const [day] = await d.availability(doc.id, date, 1);
  const label = `${drName(doc.name)} on ${dayText(date, d.today)}`;
  if (day?.slots.length) return `${label}: AVAILABLE — free times ${slotList(day.slots)}.`;
  let line = `${label}: NOT available — ${day?.closedReason ?? 'no free slots'}.`;
  if (withNext) {
    const next = (await d.availability(doc.id, addDays(date, 1), 21)).filter((x) => x.slots.length).slice(0, 3);
    line += next.length ? ` Next free days: ${next.map((x) => `${dayText(x.date, d.today)} from ${time12(x.slots[0])}`).join(', ')}.` : ' No free days in the next 3 weeks.';
  }
  return line;
}

/** Runs one lookup. Never throws: a failure is reported as "could not be verified". */
export async function runLookup(d: ClinicToolsData, l: Lookup): Promise<ToolResult> {
  const done = (facts: string, ok = true): ToolResult => ({ tool: l.tool, args: l, ok, facts });
  const needDoctor = (): ToolDoctor | ToolResult => {
    const doc = resolveDoctor(l.doctor, d.doctors);
    if (doc) return doc;
    return done(l.doctor ? `No doctor called "${l.doctor}" was found at ${d.clinic.name}. Doctors here: ${doctorNames(d)}.` : `Which doctor? Doctors here: ${doctorNames(d)}.`);
  };
  try {
    switch (l.tool) {
      case 'getClinicStatus': {
        const { date, problem } = checkDate(l.date, d.today);
        if (!date) return done(problem!);
        // From the configured schedule — not a live check of doctors.
        return done(`Clinic hours (configured schedule): ${clinicDayStatus({ date, now: date === d.today ? d.now : undefined, timings: d.timings, exceptions: d.clinic.exceptions })}`);
      }
      case 'getClinicTimings': {
        const week = d.timings.length
          ? d.timings.map((t) => `${t.dayName}: ${t.isClosed ? 'closed' : `${t.openingTime ? time12(t.openingTime.slice(0, 5)) : '?'} – ${t.closingTime ? time12(t.closingTime.slice(0, 5)) : '?'}${t.lunchBreakStart && t.lunchBreakEnd ? ` (break ${time12(t.lunchBreakStart.slice(0, 5))} – ${time12(t.lunchBreakEnd.slice(0, 5))})` : ''}`}`).join('; ')
          : 'not configured';
        const closures = (Array.isArray(d.clinic.exceptions) ? (d.clinic.exceptions as Array<{ date?: string; is_closed?: boolean; reason?: string }>) : [])
          .filter((e) => e?.date && e.date >= d.today && e.date <= addDays(d.today, 30))
          .map((e) => `${dayText(e.date!, d.today)}${e.is_closed ? ' closed' : ' special timings'}${e.reason ? ` (${e.reason})` : ''}`);
        return done(`Clinic weekly hours (configured schedule): ${week}.${closures.length ? ` Upcoming: ${closures.join('; ')}.` : ''}`);
      }
      case 'getClinicAddress': {
        const c = d.clinic;
        return done(`${c.name} address: ${c.address || 'not configured'}.${c.mapLink ? ` Google Maps: ${c.mapLink}.` : ''}${c.phone ? ` Phone: ${c.phone}.` : ''}`);
      }
      case 'getClinicServices':
        return done(
          d.services.length
            ? `Services: ${d.services.map((s) => `${s.name}${s.price ? ` (from ₹${s.price})` : ''}${s.durationMinutes ? `, ${s.durationMinutes} min` : ''}`).join('; ')}.`
            : 'No services are listed in the clinic settings.',
        );
      case 'getConsultationFees': {
        if (l.doctor) {
          const doc = needDoctor();
          if (!('id' in doc)) return doc;
          return done(`${drName(doc.name)} consultation fee: ${doc.fee > 0 ? `₹${doc.fee}` : 'not set in the clinic settings'}.`);
        }
        return done(`Consultation fees: ${d.doctors.map((x) => `${drName(x.name)} ${x.fee > 0 ? `₹${x.fee}` : 'not set'}`).join('; ') || 'no doctors listed'}.`);
      }
      case 'getDepartments':
        return done(`Departments: ${d.departments.map((x) => x.name).join(', ') || 'none configured'}.`);
      case 'getDoctors':
        return done(`Doctors: ${d.doctors.map((x) => `${drName(x.name)} (${x.specialization || 'General'})`).join('; ') || 'none'}.`);
      case 'getDoctorInformation': {
        const doc = needDoctor();
        if (!('id' in doc)) return doc;
        const depts = d.departments.filter((x) => doc.departmentIds.includes(x.id)).map((x) => x.name);
        return done(
          `${drName(doc.name)}: ${doc.specialization || 'General'}${doc.qualification ? `, ${doc.qualification}` : ''}${doc.experience ? `, ${doc.experience} experience` : ''}${depts.length ? `; department ${depts.join(', ')}` : ''}; fee ${doc.fee > 0 ? `₹${doc.fee}` : 'not set'}.`,
        );
      }
      case 'getDoctorSchedule': {
        const doc = needDoctor();
        if (!('id' in doc)) return doc;
        return done(`${drName(doc.name)} usually consults on: ${doc.usualDays.join(', ') || 'not set'}${doc.usualHours ? `, ${doc.usualHours}` : ''} (general schedule — leave and bookings can change a given day; check availability for a date).`);
      }
      case 'getDoctorAvailability': {
        const { date, problem } = checkDate(l.date, d.today);
        if (!date) return done(problem!);
        if (!l.doctor) {
          // No doctor named: everyone that day, from the live booking engine.
          const lines = await Promise.all(d.doctors.slice(0, 12).map((doc) => doctorDay(d, doc, date, false)));
          return done(`Live availability (booking system):\n${lines.join('\n')}`);
        }
        const doc = needDoctor();
        if (!('id' in doc)) return doc;
        return done(`Live availability (booking system): ${await doctorDay(d, doc, date, true)}`);
      }
      case 'getAvailableSlots': {
        const { date, problem } = checkDate(l.date, d.today);
        if (!date) return done(problem!);
        const doc = needDoctor();
        if (!('id' in doc)) return doc;
        return done(`Live availability (booking system): ${await doctorDay(d, doc, date, true)}`);
      }
      case 'getAvailableDates': {
        const doc = needDoctor();
        if (!('id' in doc)) return doc;
        const from = checkDate(l.date, d.today).date ?? d.today;
        const days = (await d.availability(doc.id, from, 21)).filter((x) => x.slots.length).slice(0, 5);
        return done(
          days.length
            ? `Live availability (booking system): ${drName(doc.name)} next free days: ${days.map((x) => `${dayText(x.date, d.today)} (${x.slots.length} free, from ${time12(x.slots[0])})`).join('; ')}.`
            : `Live availability (booking system): ${drName(doc.name)} has no free days in the next 3 weeks.`,
        );
      }
      case 'checkAppointmentStatus': {
        const mine = (await d.myAppointments?.()) ?? [];
        return done(
          mine.length
            ? `This patient's upcoming appointments: ${mine.map((a) => `${a.ref}: ${a.doctorName ? drName(a.doctorName) : 'doctor'} on ${dayText(a.date, d.today)} at ${time12(a.time)}`).join('; ')}.`
            : 'This patient has no upcoming appointments booked from this number.',
        );
      }
      case 'getClinicInformation': {
        const k = String(d.clinic.knowledge ?? '').trim();
        const faqs = d.faqs.map((f) => `Q: ${f.question} A: ${f.answer}`).join('\n');
        return done([`About ${d.clinic.name}:`, k ? k.slice(0, 2500) : '', faqs ? `FAQs:\n${faqs.slice(0, 2500)}` : '', !k && !faqs ? 'No extra clinic information is configured.' : ''].filter(Boolean).join('\n'));
      }
    }
  } catch {
    return done(`${l.tool} could not be verified right now (the booking system did not answer). Do not state this as a fact; say it could not be checked and offer to try again.`, false);
  }
}

/**
 * The lookups to run for a message: the AI's own requests, plus the ones its
 * intents require (so a question is never left unanswered because a lookup
 * was forgotten). Deduplicated and capped. Pure.
 */
export function planLookups(ex: Pick<Extracted, 'intents' | 'lookups' | 'doctor' | 'date' | 'time' | 'isQuestion'>, ctx: { today: string; bookingDoctor?: string }): Lookup[] {
  const out: Lookup[] = [...(ex.lookups ?? [])];
  const intents = new Set<Intent>(ex.intents ?? []);
  const doctor = ex.doctor ?? ctx.bookingDoctor;
  const hasTool = (...tools: LookupName[]) => out.some((l) => tools.includes(l.tool));
  const add = (l: Lookup) => {
    if (!out.some((x) => x.tool === l.tool && (x.doctor ?? '') === (l.doctor ?? '') && (x.date ?? '') === (l.date ?? ''))) out.push(l);
  };
  if (intents.has('ASK_CLINIC_STATUS') && !hasTool('getClinicStatus')) add({ tool: 'getClinicStatus', date: ex.date ?? ctx.today });
  if (intents.has('ASK_CLINIC_TIMINGS') && !hasTool('getClinicTimings', 'getClinicStatus')) add({ tool: 'getClinicTimings' });
  if (intents.has('ASK_DOCTOR_AVAILABILITY') && !hasTool('getDoctorAvailability', 'getAvailableSlots', 'getAvailableDates')) {
    add({ tool: 'getDoctorAvailability', ...(doctor ? { doctor } : {}), date: ex.date ?? ctx.today });
  }
  if (intents.has('ASK_CONSULTATION_FEE') && !hasTool('getConsultationFees')) add({ tool: 'getConsultationFees', ...(ex.doctor ? { doctor: ex.doctor } : {}) });
  if (intents.has('ASK_CLINIC_LOCATION') && !hasTool('getClinicAddress')) add({ tool: 'getClinicAddress' });
  if (intents.has('ASK_CLINIC_SERVICES') && !hasTool('getClinicServices')) add({ tool: 'getClinicServices' });
  if (intents.has('ASK_DOCTOR_INFORMATION') && doctor && !hasTool('getDoctorInformation')) add({ tool: 'getDoctorInformation', doctor });
  if (intents.has('CHECK_APPOINTMENT_STATUS') && !hasTool('checkAppointmentStatus')) add({ tool: 'checkAppointmentStatus' });
  if (intents.has('GENERAL_QUESTION') && !out.length) add({ tool: 'getClinicInformation' });
  // "Thursday 10 vajta milel ka?" — the asked day is checked even if the booking still needs a name.
  if (ex.isQuestion && doctor && ex.date && (intents.has('BOOK_APPOINTMENT') || intents.has('SELECT_TIME') || intents.has('SELECT_DATE')) && !out.some((l) => l.date === ex.date)) {
    add({ tool: 'getAvailableSlots', doctor, date: ex.date });
  }
  return out.slice(0, 6);
}

/** Runs the planned lookups in parallel; failures come back as "could not be verified". */
export async function runLookups(d: ClinicToolsData, lookups: Lookup[]): Promise<ToolResult[]> {
  return Promise.all(lookups.map((l) => runLookup(d, l)));
}

/** The results as a prompt block: the only facts the reply may state about these questions. */
export function verifiedBlock(results: ToolResult[]): string {
  if (!results.length) return '';
  return `### VERIFIED BACKEND RESULTS FOR THIS MESSAGE (just looked up — these override anything above)
${results.map((r) => `- [${r.tool}${r.args.doctor ? ` ${r.args.doctor}` : ''}${r.args.date ? ` ${r.args.date}` : ''}] ${r.facts}`).join('\n')}
Rules: "Clinic hours (configured schedule)" lines answer whether the clinic is open — not whether a doctor is. "Live availability (booking system)" lines are the only source for a doctor being available and for free times. A result that "could not be verified" must be reported as such, never guessed.`;
}
