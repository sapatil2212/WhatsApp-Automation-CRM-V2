import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../kernel', () => ({ tenantDb: () => ({}), getLogger: () => ({ warn: () => {}, info: () => {}, error: () => {}, debug: () => {} }) }));
vi.mock('../repositories/whatsapp-config.repository', () => ({ WhatsappConfigRepository: class {} }));

import { __clearOfficialWhatsappCache, getOfficialWhatsappNumber, toWaMeNumber, type OfficialWhatsappDeps } from './official-whatsapp';
import { isBookingRequest } from './whatsapp-booking-flow';

function deps(overrides: { loadConfig?: OfficialWhatsappDeps['loadConfig']; lookupNumber?: OfficialWhatsappDeps['lookupNumber'] } = {}) {
  let now = 1_000_000;
  const d = {
    loadConfig: vi.fn<OfficialWhatsappDeps['loadConfig']>(overrides.loadConfig ?? (async () => ({ phoneNumberId: 'pn-1', accessToken: 'tok' }))),
    lookupNumber: vi.fn<OfficialWhatsappDeps['lookupNumber']>(overrides.lookupNumber ?? (async () => '+91 77458 68073')),
    now: () => now,
  };
  return { d, advance: (ms: number) => (now += ms) };
}

beforeEach(() => {
  __clearOfficialWhatsappCache();
});

describe('toWaMeNumber', () => {
  it('keeps digits only and rejects implausible numbers', () => {
    expect(toWaMeNumber('+91 77458-68073')).toBe('917745868073');
    expect(toWaMeNumber('12345')).toBeNull();
    expect(toWaMeNumber(null)).toBeNull();
  });
});

describe('getOfficialWhatsappNumber', () => {
  it('returns the connected number as wa.me digits', async () => {
    const { d } = deps();
    await expect(getOfficialWhatsappNumber('t1', d)).resolves.toBe('917745868073');
    expect(d.lookupNumber).toHaveBeenCalledWith('pn-1', 'tok');
  });

  it('returns null when WhatsApp is not connected', async () => {
    const { d } = deps({ loadConfig: vi.fn(async () => null) });
    await expect(getOfficialWhatsappNumber('t1', d)).resolves.toBeNull();
    expect(d.lookupNumber).not.toHaveBeenCalled();
  });

  it('caches the number instead of asking Meta on every page view', async () => {
    const { d, advance } = deps();
    await getOfficialWhatsappNumber('t1', d);
    advance(60 * 60 * 1000);
    await getOfficialWhatsappNumber('t1', d);
    expect(d.lookupNumber).toHaveBeenCalledTimes(1);

    advance(6 * 60 * 60 * 1000);
    await getOfficialWhatsappNumber('t1', d);
    expect(d.lookupNumber).toHaveBeenCalledTimes(2);
  });

  it('looks the number up again when a different number is connected', async () => {
    const { d } = deps();
    await getOfficialWhatsappNumber('t1', d);
    d.loadConfig.mockResolvedValue({ phoneNumberId: 'pn-2', accessToken: 'tok' });
    d.lookupNumber.mockResolvedValue('+1 415 555 0100');

    await expect(getOfficialWhatsappNumber('t1', d)).resolves.toBe('14155550100');
  });

  it('returns null without throwing when Meta fails, and retries after a few minutes', async () => {
    const { d, advance } = deps({ lookupNumber: vi.fn(async () => { throw new Error('Meta API error: 401'); }) });
    await expect(getOfficialWhatsappNumber('t1', d)).resolves.toBeNull();
    await getOfficialWhatsappNumber('t1', d);
    expect(d.lookupNumber).toHaveBeenCalledTimes(1);

    advance(5 * 60 * 1000);
    d.lookupNumber.mockResolvedValue('+91 77458 68073');
    await expect(getOfficialWhatsappNumber('t1', d)).resolves.toBe('917745868073');
  });

  it('keeps tenants apart', async () => {
    const { d } = deps();
    d.loadConfig.mockImplementation(async (tenantId) => (tenantId === 't1' ? { phoneNumberId: 'pn-1', accessToken: 'tok' } : null));
    await expect(getOfficialWhatsappNumber('t1', d)).resolves.toBe('917745868073');
    await expect(getOfficialWhatsappNumber('t2', d)).resolves.toBeNull();
  });
});

describe('"Book on WhatsApp" message', () => {
  it('starts the WhatsApp booking assistant', () => {
    // Same text the booking page pre-fills (src/app/book/[id]/page.tsx).
    expect(isBookingRequest("Hi SmileCare Dental & Implant Clinic, I'd like to book an appointment.")).toBe(true);
  });
});
