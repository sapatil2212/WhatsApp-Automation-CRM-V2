/**
 * Live queue ("running token") board.
 *
 *   GET  /api/healthcare/live-queue                 doctors + one doctor's board for a date
 *   POST /api/healthcare/live-queue/call-next       call the next waiting token in
 *   POST /api/healthcare/live-queue/display-link    reset the waiting-room screen link
 *   POST /api/healthcare/live-queue/move            move a waiting token to another slot (or swap)
 *   GET  /api/public/queue/[key]                    read-only boards for a waiting-room screen
 *   GET  /api/public/queue/patient/[key]            one patient's own queue (link sent on WhatsApp)
 *
 * Done / no-show / re-queue on a single token use the consultation queue's
 * POST /api/healthcare/consultations/queue/[appointmentId]/status.
 */

import { z } from 'zod';

import { createHandler, type AuthContext } from '../kernel';
import {
  callNext,
  callNextSchema,
  getLiveQueue,
  liveQueueQuerySchema,
  moveQueueToken,
  moveTokenSchema,
  publicQueue,
  publicQueueParams,
  publicQueueQuery,
  patientQueue,
  patientQueueParams,
  resetDisplayLink,
} from '../services/live-queue.service';

const loose = z.any();
const ipKey = ({ request }: { request: Request }) =>
  `public-queue:${(request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown'}`;

export const liveQueueController = {
  board: createHandler({
    operation: 'liveQueue.board',
    auth: 'tenant',
    query: liveQueueQuerySchema,
    response: loose,
    rateLimit: { limit: 120, windowMs: 60_000 },
    handle: ({ ctx, db, query }) => getLiveQueue(db, ctx.tenantId, query),
  }),

  callNext: createHandler({
    operation: 'liveQueue.callNext',
    auth: 'tenant',
    body: callNextSchema,
    response: loose,
    rateLimit: { limit: 30, windowMs: 60_000 },
    handle: ({ ctx, db, body }) => callNext(db, ctx as AuthContext, body),
  }),

  moveToken: createHandler({
    operation: 'liveQueue.moveToken',
    auth: 'tenant',
    body: moveTokenSchema,
    response: loose,
    rateLimit: { limit: 30, windowMs: 60_000 },
    handle: ({ ctx, db, body }) => moveQueueToken(db, ctx as AuthContext, body),
  }),

  resetDisplayLink: createHandler({
    operation: 'liveQueue.resetDisplayLink',
    auth: 'tenant',
    body: z.object({}).passthrough(),
    response: loose,
    rateLimit: { limit: 5, windowMs: 60_000 },
    message: 'Screen link reset. Old links no longer work.',
    handle: ({ ctx, db }) => resetDisplayLink(db, ctx.tenantId),
  }),

  publicBoard: createHandler({
    operation: 'liveQueue.public',
    auth: 'public',
    params: publicQueueParams,
    query: publicQueueQuery,
    response: loose,
    rateLimit: { limit: 120, windowMs: 60_000, key: ipKey as never },
    handle: ({ params, query }) => publicQueue(params.key, query.doctorId),
  }),

  patientBoard: createHandler({
    operation: 'liveQueue.patient',
    auth: 'public',
    params: patientQueueParams,
    response: loose,
    rateLimit: { limit: 60, windowMs: 60_000, key: ipKey as never },
    handle: ({ params }) => patientQueue(params.key),
  }),
};
