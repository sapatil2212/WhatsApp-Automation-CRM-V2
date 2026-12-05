/**
 * Revoked sessions are refused: by the kernel on API requests, by refresh
 * token rotation, and by the in-memory check in `verifyAccessToken`.
 * Real JWTs and the real session code run against an in-memory Prisma.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createFakeAuthPrisma } from '@/lib/fake-auth-prisma.test-helper';

const state = vi.hoisted(() => ({
  db: null as unknown,
  jar: new Map<string, string>(),
}));

vi.mock('@/lib/prisma', () => ({
  get prisma() {
    return state.db;
  },
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (state.jar.has(name) ? { value: state.jar.get(name) } : undefined),
    set: (name: string, value: string) => {
      if (value) state.jar.set(name, value);
      else state.jar.delete(name);
    },
  }),
  headers: async () => new Headers({ 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0.0.0 Safari/537.36', 'x-forwarded-for': '198.51.100.4' }),
}));

vi.mock('./db', () => ({ systemDb: {} }));

import { generateAccessToken, generateRefreshToken, rotateRefreshToken, verifyAccessToken } from '@/lib/auth';
import { revokeUserSessions } from '@/lib/auth-sessions';
import { __resetRevokedSessions } from '@/lib/session-revocations';

import { resolvePrincipal } from './auth-context';

let fake = createFakeAuthPrisma();
const FUTURE = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
const user = { id: 'u1', email: 'a@example.com', role: 'tenant_admin', isVerified: true, subscriptionExpiresAt: null };

function addSession(id: string, userId = 'u1', extra: Record<string, unknown> = {}) {
  fake.userSession.rows.push({
    id,
    userId,
    userAgent: null,
    ipAddress: null,
    location: null,
    createdAt: new Date(),
    lastActiveAt: new Date(),
    expiresAt: FUTURE,
    revokedAt: null,
    ...extra,
  });
}

function signIn(sid?: string) {
  const payload = { userId: 'u1', email: user.email, role: user.role, ...(sid ? { sid } : {}) };
  const access = generateAccessToken(payload);
  const refresh = generateRefreshToken(payload);
  fake.refreshToken.rows.push({ id: `rt-${refresh.slice(-8)}`, token: refresh, userId: 'u1', sessionId: sid ?? null, expiresAt: FUTURE });
  return { access, refresh };
}

beforeEach(() => {
  fake = createFakeAuthPrisma();
  fake.user.rows.push(user);
  state.db = fake;
  state.jar.clear();
  __resetRevokedSessions();
});

describe('resolvePrincipal with sessions', () => {
  it('accepts an access token whose session is live, and exposes the session id', async () => {
    addSession('s1');
    state.jar.set('accessToken', signIn('s1').access);

    await expect(resolvePrincipal()).resolves.toMatchObject({ userId: 'u1', sessionId: 's1' });
  });

  it('refuses a still-valid access token once its session is revoked in the database', async () => {
    addSession('s1');
    const { access, refresh } = signIn('s1');
    // Revoked by another process: only the database knows.
    fake.userSession.rows[0].revokedAt = new Date();
    fake.refreshToken.rows.length = 0;
    state.jar.set('accessToken', access);
    state.jar.set('refreshToken', refresh);

    await expect(resolvePrincipal()).resolves.toBeNull();
  });

  it("refuses a token naming another user's session", async () => {
    addSession('s2', 'u2');
    state.jar.set('accessToken', signIn('s2').access);

    await expect(resolvePrincipal()).resolves.toBeNull();
  });

  it('refuses an expired session', async () => {
    addSession('s1', 'u1', { expiresAt: new Date(Date.now() - 1000) });
    state.jar.set('accessToken', signIn('s1').access);

    await expect(resolvePrincipal()).resolves.toBeNull();
  });

  it('still accepts a token issued before sessions were tracked', async () => {
    state.jar.set('accessToken', signIn().access);

    await expect(resolvePrincipal()).resolves.toMatchObject({ userId: 'u1', sessionId: null });
  });
});

describe('verifyAccessToken', () => {
  it('refuses a token of a session revoked in this process, without a database call', async () => {
    addSession('s1');
    const { access } = signIn('s1');
    expect(verifyAccessToken(access)?.sid).toBe('s1');

    await revokeUserSessions('u1', { sessionIds: ['s1'] });

    expect(verifyAccessToken(access)).toBeNull();
  });
});

describe('rotateRefreshToken with sessions', () => {
  it('rotates a live session and keeps the same session id', async () => {
    addSession('s1');
    const { refresh } = signIn('s1');

    const rotated = await rotateRefreshToken(refresh);

    expect(rotated?.user.sid).toBe('s1');
    expect(verifyAccessToken(rotated!.accessToken)?.sid).toBe('s1');
    expect(fake.refreshToken.rows).toHaveLength(1);
    expect(fake.refreshToken.rows[0].sessionId).toBe('s1');
  });

  it('refuses the refresh token of a revoked session without signing out the other sessions', async () => {
    addSession('s1');
    addSession('s2');
    const revoked = signIn('s1');
    signIn('s2');

    await revokeUserSessions('u1', { sessionIds: ['s1'] });

    await expect(rotateRefreshToken(revoked.refresh)).resolves.toBeNull();
    // s2 is untouched: its session is live and its refresh token remains.
    expect(fake.userSession.rows.find((r) => r.id === 's2')?.revokedAt).toBeNull();
    expect(fake.refreshToken.rows.map((r) => r.sessionId)).toEqual(['s2']);
  });

  it('refuses a stored refresh token whose session was revoked', async () => {
    addSession('s1', 'u1', { revokedAt: new Date() });
    const { refresh } = signIn('s1');

    await expect(rotateRefreshToken(refresh)).resolves.toBeNull();
    expect(fake.refreshToken.rows).toHaveLength(0);
  });

  it('ends only the affected session when a used refresh token is replayed', async () => {
    addSession('s1');
    addSession('s2');
    const stolen = signIn('s1');
    signIn('s2');
    // The token was already rotated away (no longer stored), and the
    // 15-second grace cache is bypassed by using a token it never saw.
    fake.refreshToken.rows.splice(fake.refreshToken.rows.findIndex((r) => r.token === stolen.refresh), 1);

    await expect(rotateRefreshToken(stolen.refresh)).resolves.toBeNull();
    expect(fake.userSession.rows.find((r) => r.id === 's1')?.revokedAt).toBeInstanceOf(Date);
    expect(fake.userSession.rows.find((r) => r.id === 's2')?.revokedAt).toBeNull();
  });

  it('shares one rotation between parallel requests: one session, every request signed in', async () => {
    const { refresh } = signIn();

    const results = await Promise.all([rotateRefreshToken(refresh), rotateRefreshToken(refresh), rotateRefreshToken(refresh)]);

    expect(results.every((r) => r !== null)).toBe(true);
    expect(new Set(results.map((r) => r!.refreshToken)).size).toBe(1);
    expect(fake.userSession.rows).toHaveLength(1);
    expect(fake.refreshToken.rows).toHaveLength(1);
  });

  it('removes the session it started when the rotation then fails', async () => {
    const { refresh } = signIn();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    fake.$transaction = async () => {
      throw new Error('Record to delete does not exist.');
    };

    await expect(rotateRefreshToken(refresh)).resolves.toBeNull();
    expect(fake.userSession.rows).toHaveLength(0);
    spy.mockRestore();
  });

  it('attaches a token from before sessions were tracked to a new session with this client', async () => {
    const { refresh } = signIn();

    const rotated = await rotateRefreshToken(refresh);

    expect(rotated?.user.sid).toBeTruthy();
    expect(fake.userSession.rows).toHaveLength(1);
    expect(fake.userSession.rows[0]).toMatchObject({ userId: 'u1', ipAddress: '198.51.100.4' });
    expect(fake.refreshToken.rows[0].sessionId).toBe(rotated?.user.sid);
  });
});
