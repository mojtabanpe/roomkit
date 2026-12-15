import { Request } from 'express';
import { clientIp } from './client-ip';

function req(headers: Record<string, string>, remote = '9.9.9.9'): Request {
  return {
    headers,
    socket: { remoteAddress: remote },
  } as Request;
}

describe('clientIp', () => {
  it('uses X-Real-IP from nginx and ignores spoofed X-Forwarded-For', () => {
    expect(
      clientIp(
        req({
          'x-real-ip': '198.51.100.44',
          'x-forwarded-for': '1.1.1.1, 2.2.2.2',
        }),
      ),
    ).toBe('198.51.100.44');
  });

  it('falls back to the socket address when X-Real-IP is missing', () => {
    expect(clientIp(req({}, '203.0.113.8'))).toBe('203.0.113.8');
  });
});