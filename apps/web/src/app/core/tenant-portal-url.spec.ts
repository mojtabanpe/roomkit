import { tenantPortalUrl } from './tenant-portal-url';

describe('tenantPortalUrl', () => {
  afterEach(() =>
    document.head.querySelector('meta[name="roomkit-tenant-portal"]')?.remove(),
  );

  it('uses the dev port on localhost', () => {
    expect(tenantPortalUrl('a@b.ir')).toBe(
      'http://localhost:5500/?email=a%40b.ir',
    );
  });

  it('prefers the environment meta override', () => {
    const meta = document.createElement('meta');
    meta.name = 'roomkit-tenant-portal';
    meta.content = 'http://127.0.0.1:4320/';
    document.head.appendChild(meta);
    expect(tenantPortalUrl()).toBe('http://127.0.0.1:4320/');
  });

  it('ignores a non-http override', () => {
    const meta = document.createElement('meta');
    meta.name = 'roomkit-tenant-portal';
    meta.content = 'javascript:alert(1)';
    document.head.appendChild(meta);
    expect(tenantPortalUrl()).toBe('http://localhost:5500/');
  });
});
