import { createServer, IncomingMessage, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import {
  isPrivateOrReservedIp,
  parseIpv6,
  resolvePublicAddress,
  safeWebhookPost,
  WebhookBlockedError,
} from './webhook-http';

/**
 * Local servers stand in for "public" and "private" hosts. The checks treat
 * 127.0.0.0/8 as private, so a test that needs a reachable "public" address
 * marks one loopback address as public through a test-only copy of the rule.
 */
async function listen(host: string, port = 0): Promise<{ server: Server; hits: IncomingMessage[]; port: number }> {
  const hits: IncomingMessage[] = [];
  const server = createServer((req, res) => {
    hits.push(req);
    req.resume();
    if (req.url === '/redirect') {
      res.writeHead(302, { location: `http://127.0.0.1:${(server.address() as AddressInfo).port}/landing` }).end();
      return;
    }
    res.writeHead(200).end('ok');
  });
  await new Promise<void>((resolve) => server.listen(port, host, resolve));
  return { server, hits, port: (server.address() as AddressInfo).port };
}

const close = (server: Server) => new Promise((resolve) => server.close(resolve));

describe('webhook SSRF guard', () => {
  it.each([
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254',
    '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1',
    '::1', '::', 'fe80::1', 'fe80::1%eth0', 'fd00:ec2::254', 'fc00::1', 'ff02::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '::127.0.0.1',
    '64:ff9b::a9fe:a9fe', '64:ff9b:1::a00:1', '2002:7f00:1::', '2002:c0a8:101::1',
    '2001:0:4136:e378:8000:63bf:80ff:fffe', '::ffff:0:a00:1', '[::1]', 'not-an-ip',
  ])('refuses %s', (ip) => {
    expect(isPrivateOrReservedIp(ip)).toBe(true);
  });

  it.each(['93.184.216.34', '8.8.8.8', '2606:4700:4700::1111', '::ffff:8.8.8.8', '2a00:1450:4001::1', '2620:4f:8000::1'])(
    'accepts public %s',
    (ip) => {
      expect(isPrivateOrReservedIp(ip)).toBe(false);
    },
  );

  /** First, last, and a middle address of an IPv6 prefix, as text. */
  function ipv6Samples(prefix: string, bits: number): string[] {
    const base = parseIpv6(prefix) as number[];
    const make = (fill: (bitIndex: number) => number) => {
      const bytes = base.slice();
      for (let i = bits; i < 128; i++) {
        const byte = i >> 3;
        const mask = 1 << (7 - (i & 7));
        bytes[byte] = fill(i) ? bytes[byte] | mask : bytes[byte] & ~mask;
      }
      const groups: string[] = [];
      for (let i = 0; i < 16; i += 2) groups.push(((bytes[i] << 8) | bytes[i + 1]).toString(16));
      return groups.join(':');
    };
    return [make(() => 0), make(() => 1), make((i) => i % 3)];
  }

  // IANA "IPv6 Address Space": every block except 2000::/3 (Global Unicast).
  it.each([
    ['::', 8], ['100::', 8], ['200::', 7], ['400::', 6], ['800::', 5], ['1000::', 4],
    ['4000::', 3], ['6000::', 3], ['8000::', 3], ['a000::', 3], ['c000::', 3],
    ['e000::', 4], ['f000::', 5], ['f800::', 6], ['fc00::', 7], ['fe00::', 9],
    ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
  ])('refuses the whole non-global IANA block %s/%s', (prefix, bits) => {
    for (const ip of ipv6Samples(prefix as string, bits as number)) {
      if (/^0:0:0:0:0:ffff:/.test(ip)) continue; // IPv4-mapped: judged as IPv4 below
      expect([ip, isPrivateOrReservedIp(ip)]).toEqual([ip, true]);
    }
  });

  // IANA IPv6 Special-Purpose Address Registry entries (all of them).
  it.each([
    ['::1', 128], ['::', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48],
    ['100::', 64], ['100:0:0:1::', 64], ['2001::', 23], ['2001::', 32],
    ['2001:1::1', 128], ['2001:1::2', 128], ['2001:1::3', 128], ['2001:2::', 48],
    ['2001:3::', 32], ['2001:4:112::', 48], ['2001:10::', 28], ['2001:20::', 28],
    ['2001:30::', 28], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
    ['5f00::', 16], ['fc00::', 7], ['fe80::', 10],
  ])('refuses the special-purpose prefix %s/%s', (prefix, bits) => {
    for (const ip of ipv6Samples(prefix as string, bits as number)) {
      expect([ip, isPrivateOrReservedIp(ip)]).toEqual([ip, true]);
    }
  });

  it('IPv4-mapped addresses are judged as the IPv4 address they carry', () => {
    for (const v4 of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '0.0.0.0', '192.168.0.1']) {
      expect(isPrivateOrReservedIp(`::ffff:${v4}`)).toBe(true);
    }
    expect(isPrivateOrReservedIp('::ffff:8.8.8.8')).toBe(false);
  });

  it('QA case: an IANA-reserved IPv6 prefix (4000::1) is refused', () => {
    expect(isPrivateOrReservedIp('4000::1')).toBe(true);
  });

  it('parses IPv6 forms with embedded IPv4 and zones', () => {
    expect(parseIpv6('::ffff:127.0.0.1')?.slice(10)).toEqual([0xff, 0xff, 127, 0, 0, 1]);
    expect(parseIpv6('fe80::1%lo0')?.[0]).toBe(0xfe);
    expect(parseIpv6('1::2::3')).toBeNull();
  });

  it('rejects a host when any DNS answer is private (mixed answer)', async () => {
    await expect(
      resolvePublicAddress('mixed.example', async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '127.0.0.1', family: 4 },
      ]),
    ).rejects.toBeInstanceOf(WebhookBlockedError);
  });

  it('rejects internal host names without resolving them', async () => {
    const resolver = jest.fn();
    await expect(resolvePublicAddress('metadata.google.internal', resolver)).rejects.toBeInstanceOf(
      WebhookBlockedError,
    );
    expect(resolver).not.toHaveBeenCalled();
  });

  it('DNS rebinding: a name that resolves to loopback at send time gets no connection', async () => {
    const target = await listen('127.0.0.1');
    let calls = 0;
    // First answer (registration) is public, the answer at delivery is loopback.
    const resolver = async () =>
      calls++ === 0
        ? [{ address: '93.184.216.34', family: 4 }]
        : [{ address: '127.0.0.1', family: 4 }];
    try {
      await resolvePublicAddress('rebind.example', resolver); // registration passes
      await expect(
        safeWebhookPost(`https://rebind.example:${target.port}/hook`, {
          headers: {},
          body: '{}',
          timeoutMs: 2000,
          allowPrivate: false,
          resolver,
        }),
      ).rejects.toBeInstanceOf(WebhookBlockedError);
      expect(target.hits).toHaveLength(0);
      expect(calls).toBe(2);
    } finally {
      await close(target.server);
    }
  });

  it('pins the socket to the validated answer: one lookup per request, connect goes to that address', async () => {
    const resolver = jest.fn(async () => [{ address: '93.184.216.34', family: 4 }]);
    const net = await import('node:net');
    const connect = jest.spyOn(net.Socket.prototype, 'connect');
    try {
      await expect(
        safeWebhookPost('http://pinned.example:9/hook', {
          headers: {},
          body: '{}',
          timeoutMs: 300,
          allowPrivate: false,
          resolver,
        }),
      ).rejects.toBeInstanceOf(WebhookBlockedError); // http: is refused before any lookup
      expect(resolver).not.toHaveBeenCalled();

      await safeWebhookPost('https://pinned.example:9/hook', {
        headers: {},
        body: '{}',
        timeoutMs: 300,
        allowPrivate: false,
        resolver,
      }).catch(() => undefined); // unroutable in the sandbox; only the target matters
      expect(resolver).toHaveBeenCalledTimes(1);
      const targets = connect.mock.calls
        .map((args) => args[0] as { host?: string; lookup?: unknown })
        .filter((opts) => opts && typeof opts === 'object');
      expect(targets.length).toBeGreaterThan(0);
      for (const opts of targets) {
        // The socket's own lookup must hand back only the pinned address.
        const lookup = opts.lookup as (h: string, o: object, cb: (...a: unknown[]) => void) => void;
        const answer = await new Promise<unknown[]>((resolve) =>
          lookup('pinned.example', {}, (...args) => resolve(args)),
        );
        expect(answer.slice(0, 2)).toEqual([null, '93.184.216.34']);
      }
    } finally {
      connect.mockRestore();
    }
  });

  it('refuses IP-literal private destinations and sends no request', async () => {
    const target = await listen('127.0.0.1');
    try {
      for (const host of ['127.0.0.1', '[::ffff:127.0.0.1]']) {
        await expect(
          safeWebhookPost(`https://${host}:${target.port}/hook`, {
            headers: {},
            body: '{}',
            timeoutMs: 2000,
            allowPrivate: false,
          }),
        ).rejects.toBeInstanceOf(WebhookBlockedError);
      }
      expect(target.hits).toHaveLength(0);
    } finally {
      await close(target.server);
    }
  });

  it('never follows a redirect (even when private addresses are allowed for tests)', async () => {
    const target = await listen('127.0.0.1');
    try {
      const result = await safeWebhookPost(`http://127.0.0.1:${target.port}/redirect`, {
        headers: {},
        body: '{}',
        timeoutMs: 2000,
        allowPrivate: true,
      });
      expect(result.status).toBe(302);
      expect(target.hits.map((req) => req.url)).toEqual(['/redirect']);
    } finally {
      await close(target.server);
    }
  });
});

describe('AgentWebhookService delivery with DNS rebinding', () => {
  it('registers on a public answer, then refuses delivery when the name rebinds to loopback', async () => {
    const { AgentWebhookService } = await import('./agent-webhook.service');
    const target = await listen('127.0.0.1');
    const saved: Array<Record<string, unknown>> = [];
    const hookRow = {
      id: '00000000-0000-4000-8000-0000000000aa',
      userId: '00000000-0000-4000-8000-0000000000bb',
      roomId: null,
      kind: 'webhook',
      url: '',
      secret: 'whsec_dGVzdA==',
      eventTypes: ['message.delivered'],
      active: true,
      failureCount: 0,
      lastError: null,
    };
    const webhooks = {
      count: async () => 0,
      create: (row: object) => ({ ...hookRow, ...row }),
      save: async (row: object) => ({ ...row, createdAt: new Date() }),
      find: async () => [hookRow],
      update: async () => undefined,
    };
    const deliveries = {
      findOneBy: async () => null,
      create: (row: object) => row,
      save: async (row: Record<string, unknown>) => saved.push(row),
    };
    const config = { get: (key: string) => (key === 'AGENT_ROOM_WEBHOOK_RETRY_DELAYS_MS' ? '' : undefined) };
    const service = new AgentWebhookService(webhooks as never, deliveries as never, config as never);
    let calls = 0;
    service.resolver = async () =>
      calls++ === 0 ? [{ address: '93.184.216.34', family: 4 }] : [{ address: '127.0.0.1', family: 4 }];
    try {
      const registered = await service.register(hookRow.userId, {
        url: `https://rebind.example:${target.port}/hook`,
      });
      hookRow.url = registered.url;
      await service.dispatchMessage(
        { id: '00000000-0000-4000-8000-0000000000cc', name: 'synthetic' },
        {
          id: '00000000-0000-4000-8000-0000000000dd',
          body: 'synthetic',
          type: 'status',
          authorName: 'synthetic',
          createdAt: new Date(),
          publishedAt: new Date(),
          mentionIds: [],
        } as never,
        [hookRow.userId],
      );
      expect(calls).toBe(2);
      expect(target.hits).toHaveLength(0);
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({ status: 'failed', lastStatusCode: null });
      expect(String(saved[0].lastError)).toMatch(/^SSRF blocked/);
    } finally {
      await close(target.server);
    }
  });
});
