import { describe, expect, it } from 'vitest';

import { andWhere, applyDoctorRule, DOCTOR_RULES } from './doctor-scope';
import { ForbiddenError } from './errors';
import { assertRouteAllowedFor } from './handler';
import { TENANT_SCOPES } from './tenant-scope';

const ME = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';

const rule = (model: string, operation: string, args: unknown) => applyDoctorRule({ model, operation, args, doctorId: ME });

describe('doctor scope — reads', () => {
  it('ANDs the doctor onto appointment reads, keeping the caller filter', async () => {
    const args = await rule('Appointment', 'findMany', { where: { status: 'scheduled' }, take: 5 });
    expect(args).toEqual({ where: { status: 'scheduled', AND: [{ doctorId: ME }] }, take: 5 });
  });

  it('cannot be widened by a caller asking for another doctor', async () => {
    const args = await rule('Appointment', 'findMany', { where: { doctorId: OTHER } });
    // Both conditions must hold, so another doctor's rows can never match.
    expect(args.where).toEqual({ doctorId: OTHER, AND: [{ doctorId: ME }] });
  });

  it('keeps unique selectors at the top level for findUnique', async () => {
    const args = await rule('Consultation', 'findUnique', { where: { id: 'c1' } });
    expect(args.where).toEqual({ id: 'c1', AND: [{ doctorId: ME }] });
  });

  it('appends to an existing AND array or object', () => {
    expect(andWhere({ AND: [{ a: 1 }] }, { b: 2 })).toEqual({ AND: [{ a: 1 }, { b: 2 }] });
    expect(andWhere({ AND: { a: 1 } }, { b: 2 })).toEqual({ AND: [{ a: 1 }, { b: 2 }] });
    expect(andWhere(undefined, { b: 2 })).toEqual({ AND: [{ b: 2 }] });
  });

  it('limits patients (contacts) to people who booked with the doctor', async () => {
    const args = await rule('Contact', 'count', { where: { createdAt: { gte: 'x' } } });
    expect(args.where).toEqual({ createdAt: { gte: 'x' }, AND: [{ appointments: { some: { doctorId: ME } } }] });
    const profile = await rule('PatientProfile', 'findFirst', {});
    expect(profile.where).toEqual({ AND: [{ contact: { appointments: { some: { doctorId: ME } } } }] });
  });

  it('shows only the doctor in the doctor list', async () => {
    const args = await rule('Doctor', 'findMany', { where: { clinicId: 'k' } });
    expect(args.where).toEqual({ clinicId: 'k', AND: [{ id: ME }] });
  });

  it('lets doctors read clinic-wide prescription templates but not edit them', async () => {
    const read = await rule('PrescriptionTemplate', 'findMany', {});
    expect(read.where).toEqual({ AND: [{ OR: [{ doctorId: ME }, { doctorId: null }] }] });
    const del = await rule('PrescriptionTemplate', 'deleteMany', { where: { id: 't1' } });
    expect(del.where).toEqual({ id: 't1', AND: [{ doctorId: ME }] });
  });

  it('passes models without a rule through unchanged', async () => {
    const args = await rule('PrescriptionSettings', 'findFirst', { where: { clinicId: 'k' } });
    expect(args).toEqual({ where: { clinicId: 'k' } });
  });
});

describe('doctor scope — writes', () => {
  it('scopes updates and deletes to the doctor', async () => {
    const upd = await rule('Appointment', 'updateMany', { where: { id: 'a1' }, data: { status: 'completed' } });
    expect(upd.where).toEqual({ id: 'a1', AND: [{ doctorId: ME }] });
    const del = await rule('Appointment', 'delete', { where: { id: 'a1' } });
    expect(del.where).toEqual({ id: 'a1', AND: [{ doctorId: ME }] });
  });

  it('refuses moving an appointment to another doctor', async () => {
    await expect(rule('Appointment', 'update', { where: { id: 'a1' }, data: { doctorId: OTHER } })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(rule('Appointment', 'update', { where: { id: 'a1' }, data: { doctor: { connect: { id: OTHER } } } })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(rule('Appointment', 'updateMany', { where: { id: 'a1' }, data: { doctorId: null } })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('allows keeping the same doctor on update', async () => {
    const args = await rule('Appointment', 'update', { where: { id: 'a1' }, data: { doctorId: ME, status: 'x' } });
    expect(args.data).toEqual({ doctorId: ME, status: 'x' });
  });

  it('creates rows for the doctor, and refuses creating them for someone else', async () => {
    const created = await rule('Consultation', 'create', { data: { appointmentId: 'a1' } });
    expect(created.data).toEqual({ appointmentId: 'a1', doctorId: ME });
    const unset = await rule('PrescriptionTemplate', 'create', { data: { name: 'x', doctorId: null } });
    expect(unset.data).toEqual({ name: 'x', doctorId: ME });
    await expect(rule('Appointment', 'create', { data: { doctorId: OTHER } })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('refuses every write to the doctor directory', async () => {
    await expect(rule('Doctor', 'update', { where: { id: ME }, data: { doctorName: 'x' } })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(rule('Doctor', 'create', { data: {} })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('scopes a signature upsert to the doctor’s own detail row', async () => {
    const args = await rule('DoctorDetail', 'upsert', { where: { doctorId: ME }, create: { doctorId: ME, signature: 'x' }, update: { signature: 'x' } });
    expect(args.where).toEqual({ doctorId: ME, AND: [{ doctorId: ME }] });
    await expect(rule('DoctorDetail', 'upsert', { where: { doctorId: OTHER }, create: { doctorId: OTHER }, update: {} })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('checks ownership before attaching a document to a patient', async () => {
    const rules = { PatientDocument: { ...DOCTOR_RULES.PatientDocument, ownsCreate: async (_d: string, data: Record<string, unknown>) => data.contactId === 'mine' } };
    await expect(applyDoctorRule({ model: 'PatientDocument', operation: 'create', args: { data: { contactId: 'mine' } }, doctorId: ME, rules })).resolves.toBeTruthy();
    await expect(applyDoctorRule({ model: 'PatientDocument', operation: 'create', args: { data: { contactId: 'theirs' } }, doctorId: ME, rules })).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('doctor scope — coverage', () => {
  it('only names models the tenant guard knows', () => {
    for (const model of Object.keys(DOCTOR_RULES)) expect(TENANT_SCOPES[model], model).toBeDefined();
  });
});

describe('assertRouteAllowedFor', () => {
  const doctor = { userId: 'u', email: 'd@x.com', role: 'doctor', tenantId: 't', profileId: 'p', doctorId: ME };
  const admin = { ...doctor, role: 'tenant_admin', doctorId: null };

  it('lets admins through everywhere', () => {
    expect(() => assertRouteAllowedFor(admin, 'GET', '/api/contacts')).not.toThrow();
    expect(() => assertRouteAllowedFor(null, 'GET', '/api/public/x')).not.toThrow();
  });

  it('keeps doctors on their allowlist', () => {
    expect(() => assertRouteAllowedFor(doctor, 'GET', '/api/healthcare/appointments/board')).not.toThrow();
    expect(() => assertRouteAllowedFor(doctor, 'GET', '/api/contacts')).toThrow(ForbiddenError);
    expect(() => assertRouteAllowedFor(doctor, 'DELETE', `/api/healthcare/appointments/board/${OTHER}`)).toThrow(ForbiddenError);
  });
});
