/**
 * The signed-in doctor's own dashboard and account.
 *
 *   GET   /api/healthcare/me/overview?days=7|30|90
 *   GET   /api/healthcare/me/account
 *   PATCH /api/healthcare/me/account/email      { email, currentPassword }
 *   PATCH /api/healthcare/me/account/password   { currentPassword, newPassword }
 *
 * Doctor logins only; `db` is the doctor-scoped client (see createHandler).
 */

import { z } from 'zod';

import { createHandler, type AuthContext } from '../kernel';
import {
  changeDoctorEmail,
  changeDoctorPassword,
  changeEmailSchema,
  changePasswordSchema,
  doctorOverview,
  getDoctorAccount,
  overviewQuerySchema,
} from '../services/doctor-self.service';

const loose = z.any();

export const doctorSelfController = {
  overview: createHandler({
    operation: 'doctorSelf.overview',
    auth: 'tenant',
    query: overviewQuerySchema,
    response: loose,
    rateLimit: { limit: 60, windowMs: 60_000 },
    handle: ({ ctx, db, query }) => doctorOverview(db, ctx as AuthContext, query),
  }),

  account: createHandler({
    operation: 'doctorSelf.account',
    auth: 'tenant',
    response: loose,
    handle: ({ ctx, db }) => getDoctorAccount(db, ctx as AuthContext),
  }),

  changeEmail: createHandler({
    operation: 'doctorSelf.changeEmail',
    auth: 'tenant',
    body: changeEmailSchema,
    response: loose,
    rateLimit: { limit: 5, windowMs: 15 * 60_000 },
    message: 'Sign-in email updated.',
    handle: ({ ctx, db, body }) => changeDoctorEmail(db, ctx as AuthContext, body),
  }),

  changePassword: createHandler({
    operation: 'doctorSelf.changePassword',
    auth: 'tenant',
    body: changePasswordSchema,
    response: loose,
    rateLimit: { limit: 5, windowMs: 15 * 60_000 },
    message: 'Password changed.',
    handle: ({ ctx, db, body }) => changeDoctorPassword(db, ctx as AuthContext, body),
  }),
};
