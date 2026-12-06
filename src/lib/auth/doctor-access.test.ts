import { describe, expect, it } from 'vitest';

import { DOCTOR_PAGES, isDoctorApiAllowed, isDoctorPageAllowed } from './doctor-access';

const ID = '3f2b8c1e-9a4d-4e2f-8b7a-1c2d3e4f5a6b';

describe('doctor pages', () => {
  it('allows exactly the doctor dashboard pages', () => {
    for (const page of DOCTOR_PAGES) expect(isDoctorPageAllowed(page), page).toBe(true);
    expect(isDoctorPageAllowed(`/healthcare/consultations/${ID}`)).toBe(true);
    expect(isDoctorPageAllowed('/settings')).toBe(true);
  });

  it('blocks the rest of the app', () => {
    for (const page of ['/inbox', '/contacts', '/campaigns', '/templates', '/connections', '/subscription', '/healthcare/setup', '/healthcare/doctors', '/healthcare/logs', '/admin', '/reviews']) {
      expect(isDoctorPageAllowed(page), page).toBe(false);
    }
  });

  it('does not treat look-alike prefixes as allowed', () => {
    expect(isDoctorPageAllowed('/healthcare/patients-export')).toBe(false);
    expect(isDoctorPageAllowed('/dashboardx')).toBe(true); // not an app page at all (404s)
  });

  it('leaves public pages alone', () => {
    for (const page of ['/', '/login', '/pricing', `/queue/${ID}.abc`]) expect(isDoctorPageAllowed(page), page).toBe(true);
  });
});

describe('doctor APIs', () => {
  it('allows the doctor workflow', () => {
    const ok: Array<[string, string]> = [
      ['GET', '/api/healthcare/appointments/board'],
      ['POST', '/api/healthcare/appointments/board'],
      ['PATCH', `/api/healthcare/appointments/board/${ID}`],
      ['POST', '/api/healthcare/consultations/start'],
      ['PATCH', `/api/healthcare/consultations/${ID}`],
      ['POST', `/api/healthcare/consultations/${ID}/finalize`],
      ['GET', `/api/healthcare/prescriptions/${ID}/pdf`],
      ['GET', '/api/healthcare/live-queue'],
      ['POST', '/api/healthcare/live-queue/call-next'],
      ['GET', '/api/healthcare/patients'],
      ['PUT', `/api/healthcare/prescription-settings/doctors/${ID}`],
      ['GET', '/api/healthcare/me/overview'],
      ['PATCH', '/api/healthcare/me/account/password'],
      ['GET', '/api/auth/session'],
      ['GET', '/api/notifications'],
    ];
    for (const [m, p] of ok) expect(isDoctorApiAllowed(m, p), `${m} ${p}`).toBe(true);
  });

  it('keeps admin-only and workspace APIs closed', () => {
    const closed: Array<[string, string]> = [
      ['DELETE', `/api/healthcare/appointments/board/${ID}`],
      ['POST', '/api/healthcare/appointments/board/bulk-delete'],
      ['DELETE', `/api/healthcare/patients/${ID}`],
      ['POST', '/api/healthcare/patients/bulk-delete'],
      ['DELETE', `/api/healthcare/documents/${ID}`],
      ['POST', '/api/healthcare/live-queue/display-link'],
      ['PUT', '/api/healthcare/prescription-settings'],
      ['PUT', '/api/healthcare/prescription-settings/logo'],
      ['GET', '/api/healthcare/doctors'],
      ['POST', `/api/healthcare/doctors/${ID}/login/otp`],
      ['POST', '/api/auth/update-user'],
      ['GET', '/api/contacts'],
      ['GET', '/api/inbox/unread-count'],
      ['GET', '/api/search'],
      ['GET', '/api/analytics/overview'],
      ['POST', '/api/whatsapp/send'],
    ];
    for (const [m, p] of closed) expect(isDoctorApiAllowed(m, p), `${m} ${p}`).toBe(false);
  });

  it('matches whole paths only', () => {
    expect(isDoctorApiAllowed('GET', '/api/healthcare/patients/export')).toBe(false);
    expect(isDoctorApiAllowed('GET', '/api/healthcare/live-queue-admin')).toBe(false);
  });
});
