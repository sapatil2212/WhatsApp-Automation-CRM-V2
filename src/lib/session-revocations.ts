/**
 * In-process record of revoked sign-in sessions, plus socket eviction.
 *
 * The database (`UserSession.revokedAt`) is the source of truth, and the
 * kernel's `resolvePrincipal` checks it on every request. This record exists
 * for the code paths that cannot afford or cannot make a database call:
 *
 *   - `verifyAccessToken` is synchronous and is still called directly by a
 *     number of older route handlers;
 *   - `proxy.ts` only does optimistic checks.
 *
 * It lives on `globalThis` because the custom server, the proxy and route
 * handlers run in one Node process but may load separate copies of this
 * module. An entry only has to outlive the longest access token (15 minutes):
 * after that the token is rejected on its own expiry, and refresh tokens of a
 * revoked session are deleted.
 *
 * Limitation: on a multi-instance deployment another instance only learns of
 * a revocation through the database check, so those older routes may accept
 * the old access token there until it expires (at most 15 minutes).
 */

const ACCESS_TOKEN_LIFETIME_MS = 15 * 60 * 1000;
const RETAIN_MS = ACCESS_TOKEN_LIFETIME_MS + 60 * 1000;

interface RevocationStore {
  __revokedSessions?: Map<string, number>;
}

function store(): Map<string, number> {
  const g = globalThis as unknown as RevocationStore;
  if (!g.__revokedSessions) g.__revokedSessions = new Map();
  return g.__revokedSessions;
}

function sweep(now: number): void {
  for (const [id, until] of store()) {
    if (until <= now) store().delete(id);
  }
}

/** Remember that these sessions are revoked, for the lifetime of any access token they hold. */
export function markSessionsRevoked(sessionIds: readonly string[], now = Date.now()): void {
  if (sessionIds.length === 0) return;
  sweep(now);
  for (const id of sessionIds) store().set(id, now + RETAIN_MS);
}

export function isSessionRevokedLocally(sessionId: string | null | undefined, now = Date.now()): boolean {
  if (!sessionId) return false;
  const until = store().get(sessionId);
  if (until === undefined) return false;
  if (until <= now) {
    store().delete(sessionId);
    return false;
  }
  return true;
}

/** socket.io room a connection joins once its session is verified (see server.js). */
export function sessionRoom(sessionId: string): string {
  return `session:${sessionId}`;
}

interface SocketServerLike {
  in(room: string | string[]): { disconnectSockets(close?: boolean): void };
}

/**
 * Drops live socket.io connections of these sessions. A server-side
 * disconnect is not retried by the client, and a manual reconnect is refused
 * at `join-tenant` because the session is revoked.
 */
export function disconnectSessionSockets(sessionIds: readonly string[]): void {
  if (sessionIds.length === 0) return;
  const io = (globalThis as unknown as { io?: SocketServerLike }).io;
  if (!io) return;
  try {
    io.in(sessionIds.map(sessionRoom)).disconnectSockets(true);
  } catch (error) {
    console.error('[sessions] socket disconnect failed:', error);
  }
}

/** Test hook. */
export function __resetRevokedSessions(): void {
  store().clear();
}
