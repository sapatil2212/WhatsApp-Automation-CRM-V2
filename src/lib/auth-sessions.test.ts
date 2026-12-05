import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createFakeAuthPrisma } from './fake-auth-prisma.test-helper';

const db = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('./prisma', () => ({
  get prisma() {
    return db.current;
  },
}));

import {
  createUserSession,
  isSessionUsable,
  listActiveSessions,
  revokeAllSessionsForUser,
  revokeUserSessions,
  touchSession,
  TOUCH_INTERVAL_MS,
} from './auth-sessions';
import { __resetRevokedSessions, isSessionRevokedLocally } from './session-revocations';

const NOW = new Date('2026-12-05T10:00:00Z');
const LATER = new Date('2026-12-12T10:00:00Z');

let fake = createFakeAuthPrisma();

function seedSession(id: string, userId: string, extra: Record<string, unknown> = {}) {
  fake.userSession.rows.push({
    id,
    userId,
    userAgent: null,
    ipAddress: null,
    location: null,
    createdAt: NOW,
    lastActiveAt: NOW,
    expiresAt: LATER,
    revokedAt: null,
    ...extra,
  });
  fake.refreshToken.rows.push({ id: `rt-${id}`, token: `tok-${id}`, userId, sessionId: id, expiresAt: LATER });
}

beforeEach(() => {
  fake = createFakeAuthPrisma();
  db.current = fake;
  __resetRevokedSessions();
});

afterEach(() => {
  delete (globalThis as { io?: unknown }).io;
});

describe('isSessionUsable', () => {
  const live = { id: 's1', userId: 'u1', revokedAt: null, expiresAt: LATER, lastActiveAt: NOW };

  it('accepts a live session of the same user', () => {
    expect(isSessionUsable(live, 'u1', NOW)).toBe(true);
  });

  it('rejects a missing, revoked, expired or foreign session', () => {
    expect(isSessionUsable(null, 'u1', NOW)).toBe(false);
    expect(isSessionUsable({ ...live, revokedAt: NOW }, 'u1', NOW)).toBe(false);
    expect(isSessionUsable({ ...live, expiresAt: NOW }, 'u1', NOW)).toBe(false);
    expect(isSessionUsable(live, 'u2', NOW)).toBe(false);
  });
});

describe('createUserSession', () => {
  it('records the client and a 7-day expiry', async () => {
    const id = await createUserSession('u1', { userAgent: 'UA', ipAddress: '203.0.113.7', location: 'Pune, IN' }, NOW);
    expect(id).toBeTruthy();
    const row = fake.userSession.rows[0];
    expect(row).toMatchObject({ userId: 'u1', userAgent: 'UA', ipAddress: '203.0.113.7', location: 'Pune, IN' });
    expect((row.expiresAt as Date).getTime() - NOW.getTime()).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it('returns null instead of failing sign-in when the table is unavailable', async () => {
    fake.userSession.create = async () => {
      throw new Error("Table 'UserSession' doesn't exist");
    };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(createUserSession('u1', null, NOW)).resolves.toBeNull();
    spy.mockRestore();
  });
});

describe('listActiveSessions', () => {
  it("lists only the user's live sessions", async () => {
    seedSession('mine', 'u1');
    seedSession('mine-revoked', 'u1', { revokedAt: NOW });
    seedSession('mine-expired', 'u1', { expiresAt: new Date('2026-12-01T00:00:00Z') });
    seedSession('theirs', 'u2');

    const rows = await listActiveSessions('u1', NOW);
    expect(rows.map((r) => r.id)).toEqual(['mine']);
  });
});

describe('listActiveSessions hides sessions no browser can use', () => {
  it('drops a live session with no refresh token left, unless it was active in the last 15 minutes', async () => {
    seedSession('held', 'u1');
    seedSession('replaced', 'u1', { lastActiveAt: new Date(NOW.getTime() - 20 * 60 * 1000) });
    seedSession('just-used', 'u1', { lastActiveAt: new Date(NOW.getTime() - 5 * 60 * 1000) });
    // Neither of the last two still has a refresh token (e.g. its browser signed in again).
    fake.refreshToken.rows.splice(0, fake.refreshToken.rows.length, ...fake.refreshToken.rows.filter((r) => r.sessionId === 'held'));

    const rows = await listActiveSessions('u1', NOW);
    expect(rows.map((r) => r.id).sort()).toEqual(['held', 'just-used']);
  });
});

describe('revokeUserSessions', () => {
  it('revokes the session, deletes its refresh tokens, remembers it and drops its sockets', async () => {
    seedSession('a', 'u1');
    seedSession('b', 'u1');
    const disconnectSockets = vi.fn();
    const inRooms = vi.fn(() => ({ disconnectSockets }));
    (globalThis as { io?: unknown }).io = { in: inRooms };

    const ids = await revokeUserSessions('u1', { sessionIds: ['a'] }, NOW);

    expect(ids).toEqual(['a']);
    expect(fake.userSession.rows.find((r) => r.id === 'a')?.revokedAt).toEqual(NOW);
    expect(fake.userSession.rows.find((r) => r.id === 'b')?.revokedAt).toBeNull();
    expect(fake.refreshToken.rows.map((r) => r.sessionId)).toEqual(['b']);
    expect(isSessionRevokedLocally('a', NOW.getTime())).toBe(true);
    expect(isSessionRevokedLocally('b', NOW.getTime())).toBe(false);
    expect(inRooms).toHaveBeenCalledWith(['session:a']);
    expect(disconnectSockets).toHaveBeenCalledWith(true);
  });

  it("cannot revoke another user's session", async () => {
    seedSession('theirs', 'u2');

    const ids = await revokeUserSessions('u1', { sessionIds: ['theirs'] }, NOW);

    expect(ids).toEqual([]);
    expect(fake.userSession.rows[0].revokedAt).toBeNull();
    expect(fake.refreshToken.rows).toHaveLength(1);
    expect(isSessionRevokedLocally('theirs', NOW.getTime())).toBe(false);
  });

  it('keeps the excepted session when revoking the rest', async () => {
    seedSession('here', 'u1');
    seedSession('phone', 'u1');
    seedSession('laptop', 'u1');
    seedSession('theirs', 'u2');

    const ids = await revokeUserSessions('u1', { exceptSessionId: 'here' }, NOW);

    expect(ids.sort()).toEqual(['laptop', 'phone']);
    const live = fake.userSession.rows.filter((r) => !r.revokedAt).map((r) => r.id);
    expect(live.sort()).toEqual(['here', 'theirs']);
  });

  it('does nothing for an empty id list', async () => {
    seedSession('a', 'u1');
    expect(await revokeUserSessions('u1', { sessionIds: [] }, NOW)).toEqual([]);
    expect(fake.userSession.rows[0].revokedAt).toBeNull();
  });
});

describe('revokeAllSessionsForUser', () => {
  it("ends every session and refresh token of the user, and no one else's", async () => {
    seedSession('a', 'u1');
    seedSession('b', 'u1');
    seedSession('c', 'u2');
    fake.refreshToken.rows.push({ id: 'legacy', token: 'legacy', userId: 'u1', sessionId: null, expiresAt: LATER });

    await revokeAllSessionsForUser('u1', NOW);

    expect(fake.userSession.rows.filter((r) => !r.revokedAt).map((r) => r.id)).toEqual(['c']);
    expect(fake.refreshToken.rows.map((r) => r.userId)).toEqual(['u2']);
  });
});

describe('touchSession', () => {
  it('writes lastActiveAt only after the throttle interval', async () => {
    seedSession('a', 'u1');
    const state = { id: 'a', userId: 'u1', revokedAt: null, expiresAt: LATER, lastActiveAt: NOW };

    await touchSession(state, new Date(NOW.getTime() + TOUCH_INTERVAL_MS - 1));
    expect(fake.userSession.rows[0].lastActiveAt).toEqual(NOW);

    const later = new Date(NOW.getTime() + TOUCH_INTERVAL_MS);
    await touchSession(state, later);
    expect(fake.userSession.rows[0].lastActiveAt).toEqual(later);
  });
});
