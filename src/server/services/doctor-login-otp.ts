/**
 * One-time codes that prove a doctor holds the mobile number their login is
 * registered with. The admin asks for a code from the doctor form; it goes
 * to the doctor's WhatsApp; the login is created only once the doctor reads
 * the code back and the admin enters it.
 *
 * Rules (each one is tested in doctor-login-otp.test.ts):
 *   - 6 digits, stored only as a salted SHA-256 hash;
 *   - valid for 10 minutes, single use;
 *   - bound to the clinic, the doctor and the exact email + mobile it was
 *     sent for, so the code cannot register a different address;
 *   - 5 wrong guesses burn the code;
 *   - a new code at most every 45 seconds, and 5 per doctor per hour.
 *
 * Held in process memory (one Node process serves the app, see server.js),
 * like the password-reset codes. A restart simply means asking for a new code.
 */

import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

export const OTP_TTL_MS = 10 * 60_000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_MS = 45_000;
export const OTP_MAX_SENDS_PER_HOUR = 5;
const HOUR_MS = 60 * 60_000;

export interface OtpSubject {
  tenantId: string;
  doctorId: string;
  email: string;
  phone: string;
}

interface Entry {
  hash: string;
  salt: string;
  email: string;
  phone: string;
  expiresAt: number;
  attempts: number;
  sentAt: number;
  /** Send times within the last hour, for the hourly cap. */
  sends: number[];
}

export type IssueResult =
  | { ok: true; code: string; expiresAt: number; resendAt: number }
  | { ok: false; reason: 'cooldown' | 'hourly_limit'; retryAt: number };

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: 'none' | 'expired' | 'mismatch_target' | 'wrong_code' | 'too_many_attempts'; attemptsLeft?: number };

const keyOf = (s: Pick<OtpSubject, 'tenantId' | 'doctorId'>) => `${s.tenantId}:${s.doctorId}`;
const hashCode = (code: string, salt: string) => createHash('sha256').update(`${salt}:${code}`).digest('hex');
export const normalizeEmail = (email: string) => email.trim().toLowerCase();
/** Digits only, so "+91 98765-43210" and "919876543210" are the same number. */
export const normalizePhoneDigits = (phone: string) => phone.replace(/\D/g, '');

export class DoctorOtpStore {
  private readonly entries = new Map<string, Entry>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly generate: () => string = () => String(randomInt(0, 1_000_000)).padStart(6, '0'),
  ) {}

  /** Creates (or replaces) the code for this doctor, unless sending too often. */
  issue(subject: OtpSubject): IssueResult {
    const now = this.now();
    this.prune(now);
    const key = keyOf(subject);
    const prev = this.entries.get(key);
    const sends = (prev?.sends ?? []).filter((t) => now - t < HOUR_MS);
    if (prev && now - prev.sentAt < OTP_RESEND_MS) return { ok: false, reason: 'cooldown', retryAt: prev.sentAt + OTP_RESEND_MS };
    if (sends.length >= OTP_MAX_SENDS_PER_HOUR) return { ok: false, reason: 'hourly_limit', retryAt: sends[0] + HOUR_MS };

    const code = this.generate();
    const salt = randomBytes(8).toString('hex');
    this.entries.set(key, {
      hash: hashCode(code, salt),
      salt,
      email: normalizeEmail(subject.email),
      phone: normalizePhoneDigits(subject.phone),
      expiresAt: now + OTP_TTL_MS,
      attempts: 0,
      sentAt: now,
      sends: [...sends, now],
    });
    return { ok: true, code, expiresAt: now + OTP_TTL_MS, resendAt: now + OTP_RESEND_MS };
  }

  /** Withdraws a code that could not be delivered, so the admin can retry at once. */
  cancel(subject: Pick<OtpSubject, 'tenantId' | 'doctorId'>): void {
    const entry = this.entries.get(keyOf(subject));
    if (!entry) return;
    entry.sends.pop();
    entry.sentAt = 0;
    entry.expiresAt = 0;
  }

  /** Checks a code. A correct code is consumed: it cannot be used twice. */
  verify(subject: OtpSubject, code: string): VerifyResult {
    const now = this.now();
    const key = keyOf(subject);
    const entry = this.entries.get(key);
    if (!entry || entry.expiresAt === 0) return { ok: false, reason: 'none' };
    if (entry.expiresAt <= now) return { ok: false, reason: 'expired' };
    if (entry.attempts >= OTP_MAX_ATTEMPTS) return { ok: false, reason: 'too_many_attempts' };
    if (entry.email !== normalizeEmail(subject.email) || entry.phone !== normalizePhoneDigits(subject.phone)) {
      return { ok: false, reason: 'mismatch_target' };
    }

    const given = Buffer.from(hashCode(code.trim(), entry.salt), 'hex');
    const expected = Buffer.from(entry.hash, 'hex');
    if (!/^\d{6}$/.test(code.trim()) || !timingSafeEqual(given, expected)) {
      entry.attempts += 1;
      const attemptsLeft = OTP_MAX_ATTEMPTS - entry.attempts;
      if (attemptsLeft <= 0) {
        entry.expiresAt = 0; // burnt: a new code is needed
        return { ok: false, reason: 'too_many_attempts' };
      }
      return { ok: false, reason: 'wrong_code', attemptsLeft };
    }

    // Single use, but keep the send history so the hourly cap still holds.
    entry.expiresAt = 0;
    entry.hash = '';
    return { ok: true };
  }

  private prune(now: number) {
    if (this.entries.size < 500) return;
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now && entry.sends.every((t) => now - t >= HOUR_MS)) this.entries.delete(key);
    }
  }
}

/** Message shown to the admin for each refusal. */
export function otpFailureMessage(result: Exclude<VerifyResult, { ok: true }> | Exclude<IssueResult, { ok: true }>, now = Date.now()): string {
  switch (result.reason) {
    case 'none':
      return 'No active code. Send a new OTP to the doctor.';
    case 'expired':
      return 'This code has expired. Send a new OTP.';
    case 'mismatch_target':
      return 'The email or mobile number changed after the OTP was sent. Send a new OTP for these details.';
    case 'wrong_code':
      return `Incorrect code. ${result.attemptsLeft} attempt${result.attemptsLeft === 1 ? '' : 's'} left.`;
    case 'too_many_attempts':
      return 'Too many incorrect attempts. Send a new OTP.';
    case 'cooldown':
      return `Please wait ${Math.max(1, Math.ceil((result.retryAt - now) / 1000))} seconds before sending another code.`;
    case 'hourly_limit':
      return `Too many codes sent for this doctor. Try again in ${Math.max(1, Math.ceil((result.retryAt - now) / 60_000))} minutes.`;
  }
}

const globalStore = globalThis as unknown as { __doctorOtpStore?: DoctorOtpStore };

/** The process-wide store (survives Next.js dev reloads). */
export function doctorOtpStore(): DoctorOtpStore {
  return (globalStore.__doctorOtpStore ??= new DoctorOtpStore());
}
