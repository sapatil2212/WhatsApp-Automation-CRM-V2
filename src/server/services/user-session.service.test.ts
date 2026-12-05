import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { createFakeAuthPrisma } from '@/lib/fake-auth-prisma.test-helper';

const state = vi.hoisted(() => ({
  db: null as unknown,
  ctx: null as null | { userId: string; email: string; role: string; tenantId: string; profileId: string; sessionId: string | null },
}));

vi.mock('@/lib/prisma', () => ({
  get prisma() {
    return state.db;
  },
}));

vi.mock('../kernel/auth-context', () => ({
  resolveAuthContext: async () => state.ctx,
  requireAuthContext: async () => state.ctx,
  requireSuperAdmin: async () => true,
  requireCronSecret: () => true,
}));

vi.mock('../kernel/db', () => ({ tenantDb: () => ({}), systemDb: {} }));

import { __resetRevokedSessions } from '@/lib/session-revocations';

import { userSessionController } from '../controllers/user-session.controller';
import { listSessions, revokeOtherSessions, revokeSession } from './user-session.service';

const CHROME_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SAFARI_IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

let fake = createFakeAuthPrisma();
const FUTURE = new Date(Date.now() + 24 * 60 * 60 * 1000);

function addSession(id: string, userId: string, extra: Record<string, unknown> = {}) {
  fake.userSession.rows.push({
    id,
    userId,
    userAgent: CHROME_WIN,
    ipAddress: '203.0.113.7',
    location: null,
    createdAt: new Date('2026-12-01T09:00:00Z'),
    lastActiveAt: new Date('2026-12-04T09:00:00Z'),
    expiresAt: FUTURE,
    revokedAt: null,
    ...extra,
  });
  // Revocation deletes a session's refresh tokens, so a revoked one has none.
  if (!extra.revokedAt) fake.refreshToken.rows.push({ id: `rt-${id}`, token: `tok-${id}`, userId, sessionId: id, expiresAt: FUTURE });
}

beforeEach(() => {
  fake = createFakeAuthPrisma();
  state.db = fake;
  state.ctx = { userId: 'u1', email: 'a@example.com', role: 'tenant_admin', tenantId: 't1', profileId: 'p1', sessionId: 'here' };
  __resetRevokedSessions();

  addSession('here', 'u1', { lastActiveAt: new Date('2026-12-01T10:00:00Z') });
  addSession('phone', 'u1', { userAgent: SAFARI_IPHONE, location: 'Pune, IN', lastActiveAt: new Date('2026-12-05T08:00:00Z') });
  addSession('old', 'u1', { lastActiveAt: new Date('2026-12-02T08:00:00Z') });
  addSession('gone', 'u1', { revokedAt: new Date('2026-12-03T00:00:00Z') });
  addSession('theirs', 'u2');
});

describe('listSessions', () => {
  it("lists the user's live sessions, this device first, then most recently active", async () => {
    const list = await listSessions('u1', 'here');

    expect(list.map((s) => s.id)).toEqual(['here', 'phone', 'old']);
    expect(list[0]).toMatchObject({ isCurrent: true, label: 'Chrome on Windows', device: 'desktop', ipAddress: '203.0.113.7' });
    expect(list[1]).toMatchObject({ isCurrent: false, label: 'Safari on iOS', device: 'mobile', location: 'Pune, IN' });
    expect(list[1].lastActiveAt).toBe('2026-12-05T08:00:00.000Z');
    expect(list.some((s) => s.id === 'theirs')).toBe(false);
  });

  it('marks nothing as current for a token from before sessions were tracked', async () => {
    const list = await listSessions('u1', null);
    expect(list.every((s) => !s.isCurrent)).toBe(true);
  });
});

describe('revokeSession', () => {
  it('signs out one other session of the user', async () => {
    await revokeSession('u1', 'here', 'phone');

    expect(fake.userSession.rows.find((r) => r.id === 'phone')?.revokedAt).toBeInstanceOf(Date);
    expect(fake.refreshToken.rows.some((r) => r.sessionId === 'phone')).toBe(false);
    expect((await listSessions('u1', 'here')).map((s) => s.id)).toEqual(['here', 'old']);
  });

  it("reports another user's session as not found and leaves it alone", async () => {
    await expect(revokeSession('u1', 'here', 'theirs')).rejects.toMatchObject({ status: 404 });
    expect(fake.userSession.rows.find((r) => r.id === 'theirs')?.revokedAt).toBeNull();
  });

  it('reports an unknown or already revoked session as not found', async () => {
    await expect(revokeSession('u1', 'here', 'nope')).rejects.toMatchObject({ status: 404 });
    await expect(revokeSession('u1', 'here', 'gone')).rejects.toMatchObject({ status: 404 });
  });

  it('refuses to revoke the current session (that is a normal sign-out)', async () => {
    await expect(revokeSession('u1', 'here', 'here')).rejects.toMatchObject({ status: 409 });
    expect(fake.userSession.rows.find((r) => r.id === 'here')?.revokedAt).toBeNull();
  });
});

describe('revokeOtherSessions', () => {
  it('signs out every other session of the user, plus untracked tokens, keeping this one', async () => {
    fake.refreshToken.rows.push({ id: 'legacy', token: 'legacy', userId: 'u1', sessionId: null, expiresAt: FUTURE });

    const out = await revokeOtherSessions('u1', 'here');

    expect(out.revoked).toBe(3);
    const live = fake.userSession.rows.filter((r) => !r.revokedAt).map((r) => r.id);
    expect(live.sort()).toEqual(['here', 'theirs']);
    expect(fake.refreshToken.rows.map((r) => r.id).sort()).toEqual(['rt-here', 'rt-theirs']);
  });
});

describe('userSessionController', () => {
  it('lists the signed-in user’s sessions over HTTP', async () => {
    const res = await userSessionController.list(new NextRequest('http://localhost/api/auth/sessions'));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.map((s: { id: string }) => s.id)).toEqual(['here', 'phone', 'old']);
    expect(body.data[0].isCurrent).toBe(true);
  });

  it('rejects an unauthenticated request', async () => {
    state.ctx = null;
    const res = await userSessionController.list(new NextRequest('http://localhost/api/auth/sessions'));
    expect(res.status).toBe(401);
  });

  it("returns 404 when asked to revoke another user's session", async () => {
    const res = await userSessionController.revoke(new NextRequest('http://localhost/api/auth/sessions/theirs', { method: 'DELETE' }), {
      params: Promise.resolve({ id: 'theirs' }),
    });
    expect(res.status).toBe(404);
    expect(fake.userSession.rows.find((r) => r.id === 'theirs')?.revokedAt).toBeNull();
  });

  it('revokes one of the user’s other sessions', async () => {
    const res = await userSessionController.revoke(new NextRequest('http://localhost/api/auth/sessions/phone', { method: 'DELETE' }), {
      params: Promise.resolve({ id: 'phone' }),
    });
    expect(res.status).toBe(200);
    expect(fake.userSession.rows.find((r) => r.id === 'phone')?.revokedAt).toBeInstanceOf(Date);
  });

  it('signs out all other sessions', async () => {
    const res = await userSessionController.revokeOthers(new NextRequest('http://localhost/api/auth/sessions', { method: 'DELETE' }));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data.revoked).toBe(2);
  });

  it('rate-limits revoking', async () => {
    state.ctx = { ...state.ctx!, userId: 'rate-limited-user' };
    const call = () =>
      userSessionController.revoke(new NextRequest('http://localhost/api/auth/sessions/x', { method: 'DELETE' }), {
        params: Promise.resolve({ id: 'x' }),
      });
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) statuses.push((await call()).status);
    expect(statuses.slice(0, 20).every((s) => s === 404)).toBe(true);
    expect(statuses[20]).toBe(429);
  });
});
