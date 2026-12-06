import { SignJWT } from 'jose';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';

import { proxy } from './proxy';

// The proxy only verifies the JWT signature (no database), so a token signed
// with the same secret stands in for a signed-in browser.
const secret = new TextEncoder().encode(process.env.JWT_SECRET || 'chatnexgen_jwt_access_secret_2026_key_v1');

async function token(role: string) {
  return new SignJWT({ userId: 'u-1', email: 'x@clinic.com', role }).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('5m').sign(secret);
}

async function visit(path: string, role: string, method = 'GET') {
  const req = new NextRequest(new URL(path, 'http://localhost:3002'), { method, headers: { cookie: `accessToken=${await token(role)}` } });
  return proxy(req);
}

describe('proxy — doctor logins', () => {
  it('sends a doctor from workspace pages back to their dashboard', async () => {
    for (const path of ['/inbox', '/contacts', '/campaigns', '/healthcare/setup', '/connections']) {
      const res = await visit(path, 'doctor');
      expect(res.status, path).toBe(307);
      expect(new URL(res.headers.get('location')!).pathname).toBe('/dashboard');
    }
  });

  it('lets a doctor open the doctor dashboard pages', async () => {
    for (const path of ['/dashboard', '/healthcare/appointments', '/healthcare/consultations', '/healthcare/live-queue', '/healthcare/patients', '/healthcare/prescription-settings', '/settings']) {
      const res = await visit(path, 'doctor');
      expect(res.headers.get('location'), path).toBeNull();
      expect(res.status, path).toBe(200);
    }
  });

  it('refuses workspace APIs to a doctor, including routes that read the JWT themselves', async () => {
    for (const [method, path] of [['GET', '/api/contacts'], ['POST', '/api/auth/update-user'], ['GET', '/api/inbox/unread-count'], ['POST', '/api/whatsapp/send']] as const) {
      const res = await visit(path, 'doctor', method);
      expect(res.status, path).toBe(403);
      expect((await res.json()).message).toBe('This page is managed by the clinic admin.');
    }
  });

  it('lets doctor APIs through', async () => {
    const res = await visit('/api/healthcare/appointments/board', 'doctor');
    expect(res.status).toBe(200);
  });

  it('changes nothing for the clinic admin', async () => {
    expect((await visit('/inbox', 'tenant_admin')).status).toBe(200);
    expect((await visit('/api/contacts', 'tenant_admin')).status).toBe(200);
  });
});
