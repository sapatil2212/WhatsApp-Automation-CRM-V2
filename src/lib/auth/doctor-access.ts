/**
 * What a doctor's own login (role "doctor") may open.
 *
 * One list, two gates: the proxy (every page and API request, including the
 * older routes that read the JWT themselves) and `createHandler` (every
 * kernel route, after the session is checked against the database). Data
 * inside an allowed route is narrowed to the doctor by the doctor-scoped
 * client (src/server/kernel/doctor-scope.ts); this list decides which
 * routes are reachable at all. Deny by default: a new API route is closed
 * to doctors until it is added here.
 *
 * Kept free of server imports so the proxy can use it.
 */

import { SEGMENTS } from '@/lib/business/terminology';

export const DOCTOR_ROLE = 'doctor';

export function isDoctorRole(role: string | null | undefined): boolean {
  return role === DOCTOR_ROLE;
}

/** Dashboard pages a doctor sees (the doctor sidebar shows exactly these). */
export const DOCTOR_PAGES = [
  '/dashboard',
  '/healthcare/appointments',
  '/healthcare/consultations',
  '/healthcare/live-queue',
  '/healthcare/patients',
  '/healthcare/prescription-settings',
  '/settings',
] as const;

/** First path segments that belong to the signed-in app (route group `(dashboard)`). */
const APP_ROOTS = new Set([
  'dashboard', 'inbox', 'contacts', 'pipelines', 'campaigns', 'automations', 'settings', 'templates', 'flows',
  'healthcare', 'connections', 'subscription', 'admin', 'reviews', 'sequences',
]);

function firstSegment(path: string): string {
  return path.split('/')[1] ?? '';
}

function underPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

/**
 * True when a doctor may open this page. Pages outside the app (the public
 * site, the waiting-room screen, login) are not the proxy's concern here.
 */
export function isDoctorPageAllowed(path: string): boolean {
  const root = firstSegment(path);
  const isAppPage = APP_ROOTS.has(root) || Object.hasOwn(SEGMENTS, root);
  if (!isAppPage) return true;
  return DOCTOR_PAGES.some((p) => underPrefix(path, p));
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
interface ApiRule {
  pattern: RegExp;
  methods: readonly Method[];
}

const ID = '[0-9a-fA-F-]{36}';
const api = (pattern: string, ...methods: Method[]): ApiRule => ({ pattern: new RegExp(`^/api/${pattern}/?$`), methods });

/**
 * API routes open to doctors. Deletes of appointments and patients, the
 * clinic's waiting-room link and the clinic-wide prescription branding stay
 * with the admin.
 */
export const DOCTOR_API_RULES: readonly ApiRule[] = [
  // Session and sign-in plumbing.
  api('auth/(login|logout|refresh|session)', 'GET', 'POST'),
  api('auth/account', 'GET'),
  api('auth/sessions', 'GET', 'DELETE'),
  api(`auth/sessions/${ID}`, 'DELETE'),
  api('auth/reset-password-otp', 'POST'),
  api('announcements', 'GET'),
  api('notifications', 'GET'),

  // The doctor's own dashboard and account.
  api('healthcare/me/(overview|account)', 'GET'),
  api('healthcare/me/account/(email|password)', 'PATCH'),

  // Appointments (scoped to the doctor).
  api('healthcare/appointments/board', 'GET', 'POST'),
  api(`healthcare/appointments/board/${ID}`, 'GET', 'PATCH'),
  api('appointments/availability', 'GET'),

  // Consultations, prescriptions and the catalog the workspace uses.
  api('healthcare/consultations', 'GET'),
  api('healthcare/consultations/start', 'POST'),
  api(`healthcare/consultations/queue/${ID}/status`, 'POST'),
  api(`healthcare/consultations/${ID}`, 'GET', 'PATCH', 'PUT', 'DELETE'),
  api(`healthcare/consultations/${ID}/(extract|finalize|reopen|suggest|transcribe)`, 'POST'),
  api(`healthcare/consultations/${ID}/pdf`, 'GET'),
  api(`healthcare/prescriptions/${ID}/pdf`, 'GET'),
  api(`healthcare/prescriptions/${ID}/send`, 'POST'),
  api('healthcare/medicines', 'GET', 'POST'),
  api('healthcare/prescription-templates', 'GET', 'POST'),
  api(`healthcare/prescription-templates/${ID}`, 'DELETE'),

  // Live queue (own queue only; the screen link is the clinic's).
  api('healthcare/live-queue', 'GET'),
  api('healthcare/live-queue/(call-next|move)', 'POST'),

  // Patients (those who booked with the doctor).
  api('healthcare/patients', 'GET'),
  api(`healthcare/patients/${ID}`, 'GET', 'PATCH', 'PUT'),
  api(`healthcare/patients/${ID}/documents`, 'GET', 'POST'),
  api(`healthcare/documents/${ID}`, 'GET'),

  // Prescription setup: read the clinic branding, manage only their own signature.
  api('healthcare/prescription-settings', 'GET'),
  api('healthcare/prescription-settings/(logo|stamp)', 'GET'),
  api(`healthcare/prescription-settings/doctors/${ID}`, 'PUT', 'PATCH'),
  api(`healthcare/prescription-settings/doctors/${ID}/signature`, 'GET'),
];

export function isDoctorApiAllowed(method: string, path: string): boolean {
  const m = method.toUpperCase();
  if (m === 'OPTIONS' || m === 'HEAD') return true;
  return DOCTOR_API_RULES.some((r) => r.pattern.test(path) && (r.methods as readonly string[]).includes(m));
}
