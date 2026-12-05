/**
 * Active sessions endpoints.
 *
 *   GET    /api/auth/sessions        list the signed-in user's sessions
 *   DELETE /api/auth/sessions        sign out every other session
 *   DELETE /api/auth/sessions/:id    sign out one other session
 *
 * The user id always comes from the auth context, never from the request.
 */

import { z } from 'zod';

import { UnauthenticatedError, createHandler, result, type AuthContext } from '../kernel';
import { listSessions, revokeOtherSessions, revokeSession } from '../services/user-session.service';
import { deleted } from './controller-kit';

function requireUser(ctx: AuthContext | null): asserts ctx is AuthContext {
  if (!ctx) throw new UnauthenticatedError();
}

const sessionDtoSchema = z.object({
  id: z.string(),
  label: z.string(),
  browser: z.string(),
  os: z.string(),
  device: z.enum(['desktop', 'mobile', 'tablet', 'unknown']),
  ipAddress: z.string().nullable(),
  location: z.string().nullable(),
  createdAt: z.string(),
  lastActiveAt: z.string(),
  isCurrent: z.boolean(),
});

const sessionIdParams = z.object({ id: z.string().trim().min(1).max(64) });

export const userSessionController = {
  list: createHandler({
    operation: 'auth.sessions.list',
    auth: 'session',
    response: z.array(sessionDtoSchema),
    rateLimit: { limit: 60, windowMs: 60_000 },
    async handle({ ctx }) {
      requireUser(ctx);
      return listSessions(ctx.userId, ctx.sessionId ?? null);
    },
  }),

  revoke: createHandler({
    operation: 'auth.sessions.revoke',
    auth: 'session',
    params: sessionIdParams,
    response: z.object({ deleted: z.literal(true) }),
    rateLimit: { limit: 20, windowMs: 60_000 },
    async handle({ ctx, params }) {
      requireUser(ctx);
      await revokeSession(ctx.userId, ctx.sessionId ?? null, params.id);
      return deleted('Session signed out.');
    },
  }),

  revokeOthers: createHandler({
    operation: 'auth.sessions.revokeOthers',
    auth: 'session',
    response: z.object({ revoked: z.number().int().nonnegative() }),
    rateLimit: { limit: 10, windowMs: 60_000 },
    async handle({ ctx }) {
      requireUser(ctx);
      const out = await revokeOtherSessions(ctx.userId, ctx.sessionId ?? null);
      return result(out, { message: out.revoked === 1 ? '1 session signed out.' : `${out.revoked} sessions signed out.` });
    },
  }),
};
