/**
 * Active sessions (Settings → Profile → Active sessions).
 *
 * Every function takes the signed-in user's id from the auth context and
 * scopes every read and write to it, so one user can neither see nor end
 * another user's sign-ins. An id that is not the caller's is reported as
 * not found, exactly like an id that does not exist.
 */

import {
  deleteUntrackedRefreshTokens,
  listActiveSessions,
  revokeUserSessions,
  type SessionRecord,
} from '@/lib/auth-sessions';
import { describeUserAgent, parseUserAgent, type DeviceKind } from '@/lib/user-agent';

import { ConflictError, NotFoundError } from '../kernel';

export interface SessionView {
  id: string;
  /** "Chrome on Windows" */
  label: string;
  browser: string;
  os: string;
  device: DeviceKind;
  ipAddress: string | null;
  location: string | null;
  createdAt: string;
  lastActiveAt: string;
  isCurrent: boolean;
}

export function toSessionView(row: SessionRecord, currentSessionId: string | null): SessionView {
  const parsed = parseUserAgent(row.userAgent);
  return {
    id: row.id,
    label: describeUserAgent(parsed),
    browser: parsed.browser,
    os: parsed.os,
    device: parsed.device,
    ipAddress: row.ipAddress,
    location: row.location,
    createdAt: row.createdAt.toISOString(),
    lastActiveAt: row.lastActiveAt.toISOString(),
    isCurrent: row.id === currentSessionId,
  };
}

/** The user's live sessions, this device first, then most recently active. */
export async function listSessions(userId: string, currentSessionId: string | null): Promise<SessionView[]> {
  const rows = await listActiveSessions(userId);
  const views = rows.map((row) => toSessionView(row, currentSessionId));
  return views.sort((a, b) => {
    if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
    return b.lastActiveAt.localeCompare(a.lastActiveAt);
  });
}

/**
 * Signs out one of the user's other sessions. This device is signed out
 * through the normal sign-out (`POST /api/auth/logout`), which also clears
 * its cookies.
 */
export async function revokeSession(userId: string, currentSessionId: string | null, sessionId: string): Promise<void> {
  if (currentSessionId && sessionId === currentSessionId) {
    throw new ConflictError('This is the session you are using. Use Sign out to end it.');
  }
  const revoked = await revokeUserSessions(userId, { sessionIds: [sessionId] });
  if (revoked.length === 0) throw new NotFoundError('Session');
}

/** Signs out every session of the user except this one. */
export async function revokeOtherSessions(userId: string, currentSessionId: string | null): Promise<{ revoked: number }> {
  const revoked = await revokeUserSessions(userId, { exceptSessionId: currentSessionId });
  // Devices still holding a refresh token from before sessions were tracked
  // are not listed; end them too. Skipped when this device is one of them,
  // since its token cannot be told apart from theirs.
  const untracked = currentSessionId ? await deleteUntrackedRefreshTokens(userId) : 0;
  return { revoked: revoked.length + untracked };
}
