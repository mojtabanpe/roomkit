import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Mirrors deploy/nginx/roomkit.conf private-route location (query string not matched). */
const PRIVATE_ROUTE_RE =
  /^\/(admin|profile|login|register|agent-rooms)(\/|$)|^\/(room|t|checkout)\/|^\/payment\/return\/?$/;

const repoRoot = join(__dirname, '../../../..');

describe('deploy/nginx roomkit.conf private routes', () => {
  const conf = readFileSync(
    join(repoRoot, 'deploy/nginx/roomkit.conf'),
    'utf8',
  );

  it('includes payment/return in the private noindex location block', () => {
    expect(conf).toMatch(/\^\/payment\/return\/\?\$/);
  });

  it.each([
  '/payment/return',
  '/payment/return/',
  '/checkout/pro',
  '/checkout/free?plan=free',
  ])('serves CSR noindex path %s (query ignored by nginx match)', (path) => {
    const pathname = path.split('?')[0]!;
    expect(PRIVATE_ROUTE_RE.test(pathname)).toBe(true);
  });

  it('does not treat arbitrary paths as payment return', () => {
    expect(PRIVATE_ROUTE_RE.test('/payment/foo')).toBe(false);
  });
});