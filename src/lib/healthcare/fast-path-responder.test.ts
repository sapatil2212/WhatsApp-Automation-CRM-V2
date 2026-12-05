import { describe, expect, it } from 'vitest';

import type { ClinicContext } from './clinic-cache';
import { tryFastPath } from './fast-path-responder';

const ctx: ClinicContext = {
  clinic: { clinicName: 'Sunrise Clinic', address: '12 MG Road', city: 'Pune', phone: '+91 90000 00000', googleMapLink: 'https://maps.example/x' },
  aiSettings: {},
  timings: [
    { dayName: 'Monday', isClosed: false, openingTime: '10:00', closingTime: '19:00' },
    { dayName: 'Sunday', isClosed: false, openingTime: '10:00', closingTime: '13:00' },
  ],
  doctors: [],
  services: [],
  faqs: [
    { question: 'Do you accept insurance?', answer: 'Yes, we accept cashless insurance from major providers.', keywords: 'insurance, cashless, mediclaim' },
    { question: 'Is parking available?', answer: 'Yes, free parking behind the building.', keywords: 'parking' },
  ],
  cachedAt: 0,
};
const fast = (t: string) => tryFastPath(t, ctx, false);

describe('fast path answers only plain, general asks', () => {
  it('answers "what are your timings?" and "address please" instantly', () => {
    expect(fast('What are your timings?')?.intent).toBe('clinic_timings');
    expect(fast('address please')?.response).toContain('12 MG Road');
    expect(fast('where is your clinic?')?.intent).toBe('clinic_location');
  });

  it('leaves specific questions to the AI instead of pasting the timetable', () => {
    for (const t of [
      'Is the clinic open on Sunday?',
      'are you open now?',
      'timings today?',
      'what time is the lunch break',
      'is your clinic close to the station',
      'where should I park',
      'timings and fees?',
      'What time do you open?',
    ]) {
      expect(fast(t), t).toBeNull();
    }
  });

  it('uses an FAQ only when the question really matches it', () => {
    expect(fast('do you accept insurance?')?.response).toContain('cashless');
    expect(fast('cashless mediclaim accepted?')?.intent).toBe('faq_match');
    // One shared word with a three-keyword FAQ is not the same question.
    expect(fast('my insurance card is lost, what to do with the claim form')).toBeNull();
  });
});
