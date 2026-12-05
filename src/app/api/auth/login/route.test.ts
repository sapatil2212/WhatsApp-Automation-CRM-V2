/**
 * Sign-in creates exactly one session per sign-in, and signing in again in
 * the same browser replaces the session that browser held.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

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
  headers: async () => new Headers(),
}));

import { hashPassword, verifyAccessToken } from '@/lib/auth';
import { __resetRevokedSessions } from '@/lib/session-revocations';

import { POST } from './route';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

let fake = createFakeAuthPrisma();

/** A browser: sends the cookies it holds, keeps the ones it is given. */
async function login(cookies: Map<string, string>, userAgent = IPHONE) {
  state.jar = cookies;
  const cookieHeader = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  const req = new NextRequest('http://localhost/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'user-agent': userAgent, 'x-forwarded-for': '203.0.113.9', cookie: cookieHeader },
    body: JSON.stringify({ email: 'a@example.com', password: 'correct horse' }),
  });
  return POST(req);
}

beforeEach(async () => {
  fake = createFakeAuthPrisma();
  fake.user.rows.push({
    id: 'u1',
    email: 'a@example.com',
    role: 'tenant_admin',
    isVerified: true,
    isEmailVerified: true,
    subscriptionExpiresAt: null,
    passwordHash: await hashPassword('correct horse'),
    profile: null,
  });
  state.db = fake;
  __resetRevokedSessions();
});

describe('POST /api/auth/login sessions', () => {
  it('creates one session per sign-in, recording the device', async () => {
    const browser = new Map<string, string>();
    const res = await login(browser);

    expect(res.status).toBe(200);
    expect(fake.userSession.rows).toHaveLength(1);
    expect(fake.userSession.rows[0]).toMatchObject({ userId: 'u1', userAgent: IPHONE, ipAddress: '203.0.113.9' });
    expect(fake.userSession.rows[0].revokedAt ?? null).toBeNull();
    expect(verifyAccessToken(browser.get('accessToken')!)?.sid).toBe(fake.userSession.rows[0].id);
    expect(fake.refreshToken.rows[0].sessionId).toBe(fake.userSession.rows[0].id);
  });

  it('replaces the session this browser held when it signs in again', async () => {
    const browser = new Map<string, string>();
    await login(browser);
    const first = fake.userSession.rows[0].id;

    await login(browser);

    const live = fake.userSession.rows.filter((r) => !r.revokedAt);
    expect(live).toHaveLength(1);
    expect(live[0].id).not.toBe(first);
    expect(fake.refreshToken.rows.map((r) => r.sessionId)).toEqual([live[0].id]);
  });

  it('keeps sign-ins from other devices', async () => {
    await login(new Map(), IPHONE);
    await login(new Map(), 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36');

    expect(fake.userSession.rows.filter((r) => !r.revokedAt)).toHaveLength(2);
    expect(fake.refreshToken.rows).toHaveLength(2);
  });
});
