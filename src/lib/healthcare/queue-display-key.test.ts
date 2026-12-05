import { describe, expect, it } from 'vitest';

import { displayVersionOf, isValidQueueDisplayKey, parseQueueDisplayKey, queueDisplayKey, queueDisplayRoom } from './queue-display-key';

const CLINIC = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('queue display key', () => {
  it('verifies a key it issued, for the same version only', () => {
    const key = queueDisplayKey(CLINIC, 0);
    expect(parseQueueDisplayKey(key)?.clinicId).toBe(CLINIC);
    expect(isValidQueueDisplayKey(key, 0)).toBe(true);
    // Resetting the link (version + 1) retires every older key.
    expect(isValidQueueDisplayKey(key, 1)).toBe(false);
    expect(isValidQueueDisplayKey(queueDisplayKey(CLINIC, 1), 1)).toBe(true);
  });

  it('rejects forged or malformed keys', () => {
    const key = queueDisplayKey(CLINIC, 0);
    const other = '1b4e28ba-2fa1-41d2-883f-0016d3cca427';
    expect(isValidQueueDisplayKey(`${other}.${key.split('.')[1]}`, 0)).toBe(false);
    expect(isValidQueueDisplayKey(`${CLINIC}.${'A'.repeat(32)}`, 0)).toBe(false);
    expect(isValidQueueDisplayKey(CLINIC, 0)).toBe(false);
    expect(isValidQueueDisplayKey(`${key}.x`, 0)).toBe(false);
    expect(parseQueueDisplayKey('not-a-key')).toBeNull();
  });

  it('reads the version from tenant settings', () => {
    expect(displayVersionOf(null)).toBe(0);
    expect(displayVersionOf({})).toBe(0);
    expect(displayVersionOf({ queueDisplayVersion: 3 })).toBe(3);
    expect(displayVersionOf({ queueDisplayVersion: '3' })).toBe(0);
  });

  it('derives a socket room server.js accepts, distinct per tenant', () => {
    const room = queueDisplayRoom('tenant-a');
    expect(room).toMatch(/^qd:[a-f0-9]{40}$/);
    expect(queueDisplayRoom('tenant-b')).not.toBe(room);
  });
});
