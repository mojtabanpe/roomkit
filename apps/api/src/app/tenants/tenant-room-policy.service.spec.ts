import { Tenant } from '../database/entities/tenant.entity';
import {
  FREE_ROOM_LIMITS,
  TenantRoomPolicyService,
} from './tenant-room-policy.service';

describe('TenantRoomPolicyService', () => {
  const tenant = (overrides: Partial<Tenant> = {}): Tenant =>
    ({
      id: 'tenant-1',
      key: 'store',
      active: true,
      planMode: 'prepaid',
      paidUntil: null,
      maxParticipants: 100,
      ...overrides,
    }) as Tenant;

  it('only enables Full HD for the configured unlimited tenant', () => {
    const service = new TenantRoomPolicyService(
      {} as never,
      {} as never,
      {} as never,
    );
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      FHD_TENANT_ID: 'tenant-1',
    });
    try {
      expect(service.limits(tenant({ planMode: 'unlimited' }))).toMatchObject({
        video: null,
        allowFullHd: true,
      });
      expect(
        service.limits(tenant({ id: 'other', planMode: 'unlimited' }))
          .allowFullHd,
      ).toBeUndefined();
      expect(
        service.limits(tenant({ planMode: 'pay_as_you_go' })).allowFullHd,
      ).toBeUndefined();
      expect(service.limits(tenant()).video).toEqual(FREE_ROOM_LIMITS.video);
    } finally {
      env.restore();
    }
  });

  it('applies every free-plan room limit and caps a larger request', () => {
    const service = new TenantRoomPolicyService(
      {} as never,
      {} as never,
      {} as never,
    );

    expect(service.limits(tenant(), 50)).toEqual({
      ...FREE_ROOM_LIMITS,
      maxParticipants: 10,
    });
  });

  it('does not raise a tenant ceiling that is already below the free limit', () => {
    const service = new TenantRoomPolicyService(
      {} as never,
      {} as never,
      {} as never,
    );

    expect(service.limits(tenant({ maxParticipants: 6 })).maxParticipants).toBe(
      6,
    );
  });

  it('keeps the pro plan at its tenant participant ceiling', () => {
    const service = new TenantRoomPolicyService(
      {} as never,
      {} as never,
      {} as never,
    );

    expect(
      service.limits(
        tenant({ planMode: 'unlimited', maxParticipants: 300 }),
        500,
      ),
    ).toEqual({
      maxParticipants: 300,
      maxDurationSeconds: null,
      video: null,
    });
  });

  it('rejects another join after a free room has run for 30 minutes', async () => {
    const events = {
      findOne: jest.fn().mockResolvedValue({
        startedAt: new Date('2026-08-14T08:00:00.000Z'),
      }),
    };
    const balances = { findOne: jest.fn() };
    const service = new TenantRoomPolicyService(
      {} as never,
      balances as never,
      events as never,
    );

    await expect(
      service.admission(
        tenant(),
        'store~daily',
        new Date('2026-08-14T08:30:00.000Z'),
      ),
    ).resolves.toEqual({ allowed: false, reason: 'duration_exceeded' });
    expect(balances.findOne).not.toHaveBeenCalled();
  });

  it('blocks admission when Pro paidUntil is expired, while allowing manual unlimited (paidUntil null)', async () => {
    const events = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([{ room: 'store~a' }]),
    };
    const service = new TenantRoomPolicyService(
      {} as never,
      {} as never,
      events as never,
    );
    const now = new Date('2026-12-01T00:00:00.000Z');

    await expect(
      service.admission(
        tenant({
          planMode: 'unlimited',
          paidUntil: new Date('2026-11-30T23:59:59.000Z'),
        }),
        'store~a',
        now,
      ),
    ).resolves.toEqual({ allowed: false, reason: 'subscription_expired' });

    await expect(
      service.expiredRooms(
        tenant({
          planMode: 'unlimited',
          paidUntil: new Date('2026-11-30T23:59:59.000Z'),
        }),
        now,
      ),
    ).resolves.toEqual(['store~a']);

    await expect(
      service.admission(
        tenant({ planMode: 'unlimited', paidUntil: null }),
        'store~a',
        now,
      ),
    ).resolves.toEqual({ allowed: true });
  });
});
