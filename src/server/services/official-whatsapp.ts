/**
 * The tenant's official WhatsApp number: the one connected under
 * Integrations → WhatsApp (`/connections`), not a number typed into a
 * clinic or business profile.
 *
 * Only Meta's phone-number *id* is stored, so the number itself is read from
 * Meta (`display_phone_number`), the same call the Connections page makes.
 * Public pages need it on every view, so results are cached per tenant:
 * a found number for 6 hours, a miss (not connected, Meta error) for
 * 5 minutes. The cache key includes the phone-number id, so connecting a
 * different number takes effect on the next view.
 *
 * Never throws: a public page without the button is better than a broken one.
 */

import { verifyPhoneNumber } from '@/lib/whatsapp/meta-api';

import { getLogger, tenantDb } from '../kernel';
import { WhatsappConfigRepository } from '../repositories/whatsapp-config.repository';

const log = getLogger('official-whatsapp');

const FOUND_TTL_MS = 6 * 60 * 60 * 1000;
const MISS_TTL_MS = 5 * 60 * 1000;

interface CacheEntry {
  phoneNumberId: string | null;
  number: string | null;
  expiresAt: number;
}

interface Store {
  __officialWhatsapp?: Map<string, CacheEntry>;
}

function cache(): Map<string, CacheEntry> {
  const g = globalThis as unknown as Store;
  if (!g.__officialWhatsapp) g.__officialWhatsapp = new Map();
  return g.__officialWhatsapp;
}

export interface OfficialWhatsappDeps {
  /** Connected config for the tenant, or null. */
  loadConfig: (tenantId: string) => Promise<{ phoneNumberId: string; accessToken: string } | null>;
  /** Meta lookup of the number's display form, e.g. "+91 77458 68073". */
  lookupNumber: (phoneNumberId: string, accessToken: string) => Promise<string | null>;
  now: () => number;
}

const defaultDeps: OfficialWhatsappDeps = {
  async loadConfig(tenantId) {
    const repo = new WhatsappConfigRepository(tenantDb(tenantId));
    const config = await repo.findPublic();
    if (!config || config.status !== 'connected') return null;
    const credentials = await repo.findCredentials();
    return credentials ? { phoneNumberId: credentials.phoneNumberId, accessToken: credentials.accessToken } : null;
  },
  async lookupNumber(phoneNumberId, accessToken) {
    const info = await verifyPhoneNumber({ phoneNumberId, accessToken });
    return info.display_phone_number ?? null;
  },
  now: () => Date.now(),
};

/** Digits only, as wa.me expects ("917745868073"); null if it is not a plausible phone number. */
export function toWaMeNumber(display: string | null | undefined): string | null {
  const digits = (display ?? '').replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

/** The tenant's connected WhatsApp number as wa.me digits, or null when none is connected. */
export async function getOfficialWhatsappNumber(
  tenantId: string,
  deps: OfficialWhatsappDeps = defaultDeps,
): Promise<string | null> {
  const now = deps.now();
  const cached = cache().get(tenantId);

  let config: { phoneNumberId: string; accessToken: string } | null;
  try {
    config = await deps.loadConfig(tenantId);
  } catch (error) {
    log.warn('could not load WhatsApp config', { tenantId, err: error });
    return cached && cached.expiresAt > now ? cached.number : null;
  }

  if (!config) {
    cache().set(tenantId, { phoneNumberId: null, number: null, expiresAt: now + MISS_TTL_MS });
    return null;
  }

  if (cached && cached.phoneNumberId === config.phoneNumberId && cached.expiresAt > now) return cached.number;

  let number: string | null = null;
  try {
    number = toWaMeNumber(await deps.lookupNumber(config.phoneNumberId, config.accessToken));
  } catch (error) {
    log.warn('Meta number lookup failed', { tenantId, err: error });
  }
  cache().set(tenantId, {
    phoneNumberId: config.phoneNumberId,
    number,
    expiresAt: now + (number ? FOUND_TTL_MS : MISS_TTL_MS),
  });
  return number;
}

/** Test hook. */
export function __clearOfficialWhatsappCache(): void {
  cache().clear();
}
