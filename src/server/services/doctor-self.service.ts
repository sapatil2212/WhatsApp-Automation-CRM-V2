/**
 * The signed-in doctor's own dashboard and account.
 *
 *   overview  — KPIs, a daily series and today's queue, all read through
 *               the doctor-scoped client, so only this doctor's data counts.
 *   account   — change sign-in email or password. Both need the current
 *               password, and both notify the clinic admin, who keeps full
 *               authority over doctor accounts.
 */

import { z } from 'zod';

import { hashPassword, verifyPassword } from '@/lib/auth';
import { revokeUserSessions } from '@/lib/auth-sessions';

import { ConflictError, ForbiddenError, getLogger, NotFoundError, systemDb, ValidationError, type AuthContext, type TenantDb } from '../kernel';
import { CLINIC_TIME_ZONE } from './appointment.service';
import { localNow } from './availability';
import { normalizeEmail } from './doctor-login-otp';
import { notifyAdmins } from './tenant-notifications';

const log = getLogger('doctor-self');
const DAY = 86_400_000;
const drName = (n: string) => (/^dr\.?\s/i.test(n) ? n : `Dr. ${n}`);

function requireDoctor(ctx: AuthContext): string {
  if (!ctx.doctorId) throw new ForbiddenError('This is available to doctors’ own logins only.');
  return ctx.doctorId;
}

// ── overview ─────────────────────────────────────────────────────────

export const overviewQuerySchema = z.object({ days: z.coerce.number().int().refine((n) => [7, 30, 90].includes(n)).default(30) });

/** Percentage change, rounded; 0 when there is no previous period to compare with. */
export function trend(current: number, previous: number): number {
  if (previous === 0) return current > 0 ? 100 : 0;
  return Math.round(((current - previous) / previous) * 100);
}

/** YYYY-MM-DD keys for the `days` calendar days ending on `today` (inclusive). */
export function dayKeys(today: string, days: number): string[] {
  const end = new Date(`${today}T00:00:00Z`).getTime();
  return Array.from({ length: days }, (_, i) => new Date(end - (days - 1 - i) * DAY).toISOString().slice(0, 10));
}

export async function doctorOverview(db: TenantDb, ctx: AuthContext, query: z.infer<typeof overviewQuerySchema>, now = new Date()) {
  const doctorId = requireDoctor(ctx);
  const today = localNow(now, CLINIC_TIME_ZONE).date;
  const days = dayKeys(today, query.days);
  const first = new Date(`${days[0]}T00:00:00Z`);
  const prevFirst = new Date(first.getTime() - query.days * DAY);
  const todayDate = new Date(`${today}T00:00:00Z`);

  // Every query runs on the doctor-scoped client: no doctorId filter is
  // needed here, and none could widen it.
  const [doctor, inRange, prevCount, byStatus, upcoming, todays, consultsDone, rxCount, patients] = await Promise.all([
    db.doctor.findFirst({ select: { id: true, doctorName: true, specialization: true } }),
    db.appointment.findMany({ where: { appointmentDate: { gte: first, lte: todayDate } }, select: { appointmentDate: true, status: true } }),
    db.appointment.count({ where: { appointmentDate: { gte: prevFirst, lt: first } } }),
    db.appointment.groupBy({ by: ['status'], where: { appointmentDate: { gte: first } }, _count: { _all: true } }),
    db.appointment.findMany({
      where: { appointmentDate: { gt: todayDate }, status: { not: 'cancelled' } },
      orderBy: [{ appointmentDate: 'asc' }, { appointmentTime: 'asc' }],
      take: 6,
      select: { id: true, appointmentDate: true, appointmentTime: true, patientName: true, remindersSent: true, contact: { select: { name: true } } },
    }),
    db.appointment.findMany({
      where: { appointmentDate: todayDate, status: { not: 'cancelled' } },
      orderBy: [{ appointmentTime: 'asc' }],
      take: 200,
      select: { id: true, appointmentTime: true, status: true, patientName: true, remindersSent: true, contact: { select: { name: true } }, consultation: { select: { id: true, status: true } } },
    }),
    db.consultation.findMany({ where: { status: 'completed', completedAt: { gte: first } }, select: { completedAt: true } }),
    db.prescription.count({ where: { status: 'finalized', finalizedAt: { gte: first } } }),
    db.appointment.findMany({ where: { appointmentDate: { gte: first, lte: todayDate }, status: { not: 'cancelled' } }, distinct: ['contactId'], select: { contactId: true } }),
  ]);
  if (!doctor || doctor.id !== doctorId) throw new NotFoundError('Doctor');

  const index = new Map(days.map((d, i) => [d, i]));
  const appointmentsPerDay = days.map(() => 0);
  for (const a of inRange) {
    const i = index.get(a.appointmentDate.toISOString().slice(0, 10));
    if (i !== undefined && a.status !== 'cancelled') appointmentsPerDay[i] += 1;
  }
  const consultationsPerDay = days.map(() => 0);
  for (const c of consultsDone) {
    if (!c.completedAt) continue;
    const i = index.get(localNow(c.completedAt, CLINIC_TIME_ZONE).date);
    if (i !== undefined) consultationsPerDay[i] += 1;
  }

  const tokenOf = (r: unknown) => {
    const log = r && typeof r === 'object' && !Array.isArray(r) ? (r as Record<string, unknown>) : {};
    return typeof log.token === 'number' || typeof log.token === 'string' ? log.token : null;
  };
  const todayRows = todays.map((a) => {
    const consult = a.consultation && a.consultation.status !== 'cancelled' ? a.consultation : null;
    const state = a.status === 'completed' ? 'done' : a.status === 'no_show' ? 'no_show' : consult?.status === 'in_progress' ? 'with_doctor' : 'waiting';
    return { id: a.id, time: a.appointmentTime, name: a.patientName || a.contact?.name || 'Patient', token: tokenOf(a.remindersSent), state, consultationId: consult?.id ?? null };
  });
  const booked = inRange.filter((a) => a.status !== 'cancelled').length;

  return {
    doctor: { id: doctor.id, name: drName(doctor.doctorName), specialization: doctor.specialization },
    range: query.days,
    today,
    kpis: {
      appointments: { total: booked, trend: trend(booked, prevCount), upcoming: upcoming.length },
      today: {
        total: todayRows.length,
        waiting: todayRows.filter((r) => r.state === 'waiting').length,
        withDoctor: todayRows.filter((r) => r.state === 'with_doctor').length,
        done: todayRows.filter((r) => r.state === 'done').length,
      },
      consultations: consultsDone.length,
      prescriptions: rxCount,
      patients: patients.length,
    },
    series: { days, appointments: appointmentsPerDay, consultations: consultationsPerDay },
    byStatus: byStatus.map((s) => ({ label: s.status, value: s._count._all })),
    todayQueue: todayRows,
    upcoming: upcoming.map((u) => ({ id: u.id, date: u.appointmentDate.toISOString().slice(0, 10), time: u.appointmentTime, name: u.patientName || u.contact?.name || 'Patient', token: tokenOf(u.remindersSent) })),
  };
}

// ── account ──────────────────────────────────────────────────────────

export const changeEmailSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(191),
  currentPassword: z.string().min(1, 'Enter your current password.').max(200),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password.').max(200),
  newPassword: z.string().max(200),
});

/** Password rules for doctor accounts. Returns the problem, or null when acceptable. */
export function passwordProblem(password: string, context: { email?: string; current?: string } = {}): string | null {
  if (password.length < 8) return 'Use at least 8 characters.';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'Use both letters and numbers.';
  if (context.current && password === context.current) return 'Choose a password different from the current one.';
  if (context.email && password.toLowerCase().includes(context.email.split('@')[0].toLowerCase())) return 'Do not use your email name in the password.';
  return null;
}

export interface AccountDeps {
  users: {
    find: (userId: string) => Promise<{ id: string; email: string; passwordHash: string } | null>;
    findByEmail: (email: string) => Promise<{ id: string } | null>;
    updateEmail: (userId: string, email: string) => Promise<void>;
    updatePassword: (userId: string, passwordHash: string) => Promise<void>;
  };
  verify: (password: string, hash: string) => Promise<boolean>;
  hash: (password: string) => Promise<string>;
  /** Signs out the doctor's other devices after a credential change. */
  endOtherSessions: (userId: string, keepSessionId: string | null | undefined) => Promise<void>;
  notify: typeof notifyAdmins;
}

const accountDeps: AccountDeps = {
  users: {
    // systemDb justification: User is a global table; every call is keyed by ctx.userId.
    find: (userId) => systemDb.user.findUnique({ where: { id: userId }, select: { id: true, email: true, passwordHash: true } }),
    findByEmail: (email) => systemDb.user.findUnique({ where: { email }, select: { id: true } }),
    updateEmail: async (userId, email) => {
      await systemDb.$transaction([
        systemDb.user.update({ where: { id: userId }, data: { email } }),
        systemDb.profile.updateMany({ where: { userId }, data: { email } }),
      ]);
    },
    updatePassword: async (userId, passwordHash) => {
      await systemDb.user.update({ where: { id: userId }, data: { passwordHash } });
    },
  },
  verify: verifyPassword,
  hash: hashPassword,
  endOtherSessions: async (userId, keep) => {
    await revokeUserSessions(userId, keep ? { exceptSessionId: keep } : {});
  },
  notify: notifyAdmins,
};

async function loadAccount(db: TenantDb, ctx: AuthContext, deps: AccountDeps) {
  requireDoctor(ctx);
  const [user, doctor] = await Promise.all([deps.users.find(ctx.userId), db.doctor.findFirst({ select: { id: true, doctorName: true } })]);
  if (!user || !doctor) throw new NotFoundError('Account');
  return { user, doctor };
}

export async function getDoctorAccount(db: TenantDb, ctx: AuthContext, deps: AccountDeps = accountDeps) {
  const { user, doctor } = await loadAccount(db, ctx, deps);
  return { email: user.email, doctor: { id: doctor.id, name: drName(doctor.doctorName) } };
}

export async function changeDoctorEmail(db: TenantDb, ctx: AuthContext, body: z.infer<typeof changeEmailSchema>, deps: AccountDeps = accountDeps) {
  const { user, doctor } = await loadAccount(db, ctx, deps);
  if (!(await deps.verify(body.currentPassword, user.passwordHash))) throw new ValidationError('Your current password is incorrect.', { details: { field: 'currentPassword' } });
  const email = normalizeEmail(body.email);
  if (email === user.email.toLowerCase()) throw new ValidationError('That is already your sign-in email.', { details: { field: 'email' } });
  if (await deps.users.findByEmail(email)) throw new ConflictError('An account with this email already exists.', { details: { field: 'email' } });

  await deps.users.updateEmail(user.id, email);
  // The doctor directory shows the doctor's email too; keep it in step.
  await db.doctorDetail.upsert({ where: { doctorId: doctor.id }, create: { doctorId: doctor.id, email }, update: { email } }).catch((error: unknown) => log.warn('could not update directory email', { err: error }));
  await deps.endOtherSessions(user.id, ctx.sessionId).catch((error: unknown) => log.warn('could not end other sessions', { err: error }));
  await deps.notify(db, ctx.tenantId, {
    type: 'doctor_email_changed',
    title: `${drName(doctor.doctorName)} changed their sign-in email`,
    body: `${user.email} → ${email}`,
    href: '/healthcare/setup',
    actorUserId: ctx.userId,
  });
  log.info('doctor email changed', { doctorId: doctor.id });
  return { email };
}

export async function changeDoctorPassword(db: TenantDb, ctx: AuthContext, body: z.infer<typeof changePasswordSchema>, deps: AccountDeps = accountDeps) {
  const { user, doctor } = await loadAccount(db, ctx, deps);
  if (!(await deps.verify(body.currentPassword, user.passwordHash))) throw new ValidationError('Your current password is incorrect.', { details: { field: 'currentPassword' } });
  const problem = passwordProblem(body.newPassword, { email: user.email, current: body.currentPassword });
  if (problem) throw new ValidationError(problem, { details: { field: 'newPassword' } });

  await deps.users.updatePassword(user.id, await deps.hash(body.newPassword));
  await deps.endOtherSessions(user.id, ctx.sessionId).catch((error: unknown) => log.warn('could not end other sessions', { err: error }));
  // Every password change reaches the admin, who keeps authority over doctor accounts.
  await deps.notify(db, ctx.tenantId, {
    type: 'doctor_password_changed',
    title: `${drName(doctor.doctorName)} changed their password`,
    body: `Sign-in: ${user.email}`,
    href: '/healthcare/setup',
    actorUserId: ctx.userId,
  });
  log.info('doctor password changed', { doctorId: doctor.id });
  return { changed: true };
}
