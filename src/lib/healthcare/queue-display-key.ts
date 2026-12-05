/**
 * Waiting-room screen links for the live queue (server only).
 *
 * A link is `/queue/<clinicId>.<signature>`: the signature is an HMAC of the
 * clinic id and a per-tenant version number, so a link can't be guessed or
 * forged, needs no database row, and every old link stops working when staff
 * "reset" it (the version in Tenant.settings.queueDisplayVersion goes up).
 *
 * Screens get live updates by joining a socket.io room whose name is also an
 * HMAC (of the tenant id). The name is handed out only with a valid link, and
 * the room carries nothing but "something changed" pings: the screen then
 * re-reads the board through the link.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

function secret(): string {
  const value = process.env.QUEUE_DISPLAY_SECRET || process.env.JWT_SECRET;
  if (value) return value;
  if (process.env.NODE_ENV === 'production') throw new Error('[Security] JWT_SECRET is missing in production.');
  return 'dev_queue_display_secret_change_me';
}

const sign = (data: string) => createHmac('sha256', secret()).update(data).digest('base64url').slice(0, 32);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The display version stored in tenant settings (0 when never reset). */
export function displayVersionOf(settings: unknown): number {
  const v = settings && typeof settings === 'object' ? (settings as Record<string, unknown>).queueDisplayVersion : undefined;
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0;
}

export function queueDisplayKey(clinicId: string, version: number): string {
  return `${clinicId}.${sign(`queue-display:${clinicId}:${version}`)}`;
}

/** The clinic id a key claims; verify it with `isValidQueueDisplayKey` after loading the version. */
export function parseQueueDisplayKey(key: string): { clinicId: string; signature: string } | null {
  const [clinicId, signature, ...rest] = key.split('.');
  if (rest.length || !clinicId || !signature || !UUID.test(clinicId) || !/^[A-Za-z0-9_-]{32}$/.test(signature)) return null;
  return { clinicId: clinicId.toLowerCase(), signature };
}

export function isValidQueueDisplayKey(key: string, version: number): boolean {
  const parsed = parseQueueDisplayKey(key);
  if (!parsed) return false;
  const expected = Buffer.from(queueDisplayKey(parsed.clinicId, version));
  const given = Buffer.from(`${parsed.clinicId}.${parsed.signature}`);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * A patient's own live-queue page: /queue/my/<appointmentId>.<signature>.
 * Shows only that appointment's doctor and date; sent on WhatsApp after booking.
 */
export function patientQueueKey(appointmentId: string): string {
  return `${appointmentId.toLowerCase()}.${sign(`patient-queue:${appointmentId.toLowerCase()}`)}`;
}

export function parsePatientQueueKey(key: string): string | null {
  const parsed = parseQueueDisplayKey(key);
  if (!parsed) return null;
  const expected = Buffer.from(patientQueueKey(parsed.clinicId));
  const given = Buffer.from(`${parsed.clinicId}.${parsed.signature}`);
  return expected.length === given.length && timingSafeEqual(expected, given) ? parsed.clinicId : null;
}

/** Socket.io room that waiting-room screens of a tenant join. server.js accepts only this shape. */
export function queueDisplayRoom(tenantId: string): string {
  return `qd:${createHmac('sha256', secret()).update(`queue-room:${tenantId}`).digest('hex').slice(0, 40)}`;
}
