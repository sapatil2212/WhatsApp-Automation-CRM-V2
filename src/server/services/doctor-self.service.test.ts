import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/realtime', () => ({ triggerRealtimeEvent: vi.fn() }));

import { ConflictError, ForbiddenError, ValidationError, type AuthContext, type TenantDb } from '../kernel';
import { changeDoctorEmail, changeDoctorPassword, dayKeys, passwordProblem, trend, type AccountDeps } from './doctor-self.service';

const DOCTOR = '3f2b8c1e-9a4d-4e2f-8b7a-1c2d3e4f5a6b';
const doctorCtx: AuthContext = { userId: 'user-doc-1', email: 'priya@clinic.com', role: 'doctor', tenantId: 'tenant-1', profileId: 'p', sessionId: 'sess-1', doctorId: DOCTOR };

function setup() {
  const db = {
    doctor: { findFirst: vi.fn(async () => ({ id: DOCTOR, doctorName: 'Priya Sharma' })) },
    doctorDetail: { upsert: vi.fn(async () => ({})) },
  } as unknown as TenantDb;
  const deps: AccountDeps = {
    users: {
      find: vi.fn(async () => ({ id: 'user-doc-1', email: 'priya@clinic.com', passwordHash: 'H' })),
      findByEmail: vi.fn(async (): Promise<{ id: string } | null> => null),
      updateEmail: vi.fn(async () => undefined),
      updatePassword: vi.fn(async () => undefined),
    },
    verify: vi.fn(async (p: string) => p === 'OldPass123'),
    hash: vi.fn(async (p: string) => `hashed:${p}`),
    endOtherSessions: vi.fn(async () => undefined),
    notify: vi.fn(async () => true),
  };
  return { db, deps };
}

describe('changeDoctorPassword', () => {
  it('changes the password, signs out other devices and notifies the admin', async () => {
    const { db, deps } = setup();
    await expect(changeDoctorPassword(db, doctorCtx, { currentPassword: 'OldPass123', newPassword: 'NewPass456' }, deps)).resolves.toEqual({ changed: true });
    expect(deps.users.updatePassword).toHaveBeenCalledWith('user-doc-1', 'hashed:NewPass456');
    expect(deps.endOtherSessions).toHaveBeenCalledWith('user-doc-1', 'sess-1');
    expect(deps.notify).toHaveBeenCalledWith(db, 'tenant-1', expect.objectContaining({ type: 'doctor_password_changed', title: 'Dr. Priya Sharma changed their password', actorUserId: 'user-doc-1' }));
  });

  it('needs the current password', async () => {
    const { db, deps } = setup();
    await expect(changeDoctorPassword(db, doctorCtx, { currentPassword: 'wrong', newPassword: 'NewPass456' }, deps)).rejects.toBeInstanceOf(ValidationError);
    expect(deps.users.updatePassword).not.toHaveBeenCalled();
    expect(deps.notify).not.toHaveBeenCalled();
  });

  it('rejects weak passwords', async () => {
    const { db, deps } = setup();
    await expect(changeDoctorPassword(db, doctorCtx, { currentPassword: 'OldPass123', newPassword: 'short1' }, deps)).rejects.toThrow(/8 characters/);
    expect(deps.users.updatePassword).not.toHaveBeenCalled();
  });

  it('is only for doctors’ own logins', async () => {
    const { db, deps } = setup();
    await expect(changeDoctorPassword(db, { ...doctorCtx, role: 'tenant_admin', doctorId: null }, { currentPassword: 'OldPass123', newPassword: 'NewPass456' }, deps)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('changeDoctorEmail', () => {
  it('changes the sign-in email and notifies the admin', async () => {
    const { db, deps } = setup();
    await expect(changeDoctorEmail(db, doctorCtx, { email: ' New@Clinic.com ', currentPassword: 'OldPass123' }, deps)).resolves.toEqual({ email: 'new@clinic.com' });
    expect(deps.users.updateEmail).toHaveBeenCalledWith('user-doc-1', 'new@clinic.com');
    expect(deps.notify).toHaveBeenCalledWith(db, 'tenant-1', expect.objectContaining({ type: 'doctor_email_changed' }));
  });

  it('refuses an email that belongs to another account', async () => {
    const { db, deps } = setup();
    vi.mocked(deps.users.findByEmail).mockResolvedValueOnce({ id: 'someone' });
    await expect(changeDoctorEmail(db, doctorCtx, { email: 'taken@clinic.com', currentPassword: 'OldPass123' }, deps)).rejects.toBeInstanceOf(ConflictError);
    expect(deps.users.updateEmail).not.toHaveBeenCalled();
  });

  it('needs the current password', async () => {
    const { db, deps } = setup();
    await expect(changeDoctorEmail(db, doctorCtx, { email: 'new@clinic.com', currentPassword: 'nope' }, deps)).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('helpers', () => {
  it('passwordProblem', () => {
    expect(passwordProblem('abcdefgh')).toMatch(/letters and numbers/);
    expect(passwordProblem('priya2026x', { email: 'priya@clinic.com' })).toMatch(/email name/);
    expect(passwordProblem('Same1234', { current: 'Same1234' })).toMatch(/different/);
    expect(passwordProblem('Good1234')).toBeNull();
  });

  it('trend and dayKeys', () => {
    expect(trend(15, 10)).toBe(50);
    expect(trend(3, 0)).toBe(100);
    expect(trend(0, 0)).toBe(0);
    expect(dayKeys('2026-12-06', 3)).toEqual(['2026-12-04', '2026-12-05', '2026-12-06']);
  });
});
