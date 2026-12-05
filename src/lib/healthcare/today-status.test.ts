import { describe, expect, it } from 'vitest';

import { addDaysIso, clinicDayStatus, time12 } from './today-status';

const timings = [
  { dayName: 'Monday', openingTime: '10:00', closingTime: '21:00', lunchBreakStart: '14:00', lunchBreakEnd: '15:00' },
  { dayName: 'Saturday', openingTime: '10:00', closingTime: '21:00' },
  { dayName: 'Sunday', openingTime: '10:00', closingTime: '13:00' },
  { dayName: 'Tuesday', isClosed: true },
];
const SUN = '2026-12-06';

describe('clinicDayStatus — "aaj clinic open aahe ka?"', () => {
  it('states today\'s configured hours and where "now" falls', () => {
    expect(clinicDayStatus({ date: SUN, now: '00:40', timings })).toBe(
      'Sunday 6 Dec: OPEN 10 AM – 1 PM. Right now (12:40 AM) it has not opened yet; it opens at 10 AM.',
    );
    expect(clinicDayStatus({ date: SUN, now: '11:15', timings })).toContain('Right now (11:15 AM) it is open, until 1 PM.');
    expect(clinicDayStatus({ date: SUN, now: '13:00', timings })).toContain('it has closed for the day.');
    expect(clinicDayStatus({ date: '2026-12-07', now: '14:30', timings })).toBe(
      'Monday 7 Dec: OPEN 10 AM – 9 PM (break 2 PM – 3 PM). Right now (2:30 PM) it is on a break until 3 PM.',
    );
  });

  it('knows weekly offs, holidays, special timings and missing hours', () => {
    expect(clinicDayStatus({ date: '2026-12-08', timings })).toBe('Tuesday 8 Dec: the clinic is CLOSED (weekly off).');
    expect(clinicDayStatus({ date: SUN, timings, exceptions: [{ date: SUN, is_closed: true, reason: 'Diwali' }] })).toBe(
      'Sunday 6 Dec: the clinic is CLOSED all day (Diwali).',
    );
    expect(clinicDayStatus({ date: SUN, timings, exceptions: [{ date: SUN, opening_time: '11:00', closing_time: '12:30', reason: 'Camp' }] })).toBe(
      'Sunday 6 Dec: OPEN 11 AM – 12:30 PM (special timings: Camp).',
    );
    expect(clinicDayStatus({ date: '2026-12-09', timings })).toContain('opening hours are not set');
  });

  it('formats times and adds days', () => {
    expect(time12('00:05')).toBe('12:05 AM');
    expect(time12('12:00')).toBe('12 PM');
    expect(addDaysIso('2026-12-31', 1)).toBe('2027-01-01');
  });
});
