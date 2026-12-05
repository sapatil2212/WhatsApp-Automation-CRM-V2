/**
 * Small user-agent parser for the "Active sessions" list.
 *
 * It only has to name a sign-in well enough for the user to recognise it
 * ("Chrome on Windows", "Safari on iPhone"), so it covers the major browsers
 * and platforms and falls back to "Unknown" rather than guessing.
 */

export type DeviceKind = 'desktop' | 'mobile' | 'tablet' | 'unknown';

export interface ParsedUserAgent {
  browser: string;
  os: string;
  device: DeviceKind;
}

// Order matters: Edge, Opera, Samsung and in-app browsers all also claim
// "Chrome", and Chrome claims "Safari".
const BROWSERS: Array<[RegExp, string]> = [
  [/\bEdg(?:e|A|iOS)?\//, 'Edge'],
  [/\b(?:OPR|Opera)\//, 'Opera'],
  [/\bSamsungBrowser\//, 'Samsung Internet'],
  [/\bFBA[NV]\/|\bFB_IAB\//, 'Facebook'],
  [/\bInstagram\b/, 'Instagram'],
  [/\bFirefox\/|\bFxiOS\//, 'Firefox'],
  [/\bCriOS\/|\bChrome\//, 'Chrome'],
  [/\bVersion\/[\d.]+.*Safari\//, 'Safari'],
  [/\bcurl\//, 'curl'],
  [/\bPostmanRuntime\//, 'Postman'],
];

export function parseUserAgent(ua: string | null | undefined): ParsedUserAgent {
  const s = (ua ?? '').trim();
  if (!s) return { browser: 'Unknown browser', os: 'Unknown OS', device: 'unknown' };

  const browser = BROWSERS.find(([re]) => re.test(s))?.[1] ?? 'Unknown browser';

  let os = 'Unknown OS';
  let device: DeviceKind = 'unknown';

  if (/\biPad\b/.test(s)) {
    os = 'iPadOS';
    device = 'tablet';
  } else if (/\biPhone\b|\biPod\b/.test(s)) {
    os = 'iOS';
    device = 'mobile';
  } else if (/\bAndroid\b/.test(s)) {
    os = 'Android';
    // Android tablets omit "Mobile".
    device = /\bMobile\b/.test(s) ? 'mobile' : 'tablet';
  } else if (/\bWindows Phone\b/.test(s)) {
    os = 'Windows Phone';
    device = 'mobile';
  } else if (/\bWindows\b/.test(s)) {
    os = 'Windows';
    device = 'desktop';
  } else if (/\bCrOS\b/.test(s)) {
    os = 'ChromeOS';
    device = 'desktop';
  } else if (/\bMac OS X\b|\bMacintosh\b/.test(s)) {
    os = 'macOS';
    device = 'desktop';
  } else if (/\bLinux\b/.test(s)) {
    os = 'Linux';
    device = 'desktop';
  }

  return { browser, os, device };
}

/** "Chrome on Windows". */
export function describeUserAgent(parsed: ParsedUserAgent): string {
  if (parsed.browser === 'Unknown browser' && parsed.os === 'Unknown OS') return 'Unknown device';
  if (parsed.os === 'Unknown OS') return parsed.browser;
  if (parsed.browser === 'Unknown browser') return parsed.os;
  return `${parsed.browser} on ${parsed.os}`;
}

export interface ClientInfo {
  userAgent: string | null;
  ipAddress: string | null;
  location: string | null;
}

interface HeaderSource {
  get(name: string): string | null;
}

function cleanIp(raw: string | null | undefined): string | null {
  const first = raw?.split(',')[0]?.trim();
  if (!first) return null;
  // IPv4-mapped IPv6 ("::ffff:203.0.113.7") reads better as plain IPv4.
  const ip = first.replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/, '$1');
  return ip.slice(0, 64);
}

function decodeHeader(value: string | null): string | null {
  if (!value) return null;
  try {
    return decodeURIComponent(value).trim() || null;
  } catch {
    return value.trim() || null;
  }
}

/**
 * Who is signing in, from request headers. Location is filled only from
 * geo headers a CDN already adds (Cloudflare, Vercel); no lookup is made.
 */
export function clientInfoFromHeaders(headers: HeaderSource): ClientInfo {
  const userAgent = headers.get('user-agent')?.trim().slice(0, 512) || null;
  const ipAddress = cleanIp(headers.get('cf-connecting-ip') ?? headers.get('x-forwarded-for') ?? headers.get('x-real-ip'));

  const city = decodeHeader(headers.get('x-vercel-ip-city') ?? headers.get('cf-ipcity'));
  const country = decodeHeader(headers.get('x-vercel-ip-country') ?? headers.get('cf-ipcountry'));
  // Cloudflare uses XX / T1 for unknown and Tor.
  const usableCountry = country && !['XX', 'T1'].includes(country.toUpperCase()) ? country : null;
  const location = [city, usableCountry].filter(Boolean).join(', ').slice(0, 120) || null;

  return { userAgent, ipAddress, location };
}
