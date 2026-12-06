/**
 * The clinic's review page and social links for the thank-you message sent
 * after a visit.
 *
 * Review: the tenant's Google Review business (Reviews → Businesses) gives the
 * AI-assisted review page `/review/<publicToken>`: the patient rates the visit,
 * the AI helps write the review, and they post it on Google. Only offered
 * when the business has its Google review link set (as the all-in-one QR
 * page does) and the site address is one a phone can open.
 *
 * Social: the business's social links (Instagram, Facebook, YouTube…), or
 * the clinic profile's Instagram / Facebook when no business lists any.
 *
 * Read with systemDb filtered by tenant, because the lifecycle ticker runs
 * across tenants. Cached briefly per tenant so a busy tick reads it once.
 */

import { systemDb } from '../kernel';
import { PLATFORM, sanitizeSocialLinks, type SocialLink } from '@/lib/reviews/social-platforms';

export interface VisitLinks {
  /** Full URL of the AI review page, or '' when there isn't one to offer. */
  reviewLink: string;
  socials: Array<{ label: string; url: string }>;
}

const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; value: Promise<VisitLinks> }>();

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Links for one tenant's thank-you message. `site` must already be a public origin (or ''). */
export function visitLinksFor(tenantId: string, opts: { site: string; clinicId?: string; clinicName?: string; now?: number }): Promise<VisitLinks> {
  const now = opts.now ?? Date.now();
  const key = `${tenantId}|${opts.site}|${opts.clinicId ?? ''}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_MS) return hit.value;
  const value = readVisitLinks(tenantId, opts).catch(() => ({ reviewLink: '', socials: [] }));
  cache.set(key, { at: now, value });
  if (cache.size > 500) for (const [k, v] of cache) if (now - v.at > CACHE_MS) cache.delete(k);
  return value;
}

async function readVisitLinks(tenantId: string, opts: { site: string; clinicId?: string; clinicName?: string }): Promise<VisitLinks> {
  const businesses = await systemDb.reviewBusiness.findMany({
    where: { tenantId, deletedAt: null, status: 'active' },
    select: { name: true, googleReviewUrl: true, publicToken: true, socialLinks: true },
    orderBy: { createdAt: 'asc' },
    take: 20,
  });
  const biz = pickBusiness(businesses, opts.clinicName);
  const reviewLink = biz?.googleReviewUrl && opts.site ? `${opts.site.replace(/\/+$/, '')}/review/${biz.publicToken}` : '';

  let links: SocialLink[] = biz ? sanitizeSocialLinks(biz.socialLinks) : [];
  if (!links.length && opts.clinicId) {
    const clinic = await systemDb.clinic.findFirst({ where: { id: opts.clinicId, tenantId }, select: { instagramUrl: true, facebookUrl: true } });
    links = sanitizeSocialLinks([
      ...(clinic?.instagramUrl ? [{ platform: 'instagram', url: clinic.instagramUrl }] : []),
      ...(clinic?.facebookUrl ? [{ platform: 'facebook', url: clinic.facebookUrl }] : []),
    ]);
  }
  // WhatsApp links to the clinic itself add nothing in a WhatsApp chat.
  const socials = links.filter((l) => l.platform !== 'whatsapp').slice(0, 4).map((l) => ({ label: PLATFORM[l.platform].label, url: l.url }));
  return { reviewLink, socials };
}

/** The business with a Google review link, preferring the one named like the clinic. */
export function pickBusiness<T extends { name: string; googleReviewUrl: string | null }>(list: T[], clinicName?: string): T | null {
  if (!list.length) return null;
  const withGoogle = list.filter((b) => b.googleReviewUrl);
  const pool = withGoogle.length ? withGoogle : list;
  const target = clinicName ? norm(clinicName) : '';
  return (target && pool.find((b) => norm(b.name) === target)) || (target && pool.find((b) => norm(b.name).includes(target) || target.includes(norm(b.name)))) || pool[0];
}
