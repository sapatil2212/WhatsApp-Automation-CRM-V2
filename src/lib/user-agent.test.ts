import { describe, expect, it } from 'vitest';

import { clientInfoFromHeaders, describeUserAgent, parseUserAgent } from './user-agent';

const UA = {
  chromeWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  edgeWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  safariMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  safariIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  chromeIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  chromeAndroidPhone:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  samsungTablet:
    'Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Safari/537.36',
  firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
};

describe('parseUserAgent', () => {
  it.each([
    [UA.chromeWindows, 'Chrome', 'Windows', 'desktop'],
    [UA.edgeWindows, 'Edge', 'Windows', 'desktop'],
    [UA.safariMac, 'Safari', 'macOS', 'desktop'],
    [UA.safariIphone, 'Safari', 'iOS', 'mobile'],
    [UA.chromeIphone, 'Chrome', 'iOS', 'mobile'],
    [UA.chromeAndroidPhone, 'Chrome', 'Android', 'mobile'],
    [UA.samsungTablet, 'Samsung Internet', 'Android', 'tablet'],
    [UA.firefoxLinux, 'Firefox', 'Linux', 'desktop'],
    [UA.ipad, 'Safari', 'iPadOS', 'tablet'],
  ])('parses %s', (ua, browser, os, device) => {
    expect(parseUserAgent(ua)).toEqual({ browser, os, device });
  });

  it('falls back to unknown for an empty or odd agent', () => {
    expect(parseUserAgent(null)).toEqual({ browser: 'Unknown browser', os: 'Unknown OS', device: 'unknown' });
    expect(describeUserAgent(parseUserAgent(''))).toBe('Unknown device');
    expect(describeUserAgent(parseUserAgent('curl/8.4.0'))).toBe('curl');
  });

  it('describes a device as "Browser on OS"', () => {
    expect(describeUserAgent(parseUserAgent(UA.chromeWindows))).toBe('Chrome on Windows');
  });
});

describe('clientInfoFromHeaders', () => {
  it('takes the first forwarded IP and unwraps IPv4-mapped addresses', () => {
    const info = clientInfoFromHeaders(new Headers({ 'x-forwarded-for': '::ffff:203.0.113.7, 10.0.0.1', 'user-agent': 'UA' }));
    expect(info).toEqual({ userAgent: 'UA', ipAddress: '203.0.113.7', location: null });
  });

  it('uses CDN geo headers when present and ignores unknown countries', () => {
    expect(clientInfoFromHeaders(new Headers({ 'x-vercel-ip-city': 'S%C3%A3o%20Paulo', 'x-vercel-ip-country': 'BR' })).location).toBe(
      'São Paulo, BR',
    );
    expect(clientInfoFromHeaders(new Headers({ 'cf-ipcountry': 'IN' })).location).toBe('IN');
    expect(clientInfoFromHeaders(new Headers({ 'cf-ipcountry': 'XX' })).location).toBeNull();
  });

  it('returns nulls when nothing is known', () => {
    expect(clientInfoFromHeaders(new Headers())).toEqual({ userAgent: null, ipAddress: null, location: null });
  });
});
