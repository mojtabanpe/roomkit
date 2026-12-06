import { LookupAddress } from 'node:dns';
import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP, LookupFunction, Socket } from 'node:net';

/**
 * Outbound HTTP for agent webhooks and MCP Event subscriptions.
 *
 * SSRF rules enforced at connection time, not only at registration:
 * - The host name is resolved once per request; every returned address must
 *   be public, and the socket connects to exactly that validated address
 *   (the lookup result is pinned), so DNS rebinding between a check and the
 *   connect is impossible.
 * - After connect, the socket's actual remote address is checked again.
 * - Redirects are never followed; a 3xx is a failed delivery.
 * - IPv4: private, loopback, link-local, CGNAT, multicast, reserved,
 *   documentation, benchmarking, and cloud-metadata ranges are refused.
 * - IPv6: only IANA Global Unicast (2000::/3) minus the special-purpose
 *   prefixes inside it is allowed; ::ffff:a.b.c.d is judged as a.b.c.d. All
 *   other IPv6 space (including NAT64, 6to4, Teredo, and IANA-reserved
 *   prefixes such as 4000::/3) is refused.
 */

export class WebhookBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebhookBlockedError';
  }
}

type Resolver = (hostname: string) => Promise<LookupAddress[]>;

const defaultResolver: Resolver = (hostname) =>
  dnsLookup(hostname, { all: true, verbatim: true });

const IPV4_BLOCKED: Array<[number, number]> = [
  // [network, prefix] as 32-bit integers
  [ipv4ToInt('0.0.0.0'), 8],
  [ipv4ToInt('10.0.0.0'), 8],
  [ipv4ToInt('100.64.0.0'), 10],
  [ipv4ToInt('127.0.0.0'), 8],
  [ipv4ToInt('169.254.0.0'), 16],
  [ipv4ToInt('172.16.0.0'), 12],
  [ipv4ToInt('192.0.0.0'), 24],
  [ipv4ToInt('192.0.2.0'), 24],
  [ipv4ToInt('192.88.99.0'), 24],
  [ipv4ToInt('192.168.0.0'), 16],
  [ipv4ToInt('198.18.0.0'), 15],
  [ipv4ToInt('198.51.100.0'), 24],
  [ipv4ToInt('203.0.113.0'), 24],
  [ipv4ToInt('224.0.0.0'), 4],
  [ipv4ToInt('240.0.0.0'), 4],
];

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map((n) => Number(n));
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function isBlockedIpv4(ip: string): boolean {
  if (isIP(ip) !== 4) return true;
  const value = ipv4ToInt(ip);
  return IPV4_BLOCKED.some(([network, prefix]) => {
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    return ((value & mask) >>> 0) === ((network & mask) >>> 0);
  });
}

/** Parses an IPv6 literal (with optional zone and embedded IPv4) into 16 bytes. */
export function parseIpv6(raw: string): number[] | null {
  let ip = raw.replace(/^\[|\]$/g, '');
  const zone = ip.indexOf('%');
  if (zone !== -1) ip = ip.slice(0, zone);
  if (isIP(ip) !== 6) return null;

  let tail: number[] = [];
  const lastColon = ip.lastIndexOf(':');
  const lastPart = ip.slice(lastColon + 1);
  if (lastPart.includes('.')) {
    if (isIP(lastPart) !== 4) return null;
    tail = lastPart.split('.').map((n) => Number(n));
    ip = ip.slice(0, lastColon + 1) + '0:0';
  }

  const [head, rest] = ip.includes('::') ? ip.split('::') : [ip, null];
  const headGroups = head ? head.split(':').filter((g) => g !== '') : [];
  const restGroups = rest !== null && rest ? rest.split(':').filter((g) => g !== '') : [];
  const missing = 8 - headGroups.length - restGroups.length;
  if (rest === null ? missing !== 0 : missing < 0) return null;
  const groups = [...headGroups, ...Array(rest === null ? 0 : missing).fill('0'), ...restGroups];
  if (groups.length !== 8) return null;

  const bytes: number[] = [];
  for (const group of groups) {
    const value = Number.parseInt(group, 16);
    if (!/^[0-9a-f]{1,4}$/i.test(group) || Number.isNaN(value)) return null;
    bytes.push((value >> 8) & 0xff, value & 0xff);
  }
  if (tail.length === 4) bytes.splice(12, 4, ...tail);
  return bytes;
}

function bytesPrefixEqual(bytes: number[], prefix: number[], bits: number): boolean {
  for (let i = 0; i < bits; i++) {
    const byte = i >> 3;
    const bit = 7 - (i & 7);
    if (((bytes[byte] >> bit) & 1) !== ((prefix[byte] >> bit) & 1)) return false;
  }
  return true;
}

const V6 = (literal: string) => parseIpv6(literal) as number[];

/**
 * IPv6 is an allowlist, not a blocklist: only the IANA Global Unicast block
 * 2000::/3 (IANA "IPv6 Address Space" registry) may be a webhook target.
 * Everything else (unspecified, loopback, IPv4-mapped/compatible, NAT64,
 * discard, unique-local, link-local, site-local, multicast, SRv6 SIDs, and
 * every prefix that IANA marks "Reserved by IETF") is refused.
 */
const IPV6_GLOBAL_UNICAST: [number[], number] = [V6('2000::'), 3];

/**
 * Prefixes inside 2000::/3 from the IANA IPv6 Special-Purpose Address
 * Registry that must not be reached. The whole IETF protocol assignment block
 * 2001::/23 is refused (Teredo, benchmarking, ORCHID, AMT, anycast service
 * addresses): none of it is a legitimate webhook host.
 */
export const IPV6_SPECIAL_IN_GLOBAL: Array<[string, number, string]> = [
  ['2001::', 23, 'IETF protocol assignments (incl. Teredo 2001::/32, benchmarking 2001:2::/48, ORCHIDv2 2001:20::/28)'],
  ['2001:db8::', 32, 'documentation'],
  ['2002::', 16, '6to4'],
  ['3fff::', 20, 'documentation (RFC 9637)'],
];
const IPV6_SPECIAL: Array<[number[], number]> = IPV6_SPECIAL_IN_GLOBAL.map(
  ([prefix, bits]) => [V6(prefix), bits],
);

function isPublicIpv6(bytes: number[]): boolean {
  // ::ffff:a.b.c.d is the same host as a.b.c.d (dual-stack sockets report
  // IPv4 peers this way); judge it as that IPv4 address.
  if (bytes.slice(0, 10).every((b) => b === 0) && bytes[10] === 0xff && bytes[11] === 0xff) {
    return !isBlockedIpv4(bytes.slice(12).join('.'));
  }
  if (!bytesPrefixEqual(bytes, IPV6_GLOBAL_UNICAST[0], IPV6_GLOBAL_UNICAST[1])) return false;
  return !IPV6_SPECIAL.some(([prefix, bits]) => bytesPrefixEqual(bytes, prefix, bits));
}

export function isPrivateOrReservedIp(raw: string): boolean {
  const ip = String(raw).trim().replace(/^\[|\]$/g, '');
  const family = isIP(ip.split('%')[0]);
  if (family === 4) return isBlockedIpv4(ip);
  if (family !== 6) return true;
  // A zone index only exists for link-local and similar scoped addresses.
  if (ip.includes('%')) return true;
  const bytes = parseIpv6(ip);
  if (!bytes) return true;
  return !isPublicIpv6(bytes);
}

function hostnameOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
}

export function isInternalHostname(hostname: string): boolean {
  const host = hostname.replace(/\.$/, '');
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata' ||
    host === 'metadata.google.internal'
  );
}

/**
 * Resolves a host and returns one validated address to connect to. Every
 * address in the answer must be public; one private answer rejects the host,
 * so a mixed answer cannot be raced.
 */
export async function resolvePublicAddress(
  hostname: string,
  resolver: Resolver = defaultResolver,
): Promise<LookupAddress> {
  if (isInternalHostname(hostname)) {
    throw new WebhookBlockedError('internal host name');
  }
  const family = isIP(hostname);
  if (family) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new WebhookBlockedError('private or reserved address');
    }
    return { address: hostname, family };
  }
  let answers: LookupAddress[];
  try {
    answers = await resolver(hostname);
  } catch {
    throw new WebhookBlockedError('host name does not resolve');
  }
  if (answers.length === 0) {
    throw new WebhookBlockedError('host name does not resolve');
  }
  if (answers.some((entry) => isPrivateOrReservedIp(entry.address))) {
    throw new WebhookBlockedError('host resolves to a private or reserved address');
  }
  return answers[0];
}

export interface SafePostOptions {
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
  /** Only for local tests: skip address checks entirely. */
  allowPrivate: boolean;
  resolver?: Resolver;
  /** Upper bound for the response body that is read (bytes). */
  maxResponseBytes?: number;
}

export interface SafePostResult {
  status: number;
  body: string;
  remoteAddress: string | null;
}

/**
 * POSTs to the URL over a socket pinned to one validated address. Never
 * follows redirects. Throws WebhookBlockedError when the destination is not
 * allowed; no bytes are sent in that case.
 */
export async function safeWebhookPost(
  rawUrl: string,
  options: SafePostOptions,
): Promise<SafePostResult> {
  const url = new URL(rawUrl);
  if (url.username || url.password) {
    throw new WebhookBlockedError('credentials in URL');
  }
  const allowedProtocols = options.allowPrivate ? ['https:', 'http:'] : ['https:'];
  if (!allowedProtocols.includes(url.protocol)) {
    throw new WebhookBlockedError('protocol not allowed');
  }
  const hostname = hostnameOf(url);

  let pinned: LookupAddress | null = null;
  if (!options.allowPrivate) {
    pinned = await resolvePublicAddress(hostname, options.resolver);
  }

  const transport = url.protocol === 'https:' ? https : http;
  const maxBytes = options.maxResponseBytes ?? 64 * 1024;

  return new Promise<SafePostResult>((resolve, reject) => {
    let settled = false;
    const finish = (error: Error | null, result?: SafePostResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error || !result) reject(error ?? new Error('no response'));
      else resolve(result);
    };
    const pinnedAddress = pinned;

    const request = transport.request(
      {
        protocol: url.protocol,
        hostname,
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers: {
          ...options.headers,
          'content-length': String(Buffer.byteLength(options.body)),
        },
        // A fresh socket per request: a pooled socket could point elsewhere.
        agent: false,
        // TLS still verifies the certificate for the original host name.
        servername: isIP(hostname) ? undefined : hostname,
        ...(pinnedAddress
          ? {
              lookup: ((
                _host: string,
                lookupOptions: { all?: boolean },
                callback: (...args: unknown[]) => void,
              ) => {
                // Connect only to the address validated above.
                if (lookupOptions?.all) callback(null, [pinnedAddress]);
                else callback(null, pinnedAddress.address, pinnedAddress.family);
              }) as unknown as LookupFunction,
            }
          : {}),
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size <= maxBytes) chunks.push(chunk);
        });
        response.on('end', () =>
          finish(null, {
            status: response.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
            remoteAddress: response.socket?.remoteAddress ?? null,
          }),
        );
        response.on('error', (error) => finish(error));
      },
    );

    // The body is written only after the connected address passed the check,
    // so a refused destination never receives a byte of the event.
    request.on('socket', (socket: Socket) => {
      const verifyAndSend = () => {
        if (!options.allowPrivate) {
          const remote = socket.remoteAddress ?? '';
          if (
            !remote ||
            isPrivateOrReservedIp(remote) ||
            (pinned &&
              remote.replace(/^::ffff:/i, '') !== pinned.address.replace(/^::ffff:/i, ''))
          ) {
            const error = new WebhookBlockedError(
              'connected address is not the validated public address',
            );
            request.destroy(error);
            finish(error);
            return;
          }
        }
        request.end(options.body);
      };
      if (socket.connecting) socket.once('connect', verifyAndSend);
      else verifyAndSend();
    });
    request.on('error', (error) => finish(error));

    const timer = setTimeout(() => {
      const error = new Error('webhook request timed out');
      request.destroy(error);
      finish(error);
    }, options.timeoutMs);
  });
}
