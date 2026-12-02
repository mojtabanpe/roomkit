/**
 * Where the organization panel lives.
 *  - Production: `tenant.<root domain>`.
 *  - Local dev: the tenant dev server on :5500.
 *  - Any other environment (QA, previews) can point at its own panel with
 *    `<meta name="roomkit-tenant-portal" content="http://host:port">`, so the
 *    link never depends on a hard-coded port.
 */
export function tenantPortalUrl(email = ''): string {
  if (typeof window === 'undefined') return '/';

  const { hostname, protocol } = window.location;
  const query = email ? `?email=${encodeURIComponent(email)}` : '';

  const override = document
    .querySelector('meta[name="roomkit-tenant-portal"]')
    ?.getAttribute('content')
    ?.trim()
    .replace(/\/+$/, '');
  if (override && /^https?:\/\//.test(override)) {
    return `${override}/${query}`;
  }

  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return `${protocol}//${hostname}:5500/${query}`;
  }

  const root = hostname.replace(/^www\./, '').replace(/^app\./, '');
  return `${protocol}//tenant.${root}/${query}`;
}
