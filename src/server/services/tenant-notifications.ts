/**
 * Admin-bell events that are not derived from another table: a doctor's
 * login being created, and a doctor changing their own password or email.
 * The clinic admin keeps full authority over doctor accounts, so every such
 * change is recorded here and pushed to the admin's open dashboards.
 *
 * Stored in TenantNotification and emitted as a `notification` event on the
 * tenant room, which doctors' own logins never join (see src/lib/realtime.ts).
 * Never throws: a missing table (migration not applied yet) or a socket
 * hiccup must not undo the change that caused the event.
 */

import { triggerRealtimeEvent } from '@/lib/realtime';

import { getLogger, type TenantDb } from '../kernel';

const log = getLogger('tenant-notifications');

export const TENANT_NOTIFICATION_TYPES = ['doctor_login_created', 'doctor_password_changed', 'doctor_email_changed', 'doctor_login_removed'] as const;
export type TenantNotificationType = (typeof TENANT_NOTIFICATION_TYPES)[number];

export interface TenantNotice {
  type: TenantNotificationType;
  title: string;
  body?: string | null;
  href?: string | null;
  actorUserId?: string | null;
}

/** Bell item shape (matches /api/notifications items). */
export interface BellItem {
  id: string;
  type: 'system';
  title: string;
  body: string;
  href?: string;
  at: string;
}

export interface NotifyDeps {
  emit: (tenantId: string, event: string, data: unknown) => void;
  now: () => Date;
}

const defaultDeps: NotifyDeps = { emit: triggerRealtimeEvent, now: () => new Date() };

/** Records the event and pushes it to the admin's bell. Returns whether it was stored. */
export async function notifyAdmins(db: TenantDb, tenantId: string, notice: TenantNotice, deps: NotifyDeps = defaultDeps): Promise<boolean> {
  let stored = false;
  try {
    await db.tenantNotification.create({
      data: {
        tenantId,
        type: notice.type,
        title: notice.title.slice(0, 191),
        body: notice.body ?? null,
        href: notice.href ?? null,
        actorUserId: notice.actorUserId ?? null,
      },
    });
    stored = true;
  } catch (error) {
    log.warn('could not store admin notification', { type: notice.type, err: error });
  }
  try {
    deps.emit(tenantId, 'notification', { type: 'system', title: notice.title, body: notice.body ?? undefined, href: notice.href ?? undefined, at: deps.now().toISOString() });
  } catch (error) {
    log.warn('could not push admin notification', { type: notice.type, err: error });
  }
  return stored;
}

/** The admin's recent doctor-account events for the bell; empty when unavailable. */
export async function adminNotifications(db: TenantDb, since: Date): Promise<BellItem[]> {
  try {
    const rows = await db.tenantNotification.findMany({
      where: { createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, title: true, body: true, href: true, createdAt: true },
    });
    return rows.map((r) => ({ id: `n-${r.id}`, type: 'system', title: r.title, body: r.body ?? '', href: r.href ?? undefined, at: r.createdAt.toISOString() }));
  } catch (error) {
    log.warn('could not read admin notifications', { err: error });
    return [];
  }
}
