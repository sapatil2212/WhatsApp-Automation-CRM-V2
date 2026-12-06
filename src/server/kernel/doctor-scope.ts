/**
 * Doctor isolation, layered on top of the tenant guard.
 *
 * A doctor's own login (User.role "doctor", linked through Doctor.userId)
 * sees the clinic's data only as far as it concerns that doctor: their
 * appointments, consultations, prescriptions and the patients who booked
 * them. `createHandler` hands such a request `doctorDb(tenantId, doctorId)`
 * instead of `tenantDb(tenantId)`, so every service behind an allowed route
 * is scoped without having to remember to be.
 *
 * Rules per model (DOCTOR_RULES):
 *   - reads and writes get the model's filter ANDed onto the caller's
 *     `where`, so a caller-supplied doctorId can only narrow, never widen;
 *   - writes that set a doctor (scalar `doctorId` or `doctor.connect`) must
 *     name this doctor;
 *   - creates of rows that carry a doctor default to this doctor;
 *   - `readOnly` models refuse every write (the doctor directory is the
 *     admin's).
 *
 * Models without a rule pass through to the tenant guard unchanged; the
 * route allowlist (src/lib/auth/doctor-access.ts) keeps doctors away from
 * the endpoints that use them. Nested `include`/`select` of a relation is
 * not filtered, so services reach other doctors' rows only through a parent
 * row that was itself filtered.
 */

import { ForbiddenError, InternalError } from './errors';
import { systemDb, tenantDb, type TenantDb } from './db';

type AnyArgs = Record<string, unknown>;

export interface DoctorRule {
  /** Filter ANDed onto every read and write. */
  where: (doctorId: string) => AnyArgs;
  /** Reads may use a wider filter than writes (shared templates). */
  readWhere?: (doctorId: string) => AnyArgs;
  /** The scalar column naming the doctor, checked on writes and set on creates. */
  doctorField?: string;
  /** Refuse every write. */
  readOnly?: boolean;
  /**
   * For creates of rows that hang off another doctor-owned row: returns
   * true when the new row's parent belongs to the doctor.
   */
  ownsCreate?: (doctorId: string, data: AnyArgs) => Promise<boolean>;
}

/** A contact is the doctor's patient once they have booked with them. */
const patientOf = (doctorId: string) => ({ appointments: { some: { doctorId } } });

export const DOCTOR_RULES: Readonly<Record<string, DoctorRule>> = {
  Appointment: { where: (d) => ({ doctorId: d }), doctorField: 'doctorId' },
  Consultation: { where: (d) => ({ doctorId: d }), doctorField: 'doctorId' },
  Prescription: { where: (d) => ({ doctorId: d }), doctorField: 'doctorId' },
  PrescriptionTemplate: {
    where: (d) => ({ doctorId: d }),
    // Clinic-wide templates (no doctor) are shared shortcuts: readable, not editable.
    readWhere: (d) => ({ OR: [{ doctorId: d }, { doctorId: null }] }),
    doctorField: 'doctorId',
  },
  ConsultationTranscript: {
    where: (d) => ({ consultation: { doctorId: d } }),
    ownsCreate: async (d, data) =>
      typeof data.consultationId === 'string' &&
      (await systemDb.consultation.count({ where: { id: data.consultationId, doctorId: d } })) > 0,
  },
  AppointmentDetail: {
    where: (d) => ({ appointment: { doctorId: d } }),
    ownsCreate: async (d, data) =>
      typeof data.appointmentId === 'string' &&
      (await systemDb.appointment.count({ where: { id: data.appointmentId, doctorId: d } })) > 0,
  },
  AppointmentNotificationLog: { where: (d) => ({ appointment: { doctorId: d } }) },
  Contact: { where: (d) => patientOf(d) },
  PatientProfile: { where: (d) => ({ contact: patientOf(d) }) },
  PatientIntake: { where: (d) => ({ contact: patientOf(d) }) },
  PatientFeedback: { where: (d) => ({ contact: patientOf(d) }) },
  PatientDocument: {
    where: (d) => ({ contact: patientOf(d) }),
    ownsCreate: async (d, data) =>
      typeof data.contactId === 'string' &&
      (await systemDb.contact.count({ where: { id: data.contactId, ...patientOf(d) } })) > 0,
  },
  Doctor: { where: (d) => ({ id: d }), readOnly: true },
  DoctorDepartment: { where: (d) => ({ doctorId: d }), readOnly: true },
  DoctorDetail: { where: (d) => ({ doctorId: d }), doctorField: 'doctorId' },
};

const READS = new Set(['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy']);
const WHERE_WRITES = new Set(['update', 'updateMany', 'delete', 'deleteMany']);
const CREATES = new Set(['create', 'createMany', 'createManyAndReturn']);

function asRecord(value: unknown): AnyArgs {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as AnyArgs) : {};
}

/**
 * ANDs `filter` onto `where`. The caller's own keys stay at the top level so
 * a unique selector (`{ id }`) keeps working for findUnique/update/delete.
 */
export function andWhere(where: unknown, filter: AnyArgs): AnyArgs {
  const base = asRecord(where);
  const existing = base.AND;
  const and = Array.isArray(existing) ? existing : existing ? [existing] : [];
  return { ...base, AND: [...and, filter] };
}

/** The doctor a write payload names, if any (scalar column or relation connect). */
function namedDoctor(data: AnyArgs, field: string): string | null | undefined {
  if (field in data) {
    const v = data[field];
    if (v === null) return null;
    if (typeof v === 'string') return v;
    if (v && typeof v === 'object' && 'set' in (v as AnyArgs)) return (v as AnyArgs).set as string | null;
  }
  const relation = field.endsWith('Id') ? field.slice(0, -2) : null;
  const nested = relation ? asRecord(data[relation]) : {};
  const connect = asRecord(nested.connect);
  if (typeof connect.id === 'string') return connect.id;
  if (nested.disconnect === true) return null;
  return undefined;
}

/**
 * Refuses a write that hands the row to another doctor. On a create, a null
 * doctor only means "not chosen" and becomes this doctor (`withDoctor`); on
 * an update it would orphan the row from this doctor, so it is refused too.
 */
function assertWriteKeepsDoctor(model: string, rule: DoctorRule, doctorId: string, data: unknown, creating = false): void {
  if (!rule.doctorField) return;
  for (const row of Array.isArray(data) ? data : [data]) {
    const named = namedDoctor(asRecord(row), rule.doctorField);
    if (named === undefined || named === doctorId || (creating && named === null)) continue;
    throw new ForbiddenError(`A doctor can only assign ${model.toLowerCase()} records to themselves.`);
  }
}

function withDoctor(rule: DoctorRule, doctorId: string, data: unknown): unknown {
  if (!rule.doctorField) return data;
  const field = rule.doctorField;
  const relation = field.endsWith('Id') ? field.slice(0, -2) : null;
  const set = (row: unknown) => {
    const r = { ...asRecord(row) };
    // A relation connect already names this doctor (checked above).
    if (relation && asRecord(r[relation]).connect) return r;
    if (relation) delete r[relation];
    r[field] = doctorId;
    return r;
  };
  return Array.isArray(data) ? data.map(set) : set(data);
}

/**
 * Rewrites one operation's args for a doctor. Exported for unit tests:
 * this function is the doctor boundary, so it is verified directly.
 */
export async function applyDoctorRule(input: {
  model: string;
  operation: string;
  args: unknown;
  doctorId: string;
  rules?: Readonly<Record<string, DoctorRule>>;
}): Promise<AnyArgs> {
  const rule = (input.rules ?? DOCTOR_RULES)[input.model];
  const args = { ...asRecord(input.args) };
  if (!rule) return args;
  const { doctorId, operation, model } = input;

  if (READS.has(operation)) {
    args.where = andWhere(args.where, (rule.readWhere ?? rule.where)(doctorId));
    return args;
  }

  if (rule.readOnly) throw new ForbiddenError('Only the clinic admin can change doctor profiles.');

  if (WHERE_WRITES.has(operation)) {
    args.where = andWhere(args.where, rule.where(doctorId));
    if ('data' in args) assertWriteKeepsDoctor(model, rule, doctorId, args.data);
    return args;
  }

  if (CREATES.has(operation)) {
    assertWriteKeepsDoctor(model, rule, doctorId, args.data, true);
    if (rule.ownsCreate) {
      for (const row of Array.isArray(args.data) ? args.data : [args.data]) {
        if (!(await rule.ownsCreate(doctorId, asRecord(row)))) throw new ForbiddenError('That record belongs to another doctor.');
      }
    }
    args.data = withDoctor(rule, doctorId, args.data);
    return args;
  }

  if (operation === 'upsert') {
    args.where = andWhere(args.where, rule.where(doctorId));
    assertWriteKeepsDoctor(model, rule, doctorId, args.create, true);
    assertWriteKeepsDoctor(model, rule, doctorId, args.update);
    if (rule.ownsCreate && !(await rule.ownsCreate(doctorId, asRecord(args.create)))) {
      throw new ForbiddenError('That record belongs to another doctor.');
    }
    args.create = withDoctor(rule, doctorId, args.create);
    return args;
  }

  throw new InternalError(`Operation "${operation}" on "${model}" is not covered by the doctor guard.`);
}

function buildDoctorClient(tenantId: string, doctorId: string): TenantDb {
  const base = tenantDb(tenantId);
  return base.$extends({
    name: `doctor-scope:${doctorId}`,
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          return query((await applyDoctorRule({ model, operation, args, doctorId })) as never);
        },
      },
    },
  }) as unknown as TenantDb;
}

const globalForDoctors = globalThis as unknown as { __doctorClients?: Map<string, TenantDb> };

/** The tenant client narrowed to one doctor. Cached like `tenantDb`. */
export function doctorDb(tenantId: string, doctorId: string): TenantDb {
  if (!tenantId || !doctorId) throw new InternalError('doctorDb requires a tenantId and a doctorId.');
  const cache = (globalForDoctors.__doctorClients ??= new Map<string, TenantDb>());
  const key = `${tenantId}:${doctorId}`;
  const existing = cache.get(key);
  if (existing) return existing;
  if (cache.size >= 256) cache.clear();
  const client = buildDoctorClient(tenantId, doctorId);
  cache.set(key, client);
  return client;
}

/** The database client a request may use: doctor-scoped for a doctor's login. */
export function dbFor(ctx: { tenantId: string; doctorId?: string | null }): TenantDb {
  return ctx.doctorId ? doctorDb(ctx.tenantId, ctx.doctorId) : tenantDb(ctx.tenantId);
}
