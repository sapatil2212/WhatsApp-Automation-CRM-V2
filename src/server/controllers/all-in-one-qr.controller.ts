/**
 * All-in-one QR codes (dashboard):
 *   GET    /api/reviews/all-in-one-qr                 list
 *   POST   /api/reviews/all-in-one-qr                 create
 *   GET    /api/reviews/all-in-one-qr/options         booking page availability
 *   DELETE /api/reviews/all-in-one-qr/[id]            delete
 *   GET    /api/reviews/all-in-one-qr/[id]/image      ?format=png|svg&download=1
 * The public landing page is the /qr/[token] route.
 */
import { z } from 'zod';

import { requestOrigin as siteOrigin } from '../site-origin';
import { createHandler, createRawHandler, NotFoundError, tenantDb } from '../kernel';
import {
  allInOneAsset,
  allInOneBodySchema,
  allInOneOptions,
  allInOneUrl,
  createAllInOne,
  deleteAllInOne,
  listAllInOne,
} from '../services/all-in-one-qr.service';

const loose = z.any();
const idParams = z.object({ id: z.string().uuid() });

const uuidAt = (request: Request, index: number) => {
  const part = new URL(request.url).pathname.split('/').filter(Boolean)[index];
  if (!part || !/^[0-9a-f-]{36}$/i.test(part)) throw new NotFoundError('Resource');
  return part;
};

export const allInOneQrController = {
  list: createHandler({
    operation: 'reviews.allInOneQr.list',
    auth: 'tenant',
    response: loose,
    handle: ({ db, ctx, request }) => listAllInOne(db, ctx.tenantId, siteOrigin(request)),
  }),
  options: createHandler({
    operation: 'reviews.allInOneQr.options',
    auth: 'tenant',
    response: loose,
    handle: ({ ctx, request }) => allInOneOptions(ctx.tenantId, siteOrigin(request)),
  }),
  create: createHandler({
    operation: 'reviews.allInOneQr.create',
    auth: 'tenant',
    body: allInOneBodySchema,
    response: loose,
    status: 201,
    rateLimit: { limit: 30, windowMs: 60_000 },
    async handle({ db, ctx, body, request }) {
      const created = await createAllInOne(db, ctx.tenantId, body);
      return { id: created.id, token: created.token, url: allInOneUrl(siteOrigin(request), created.token) };
    },
  }),
  remove: createHandler({
    operation: 'reviews.allInOneQr.delete',
    auth: 'tenant',
    params: idParams,
    response: loose,
    handle: ({ db, params }) => deleteAllInOne(db, params.id),
  }),
  image: createRawHandler({
    operation: 'reviews.allInOneQr.image',
    auth: 'tenant',
    async handle({ request, ctx }) {
      // /api/reviews/all-in-one-qr/<id>/image
      const id = uuidAt(request, 3);
      const search = new URL(request.url).searchParams;
      const format = search.get('format') === 'svg' ? 'svg' : 'png';
      const asset = await allInOneAsset(tenantDb(ctx!.tenantId), id, siteOrigin(request), format);
      const inline = search.get('download') !== '1';
      return new Response(Buffer.from(asset.body), {
        headers: {
          'Content-Type': asset.contentType,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${asset.fileName.replace(/[^\w.-]/g, '_')}"`,
        },
      });
    },
  }),
};
