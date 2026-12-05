/**
 * Sign-in session store (`UserSession`).
 *
 * Every sign-in creates one row; its id travels in both JWTs as `sid`.
 * Access tokens stay short-lived JWTs, but a request carrying a `sid` is only
 * accepted while that row is neither revoked nor expired (checked in the
 * kernel's `resolvePrincipal`, at rotation, and on socket.io `join-tenant`).
 *
 * Every query that changes a session filters on `userId`, so a caller can
 * only ever affect its own sign-ins, whatever session id it passes.
 *
 * Kept next to `auth.ts` (and on the raw Prisma client, like refresh tokens)
 * rather than behind a repository: the token code in `lib/auth.ts` needs it,
 * and the kernel imports `lib/auth.ts`.
 */

import { prisma } from './prisma';
import { disconnectSessionSockets, markSessionsRevoked } from './session-revocations';
import type { ClientInfo } from './user-agent';

/** Same lifetime as a refresh token; slides forward on each rotation. */
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** `lastActiveAt` is written at most this often per session. */
export const TOUCH_INTERVAL_MS = 5 * 60 * 1000;
/** Lifetime of an access token: how long a session can still be used with no refresh token left. */
const ACCESS_TOKEN_TTL_MS = 15 * 60 * 1000;

export interface SessionState {
  id: string;
  userId: string;
  revokedAt: Date | null;
  expiresAt: Date;
  lastActiveAt: Date;
}

export interface SessionRecord extends SessionState {
  userAgent: string | null;
  ipAddress: string | null;
  location: string | null;
  createdAt: Date;
}

const stateSelect = { id: true, userId: true, revokedAt: true, expiresAt: true, lastActiveAt: true } as const;

/** A session may authenticate a request only if it belongs to the token's user and is live. */
export function isSessionUsable(
  state: SessionState | null | undefined,
  userId: string,
  now: Date = new Date(),
): state is SessionState {
  return Boolean(state && state.userId === userId && !state.revokedAt && state.expiresAt > now);
}

/**
 * Starts a session row. Returns null (and the caller issues tokens without a
 * `sid`, as before sessions existed) if the table is not there yet, so a
 * deploy that runs ahead of its migration does not break sign-in.
 */
export async function createUserSession(
  userId: string,
  client: ClientInfo | null,
  now: Date = new Date(),
): Promise<string | null> {
  try {
    const row = await prisma.userSession.create({
      data: {
        userId,
        userAgent: client?.userAgent ?? null,
        ipAddress: client?.ipAddress ?? null,
        location: client?.location ?? null,
        createdAt: now,
        lastActiveAt: now,
        expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
      },
      select: { id: true },
    });
    return row.id;
  } catch (error) {
    console.error('[sessions] could not record sign-in session (is the UserSession migration applied?):', error);
    return null;
  }
}

export async function getSessionState(sessionId: string): Promise<SessionState | null> {
  return prisma.userSession.findUnique({ where: { id: sessionId }, select: stateSelect });
}

/** Records activity, at most once per `TOUCH_INTERVAL_MS`. Never throws. */
export async function touchSession(state: SessionState, now: Date = new Date()): Promise<void> {
  if (now.getTime() - state.lastActiveAt.getTime() < TOUCH_INTERVAL_MS) return;
  await prisma.userSession
    .updateMany({ where: { id: state.id, userId: state.userId, revokedAt: null }, data: { lastActiveAt: now } })
    .catch((error: unknown) => console.error('[sessions] touch failed:', error));
}

/** Called on refresh-token rotation: the session is in use and lives another TTL. */
export async function extendSession(sessionId: string, userId: string, now: Date = new Date()): Promise<void> {
  await prisma.userSession
    .updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { lastActiveAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) },
    })
    .catch((error: unknown) => console.error('[sessions] extend failed:', error));
}

/**
 * Sessions a browser can still use: live, and either holding a refresh token
 * or active recently enough that its access token may not have expired.
 * A session whose refresh token is gone (signed out elsewhere, or a sign-in
 * that was immediately replaced) is not shown as a device.
 */
export async function listActiveSessions(userId: string, now: Date = new Date()): Promise<SessionRecord[]> {
  return prisma.userSession.findMany({
    where: {
      userId,
      revokedAt: null,
      expiresAt: { gt: now },
      OR: [{ refreshTokens: { some: {} } }, { lastActiveAt: { gt: new Date(now.getTime() - ACCESS_TOKEN_TTL_MS) } }],
    },
    orderBy: { lastActiveAt: 'desc' },
    take: 100,
    select: {
      ...stateSelect,
      userAgent: true,
      ipAddress: true,
      location: true,
      createdAt: true,
    },
  });
}

export interface RevokeOptions {
  /** Only these sessions (still limited to the user's own). */
  sessionIds?: readonly string[];
  /** Keep this session (the caller's own). */
  exceptSessionId?: string | null;
}

/**
 * Revokes the user's live sessions matching `options`, deletes their refresh
 * tokens and drops their sockets. Returns the ids actually revoked: an id that
 * is unknown, already revoked or another user's is silently not in the list.
 */
export async function revokeUserSessions(
  userId: string,
  options: RevokeOptions = {},
  now: Date = new Date(),
): Promise<string[]> {
  if (options.sessionIds && options.sessionIds.length === 0) return [];

  const where = {
    userId,
    revokedAt: null,
    ...(options.sessionIds ? { id: { in: [...options.sessionIds] } } : {}),
    ...(options.exceptSessionId ? { NOT: { id: options.exceptSessionId } } : {}),
  };

  const targets = await prisma.userSession.findMany({ where, select: { id: true } });
  const ids = targets.map((t) => t.id);
  if (ids.length === 0) return [];

  await prisma.$transaction([
    prisma.userSession.updateMany({ where: { id: { in: ids }, userId, revokedAt: null }, data: { revokedAt: now } }),
    prisma.refreshToken.deleteMany({ where: { sessionId: { in: ids }, userId } }),
  ]);

  markSessionsRevoked(ids, now.getTime());
  disconnectSessionSockets(ids);
  return ids;
}

/**
 * Ends every sign-in of the user: "sign out everywhere", account blocked,
 * subscription expired. Refresh tokens are deleted even if the session table
 * is unavailable, which is what this did before sessions were tracked.
 */
export async function revokeAllSessionsForUser(userId: string, now: Date = new Date()): Promise<void> {
  try {
    await revokeUserSessions(userId, {}, now);
  } catch (error) {
    console.error('[sessions] revoke-all failed; deleting refresh tokens only:', error);
  }
  await prisma.refreshToken.deleteMany({ where: { userId } });
}

/**
 * Deletes refresh tokens issued before sessions were tracked (no `sessionId`).
 * Such a device is not listed, so "sign out of other sessions" has to end it
 * this way.
 */
export async function deleteUntrackedRefreshTokens(userId: string): Promise<number> {
  const res = await prisma.refreshToken.deleteMany({ where: { userId, sessionId: null } });
  return res.count;
}

/** Housekeeping at sign-in: drops this user's long-dead sessions and expired tokens. Never throws. */
export async function pruneUserSessions(userId: string, now: Date = new Date()): Promise<void> {
  const day = 24 * 60 * 60 * 1000;
  try {
    await prisma.refreshToken.deleteMany({ where: { userId, expiresAt: { lt: now } } });
    await prisma.userSession.deleteMany({
      where: {
        userId,
        OR: [
          { expiresAt: { lt: new Date(now.getTime() - day) } },
          { revokedAt: { lt: new Date(now.getTime() - 30 * day) } },
        ],
      },
    });
  } catch (error) {
    console.error('[sessions] prune failed:', error);
  }
}
