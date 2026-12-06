/**
 * Doctor logins, managed by the clinic admin from the doctor form.
 *
 *   GET    /api/healthcare/doctors/[id]/login       login status
 *   POST   /api/healthcare/doctors/[id]/login/otp   send an OTP to the doctor's WhatsApp
 *   POST   /api/healthcare/doctors/[id]/login       verify the OTP, create the login, email credentials
 *   DELETE /api/healthcare/doctors/[id]/login       remove the login (account deleted, sessions ended)
 *
 * Doctors' own logins never reach these routes (not on the doctor allowlist,
 * and the service refuses them too).
 */

import { z } from 'zod';

import { createHandler, type AuthContext } from '../kernel';
import { createDoctorLogin, createLoginSchema, getLoginStatus, loginTargetSchema, removeDoctorLogin, sendLoginOtp } from '../services/doctor-login.service';

const idParams = z.object({ id: z.string().uuid() });
const loose = z.any();

export const doctorLoginController = {
  status: createHandler({
    operation: 'doctors.login.status',
    auth: 'tenant',
    params: idParams,
    response: loose,
    handle: ({ ctx, db, params }) => getLoginStatus(db, ctx as AuthContext, params.id),
  }),

  sendOtp: createHandler({
    operation: 'doctors.login.otp',
    auth: 'tenant',
    params: idParams,
    body: loginTargetSchema,
    response: loose,
    // Per admin; the OTP store also caps sends per doctor (45 s apart, 5 an hour).
    rateLimit: { limit: 10, windowMs: 10 * 60_000 },
    message: 'OTP sent to the doctor’s WhatsApp.',
    handle: ({ ctx, db, params, body }) => sendLoginOtp(db, ctx as AuthContext, params.id, body),
  }),

  create: createHandler({
    operation: 'doctors.login.create',
    auth: 'tenant',
    params: idParams,
    body: createLoginSchema,
    response: loose,
    status: 201,
    rateLimit: { limit: 20, windowMs: 10 * 60_000 },
    message: 'Doctor login created.',
    handle: ({ ctx, db, params, body }) => createDoctorLogin(db, ctx as AuthContext, params.id, body),
  }),

  remove: createHandler({
    operation: 'doctors.login.remove',
    auth: 'tenant',
    params: idParams,
    response: loose,
    rateLimit: { limit: 10, windowMs: 60_000 },
    message: 'Doctor login removed.',
    handle: ({ ctx, db, params }) => removeDoctorLogin(db, ctx as AuthContext, params.id),
  }),
};
