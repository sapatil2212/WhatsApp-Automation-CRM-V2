import { SEGMENTS } from '@/lib/business/terminology';

/**
 * Every static top-level route folder in src/app (route groups flattened).
 * top-level-routes.test.ts fails when this drifts from the app directory,
 * so add new top-level pages here.
 */
export const TOP_LEVEL_ROUTES: ReadonlySet<string> = new Set([
  'about', 'about-us', 'admin', 'admin-panel', 'ai-automation', 'analytics', 'api', 'api-docs', 'auth', 'automations',
  'blog', 'book', 'book-demo', 'campaigns', 'careers', 'connections', 'contact', 'contact-us', 'contacts', 'crm',
  'customer-stories', 'dashboard', 'data-deletion', 'enterprise', 'features', 'flows', 'forgot-password', 'healthcare',
  'inbox', 'integrations', 'login', 'pipelines', 'pricing', 'privacy-policy', 'qr', 'queue', 'refund-policy', 'review', 'reviews',
  'security', 'sequences', 'settings', 'shared-team-inbox', 'shipping-policy', 'signup', 'subscription', 'super-admin',
  'templates', 'terms', 'terms-and-conditions', 'terms-of-service', 'verify', 'whatsapp-marketing',
]);

/**
 * True when no route can serve this path. The dashboard's `[businessSegment]`
 * route catches every unknown first segment, and its response streams, so a
 * typo or a missing page (e.g. /shipping-policy) came back as HTTP 200. The
 * proxy uses this to answer a real 404 before anything is rendered.
 */
export function isUnknownTopLevelPath(pathname: string): boolean {
  let first = pathname.split('/')[1] ?? '';
  try {
    first = decodeURIComponent(first);
  } catch {
    return true; // malformed escape: nothing can serve it
  }
  if (!first) return false; // "/"
  // Next internals (/_next, /__nextjs…) and files such as /robots.txt, /sitemap.xml.
  if (first.startsWith('_') || first.includes('.')) return false;
  if (TOP_LEVEL_ROUTES.has(first)) return false;
  return !Object.hasOwn(SEGMENTS, first);
}
