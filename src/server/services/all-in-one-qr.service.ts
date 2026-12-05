/**
 * All-in-one QR codes: one QR that opens a landing page (/qr/<token>) with
 * appointment booking, the Google review flow and the business's social links.
 *
 * It only links to pages that already exist and does not change them:
 *   - booking → /book/<slug>          (the tenant's clinic or business profile)
 *   - review  → /review/<publicToken> (the review business's default review link)
 *   - social  → the review business's social links
 * Review-only QR codes (ReviewQRCode) are untouched.
 */
import { z } from 'zod';

import { qrPng, qrSvg } from '@/lib/reviews/qr';
import { sanitizeSocialLinks, type SocialLink } from '@/lib/reviews/social-platforms';
import { newPublicToken } from '@/lib/reviews/token';

import { NotFoundError, scoped, systemDb, ValidationError, type TenantDb } from '../kernel';
import { bookingIdForUser } from './public-booking.service';

export const allInOneUrl = (origin: string, token: string) => `${origin.replace(/\/$/, '')}/qr/${token}`;

const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a 6-digit hex color like #0f172a.');

export const allInOneBodySchema = z
  .object({
    businessId: z.string().uuid(),
    label: z.string().trim().min(2, 'Give the QR code a name.').max(160),
    showBooking: z.boolean().default(true),
    showReview: z.boolean().default(true),
    showSocial: z.boolean().default(true),
    fgColor: colorSchema.default('#0f172a'),
    bgColor: colorSchema.default('#ffffff'),
    includeLogo: z.boolean().default(false),
  })
  .refine((b) => b.showBooking || b.showReview || b.showSocial, { message: 'Turn on at least one section.', path: ['showBooking'] });

export type AllInOneBody = z.infer<typeof allInOneBodySchema>;

/** The tenant's public booking page (clinic first, then business profile), or null before Business Setup. */
async function bookingTarget(tenantId: string): Promise<{ slug: string; name: string } | null> {
  // systemDb: Tenant is a global model; only its owner id is read.
  const tenant = await systemDb.tenant.findUnique({ where: { id: tenantId }, select: { ownerUserId: true } });
  if (!tenant) return null;
  const target = await bookingIdForUser(tenant.ownerUserId);
  return target ? { slug: target.slug, name: target.name } : null;
}

/** What each section needs, so the dashboard can explain a missing piece before a QR is printed. */
export async function allInOneOptions(tenantId: string, origin: string) {
  const booking = await bookingTarget(tenantId);
  return { booking: booking ? { name: booking.name, url: `${origin.replace(/\/$/, '')}/book/${booking.slug}` } : null };
}

export async function listAllInOne(db: TenantDb, tenantId: string, origin: string) {
  const [rows, booking] = await Promise.all([
    db.allInOneQRCode.findMany({
      where: { deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 300,
      include: { business: { select: { id: true, name: true, logoUrl: true, googleReviewUrl: true, socialLinks: true, status: true, deletedAt: true } } },
    }),
    bookingTarget(tenantId),
  ]);
  return rows.map((r) => {
    const socialCount = sanitizeSocialLinks(r.business.socialLinks).length;
    // A section the QR asks for but cannot show yet (it is hidden on the landing page until fixed).
    const missing: string[] = [];
    if (r.showBooking && !booking) missing.push('booking');
    if (r.showReview && !r.business.googleReviewUrl) missing.push('review');
    if (r.showSocial && !socialCount) missing.push('social');
    return {
      id: r.id,
      label: r.label,
      token: r.token,
      url: allInOneUrl(origin, r.token),
      showBooking: r.showBooking,
      showReview: r.showReview,
      showSocial: r.showSocial,
      fgColor: r.fgColor,
      bgColor: r.bgColor,
      includeLogo: r.includeLogo,
      scans: r.scanCount,
      lastScanAt: r.lastScanAt,
      createdAt: r.createdAt,
      business: { id: r.business.id, name: r.business.name, active: r.business.status === 'active' && !r.business.deletedAt },
      socialCount,
      missing,
    };
  });
}

export async function createAllInOne(db: TenantDb, tenantId: string, body: AllInOneBody) {
  const business = await db.reviewBusiness.findFirst({ where: { id: body.businessId, deletedAt: null } });
  if (!business) throw new NotFoundError('Business');
  if (body.includeLogo && !business.logoUrl) throw new ValidationError('Add a logo to this business before putting it inside the QR code.');
  if (body.showReview && !business.googleReviewUrl) throw new ValidationError('Add the Google review link to this business first, or turn off the review section.');
  if (body.showSocial && !sanitizeSocialLinks(business.socialLinks).length) throw new ValidationError('Add at least one social media link to this business first, or turn off the social section.');
  if (body.showBooking && !(await bookingTarget(tenantId))) throw new ValidationError('Complete Business Setup first so customers have a booking page, or turn off the booking section.');
  return db.allInOneQRCode.create({ data: scoped({ ...body, token: newPublicToken() }) });
}

export async function deleteAllInOne(db: TenantDb, id: string) {
  const q = await db.allInOneQRCode.findFirst({ where: { id, deletedAt: null } });
  if (!q) throw new NotFoundError('QR code');
  await db.allInOneQRCode.update({ where: { id }, data: { deletedAt: new Date(), status: 'inactive' } });
  return { deleted: true as const };
}

export async function allInOneAsset(db: TenantDb, id: string, origin: string, format: 'png' | 'svg') {
  const q = await db.allInOneQRCode.findFirst({ where: { id, deletedAt: null }, include: { business: { select: { logoUrl: true } } } });
  if (!q) throw new NotFoundError('QR code');
  const url = allInOneUrl(origin, q.token);
  const fileBase = q.label.replace(/[^\w-]+/g, '_').slice(0, 60) || 'qr';
  if (format === 'svg') {
    const svg = await qrSvg(url, { fg: q.fgColor, bg: q.bgColor, logoUrl: q.includeLogo ? q.business.logoUrl : null });
    return { body: Buffer.from(svg, 'utf8'), contentType: 'image/svg+xml; charset=utf-8', fileName: `${fileBase}.svg` };
  }
  const png = await qrPng(url, { fg: q.fgColor, bg: q.bgColor });
  return { body: png, contentType: 'image/png', fileName: `${fileBase}.png` };
}

// ── public landing page ──────────────────────────────────────────────

export interface AllInOnePage {
  business: { name: string; category: string | null; description: string | null; logoUrl: string | null };
  bookingUrl: string | null;
  reviewUrl: string | null;
  socialLinks: SocialLink[];
}

/** Data for /qr/<token>, or null when the code is unknown, deleted or its business is off. Counts the scan. */
export async function publicAllInOne(token: string): Promise<AllInOnePage | null> {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) return null;
  // systemDb: the token is how we learn the tenant.
  const q = await systemDb.allInOneQRCode.findFirst({ where: { token, deletedAt: null, status: 'active' }, include: { business: true } });
  const biz = q?.business;
  if (!q || !biz || biz.deletedAt || biz.status !== 'active') return null;

  const booking = q.showBooking ? await bookingTarget(q.tenantId) : null;
  await systemDb.allInOneQRCode
    .update({ where: { id: q.id }, data: { scanCount: { increment: 1 }, lastScanAt: new Date() } })
    .catch(() => undefined); // counting must never break the page

  return {
    business: { name: biz.name, category: biz.category, description: biz.description, logoUrl: biz.logoUrl },
    bookingUrl: booking ? `/book/${booking.slug}` : null,
    reviewUrl: q.showReview && biz.googleReviewUrl ? `/review/${biz.publicToken}` : null,
    socialLinks: q.showSocial ? sanitizeSocialLinks(biz.socialLinks) : [],
  };
}
