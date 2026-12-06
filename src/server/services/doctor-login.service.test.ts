import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/realtime', () => ({ triggerRealtimeEvent: vi.fn() }));

import { ConflictError, ExternalApiError, ForbiddenError, NotFoundError, ValidationError, type AuthContext, type TenantDb } from '../kernel';
import { DoctorOtpStore } from './doctor-login-otp';
import {
  assertCanManageDoctorLogins,
  createDoctorLogin,
  generateTemporaryPassword,
  getLoginStatus,
  maskPhone,
  normalizeLoginTarget,
  removeDoctorLogin,
  sendLoginOtp,
  type DoctorLoginDeps,
} from './doctor-login.service';

const DOCTOR = '3f2b8c1e-9a4d-4e2f-8b7a-1c2d3e4f5a6b';
const admin: AuthContext = { userId: 'admin-1', email: 'owner@clinic.com', role: 'tenant_admin', tenantId: 'tenant-1', profileId: 'p1', doctorId: null };
const target = { email: 'Priya@Clinic.com', phone: '98765 43210' };

function fakeDb(doctor: { userId: string | null } | null = { userId: null }) {
  const state = { doctor: doctor ? { id: DOCTOR, doctorName: 'Priya Sharma', clinic: { clinicName: 'Sunrise Clinic' }, ...doctor } : null };
  const db = {
    doctor: {
      findFirst: vi.fn(async () => state.doctor),
      updateMany: vi.fn(async ({ where, data }: { where: { userId?: string | null }; data: { userId: string | null } }) => {
        if (!state.doctor || (where.userId !== undefined && state.doctor.userId !== where.userId)) return { count: 0 };
        state.doctor.userId = data.userId;
        return { count: 1 };
      }),
    },
    doctorDetail: { upsert: vi.fn(async () => ({})) },
    profile: { findFirst: vi.fn(async () => ({ businessName: 'Sunrise Clinic', businessType: 'healthcare' })) },
    tenantNotification: { create: vi.fn(async () => ({})) },
  };
  return { db: db as unknown as TenantDb, raw: db, state };
}

function makeDeps(overrides: Partial<DoctorLoginDeps> = {}) {
  let now = 5_000_000;
  const otp = new DoctorOtpStore(() => now, () => '482913');
  const users = {
    findByEmail: vi.fn(async (_email: string): Promise<{ id: string } | null> => null),
    createDoctorUser: vi.fn(async () => ({ id: 'user-doc-1' })),
    deleteUser: vi.fn(async () => undefined),
    findUser: vi.fn(async () => ({ id: 'user-doc-1', email: 'priya@clinic.com', role: 'doctor', createdAt: new Date('2026-12-01T00:00:00Z') })),
  };
  const deps: DoctorLoginDeps = {
    otp,
    sendOtp: vi.fn(async () => ({ channel: 'template' as const })),
    emailCredentials: vi.fn(async () => undefined),
    hash: vi.fn(async (p: string) => `hashed:${p}`),
    newPassword: () => 'Temp1234pass',
    users,
    endSessions: vi.fn(async () => undefined),
    loginUrl: () => 'https://app.example.com/login',
    ...overrides,
  };
  return { deps, users, advance: (ms: number) => { now += ms; } };
}

describe('login rules', () => {
  it('only the clinic admin manages doctor logins', () => {
    expect(() => assertCanManageDoctorLogins(admin)).not.toThrow();
    expect(() => assertCanManageDoctorLogins({ role: 'doctor', doctorId: DOCTOR })).toThrow(ForbiddenError);
    expect(() => assertCanManageDoctorLogins({ role: 'receptionist', doctorId: null })).toThrow(ForbiddenError);
  });

  it('normalizes the email and an Indian mobile', () => {
    expect(normalizeLoginTarget(target)).toEqual({ email: 'priya@clinic.com', phone: '919876543210' });
    expect(() => normalizeLoginTarget({ email: 'nope', phone: '9876543210' })).toThrow(ValidationError);
    expect(() => normalizeLoginTarget({ email: 'a@b.co', phone: '12' })).toThrow(ValidationError);
  });

  it('generates readable passwords with letters and digits', () => {
    for (let i = 0; i < 50; i++) {
      const p = generateTemporaryPassword();
      expect(p).toHaveLength(12);
      expect(p).toMatch(/[A-Za-z]/);
      expect(p).toMatch(/\d/);
      expect(p).not.toMatch(/[0O1lI]/);
    }
  });

  it('masks the mobile number', () => {
    expect(maskPhone('919876543210')).toBe('+91 ••••••3210');
  });
});

describe('sendLoginOtp', () => {
  it('sends a code to the verified-to-be mobile on WhatsApp', async () => {
    const { db } = fakeDb();
    const { deps } = makeDeps();
    const res = await sendLoginOtp(db, admin, DOCTOR, target, deps);
    expect(deps.sendOtp).toHaveBeenCalledWith(db, { phone: '919876543210', code: '482913', clinicName: 'Sunrise Clinic' });
    expect(res).toMatchObject({ sentTo: '+91 ••••••3210', channel: 'template' });
  });

  it('refuses a doctor that already has a login, or an email in use', async () => {
    const { deps, users } = makeDeps();
    await expect(sendLoginOtp(fakeDb({ userId: 'u-1' }).db, admin, DOCTOR, target, deps)).rejects.toBeInstanceOf(ConflictError);
    users.findByEmail.mockResolvedValueOnce({ id: 'someone' });
    await expect(sendLoginOtp(fakeDb().db, admin, DOCTOR, target, deps)).rejects.toBeInstanceOf(ConflictError);
    expect(deps.sendOtp).not.toHaveBeenCalled();
  });

  it('refuses an unknown doctor', async () => {
    const { deps } = makeDeps();
    await expect(sendLoginOtp(fakeDb(null).db, admin, DOCTOR, target, deps)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('withdraws the code when WhatsApp fails, so the admin can retry at once', async () => {
    const { db } = fakeDb();
    const sendOtp = vi.fn().mockRejectedValueOnce(new Error('Meta down')).mockResolvedValueOnce({ channel: 'text' });
    const { deps } = makeDeps({ sendOtp });
    await expect(sendLoginOtp(db, admin, DOCTOR, target, deps)).rejects.toBeInstanceOf(ExternalApiError);
    await expect(sendLoginOtp(db, admin, DOCTOR, target, deps)).resolves.toMatchObject({ channel: 'text' });
  });

  it('enforces the resend cooldown', async () => {
    const { db } = fakeDb();
    const { deps } = makeDeps();
    await sendLoginOtp(db, admin, DOCTOR, target, deps);
    await expect(sendLoginOtp(db, admin, DOCTOR, target, deps)).rejects.toThrow(/wait/i);
  });
});

describe('createDoctorLogin', () => {
  let ctx: ReturnType<typeof fakeDb>;
  let made: ReturnType<typeof makeDeps>;
  beforeEach(async () => {
    ctx = fakeDb();
    made = makeDeps();
    await sendLoginOtp(ctx.db, admin, DOCTOR, target, made.deps);
  });

  it('registers nothing until the OTP is verified', async () => {
    await expect(createDoctorLogin(ctx.db, admin, DOCTOR, { ...target, code: '000000' }, made.deps)).rejects.toThrow(/Incorrect code/);
    expect(made.users.createDoctorUser).not.toHaveBeenCalled();
    expect(ctx.state.doctor?.userId).toBeNull();
  });

  it('refuses a code used for a different email', async () => {
    await expect(createDoctorLogin(ctx.db, admin, DOCTOR, { ...target, email: 'other@clinic.com', code: '482913' }, made.deps)).rejects.toThrow(/changed after the OTP/);
    expect(made.users.createDoctorUser).not.toHaveBeenCalled();
  });

  it('creates a doctor account in the tenant, links it and emails the credentials', async () => {
    const res = await createDoctorLogin(ctx.db, admin, DOCTOR, { ...target, code: '482913' }, made.deps);
    expect(made.users.createDoctorUser).toHaveBeenCalledWith({
      email: 'priya@clinic.com',
      passwordHash: 'hashed:Temp1234pass',
      tenantId: 'tenant-1',
      fullName: 'Dr. Priya Sharma',
      phone: '919876543210',
      businessName: 'Sunrise Clinic',
      businessType: 'healthcare',
    });
    expect(ctx.state.doctor?.userId).toBe('user-doc-1');
    expect(made.deps.emailCredentials).toHaveBeenCalledWith({ to: 'priya@clinic.com', doctorName: 'Dr. Priya Sharma', clinicName: 'Sunrise Clinic', password: 'Temp1234pass', loginUrl: 'https://app.example.com/login' });
    expect(res).toEqual({ email: 'priya@clinic.com', emailed: true, temporaryPassword: undefined });
    expect(ctx.raw.tenantNotification.create).toHaveBeenCalled();
  });

  it('accepts each code only once', async () => {
    await createDoctorLogin(ctx.db, admin, DOCTOR, { ...target, code: '482913' }, made.deps);
    ctx.state.doctor!.userId = null; // even if the link were undone
    await expect(createDoctorLogin(ctx.db, admin, DOCTOR, { ...target, code: '482913' }, made.deps)).rejects.toThrow(/No active code/);
  });

  it('hands the password to the admin only when the email could not be sent', async () => {
    made.deps.emailCredentials = vi.fn().mockRejectedValue(new Error('SMTP down'));
    const res = await createDoctorLogin(ctx.db, admin, DOCTOR, { ...target, code: '482913' }, made.deps);
    expect(res).toEqual({ email: 'priya@clinic.com', emailed: false, temporaryPassword: 'Temp1234pass' });
  });

  it('rolls the account back if another admin linked a login first', async () => {
    ctx.raw.doctor.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(createDoctorLogin(ctx.db, admin, DOCTOR, { ...target, code: '482913' }, made.deps)).rejects.toBeInstanceOf(ConflictError);
    expect(made.users.deleteUser).toHaveBeenCalledWith('user-doc-1');
    expect(made.deps.emailCredentials).not.toHaveBeenCalled();
  });

  it('refuses an email that was registered meanwhile', async () => {
    made.users.findByEmail.mockResolvedValueOnce({ id: 'someone' });
    await expect(createDoctorLogin(ctx.db, admin, DOCTOR, { ...target, code: '482913' }, made.deps)).rejects.toBeInstanceOf(ConflictError);
    expect(made.users.createDoctorUser).not.toHaveBeenCalled();
  });

  it('is refused for a doctor’s own login', async () => {
    const doctorCtx = { ...admin, role: 'doctor', doctorId: DOCTOR };
    await expect(createDoctorLogin(ctx.db, doctorCtx, DOCTOR, { ...target, code: '482913' }, made.deps)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('status and removal', () => {
  it('reports the login when linked', async () => {
    const { deps } = makeDeps();
    await expect(getLoginStatus(fakeDb({ userId: 'user-doc-1' }).db, admin, DOCTOR, deps)).resolves.toEqual({ available: true, login: { email: 'priya@clinic.com', createdAt: '2026-12-01T00:00:00.000Z' } });
    await expect(getLoginStatus(fakeDb().db, admin, DOCTOR, deps)).resolves.toEqual({ available: true, login: null });
  });

  it('reports unavailable while the migration is pending', async () => {
    const { db, raw } = fakeDb();
    raw.doctor.findFirst.mockRejectedValueOnce(new Error('Unknown column userId'));
    await expect(getLoginStatus(db, admin, DOCTOR, makeDeps().deps)).resolves.toEqual({ available: false, login: null });
  });

  it('unlinks, ends sessions and deletes the account', async () => {
    const { db, state } = fakeDb({ userId: 'user-doc-1' });
    const { deps, users } = makeDeps();
    await expect(removeDoctorLogin(db, admin, DOCTOR, deps)).resolves.toEqual({ removed: true });
    expect(state.doctor?.userId).toBeNull();
    expect(deps.endSessions).toHaveBeenCalledWith('user-doc-1');
    expect(users.deleteUser).toHaveBeenCalledWith('user-doc-1');
  });
});
