import { describe, expect, it } from 'vitest';

import { DoctorOtpStore, OTP_MAX_ATTEMPTS, OTP_MAX_SENDS_PER_HOUR, OTP_RESEND_MS, OTP_TTL_MS, otpFailureMessage } from './doctor-login-otp';

const subject = { tenantId: 't1', doctorId: 'd1', email: 'Doc@Clinic.com', phone: '+91 98765 43210' };

function setup(start = 1_000_000) {
  let now = start;
  let n = 0;
  const codes = ['123456', '654321', '111111', '222222', '333333', '444444', '555555'];
  const store = new DoctorOtpStore(() => now, () => codes[n++ % codes.length]);
  return { store, advance: (ms: number) => { now += ms; }, now: () => now };
}

describe('DoctorOtpStore', () => {
  it('accepts the right code once, for the same email and mobile', () => {
    const { store } = setup();
    expect(store.issue(subject)).toMatchObject({ ok: true, code: '123456' });
    // Formatting differences do not matter: same address, same number.
    expect(store.verify({ ...subject, email: ' doc@clinic.com', phone: '919876543210' }, '123456')).toEqual({ ok: true });
    expect(store.verify(subject, '123456')).toEqual({ ok: false, reason: 'none' });
  });

  it('refuses a code sent for different details', () => {
    const { store } = setup();
    store.issue(subject);
    expect(store.verify({ ...subject, email: 'other@clinic.com' }, '123456')).toMatchObject({ ok: false, reason: 'mismatch_target' });
    expect(store.verify({ ...subject, phone: '+91 90000 00000' }, '123456')).toMatchObject({ ok: false, reason: 'mismatch_target' });
  });

  it('keeps codes per doctor and per clinic', () => {
    const { store } = setup();
    store.issue(subject);
    expect(store.verify({ ...subject, doctorId: 'd2' }, '123456')).toMatchObject({ ok: false, reason: 'none' });
    expect(store.verify({ ...subject, tenantId: 't2' }, '123456')).toMatchObject({ ok: false, reason: 'none' });
  });

  it('expires after 10 minutes', () => {
    const { store, advance } = setup();
    store.issue(subject);
    advance(OTP_TTL_MS);
    expect(store.verify(subject, '123456')).toMatchObject({ ok: false, reason: 'expired' });
  });

  it('burns the code after too many wrong guesses', () => {
    const { store } = setup();
    store.issue(subject);
    for (let i = 1; i < OTP_MAX_ATTEMPTS; i++) {
      expect(store.verify(subject, '000000')).toEqual({ ok: false, reason: 'wrong_code', attemptsLeft: OTP_MAX_ATTEMPTS - i });
    }
    expect(store.verify(subject, '000000')).toMatchObject({ ok: false, reason: 'too_many_attempts' });
    // Even the right code no longer works.
    expect(store.verify(subject, '123456').ok).toBe(false);
  });

  it('counts malformed input as a wrong guess', () => {
    const { store } = setup();
    store.issue(subject);
    expect(store.verify(subject, '12a456')).toMatchObject({ ok: false, reason: 'wrong_code' });
  });

  it('enforces the resend cooldown and replaces the old code', () => {
    const { store, advance } = setup();
    store.issue(subject);
    expect(store.issue(subject)).toMatchObject({ ok: false, reason: 'cooldown' });
    advance(OTP_RESEND_MS);
    expect(store.issue(subject)).toMatchObject({ ok: true, code: '654321' });
    expect(store.verify(subject, '123456')).toMatchObject({ ok: false, reason: 'wrong_code' });
    expect(store.verify(subject, '654321')).toEqual({ ok: true });
  });

  it('caps sends per doctor per hour', () => {
    const { store, advance } = setup();
    for (let i = 0; i < OTP_MAX_SENDS_PER_HOUR; i++) {
      expect(store.issue(subject).ok).toBe(true);
      advance(OTP_RESEND_MS);
    }
    const blocked = store.issue(subject);
    expect(blocked).toMatchObject({ ok: false, reason: 'hourly_limit' });
    advance(60 * 60_000);
    expect(store.issue(subject).ok).toBe(true);
  });

  it('lets the admin retry at once when delivery failed', () => {
    const { store } = setup();
    store.issue(subject);
    store.cancel(subject);
    expect(store.verify(subject, '123456')).toMatchObject({ ok: false, reason: 'none' });
    expect(store.issue(subject).ok).toBe(true);
  });

  it('explains each refusal', () => {
    expect(otpFailureMessage({ ok: false, reason: 'wrong_code', attemptsLeft: 1 })).toBe('Incorrect code. 1 attempt left.');
    expect(otpFailureMessage({ ok: false, reason: 'cooldown', retryAt: 10_000 }, 0)).toContain('10 seconds');
  });
});
