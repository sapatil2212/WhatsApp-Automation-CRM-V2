import { describe, expect, it } from 'vitest';

import {
  advance,
  detectLang,
  extractRules,
  isActiveWizard,
  isBookingRequest,
  isCancelRequest,
  isRescheduleRequest,
  optionNumber,
  parseDate,
  parseTime,
  pickOption,
  startManage,
  startWizard,
  WIZARD_TTL_MS,
  type FlowData,
  type FlowDay,
  type FlowDepartment,
  type FlowDoctor,
  type FlowResult,
  type WizardState,
} from './whatsapp-booking-flow';

const TODAY = '2026-11-19'; // Thursday

const DEPTS: FlowDepartment[] = [
  { id: 'd-dent', name: 'Dentist', doctorCount: 1 },
  { id: 'd-skin', name: 'Dermatology', doctorCount: 2 },
  { id: 'd-empty', name: 'Cardiology', doctorCount: 0 },
];
const DOCS: FlowDoctor[] = [
  { id: 'doc-minal', name: 'Dr. Minal Patil', departmentIds: ['d-skin'], specialization: 'Dermatologist', qualification: 'MD', experience: '8 years', fee: 500 },
  { id: 'doc-swap', name: 'Swapnil Patil', departmentIds: ['d-dent'], specialization: 'Dentist', qualification: 'BDS', experience: null, fee: 400 },
  { id: 'doc-ana', name: 'Ana Rao', departmentIds: ['d-skin'], specialization: 'Dermatologist', qualification: null, experience: null, fee: 0 },
];

function data(over: Partial<FlowData> = {}, slotsByDate: Record<string, string[]> = {}): FlowData {
  const slots = (date: string) => slotsByDate[date] ?? (['2026-11-19', '2026-11-20', '2026-11-23'].includes(date) ? ['10:00', '10:30', '17:00', '17:30'] : []);
  return {
    clinicName: 'BrightSmile Dental Studio',
    contactName: 'Swapnil Anil Patil',
    today: TODAY,
    departments: async () => DEPTS,
    doctors: async () => DOCS,
    availability: async (_doctor: string, from: string, days: number): Promise<FlowDay[]> =>
      Array.from({ length: days }, (_, i) => {
        const d = new Date(`${from}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() + i);
        const date = d.toISOString().slice(0, 10);
        const s = slots(date);
        return { date, slots: s, closedReason: s.length ? null : 'Doctor does not consult on this day.' };
      }),
    ...over,
  };
}
const noDepts = (over: Partial<FlowData> = {}) => data({ departments: async () => [], ...over });

const reply = (r: FlowResult) => {
  if (r.kind !== 'reply') throw new Error(`expected reply, got ${r.kind}`);
  return r;
};

async function chat(first: string, replies: string[], d = data()) {
  const transcript: string[] = [];
  let r = await startWizard(d, first);
  transcript.push(r.kind === 'reply' ? r.text : r.kind);
  for (const msg of replies) {
    r = await advance(reply(r).state, msg, d);
    transcript.push(r.kind === 'reply' || r.kind === 'exit' ? r.text : r.kind);
  }
  return { last: r, transcript };
}

describe('intent', () => {
  it.each(['Appointment booking', 'Want to book appointment', 'I want to book', 'doctor ko dikhana hai', 'appoinment chahiye'])('detects %s', (t) => {
    expect(isBookingRequest(t)).toBe(true);
  });
  it.each(['cancel my appointment', 'reschedule appointment', 'what is the appointment fee', 'hi', 'clinic timings'])('ignores %s', (t) => {
    expect(isBookingRequest(t)).toBe(false);
  });
  it('detects Hinglish', () => {
    expect(detectLang('kal appointment chahiye')).toBe('hi');
    expect(detectLang('I want to book an appointment')).toBe('en');
  });
});

describe('conversation 1 — one detail at a time, sounds human', () => {
  it('asks name and age together, without "step" wording', async () => {
    const r = reply(await startWizard(data(), 'Want to book appointment'));
    expect(r.text).toBe("Sure! 😊 Could you please tell me the patient's *name* and *age*?");
    expect(r.text.toLowerCase()).not.toContain('step');
  });

  it('name + age → department (with doctors) → doctor → date → slots → booked', async () => {
    const { last, transcript } = await chat('Want to book appointment', ['Swapnil patil 26', 'Dermatology Department', 'Dr. Ana', '20 nov', '2', 'yes']);
    // "Swapnil patil 26" → both understood, then the department list
    expect(transcript[1]).toContain('Okay Swapnil, which *department*');
    expect(transcript[1]).toContain('*Dentist* — Dr. Swapnil Patil');
    expect(transcript[1]).toContain('*Dermatology* — Dr. Minal Patil, Dr. Ana Rao');
    expect(transcript[1]).not.toContain('Cardiology'); // no doctors there
    // Only that department's doctors
    expect(transcript[2]).toContain('for *Dermatology*, which *doctor*');
    expect(transcript[2]).not.toContain('Swapnil Patil*');
    // Date question with the next free days
    expect(transcript[3]).toContain('Which *date* works for you with Dr. Ana Rao?');
    expect(transcript[3]).toContain('today (Thu, 19 Nov), tomorrow (Fri, 20 Nov), Mon, 23 Nov');
    // Slots for that date
    expect(transcript[4]).toContain('available times with Dr. Ana Rao on *tomorrow (Fri, 20 Nov)*');
    expect(transcript[4]).toContain('5:00 PM');
    // Picking a slot reads everything back; only a clear "yes" books it
    expect(transcript[5]).toBe(
      'Please confirm your appointment:\n\n👤 Swapnil Patil (26)\n🩺 Dr. Ana Rao\n📅 tomorrow (Fri, 20 Nov) · 10:30 AM\n\nReply *Yes* to book it, or tell me what to change.',
    );
    expect(last.kind).toBe('book');
    if (last.kind === 'book') {
      expect(last.state).toMatchObject({ name: 'Swapnil Patil', age: '26', departmentId: 'd-skin', doctorId: 'doc-ana', date: '2026-11-20', time: '10:30' });
    }
  });

  it('skips the doctor question when the department has one doctor', async () => {
    const { transcript, last } = await chat('book appointment', ['Riya Shah 8', 'dentist']);
    expect(transcript[2]).toContain('*Dr. Swapnil Patil* will see you.');
    expect(reply(last).state.awaiting).toBe('date');
  });

  it('asks for a doctor directly when the clinic has no departments configured', async () => {
    const { transcript } = await chat('book appointment', ['Riya 30'], noDepts());
    expect(transcript[1]).toContain('which *doctor* would you like to see?');
    expect(transcript[1]).not.toContain('department');
    expect(transcript[1]).toContain('Dr. Swapnil Patil* — Dentist');
  });

  it('understands a specialty as the doctor when there are no departments', async () => {
    const { last } = await chat('book appointment', ['Riya 30', 'Dentist Department'], noDepts());
    expect(reply(last).state.doctorId).toBe('doc-swap');
  });

  it('asks to change the date when the doctor is not available', async () => {
    const { transcript, last } = await chat('book appointment', ['Riya 30', '1', '21 nov']);
    // The backend's reason, in words: this doctor does not consult on that day.
    expect(transcript[3]).toContain("Sorry, Dr. Swapnil Patil doesn't consult on Sat, 21 Nov.");
    expect(transcript[3]).toContain('Next available');
    expect(reply(last).state.awaiting).toBe('date');
  });

  it('books a typed time that matches a free slot', async () => {
    const { last } = await chat('book appointment', ['Riya 30', '1', 'tomorrow', '5:30 pm', 'yes please']);
    expect(last.kind).toBe('book');
    if (last.kind === 'book') expect(last.state.time).toBe('17:30');
  });

  it('re-lists slots when the typed time is not free', async () => {
    const { last } = await chat('book appointment', ['Riya 30', '1', 'tomorrow', '9 pm']);
    expect(reply(last).text).toContain("9:00 PM isn't available");
  });
});

describe('conversation 2 — details given up front', () => {
  it('"…for tomorrow" asks name, age and department together', async () => {
    const r = reply(await startWizard(data(), 'Hello i want to book appointment for tomorrow'));
    expect(r.state.date).toBe('2026-11-20');
    expect(r.text).toContain("patient's *name* and *age*");
    expect(r.text).toContain('*department*');
    expect(r.text).toContain('*Dermatology* — Dr. Minal Patil, Dr. Ana Rao');
  });

  it('then one reply with everything goes straight to the slots, and a time books it', async () => {
    const { transcript, last } = await chat('Hello i want to book appointment for tomorrow', ['Swapnil Patil, 26, dermatology, Dr Minal']);
    expect(transcript[1]).toContain('available times with Dr. Minal Patil on *tomorrow');
    const confirm = reply(await advance(reply(last).state, '10 am', data()));
    expect(confirm.state.awaiting).toBe('confirm_booking');
    const booked = await advance(confirm.state, 'yes', data());
    expect(booked.kind).toBe('book');
  });

  it('one message with everything goes straight to the read-back; "yes" books it', async () => {
    const r = reply(await startWizard(data(), 'Book appointment with Dr. Ana Rao tomorrow at 5 pm, my name is Riya Shah, age 29'));
    expect(r.state).toMatchObject({ name: 'Riya Shah', age: '29', doctorId: 'doc-ana', date: '2026-11-20', time: '17:00', awaiting: 'confirm_booking' });
    expect(r.text).toContain('📅 tomorrow (Fri, 20 Nov) · 5:00 PM');
    const booked = await advance(r.state, 'haan book kar do', data());
    expect(booked.kind).toBe('book');
    if (booked.kind === 'book') expect(booked.state).toMatchObject({ name: 'Riya Shah', time: '17:00' });
  });

  it('narrows "Dr. Patil" to the right doctor inside the department', async () => {
    const { last } = await chat('book appointment', ['Riya 30', 'dentist', ]);
    expect(reply(last).state.doctorId).toBe('doc-swap');
    const amb = await chat('book appointment', ['Riya 30', '2', 'Dr. Patil']);
    expect(reply(amb.last).state.doctorId).toBe('doc-minal');
  });
});

describe('Hinglish', () => {
  it('replies in Hinglish', async () => {
    const r = reply(await startWizard(data(), 'kal ke liye appointment chahiye'));
    expect(r.state.date).toBe('2026-11-20');
    expect(r.text).toContain('Patient ka *naam* aur *umar*');
  });
  it('understands "shaam 5 baje"', async () => {
    const { last } = await chat('appointment chahiye', ['Riya 30', '1', 'kal', 'shaam 5 baje', 'haan ji']);
    expect(last.kind).toBe('book');
  });
});

describe('Marathi and several details in one reply', () => {
  it('books directly when the date reply also carries the time ("1 december sakali 11 vajta")', async () => {
    const d = data({}, { '2026-12-01': ['09:00', '10:30', '11:00', '11:30'] });
    const { last } = await chat('book appointment', ['Riya 30', '1', '1 december sakali 11 vajta', 'ho'], d);
    expect(last.kind).toBe('book');
    if (last.kind === 'book') expect(last.state).toMatchObject({ date: '2026-12-01', time: '11:00' });
  });

  it('understands Devanagari time words and "vajta" without a period word', async () => {
    const d = data({}, { '2026-11-20': ['11:00', '15:00'] });
    expect((await chat('book appointment', ['Riya 30', '1', 'tomorrow दुपारी 3 वाजता', 'होय'], d)).last.kind).toBe('book');
    expect((await chat('book appointment', ['Riya 30', '1', 'tomorrow 11 vajta', 'chalel'], d)).last.kind).toBe('book');
  });

  it('shows the slot list only when the asked time is not free', async () => {
    const d = data({}, { '2026-12-01': ['09:00', '09:30'] });
    const { last } = await chat('book appointment', ['Riya 30', '1', '1 december sakali 11 vajta'], d);
    expect(reply(last).text).toContain("11:00 AM isn't available");
  });

  it('lets the AI read a longer reply the rules only partly understood', async () => {
    const seen: string[] = [];
    const d = data({
      extract: async (message) => {
        seen.push(message);
        return message.includes('पुढच्या') ? { date: '2026-11-23', time: '10:30' } : null;
      },
    });
    const { last } = await chat('book appointment', ['Riya 30', '1', 'पुढच्या सोमवारी सकाळी साडेदहा', 'हो'], d);
    expect(seen).toContain('पुढच्या सोमवारी सकाळी साडेदहा');
    expect(last.kind).toBe('book');
    if (last.kind === 'book') expect(last.state).toMatchObject({ date: '2026-11-23', time: '10:30' });
  });
});

describe('side questions, mistakes, cancel', () => {
  it('lets the regular AI answer a side question and keeps the booking', async () => {
    const { last } = await chat('book appointment', ['Riya 30', 'what are your clinic timings?']);
    expect(last.kind).toBe('release');
    if (last.kind === 'release') expect(last.state?.name).toBe('Riya');
  });

  it('re-asks politely, then gives up after repeated misses', async () => {
    const d = data();
    let r = reply(await startWizard(d, 'book appointment'));
    r = reply(await advance(r.state, 'Riya 30', d));
    const miss = reply(await advance(r.state, 'hmm', d));
    expect(miss.text).toContain('Just to confirm — which *department*');
    expect(miss.text).not.toMatch(/didn't (quite )?(get|understand)|invalid/i);
    const miss2 = reply(await advance(miss.state, 'umm', d));
    expect((await advance(miss2.state, 'ok', d)).kind).toBe('release');
  });

  it('cancels', async () => {
    const { last } = await chat('book appointment', ['cancel']);
    expect(last.kind).toBe('exit');
  });

  it('lets the AI read the patient reply first and falls back to rules when it fails', async () => {
    let calls = 0;
    const d = data({
      extract: async () => {
        calls += 1;
        return { name: 'Kavya Iyer', age: '41' };
      },
    });
    const r = reply(await startWizard(d, 'book appointment'));
    const ai = reply(await advance(r.state, 'its for my mother, she is forty one, kavya iyer', d));
    expect(calls).toBeGreaterThanOrEqual(2); // opening message and the patient reply
    expect(ai.state).toMatchObject({ name: 'Kavya Iyer', age: '41' });

    const down = data({ extract: async () => null });
    const r2 = reply(await startWizard(down, 'book appointment'));
    const rules = reply(await advance(r2.state, 'Swapnil Patil 26', down));
    expect(rules.state).toMatchObject({ name: 'Swapnil Patil', age: '26' });
  });

  it('expires stale sessions', () => {
    const s: WizardState = { flow: 'wizard', updatedAt: 0, invalid: 0, lang: 'en' };
    expect(isActiveWizard(s, WIZARD_TTL_MS + 1)).toBe(false);
    expect(isActiveWizard({ ...s, updatedAt: 1000 }, 2000)).toBe(true);
  });
});

describe('parsers', () => {
  it('parses dates', () => {
    expect(parseDate('today', TODAY)).toBe(TODAY);
    expect(parseDate('kal', TODAY)).toBe('2026-11-20');
    expect(parseDate('parso', TODAY)).toBe('2026-11-21');
    expect(parseDate('monday', TODAY)).toBe('2026-11-23');
    expect(parseDate('25 Nov', TODAY)).toBe('2026-11-25');
    expect(parseDate('Nov 25th', TODAY)).toBe('2026-11-25');
    expect(parseDate('25/11', TODAY)).toBe('2026-11-25');
    expect(parseDate('5 jan', TODAY)).toBe('2027-01-05');
    expect(parseDate('31 feb', TODAY)).toBeNull();
  });

  it('parses times', () => {
    expect(parseTime('5:30 pm')).toBe('17:30');
    expect(parseTime('5 PM')).toBe('17:00');
    expect(parseTime('17:30')).toBe('17:30');
    expect(parseTime('12 am')).toBe('00:00');
    expect(parseTime('shaam 6 baje')).toBe('18:00');
    expect(parseTime('subah 10')).toBe('10:00');
    expect(parseTime('later')).toBeNull();
    expect(parseTime('sakali 11 vajta')).toBe('11:00');
    expect(parseTime('11 vajta sakali')).toBe('11:00');
    expect(parseTime('दुपारी 3 वाजता')).toBe('15:00');
    expect(parseTime('sandhyakali 6')).toBe('18:00');
    expect(parseTime('dupari 12')).toBe('12:00');
    expect(parseTime('रात्री 8 वाजता')).toBe('20:00');
  });

  it('pulls several details from one sentence', () => {
    const ex = extractRules('Swapnil Patil, 26, dermatology, 20 nov at 5:30 pm', { today: TODAY, departments: DEPTS, doctors: DOCS, awaiting: 'patient' });
    expect(ex).toMatchObject({ age: '26', department: 'Dermatology', date: '2026-11-20', time: '17:30' });
  });

  it('ignores Hinglish filler words and typos when reading name and age', () => {
    const ex = extractRules('name swapnil aur uma 26', { today: TODAY, departments: DEPTS, doctors: [], awaiting: 'patient' });
    expect(ex).toMatchObject({ name: 'Swapnil', age: '26' });
    const ex2 = extractRules('mera naam swapnil hai aur umar 26 saal', { today: TODAY, departments: DEPTS, doctors: DOCS, awaiting: 'patient' });
    expect(ex2).toMatchObject({ name: 'Swapnil', age: '26' });
  });

  it('picks options by number, emoji number or name', () => {
    const items = ['Dentist', 'Dermatology'];
    expect(pickOption('2', items, (x) => x)).toBe('Dermatology');
    expect(pickOption('2️⃣', items, (x) => x)).toBe('Dermatology');
    expect(pickOption('derma', items, (x) => x)).toBe('Dermatology');
    expect(pickOption('3', items, (x) => x)).toBeNull();
  });
});

describe('cancel / reschedule on WhatsApp', () => {
  const appt = { id: 'appt-1', ref: 'APT-261120-AB12C', doctorId: 'doc-ana', doctorName: 'Ana Rao', departmentId: 'd-skin', date: '2026-11-20', time: '10:00', patientName: 'Riya Shah', patientAge: '29' };
  const withAppts = (list = [appt]) => data({ upcoming: async () => list });

  it('detects the requests', () => {
    expect(isCancelRequest('I want to cancel my appointment')).toBe(true);
    expect(isCancelRequest('appointment cancel karna hai')).toBe(true);
    expect(isRescheduleRequest('can I reschedule?')).toBe(true);
    expect(isRescheduleRequest('change my appointment time')).toBe(true);
    expect(isRescheduleRequest('appointment postpone karna hai')).toBe(true);
    expect(isCancelRequest('hello')).toBe(false);
  });

  it('confirms before cancelling', async () => {
    const r = reply(await startManage(withAppts(), 'cancel', 'cancel my appointment'));
    expect(r.text).toContain('cancel your appointment with *Dr. Ana Rao* on *tomorrow (Fri, 20 Nov) at 10:00 AM*');
    expect((await advance(r.state, '1', withAppts())).kind).toBe('cancel');
    expect((await advance(r.state, 'no', withAppts())).kind).toBe('exit');
  });

  it('asks which one when there are several', async () => {
    const two = [appt, { ...appt, id: 'appt-2', ref: 'APT-261123-ZZ99Q', date: '2026-11-23' }];
    const r = reply(await startManage(withAppts(two), 'cancel'));
    expect(r.text).toContain('Which appointment would you like to cancel?');
    const pick = reply(await advance(r.state, '2', withAppts(two)));
    expect(pick.state.targetId).toBe('appt-2');
  });

  it('reschedules: keeps patient and doctor, asks only for the new date and time', async () => {
    const r = reply(await startManage(withAppts(), 'reschedule', 'reschedule my appointment'));
    expect(r.text).toContain("let's move your appointment with *Dr. Ana Rao*");
    expect(r.state.awaiting).toBe('date');
    const t = reply(await advance(r.state, '23 nov', withAppts()));
    const readBack = reply(await advance(t.state, '5 pm', withAppts()));
    expect(readBack.text).toContain('Move your appointment *Dr. Ana Rao* on *tomorrow (Fri, 20 Nov) at 10:00 AM* to:');
    const done = await advance(readBack.state, 'yes', withAppts());
    expect(done.kind).toBe('book');
    if (done.kind === 'book') expect(done.state).toMatchObject({ mode: 'reschedule', targetId: 'appt-1', doctorId: 'doc-ana', date: '2026-11-23', time: '17:00' });
  });

  it('reschedules in one message', async () => {
    const r = reply(await startManage(withAppts(), 'reschedule', 'please reschedule my appointment to monday 5:30 pm'));
    expect(r.state).toMatchObject({ awaiting: 'confirm_booking', date: '2026-11-23', time: '17:30' });
    expect((await advance(r.state, 'ok', withAppts())).kind).toBe('book');
  });

  it('says so when there is nothing to change', async () => {
    const r = await startManage(withAppts([]), 'cancel');
    expect(r.kind).toBe('exit');
  });
});

describe('understands what the patient means, not just what they type', () => {
  // Thu 19 Nov is today. Free days: Mon 23 → Fri 27 (nothing on 19/20).
  const week = () =>
    data({}, {
      '2026-11-19': [],
      '2026-11-20': [],
      '2026-11-23': ['09:00', '10:00', '17:00'],
      '2026-11-24': ['09:00', '10:00', '17:00'],
      '2026-11-25': ['09:00', '10:00', '17:00'],
      '2026-11-26': ['09:00', '10:00', '17:00'],
      '2026-11-27': ['09:00', '10:00', '17:00'],
    });

  it('reads ordinals and "pehla wala" as a pick from the list', async () => {
    expect(optionNumber('1st')).toBe(1);
    expect(optionNumber('first one')).toBe(1);
    expect(optionNumber('pehla wala')).toBe(1);
    expect(optionNumber('2nd option')).toBe(2);
    expect(optionNumber('दुसरा')).toBe(2);
    expect(optionNumber('10am')).toBeNull();
    expect(optionNumber('1st dec')).toBeNull();
    const { last } = await chat('book appointment', ['Riya 30', '1st']);
    expect(reply(last).state).toMatchObject({ departmentId: 'd-dent', doctorId: 'doc-swap', awaiting: 'date' });
    const second = await chat('book appointment', ['Riya 30', 'second one']);
    expect(reply(second.last).state.departmentId).toBe('d-skin');
  });

  it('"Monday se Wednesday tak me available nahi hu" skips those days instead of booking Monday', async () => {
    const d = week();
    const { transcript, last } = await chat('book appointment', ['Riya 30', '1', 'Monday se Wednesday tak me available nahi hu'], d);
    expect(transcript[2]).toContain('Mon, 23 Nov, Tue, 24 Nov, Wed, 25 Nov');
    const r = reply(last);
    expect(r.state.date).toBeUndefined();
    expect(r.state.excludedDates).toEqual(['2026-11-23', '2026-11-24', '2026-11-25']);
    expect(r.text).toContain('Wed, 25 Nov ke baad');
    expect(r.text).toContain('*Thu, 26 Nov* ya *Fri, 27 Nov*');
    expect(r.text).not.toContain('Mon, 23 Nov');
    expect(r.text).not.toMatch(/9:00 AM/); // no slots shown for a day they cannot come
    // …and the booking carries on from there.
    const slots = reply(await advance(r.state, 'Thursday', d));
    expect(slots.state).toMatchObject({ date: '2026-11-26', awaiting: 'time' });
    const booked = await advance(reply(await advance(slots.state, '10am', d)).state, 'yes', d);
    expect(booked.kind).toBe('book');
    if (booked.kind === 'book') expect(booked.state).toMatchObject({ name: 'Riya', age: '30', date: '2026-11-26', time: '10:00' });
  });

  it('English range and a single day off', async () => {
    const d = week();
    const range = await chat('book appointment', ['Riya 30', '1', "I'm not available from Monday to Wednesday"], d);
    expect(reply(range.last).text).toBe("No problem! 😊 I'll check the next available dates after Wed, 25 Nov. Would you prefer *Thu, 26 Nov* or *Fri, 27 Nov*?");
    const one = await chat('book appointment', ['Riya 30', '1', 'Monday ko nahi aa sakta'], d);
    expect(reply(one.last).state.excludedDates).toEqual(['2026-11-23']);
    expect(reply(one.last).state.options).toEqual(['2026-11-24', '2026-11-25', '2026-11-26']);
  });

  it('"Monday nahi, Thursday chalega" takes Thursday', async () => {
    const { last } = await chat('book appointment', ['Riya 30', '1', 'Monday nahi, Thursday chalega'], week());
    expect(reply(last).state).toMatchObject({ date: '2026-11-26', awaiting: 'time', excludedDates: ['2026-11-23'] });
  });

  it('"none of these" offers the next days', async () => {
    const { last } = await chat('book appointment', ['Riya 30', '1', 'none of these work for me'], week());
    expect(reply(last).state.options).toEqual(['2026-11-26', '2026-11-27']);
  });

  it('answers a question asked together with booking details, and keeps booking', async () => {
    const { last } = await chat('book appointment', ['Riya 30', '1', 'I cannot come Monday, and also tell me your consultation fees'], week());
    const r = reply(last);
    expect(r.aside).toContain('consultation fees');
    expect(r.state.excludedDates).toEqual(['2026-11-23']);
    expect(r.state.awaiting).toBe('date');
  });

  it('pauses for a side question, then "yes" picks up the pending step', async () => {
    const d = week();
    const { last } = await chat('book appointment', ['Riya 30', '1', 'Where is your clinic?'], d);
    expect(last.kind).toBe('release');
    if (last.kind !== 'release' || !last.state) throw new Error('state kept');
    expect(last.state).toMatchObject({ paused: true, name: 'Riya', doctorId: 'doc-swap', awaiting: 'date' });
    const back = reply(await advance(last.state, 'ok', d));
    expect(back.state.awaiting).toBe('date');
    expect(back.state.paused).toBeUndefined();
    expect(back.text).toContain('Which *date* works for you');
  });

  it('changes only the department when the patient changes their mind', async () => {
    const { last } = await chat('book appointment', ['Riya 30', '2', 'Dr. Ana', 'Actually, I want a dental appointment instead'], week());
    const r = reply(last);
    expect(r.text).toContain("Sure! 😊 I'll change it to *Dentist*.");
    expect(r.text).toContain('*Dr. Swapnil Patil* will see you.');
    expect(r.state).toMatchObject({ name: 'Riya', age: '30', departmentId: 'd-dent', doctorId: 'doc-swap', awaiting: 'date' });
  });

  it('takes everything from one message, incl. "Thursday morning"', async () => {
    const r = reply(await startWizard(week(), 'My name is Aliza, she is 7 years old and I need a dentist appointment on Thursday morning'));
    expect(r.state).toMatchObject({ name: 'Aliza', age: '7', departmentId: 'd-dent', doctorId: 'doc-swap', date: '2026-11-26', partOfDay: 'morning', awaiting: 'time' });
    expect(r.text).toContain('9:00 AM');
    expect(r.text).not.toContain('5:00 PM');
  });

  it('understands Marathi date requests', async () => {
    const r = reply(await startWizard(week(), 'Mala Thursday la appointment pahije'));
    expect(r.state.date).toBe('2026-11-26');
  });

  it('lets the AI overrule keyword negation and read list picks', async () => {
    const d = { ...week(), extract: async (m: string) => (m.includes('not a problem') ? { date: '2026-11-23' } : m.includes('wala') ? { option: 2 } : null) };
    const ok = await chat('book appointment', ['Riya 30', '1', 'Monday is not a problem for me'], d);
    expect(reply(ok.last).state).toMatchObject({ date: '2026-11-23', awaiting: 'time' });
    expect(reply(ok.last).state.excludedDates).toBeUndefined();
    const pick = await chat('book appointment', ['Riya 30', 'jo doosre number wala hai'], d);
    expect(reply(pick.last).state.departmentId).toBe('d-skin');
  });
});

describe('doctor availability comes only from the booking system', () => {
  it('says why a day has no slots, in the backend terms', async () => {
    const reasons: Record<string, string> = {
      '2026-11-21': 'No slots remain on this day.',
      '2026-11-22': 'This doctor is unavailable on this date.',
      '2026-11-24': 'The clinic is closed on this date.',
    };
    const d = data({
      availability: async (_doc, from, days) =>
        Array.from({ length: days }, (_, i) => {
          const dt = new Date(`${from}T00:00:00Z`);
          dt.setUTCDate(dt.getUTCDate() + i);
          const date = dt.toISOString().slice(0, 10);
          const slots = date === '2026-11-23' ? ['10:00'] : [];
          return { date, slots, closedReason: slots.length ? null : reasons[date] ?? 'This doctor does not consult on this day.' };
        }),
    });
    const full = await chat('book appointment', ['Riya 30', '1', '21 nov'], d);
    expect(reply(full.last).text).toContain('has no free slots left on Sat, 21 Nov');
    const leave = await chat('book appointment', ['Riya 30', '1', '22 nov'], d);
    expect(reply(leave.last).text).toContain('is on leave on Sun, 22 Nov');
    const closed = await chat('book appointment', ['Riya 30', '1', '24 nov'], d);
    expect(reply(closed.last).text).toContain('the clinic is closed on Tue, 24 Nov');
  });

  it('says it could not verify — never "unavailable" — when the live check fails', async () => {
    const d = data({
      availability: async () => {
        throw new Error('db down');
      },
    });
    const { last } = await chat('book appointment', ['Riya 30', '1', 'today'], d);
    const r = reply(last);
    expect(r.text).toBe("Sorry, I couldn't verify the doctor's availability right now. Would you like me to help you check another date?");
    expect(r.text).not.toMatch(/not available|isn't available|doesn't consult/);
    expect(r.state).toMatchObject({ name: 'Riya', doctorId: 'doc-swap', awaiting: 'date' });
    expect(r.state.date).toBeUndefined();
  });
});

describe('"is the doctor there today / tomorrow?" is answered by the booking, not as a side question', () => {
  // Today (Thu 19 Nov) Dr. Swapnil does not consult; tomorrow he does.
  const d = () => data({}, { '2026-11-19': [], '2026-11-20': ['09:00', '09:30', '16:00'] });

  it('"dr swapnil udya aet ka" → yes first, then the free times — no side answer', async () => {
    const { last } = await chat('book appointment', ['Rakesh 30', 'dr swapnil udya aet ka'], d());
    const r = reply(last);
    expect(r.text.startsWith('Yes! Dr. Swapnil Patil is available tomorrow (Fri, 20 Nov) 😊 These times are free:')).toBe(true);
    expect(r.text).toContain('9:00 AM');
    expect(r.aside).toBeUndefined();
    expect(r.state).toMatchObject({ doctorId: 'doc-swap', date: '2026-11-20', awaiting: 'time' });
  });

  it('"aaj ahet ka ?" → a plain no with the reason, never a "yes" about the clinic first', async () => {
    const dd = d();
    const { last } = await chat('book appointment', ['Rakesh 30', 'dr swapnil udya aet ka'], dd);
    const r = reply(await advance(reply(last).state, 'aaj ahet ka ?', dd));
    expect(r.aside).toBeUndefined();
    expect(r.text).toContain("Sorry, Dr. Swapnil Patil doesn't consult today (Thu, 19 Nov).");
    expect(r.text).not.toMatch(/^Yes/);
  });

  it('the AI reader marking it a question does not bring the side answer back', async () => {
    const dd = { ...d(), extract: async (m: string) => (m.startsWith('aaj') ? { date: '2026-11-19', question: 'aaj ahet ka ?', isQuestion: true } : null) };
    const { last } = await chat('book appointment', ['Rakesh 30', '1'], dd);
    const r = reply(await advance(reply(last).state, 'aaj ahet ka ?', dd));
    expect(r.aside).toBeUndefined();
  });

  it('a different question about that day is still answered separately', async () => {
    const { last } = await chat('book appointment', ['Rakesh 30', '1', 'kal fees kitni hai?'], d());
    expect(reply(last).aside).toBe('kal fees kitni hai?');
  });
});

describe('Marathi and Hindi day words', () => {
  it('parses udya, parva, aaj and weekday names in Roman and Devanagari', () => {
    expect(parseDate('udya', TODAY)).toBe('2026-11-20');
    expect(parseDate('उद्या', TODAY)).toBe('2026-11-20');
    expect(parseDate('parva', TODAY)).toBe('2026-11-21');
    expect(parseDate('आज', TODAY)).toBe(TODAY);
    expect(parseDate('somvar', TODAY)).toBe('2026-11-23');
    expect(parseDate('सोमवारी', TODAY)).toBe('2026-11-23');
    expect(parseDate('shanivar la', TODAY)).toBe('2026-11-21');
    expect(parseDate('pudhchya guruvar', TODAY)).toBe('2026-11-26');
  });
  it('finds them inside a sentence', () => {
    const ctx = { today: TODAY, departments: DEPTS, doctors: DOCS };
    expect(extractRules('dr swapnil udya aet ka', ctx).date).toBe('2026-11-20');
    expect(extractRules('mala somvari appointment pahije', ctx).date).toBe('2026-11-23');
    expect(extractRules('somvar te budhvar jamnar nahi', ctx).unavailable).toEqual(['2026-11-23', '2026-11-24', '2026-11-25']);
  });
});

describe('"cancel" in the middle of a booking', () => {
  const existing = { id: 'appt-1', ref: 'APT-261207-AB12C', doctorId: 'doc-ana', doctorName: 'Ana Rao', departmentId: 'd-skin', date: '2026-11-23', time: '10:00', patientName: 'Riya', patientAge: '30' };
  const withExisting = () => data({ upcoming: async () => [existing] });

  it('"appointment cancel karaychi ahe" asks which one — the existing appointment or this new booking', async () => {
    const { last } = await chat('book appointment', ['Riya 30', '1', 'appointment cancel karaychi ahe'], withExisting());
    const r = reply(last);
    expect(r.text).toContain('Which one would you like to cancel?');
    expect(r.text).toContain('*Dr. Ana Rao* on *Mon, 23 Nov at 10:00 AM*');
    expect(r.text).toContain("2️⃣ The new booking we're making now (Dr. Swapnil Patil)");
    expect(r.text).not.toContain('date'); // never the booking question again
    expect(r.state).toMatchObject({ mode: 'cancel', awaiting: 'appointment' });
  });

  it('picking the existing appointment asks to confirm cancelling it; "ho" cancels it', async () => {
    const d = withExisting();
    const { last } = await chat('book appointment', ['Riya 30', '1', 'appointment cancel karaychi ahe', '1'], d);
    const confirm = reply(last);
    expect(confirm.state).toMatchObject({ awaiting: 'confirm_cancel', targetId: 'appt-1' });
    expect((await advance(confirm.state, 'ho', d)).kind).toBe('cancel');
  });

  it('picking the new booking just stops it', async () => {
    const { last } = await chat('book appointment', ['Riya 30', '1', 'appointment cancel karaychi ahe', '2'], withExisting());
    expect(last.kind).toBe('exit');
    if (last.kind === 'exit') expect(last.text).toContain('stopped the booking');
  });

  it('without any existing appointment it stops the booking straight away', async () => {
    const { last } = await chat('book appointment', ['Riya 30', '1', 'mala appointment cancel karaychi aahe']);
    expect(last.kind).toBe('exit');
  });

  it('the AI reading it as CANCEL_APPOINTMENT is enough', async () => {
    const d = data({ upcoming: async () => [existing], extract: async (m) => (m.includes('radd') ? { intents: ['CANCEL_APPOINTMENT'] } : null) });
    const { last } = await chat('book appointment', ['Riya 30', '1', 'majhi bhet radd kara'], d);
    expect(reply(last).text).toContain('Which one would you like to cancel?');
  });

  it('while moving an appointment, "cancel" still means keep it as it is', async () => {
    const d = withExisting();
    const r = reply(await startManage(d, 'reschedule', 'reschedule my appointment'));
    const out = await advance(r.state, 'cancel', d);
    expect(out.kind).toBe('exit');
    if (out.kind === 'exit') expect(out.text).toContain('stays as it is');
  });
});

describe('the reported chat: fee question, then "appointment cancel karaychi ahe"', () => {
  const existing = { id: 'appt-1', ref: 'APT-261207-AB12C', doctorId: 'doc-ana', doctorName: 'Ana Rao', departmentId: 'd-skin', date: '2026-11-23', time: '10:00', patientName: 'Riya', patientAge: '30' };

  it('after the booking paused for the fee answer, cancel is understood — not "which date?" again', async () => {
    const d = data({ upcoming: async () => [existing] });
    const paused = await chat('book appointment', ['Riya 30', '1', 'consultation fee kiti aahe?'], d);
    if (paused.last.kind !== 'release' || !paused.last.state) throw new Error(`expected a pause, got ${paused.last.kind}`);
    expect(paused.last.state.paused).toBe(true);
    const r = reply(await advance(paused.last.state, 'appointment cancel karaychi ahe', d));
    expect(r.text).toContain('Which one would you like to cancel?');
    expect(r.text).not.toContain('Which *date*');
  });

  it('with nothing booked before, the same message just stops the booking', async () => {
    const d = data();
    const paused = await chat('book appointment', ['Riya 30', '1', 'consultation fee kiti aahe?'], d);
    if (paused.last.kind !== 'release' || !paused.last.state) throw new Error('expected a pause');
    expect((await advance(paused.last.state, 'appointment cancel karaychi ahe', d)).kind).toBe('exit');
  });
});
