/**
 * Shared vocabulary of the conversational assistant: what a patient's
 * message can mean (intents, several per message) and which backend lookups
 * answer it. Stage 1 (understanding) produces these, Stage 2 (clinic-tools)
 * executes the lookups, Stage 3 writes the reply from the verified results.
 */

export const INTENTS = [
  'GREETING',
  'BOOK_APPOINTMENT',
  'PROVIDE_PATIENT_DETAILS',
  'SELECT_DEPARTMENT',
  'SELECT_DOCTOR',
  'ASK_CLINIC_STATUS',
  'ASK_CLINIC_TIMINGS',
  'ASK_DOCTOR_AVAILABILITY',
  'SELECT_DATE',
  'DATE_UNAVAILABLE',
  'SELECT_TIME',
  'CHANGE_DATE',
  'CHANGE_TIME',
  'CHANGE_DOCTOR',
  'CHANGE_DEPARTMENT',
  'ASK_CONSULTATION_FEE',
  'ASK_CLINIC_LOCATION',
  'ASK_CLINIC_SERVICES',
  'ASK_DOCTOR_INFORMATION',
  'GENERAL_QUESTION',
  'MEDICAL_QUESTION',
  'RESCHEDULE_APPOINTMENT',
  'CANCEL_APPOINTMENT',
  'CHECK_APPOINTMENT_STATUS',
  'CONFIRM_BOOKING',
  'DECLINE',
  'HUMAN_SUPPORT',
  'OTHER',
] as const;
export type Intent = (typeof INTENTS)[number];

export function isIntent(v: unknown): v is Intent {
  return typeof v === 'string' && (INTENTS as readonly string[]).includes(v);
}

/** Intents the booking flow handles (it reads and checks these itself). */
export const BOOKING_INTENTS: ReadonlySet<Intent> = new Set<Intent>([
  'BOOK_APPOINTMENT',
  'PROVIDE_PATIENT_DETAILS',
  'SELECT_DEPARTMENT',
  'SELECT_DOCTOR',
  'SELECT_DATE',
  'DATE_UNAVAILABLE',
  'SELECT_TIME',
  'CHANGE_DATE',
  'CHANGE_TIME',
  'CHANGE_DOCTOR',
  'CHANGE_DEPARTMENT',
  'CONFIRM_BOOKING',
]);

/** Backend lookups the assistant may ask for. Writes (book / move / cancel) go through the booking flow only. */
export const LOOKUPS = [
  'getClinicInformation',
  'getClinicTimings',
  'getClinicStatus',
  'getClinicAddress',
  'getClinicServices',
  'getConsultationFees',
  'getDepartments',
  'getDoctors',
  'getDoctorInformation',
  'getDoctorSchedule',
  'getDoctorAvailability',
  'getAvailableDates',
  'getAvailableSlots',
  'checkAppointmentStatus',
] as const;
export type LookupName = (typeof LOOKUPS)[number];

export interface Lookup {
  tool: LookupName;
  /** A doctor's name as the patient or the AI wrote it; resolved and validated by the backend. */
  doctor?: string;
  /** YYYY-MM-DD. */
  date?: string;
}

export function isLookupName(v: unknown): v is LookupName {
  return typeof v === 'string' && (LOOKUPS as readonly string[]).includes(v);
}
