/**
 * A doctor's own login, created by the clinic admin from the doctor form.
 *
 *   1. The admin enters the doctor's email and mobile and asks for an OTP;
 *      it is sent to that mobile on the clinic's WhatsApp number.
 *   2. The doctor reads the code back; the admin enters it.
 *   3. Only then is the account registered: a User with role "doctor" in
 *      the clinic's tenant, linked through Doctor.userId, with a random
 *      temporary password that is emailed to the doctor.
 *
 * The doctor then signs in on the normal /login page and sees only the
 * doctor dashboard (src/lib/auth/doctor-access.ts), with data narrowed to
 * them (src/server/kernel/doctor-scope.ts). The admin can remove the login
 * at any time; that deletes the account and ends its sessions.
 */

import { randomInt } from 'node:crypto';

import { z } from 'zod';

import { hashPassword } from '@/lib/auth';
import { revokeUserSessions } from '@/lib/auth-sessions';
import { DOCTOR_ROLE, isDoctorRole } from '@/lib/auth/doctor-access';
import { sendSystemEmail } from '@/lib/email/smtp';
import { emailButton, emailDetails, emailHeading, emailLayout, emailNote, emailSubtitle } from '@/lib/email/template';

import {
  ConflictError,
  ExternalApiError,
  ForbiddenError,
  getLogger,
  NotFoundError,
  systemDb,
  ValidationError,
  type AuthContext,
  type TenantDb,
} from '../kernel';
import { publicSiteUrl } from '../site-origin';
import { doctorOtpStore, normalizeEmail, otpFailureMessage, type DoctorOtpStore } from './doctor-login-otp';
import { normalizeBookingPhone } from './public-booking.service';
import { notifyAdmins } from './tenant-notifications';
import { WhatsappTransport } from './whatsapp-transport';

const log = getLogger('doctor-login');

// ── rules ────────────────────────────────────────────────────────────

export const loginTargetSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(191),
  phone: z.string().trim().min(7, 'Enter the doctor’s mobile number.').max(32),
});
export const createLoginSchema = loginTargetSchema.extend({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code.') });

/** Who may create or remove doctor logins: the clinic admin, never a doctor or the front desk. */
const CANNOT_MANAGE = new Set(['doctor', 'receptionist', 'support', 'agent', 'staff']);
export function assertCanManageDoctorLogins(ctx: Pick<AuthContext, 'role' | 'doctorId'>): void {
  if (ctx.doctorId || CANNOT_MANAGE.has(ctx.role)) throw new ForbiddenError('Only the clinic admin can manage doctor logins.');
}

/** Normalized email and E.164 mobile (Indian numbers may omit +91), or a field error. */
export function normalizeLoginTarget(input: { email: string; phone: string }): { email: string; phone: string } {
  const email = normalizeEmail(input.email);
  if (!z.string().email().safeParse(email).success) throw new ValidationError('Enter a valid email address.', { details: { field: 'email' } });
  const phone = normalizeBookingPhone(input.phone, '91');
  if (!phone) throw new ValidationError('Enter a valid mobile number with country code.', { details: { field: 'phone' } });
  return { email, phone };
}

/** Readable temporary password: no look-alike characters, always letters + digits. */
export function generateTemporaryPassword(length = 12, pick: (max: number) => number = (max) => randomInt(0, max)): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const all = letters + digits;
  const chars = [letters[pick(letters.length)], digits[pick(digits.length)]];
  while (chars.length < length) chars.push(all[pick(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

/** "+91 ••••••3210" for messages to the admin: enough to recognise the number. */
export function maskPhone(e164: string): string {
  const d = e164.replace(/\D/g, '');
  if (d.length <= 4) return d;
  const country = d.length > 10 ? `+${d.slice(0, d.length - 10)} ` : '';
  return `${country}••••••${d.slice(-4)}`;
}

const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const drName = (n: string) => (/^dr\.?\s/i.test(n) ? n : `Dr. ${n}`);

// ── dependencies (replaced in tests) ─────────────────────────────────

export interface OtpDelivery {
  channel: 'template' | 'text';
}

export interface DoctorLoginDeps {
  otp: DoctorOtpStore;
  sendOtp: (db: TenantDb, input: { phone: string; code: string; clinicName: string }) => Promise<OtpDelivery>;
  emailCredentials: (input: { to: string; doctorName: string; clinicName: string; password: string; loginUrl: string }) => Promise<void>;
  hash: (password: string) => Promise<string>;
  newPassword: () => string;
  /** Unscoped user store: email uniqueness and account creation span tenants. */
  users: {
    findByEmail: (email: string) => Promise<{ id: string } | null>;
    createDoctorUser: (input: { email: string; passwordHash: string; tenantId: string; fullName: string; phone: string; businessName: string | null; businessType: string | null }) => Promise<{ id: string }>;
    deleteUser: (userId: string) => Promise<void>;
    findUser: (userId: string) => Promise<{ id: string; email: string; role: string; createdAt: Date } | null>;
  };
  endSessions: (userId: string) => Promise<void>;
  loginUrl: () => string;
}

/**
 * The OTP goes to the doctor's WhatsApp from the clinic's connected number.
 * An approved Authentication template (Templates page) delivers at any time;
 * without one, a plain text message reaches the doctor only if they have
 * messaged the clinic in the last 24 hours, which the admin is told.
 */
async function sendOtpOnWhatsapp(db: TenantDb, input: { phone: string; code: string; clinicName: string }): Promise<OtpDelivery> {
  const transport = await WhatsappTransport.forTenant(db);
  if (!transport) throw new ValidationError('Connect the clinic’s WhatsApp number under Integrations to send the OTP.');
  const template = await db.messageTemplate.findFirst({
    where: { category: { in: ['Authentication', 'AUTHENTICATION'] }, status: 'Approved' },
    orderBy: { updatedAt: 'desc' },
    select: { name: true, language: true },
  });
  if (template) {
    await transport.sendTemplate({
      to: input.phone,
      templateName: template.name,
      language: template.language,
      params: [input.code],
      // Authentication templates take the code in the body and in the copy-code button.
      components: [
        { type: 'body', parameters: [{ type: 'text', text: input.code }] },
        { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: input.code }] },
      ],
    });
    return { channel: 'template' };
  }
  await transport.sendText({
    to: input.phone,
    text: `${input.code} is your verification code for your ${input.clinicName} doctor login. It expires in 10 minutes. Do not share this code with anyone.`,
  });
  return { channel: 'text' };
}

async function emailCredentials(input: { to: string; doctorName: string; clinicName: string; password: string; loginUrl: string }): Promise<void> {
  const name = escapeHtml(input.doctorName);
  const clinic = escapeHtml(input.clinicName);
  const html = emailLayout({
    title: `Your ${input.clinicName} doctor login`,
    preview: `Sign in to ${input.clinicName} with your new doctor account`,
    contentHtml:
      emailHeading(`Welcome, ${name}`) +
      emailSubtitle(`${clinic} has created your doctor login. Sign in to see your appointments, live queue, consultations and patients.`) +
      emailDetails([
        { label: 'Sign-in page', value: escapeHtml(input.loginUrl) },
        { label: 'Email', value: escapeHtml(input.to) },
        { label: 'Temporary password', value: escapeHtml(input.password), highlight: true },
      ]) +
      emailButton(input.loginUrl, 'Sign in') +
      emailNote('Change this password after you sign in: Settings → Password. Your clinic admin is notified when your password changes.'),
  });
  await sendSystemEmail({
    to: input.to,
    subject: `Your ${input.clinicName} doctor login`,
    text: `${input.doctorName}, ${input.clinicName} has created your doctor login.\nSign in: ${input.loginUrl}\nEmail: ${input.to}\nTemporary password: ${input.password}\nChange this password after you sign in (Settings).`,
    html,
  });
}

const defaultDeps: DoctorLoginDeps = {
  otp: doctorOtpStore(),
  sendOtp: sendOtpOnWhatsapp,
  emailCredentials,
  hash: hashPassword,
  newPassword: () => generateTemporaryPassword(),
  users: {
    // systemDb justification: User is a global table (email is unique across tenants).
    findByEmail: (email) => systemDb.user.findUnique({ where: { email }, select: { id: true } }),
    createDoctorUser: (u) =>
      systemDb.user.create({
        data: {
          email: u.email,
          passwordHash: u.passwordHash,
          role: DOCTOR_ROLE,
          // The admin created it and the mobile was just verified by OTP.
          isVerified: true,
          isEmailVerified: true,
          profile: {
            create: {
              tenantId: u.tenantId,
              email: u.email,
              fullName: u.fullName,
              role: DOCTOR_ROLE,
              phoneNumber: u.phone,
              businessName: u.businessName,
              businessType: u.businessType,
              betaFeatures: [],
            },
          },
        },
        select: { id: true },
      }),
    deleteUser: async (userId) => {
      await systemDb.user.deleteMany({ where: { id: userId, role: DOCTOR_ROLE } });
    },
    findUser: (userId) => systemDb.user.findUnique({ where: { id: userId }, select: { id: true, email: true, role: true, createdAt: true } }),
  },
  endSessions: async (userId) => {
    await revokeUserSessions(userId);
  },
  loginUrl: () => `${publicSiteUrl() || ''}/login`,
};

// ── operations ───────────────────────────────────────────────────────

async function loadDoctor(db: TenantDb, doctorId: string) {
  const doctor = await db.doctor.findFirst({
    where: { id: doctorId },
    select: { id: true, doctorName: true, userId: true, clinic: { select: { clinicName: true } } },
  });
  if (!doctor) throw new NotFoundError('Doctor');
  return doctor;
}

export interface LoginStatus {
  /** False until the doctor-logins migration is applied. */
  available: boolean;
  login: { email: string; createdAt: string } | null;
}

export async function getLoginStatus(db: TenantDb, ctx: AuthContext, doctorId: string, deps: DoctorLoginDeps = defaultDeps): Promise<LoginStatus> {
  assertCanManageDoctorLogins(ctx);
  let doctor: Awaited<ReturnType<typeof loadDoctor>>;
  try {
    doctor = await loadDoctor(db, doctorId);
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    log.warn('doctor login status unavailable (migration pending?)', { err: error });
    return { available: false, login: null };
  }
  const user = doctor.userId ? await deps.users.findUser(doctor.userId) : null;
  return { available: true, login: user && isDoctorRole(user.role) ? { email: user.email, createdAt: user.createdAt.toISOString() } : null };
}

/** Step 1: checks the details and sends the code to the doctor's WhatsApp. */
export async function sendLoginOtp(db: TenantDb, ctx: AuthContext, doctorId: string, body: z.infer<typeof loginTargetSchema>, deps: DoctorLoginDeps = defaultDeps) {
  assertCanManageDoctorLogins(ctx);
  const target = normalizeLoginTarget(body);
  const doctor = await loadDoctor(db, doctorId);
  if (doctor.userId) throw new ConflictError(`${drName(doctor.doctorName)} already has a login.`);
  if (await deps.users.findByEmail(target.email)) throw new ConflictError('An account with this email already exists. Use a different email.', { details: { field: 'email' } });

  const issued = deps.otp.issue({ tenantId: ctx.tenantId, doctorId, ...target });
  if (!issued.ok) throw new ConflictError(otpFailureMessage(issued), { details: { reason: issued.reason, retryAt: new Date(issued.retryAt).toISOString() } });

  let delivery: OtpDelivery;
  try {
    delivery = await deps.sendOtp(db, { phone: target.phone, code: issued.code, clinicName: doctor.clinic.clinicName });
  } catch (error) {
    deps.otp.cancel({ tenantId: ctx.tenantId, doctorId });
    if (error instanceof ValidationError) throw error;
    log.warn('doctor login OTP not sent', { doctorId, err: error });
    throw new ExternalApiError('WhatsApp', 'The OTP could not be sent on WhatsApp. Check the mobile number and the clinic’s WhatsApp connection, then try again.', { cause: error });
  }
  log.info('doctor login OTP sent', { doctorId, channel: delivery.channel, by: ctx.userId });
  return {
    sentTo: maskPhone(target.phone),
    channel: delivery.channel,
    expiresAt: new Date(issued.expiresAt).toISOString(),
    resendAt: new Date(issued.resendAt).toISOString(),
  };
}

/** Step 2: verifies the code, then registers the account and emails the credentials. */
export async function createDoctorLogin(db: TenantDb, ctx: AuthContext, doctorId: string, body: z.infer<typeof createLoginSchema>, deps: DoctorLoginDeps = defaultDeps) {
  assertCanManageDoctorLogins(ctx);
  const target = normalizeLoginTarget(body);
  const doctor = await loadDoctor(db, doctorId);
  if (doctor.userId) throw new ConflictError(`${drName(doctor.doctorName)} already has a login.`);

  const verified = deps.otp.verify({ tenantId: ctx.tenantId, doctorId, ...target }, body.code);
  if (!verified.ok) throw new ValidationError(otpFailureMessage(verified), { details: { field: 'code', reason: verified.reason } });

  if (await deps.users.findByEmail(target.email)) throw new ConflictError('An account with this email already exists. Use a different email.', { details: { field: 'email' } });

  // The tenant's profile carries the business type the dashboard uses to show the clinic menus.
  const owner = await db.profile.findFirst({ where: { userId: ctx.userId }, select: { businessName: true, businessType: true } });
  const password = deps.newPassword();
  const user = await deps.users.createDoctorUser({
    email: target.email,
    passwordHash: await deps.hash(password),
    tenantId: ctx.tenantId,
    fullName: drName(doctor.doctorName),
    phone: target.phone,
    businessName: owner?.businessName ?? doctor.clinic.clinicName,
    businessType: owner?.businessType ?? 'healthcare',
  });

  // Link only if still unlinked, so two admins racing cannot attach two accounts.
  const linked = await db.doctor.updateMany({ where: { id: doctorId, userId: null }, data: { userId: user.id } });
  if (linked.count !== 1) {
    await deps.users.deleteUser(user.id);
    throw new ConflictError(`${drName(doctor.doctorName)} already has a login.`);
  }
  // Keep the directory's contact details in step with the verified ones.
  await db.doctorDetail.upsert({ where: { doctorId }, create: { doctorId, email: target.email, phone: target.phone }, update: { email: target.email, phone: target.phone } });

  let emailed = true;
  try {
    await deps.emailCredentials({ to: target.email, doctorName: drName(doctor.doctorName), clinicName: doctor.clinic.clinicName, password, loginUrl: deps.loginUrl() });
  } catch (error) {
    emailed = false;
    log.warn('doctor credentials email failed', { doctorId, err: error });
  }

  await notifyAdmins(db, ctx.tenantId, {
    type: 'doctor_login_created',
    title: `Login created for ${drName(doctor.doctorName)}`,
    body: `${target.email} · mobile verified`,
    href: '/healthcare/setup',
    actorUserId: ctx.userId,
  });
  log.info('doctor login created', { doctorId, by: ctx.userId, emailed });

  return {
    email: target.email,
    emailed,
    // Shown to the admin only when the email could not be sent, so the doctor can still sign in.
    temporaryPassword: emailed ? undefined : password,
  };
}

/** Removes a doctor's login: the account is deleted and its sessions end at once. */
export async function removeDoctorLogin(db: TenantDb, ctx: AuthContext, doctorId: string, deps: DoctorLoginDeps = defaultDeps) {
  assertCanManageDoctorLogins(ctx);
  const doctor = await loadDoctor(db, doctorId);
  if (!doctor.userId) throw new NotFoundError('Doctor login');
  const userId = doctor.userId;
  await db.doctor.updateMany({ where: { id: doctorId, userId }, data: { userId: null } });
  await deps.endSessions(userId).catch((error: unknown) => log.warn('could not end doctor sessions', { err: error }));
  await deps.users.deleteUser(userId);
  await notifyAdmins(db, ctx.tenantId, {
    type: 'doctor_login_removed',
    title: `Login removed for ${drName(doctor.doctorName)}`,
    href: '/healthcare/setup',
    actorUserId: ctx.userId,
  });
  log.info('doctor login removed', { doctorId, by: ctx.userId });
  return { removed: true };
}
