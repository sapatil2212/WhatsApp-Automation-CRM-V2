import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { isUnknownTopLevelPath, TOP_LEVEL_ROUTES } from './top-level-routes';

const APP = join(__dirname, '..', '..', 'app');
const dirs = (p: string) => readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

/** Static top-level route folders, with route groups like (marketing) flattened. */
function appTopLevel(): string[] {
  const out = new Set<string>();
  for (const name of dirs(APP)) {
    if (name.startsWith('(')) dirs(join(APP, name)).filter((c) => !c.startsWith('[') && !c.startsWith('(')).forEach((c) => out.add(c));
    else if (!name.startsWith('[') && !name.startsWith('_')) out.add(name);
  }
  return [...out].sort();
}

describe('top-level routes', () => {
  it('lists exactly the static top-level folders in src/app', () => {
    expect([...TOP_LEVEL_ROUTES].sort()).toEqual(appTopLevel());
  });

  it('treats real pages, business segments and files as known', () => {
    for (const p of ['/', '/pricing', '/shipping-policy', '/qr/abc', '/beauty', '/wellness/members', '/business/setup', '/robots.txt', '/_next/static/x.js']) {
      expect(isUnknownTopLevelPath(p), p).toBe(false);
    }
  });

  it('flags paths no route can serve', () => {
    for (const p of ['/this-page-does-not-exist', '/cancellation-policy', '/typo/setup', '/constructor', '/%E0%A4%A']) {
      expect(isUnknownTopLevelPath(p), p).toBe(true);
    }
  });
});
