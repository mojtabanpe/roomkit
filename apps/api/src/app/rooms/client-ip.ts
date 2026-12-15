import { Request } from 'express';

/** nginx sets X-Real-IP from the socket address; do not trust X-Forwarded-For from clients. */
export function clientIp(req: Request): string | undefined {
  const real = req.headers['x-real-ip'];
  if (typeof real === 'string' && real.trim()) return real.trim();
  return req.ip ?? req.socket?.remoteAddress ?? undefined;
}