/**
 * Live queue ("running token") board.
 *
 * Builds each doctor's day from their slot schedule (AppointmentService.daySchedule,
 * the same slots that number the tokens at booking) and the day's
 * appointments, then hands it to the pure `buildQueueBoard`.
 *
 * Status changes are not reimplemented here: "call next" and per-token
 * actions go through `setQueueStatus` (the consultation queue's lifecycle:
 * reinstate rules, consultation start/close, WhatsApp messages, realtime
 * `appointments:changed`). Every such event also pings waiting-room screens
 * (see src/lib/realtime.ts), which re-read the board through their link.
 */

import { z } from 'zod';

import { buildQueueBoard, fromMinutes, maskPatientName, nextToCall, patientView, queueStateOf, toMinutes, toPublicBoard, type QueueBoard } from '@/lib/healthcare/live-queue';
import { displayVersionOf, isValidQueueDisplayKey, parsePatientQueueKey, parseQueueDisplayKey, patientQueueKey, queueDisplayKey, queueDisplayRoom } from '@/lib/healthcare/queue-display-key';
import { ConflictError, ForbiddenError, NotFoundError, systemDb, tenantDb, type AuthContext, type TenantDb } from '../kernel';
import { AppointmentService, CLINIC_TIME_ZONE } from './appointment.service';
import { appointmentsChanged, moveQueueToken, moveTokenSchema, setQueueStatus } from './appointment-board.service';

export { moveQueueToken, moveTokenSchema };
import { localNow } from './availability';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const liveQueueQuerySchema = z.object({
  doctorId: z.string().uuid().optional(),
  date: z.string().regex(DATE).optional(),
});

export const callNextSchema = z.object({
  doctorId: z.string().uuid(),
  /** Close the token(s) being seen as done before calling the next one. */
  completeCurrent: z.boolean().default(false),
  /** Tell the patients on WhatsApp (only those who agreed). */
  notify: z.boolean().default(true),
});

export const publicQueueParams = z.object({ key: z.string().min(40).max(80).regex(/^[0-9a-fA-F-]{36}\.[A-Za-z0-9_-]{32}$/) });
export const publicQueueQuery = z.object({ doctorId: z.string().uuid().optional() });

const drName = (n: string) => (/^dr\.?\s/i.test(n) ? n : `Dr. ${n}`);

async function requireClinic(db: TenantDb) {
  const clinic = await db.clinic.findFirst({ select: { id: true, clinicName: true } });
  if (!clinic) throw new NotFoundError('Clinic', { details: { hint: 'Complete Business Setup first.' } });
  return clinic;
}

/** One doctor's board for a date. */
export async function doctorBoard(db: TenantDb, clinicId: string, doctorId: string, date: string, now = new Date()): Promise<QueueBoard> {
  const [schedule, rows] = await Promise.all([
    AppointmentService.create(db).daySchedule(doctorId, date),
    db.appointment.findMany({
      where: { clinicId, doctorId, appointmentDate: new Date(`${date}T00:00:00Z`) },
      select: {
        id: true,
        appointmentTime: true,
        status: true,
        patientName: true,
        remindersSent: true,
        createdAt: true,
        contact: { select: { name: true } },
        consultation: { select: { status: true, startedAt: true } },
      },
      orderBy: [{ appointmentTime: 'asc' }, { createdAt: 'asc' }],
      take: 500,
    }),
  ]);
  return buildQueueBoard({
    date,
    now: localNow(now, CLINIC_TIME_ZONE),
    slots: schedule.slots,
    closedReason: schedule.closedReason,
    appointments: rows.map((r) => {
      const log = r.remindersSent && typeof r.remindersSent === 'object' && !Array.isArray(r.remindersSent) ? (r.remindersSent as Record<string, unknown>) : {};
      const consultation = r.consultation && r.consultation.status !== 'cancelled' ? r.consultation : null;
      return {
        id: r.id,
        time: r.appointmentTime,
        status: r.status,
        consultationStatus: r.consultation?.status ?? null,
        token: typeof log.token === 'number' ? log.token : null,
        patientName: r.patientName || r.contact?.name || null,
        createdAt: r.createdAt,
        calledAt: consultation?.startedAt ?? null,
      };
    }),
  });
}

/** Staff board: doctors, the chosen doctor's board for the chosen date, and the screen link. */
export async function getLiveQueue(db: TenantDb, tenantId: string, q: z.infer<typeof liveQueueQuerySchema>, now = new Date()) {
  const clinic = await requireClinic(db);
  const today = localNow(now, CLINIC_TIME_ZONE).date;
  const date = q.date ?? today;
  const doctors = await db.doctor.findMany({ where: { clinicId: clinic.id }, select: { id: true, doctorName: true, specialization: true }, orderBy: { doctorName: 'asc' } });
  const doctorId = q.doctorId && doctors.some((d) => d.id === q.doctorId) ? q.doctorId : doctors[0]?.id ?? null;
  if (q.doctorId && doctorId !== q.doctorId) throw new NotFoundError('Doctor');
  const board = doctorId ? await doctorBoard(db, clinic.id, doctorId, date, now) : null;
  const booked = (board?.cells ?? []).flatMap((c) => (c.appointment ? [c.appointment.id] : []));
  const consultations = booked.length
    ? await db.consultation.findMany({ where: { appointmentId: { in: booked }, status: { not: 'cancelled' } }, select: { id: true, appointmentId: true } })
    : [];
  return {
    clinic: { name: clinic.clinicName },
    doctors: doctors.map((d) => ({ id: d.id, name: drName(d.doctorName), specialization: d.specialization })),
    doctorId,
    date,
    today,
    timeZone: CLINIC_TIME_ZONE,
    board,
    display: { path: `/queue/${await displayKeyFor(tenantId, clinic.id)}` },
    /** Appointment id → its consultation, so staff can open the visit from the queue. */
    consultations: Object.fromEntries(consultations.map((c) => [c.appointmentId, c.id])),
    /** Each booked patient's own live-queue page (the link sent on WhatsApp). */
    patientLinks: Object.fromEntries((board?.cells ?? []).flatMap((c) => (c.appointment ? [[c.appointment.id, `/queue/my/${patientQueueKey(c.appointment.id)}`]] : []))),
  };
}

/**
 * Calls the next waiting token in (starts its consultation, messages the
 * patient). With `completeCurrent`, the token(s) being seen are marked done
 * first. Today only: a queue of another day can't be called.
 */
export async function callNext(db: TenantDb, ctx: AuthContext, body: z.infer<typeof callNextSchema>, now = new Date()) {
  if (ctx.doctorId && body.doctorId !== ctx.doctorId) throw new ForbiddenError('You can only call patients from your own queue.');
  const clinic = await requireClinic(db);
  const today = localNow(now, CLINIC_TIME_ZONE).date;
  const board = await doctorBoard(db, clinic.id, body.doctorId, today, now);
  const next = nextToCall(board);

  if (board.serving.length && !body.completeCurrent) {
    throw new ConflictError(`Token ${board.serving[0].token} is still with the doctor. Mark it done first, or use "Done & call next".`);
  }
  const completed: number[] = [];
  if (body.completeCurrent && board.serving[0]) {
    // Only the visit being seen ends; a token already called in after it
    // (opened while it was still in) is the one that goes in next.
    const current = board.serving[0];
    await setQueueStatus(db, ctx, current.appointment!.id, { status: 'completed', notify: body.notify });
    completed.push(current.token);
    const alreadyCalled = board.serving[1];
    if (alreadyCalled) return { called: { token: alreadyCalled.token, time: alreadyCalled.time, appointmentId: alreadyCalled.appointment!.id }, completed, messaged: false };
  }
  if (!next) {
    if (completed.length) return { called: null, completed, messaged: false };
    throw new ConflictError('Nobody is waiting in this queue.');
  }
  const res = await setQueueStatus(db, ctx, next.appointment!.id, { status: 'in_progress', notify: body.notify });
  return { called: { token: next.token, time: next.time, appointmentId: next.appointment!.id }, completed, messaged: res.messaged };
}

// ── waiting-room screen ─────────────────────────────────────────────

async function tenantDisplayVersion(tenantId: string): Promise<number> {
  const tenant = await systemDb.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } });
  return displayVersionOf(tenant?.settings);
}

async function displayKeyFor(tenantId: string, clinicId: string): Promise<string> {
  return queueDisplayKey(clinicId, await tenantDisplayVersion(tenantId));
}

/** Makes every screen link issued so far stop working and returns the new one. */
export async function resetDisplayLink(db: TenantDb, tenantId: string) {
  const clinic = await requireClinic(db);
  const tenant = await systemDb.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } });
  const settings = tenant?.settings && typeof tenant.settings === 'object' && !Array.isArray(tenant.settings) ? (tenant.settings as Record<string, unknown>) : {};
  const version = displayVersionOf(settings) + 1;
  await systemDb.tenant.update({ where: { id: tenantId }, data: { settings: { ...settings, queueDisplayVersion: version } as never } });
  appointmentsChanged(tenantId, { kind: 'queue_display_reset' });
  return { path: `/queue/${queueDisplayKey(clinic.id, version)}` };
}

// A few screens re-reading on the same ping share one read.
const publicCache = new Map<string, { at: number; value: Promise<unknown> }>();
const PUBLIC_CACHE_MS = 1500;

/**
 * Read-only boards for a waiting-room screen: today, every doctor consulting
 * today (or one doctor), patient names reduced to first name + initial.
 */
export async function publicQueue(key: string, doctorId?: string, now = new Date()) {
  const cacheKey = `${key}|${doctorId ?? ''}`;
  const hit = publicCache.get(cacheKey);
  if (hit && now.getTime() - hit.at < PUBLIC_CACHE_MS) return hit.value;
  const value = readPublicQueue(key, doctorId, now);
  publicCache.set(cacheKey, { at: now.getTime(), value });
  value.catch(() => publicCache.delete(cacheKey));
  if (publicCache.size > 500) for (const [k, v] of publicCache) if (now.getTime() - v.at > PUBLIC_CACHE_MS) publicCache.delete(k);
  return value;
}

async function readPublicQueue(key: string, doctorId: string | undefined, now: Date) {
  const parsed = parseQueueDisplayKey(key);
  const notFound = () => new NotFoundError('Queue screen', { details: { hint: 'This screen link is invalid or was reset. Ask the clinic for the current link.' } });
  if (!parsed) throw notFound();
  const clinic = await systemDb.clinic.findUnique({
    where: { id: parsed.clinicId },
    select: { id: true, tenantId: true, clinicName: true, tenant: { select: { isActive: true, settings: true } } },
  });
  if (!clinic || !clinic.tenant?.isActive || !isValidQueueDisplayKey(key, displayVersionOf(clinic.tenant.settings))) throw notFound();

  const db = tenantDb(clinic.tenantId);
  const local = localNow(now, CLINIC_TIME_ZONE);
  const doctors = await db.doctor.findMany({
    where: { clinicId: clinic.id, ...(doctorId ? { id: doctorId } : {}) },
    select: { id: true, doctorName: true, specialization: true },
    orderBy: { doctorName: 'asc' },
  });
  const boards = await Promise.all(
    doctors.map(async (d) => ({ id: d.id, name: drName(d.doctorName), specialization: d.specialization, board: toPublicBoard(await doctorBoard(db, clinic.id, d.id, local.date, now)) })),
  );
  return {
    clinic: { name: clinic.clinicName },
    date: local.date,
    timeZone: CLINIC_TIME_ZONE,
    serverTime: now.toISOString(),
    room: queueDisplayRoom(clinic.tenantId),
    // A doctor with no slots and no patients today stays off the screen.
    doctors: boards.filter((b) => doctorId || b.board.cells.length > 0),
  };
}

// ── a patient's own page (link sent on WhatsApp after booking) ──────

export const patientQueueParams = publicQueueParams;

/**
 * The live queue for one appointment: its doctor and date only, the
 * patient's own token highlighted, everyone else as bare token numbers.
 */
export async function patientQueue(key: string, now = new Date()) {
  const cacheKey = `p|${key}`;
  const hit = publicCache.get(cacheKey);
  if (hit && now.getTime() - hit.at < PUBLIC_CACHE_MS) return hit.value;
  const value = readPatientQueue(key, now);
  publicCache.set(cacheKey, { at: now.getTime(), value });
  value.catch(() => publicCache.delete(cacheKey));
  return value;
}

async function readPatientQueue(key: string, now: Date) {
  const notFound = () => new NotFoundError('Appointment', { details: { hint: 'This link is invalid or the appointment no longer exists. Contact the clinic for help.' } });
  const appointmentId = parsePatientQueueKey(key);
  if (!appointmentId) throw notFound();
  const appt = await systemDb.appointment.findUnique({
    where: { id: appointmentId },
    select: {
      id: true,
      clinicId: true,
      doctorId: true,
      appointmentDate: true,
      appointmentTime: true,
      status: true,
      patientName: true,
      remindersSent: true,
      contact: { select: { name: true } },
      consultation: { select: { status: true } },
      doctor: { select: { doctorName: true, specialization: true } },
      clinic: { select: { tenantId: true, clinicName: true, tenant: { select: { isActive: true } } } },
    },
  });
  if (!appt || !appt.clinic.tenant?.isActive) throw notFound();

  const date = appt.appointmentDate.toISOString().slice(0, 10);
  const local = localNow(now, CLINIC_TIME_ZONE);
  const board = appt.doctorId ? await doctorBoard(tenantDb(appt.clinic.tenantId), appt.clinicId, appt.doctorId, date, now) : null;
  const view = board ? patientView(board, appt.id, local.minutes) : null;
  const log = appt.remindersSent && typeof appt.remindersSent === 'object' && !Array.isArray(appt.remindersSent) ? (appt.remindersSent as Record<string, unknown>) : {};
  // Cancelled visits free their slot, so they are not on the board: describe them from the row.
  const you = view?.you ?? {
    token: typeof log.token === 'number' ? log.token : null,
    time: appt.appointmentTime.slice(0, 5),
    end: fromMinutes(toMinutes(appt.appointmentTime) + 15),
    state: queueStateOf({ status: appt.status, consultationStatus: appt.consultation?.status ?? null }),
  };
  return {
    clinic: { name: appt.clinic.clinicName },
    doctor: appt.doctor ? { name: drName(appt.doctor.doctorName), specialization: appt.doctor.specialization } : null,
    patient: { name: maskPatientName(appt.patientName || appt.contact?.name) },
    today: local.date,
    timeZone: CLINIC_TIME_ZONE,
    serverTime: now.toISOString(),
    room: queueDisplayRoom(appt.clinic.tenantId),
    ...(view ?? { date, when: date === local.date ? 'today' : date < local.date ? 'past' : 'future', nowServing: null, ahead: 0, position: null, expectedAt: null, delayMinutes: null, tokens: [], counts: { waiting: 0, done: 0, booked: 0 } }),
    you,
  };
}
