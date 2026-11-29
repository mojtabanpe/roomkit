import { UsageEvent } from '../database/entities/usage-event.entity';
import { RECONCILE_MIN_AGE_MS, UsageService } from './usage.service';

const NOW = new Date('2026-11-29T10:00:00Z');
const old = new Date(NOW.getTime() - RECONCILE_MIN_AGE_MS - 60_000);
const young = new Date(NOW.getTime() - 30_000);

const stay = (overrides: Partial<UsageEvent>): UsageEvent =>
  ({
    id: overrides.sourceSid ?? 'id',
    tenantId: 'tenant-1',
    room: 'gam~class',
    identity: 'u',
    kind: 'participant',
    startedAt: old,
    endedAt: null,
    units: 100,
    billedUntil: new Date(NOW.getTime() - 10_000),
    ...overrides,
  }) as UsageEvent;

function setup(open: UsageEvent[]) {
  const byId = new Map(open.map((e) => [e.id, { ...e }]));
  const updates: { id: string; endedAt: Date }[] = [];
  const manager = {
    findOne: jest.fn(
      async (_: unknown, { where }: { where: { id: string } }) =>
        byId.get(where.id) ?? null,
    ),
    update: jest.fn(
      async (_: unknown, { id }: { id: string }, patch: { endedAt: Date }) => {
        updates.push({ id, endedAt: patch.endedAt });
        byId.delete(id);
      },
    ),
    increment: jest.fn(),
  };
  const dataSource = {
    transaction: jest.fn((cb: (m: typeof manager) => unknown) => cb(manager)),
  };
  const events = { find: jest.fn().mockResolvedValue(open) };
  const livekit = {
    liveRooms: jest.fn(),
    listParticipants: jest.fn(),
  };
  const service = new UsageService(
    events as never,
    {} as never,
    dataSource as never,
    livekit as never,
    { get: () => undefined } as never,
    {} as never,
  );
  return { service, livekit, updates, manager };
}

describe('UsageService.reconcile', () => {
  it('closes a participant stay whose sid LiveKit no longer lists, at its watermark', async () => {
    const gone = stay({ sourceSid: 'PA_gone' });
    const here = stay({ sourceSid: 'PA_here' });
    const { service, livekit, updates, manager } = setup([gone, here]);
    livekit.liveRooms.mockResolvedValue(new Map([['gam~class', 'RM_1']]));
    livekit.listParticipants.mockResolvedValue([{ sid: 'PA_here' }]);

    await expect(service.reconcile(NOW)).resolves.toBe(1);
    expect(updates).toEqual([{ id: 'PA_gone', endedAt: gone.billedUntil }]);
    // Closing must not charge anything further.
    expect(manager.increment).not.toHaveBeenCalled();
  });

  it('closes every stay of a room LiveKit does not have open', async () => {
    const { service, livekit, updates } = setup([
      stay({ sourceSid: 'PA_1', room: 'gam~gone' }),
      stay({ sourceSid: 'RM_old', room: 'gam~gone', kind: 'room' }),
    ]);
    livekit.liveRooms.mockResolvedValue(new Map());

    await expect(service.reconcile(NOW)).resolves.toBe(2);
    expect(updates.map((u) => u.id).sort()).toEqual(['PA_1', 'RM_old']);
    expect(livekit.listParticipants).not.toHaveBeenCalled();
  });

  it('closes a room stay whose room was recreated with a new sid, keeps the live one', async () => {
    const { service, livekit, updates } = setup([
      stay({ sourceSid: 'RM_before_restart', kind: 'room' }),
      stay({ sourceSid: 'RM_now', kind: 'room' }),
    ]);
    livekit.liveRooms.mockResolvedValue(new Map([['gam~class', 'RM_now']]));

    await expect(service.reconcile(NOW)).resolves.toBe(1);
    expect(updates.map((u) => u.id)).toEqual(['RM_before_restart']);
  });

  it('leaves a stay younger than two minutes alone even if LiveKit does not list it yet', async () => {
    const { service, livekit, updates } = setup([
      stay({ sourceSid: 'PA_new', startedAt: young }),
    ]);
    livekit.liveRooms.mockResolvedValue(new Map([['gam~class', 'RM_1']]));
    livekit.listParticipants.mockResolvedValue([]);

    await expect(service.reconcile(NOW)).resolves.toBe(0);
    expect(updates).toEqual([]);
    expect(livekit.liveRooms).not.toHaveBeenCalled();
  });

  it('closes nothing when LiveKit does not answer', async () => {
    const { service, livekit, updates } = setup([stay({ sourceSid: 'PA_1' })]);
    livekit.liveRooms.mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(service.reconcile(NOW)).resolves.toBe(0);

    livekit.liveRooms.mockResolvedValue(new Map([['gam~class', 'RM_1']]));
    livekit.listParticipants.mockRejectedValue(new Error('timeout'));
    await expect(service.reconcile(NOW)).resolves.toBe(0);
    expect(updates).toEqual([]);
  });

  it('does not run while a sweep holds the rows', async () => {
    const { service, livekit } = setup([stay({ sourceSid: 'PA_1' })]);
    (service as unknown as { sweeping: boolean }).sweeping = true;
    await expect(service.reconcile(NOW)).resolves.toBe(0);
    expect(livekit.liveRooms).not.toHaveBeenCalled();
  });
});
