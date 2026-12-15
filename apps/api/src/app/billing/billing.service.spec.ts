import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { PaymentOrder } from '../database/entities/payment-order.entity';
import { TenantBalance } from '../database/entities/tenant-balance.entity';
import { Tenant } from '../database/entities/tenant.entity';
import {
  PRO_MAX_PARTICIPANTS,
  PRO_MONTHLY_PRICE_RIAL,
  addMonths,
  tomanToUsageUnits,
} from './billing.constants';
import { BillingService } from './billing.service';
import { ZibalGateway } from './zibal.gateway';

describe('BillingService', () => {
  const makeFixture = () => {
    const ordersRepo = {
      create: jest.fn((v) => ({ id: 'order-uuid-1', ...v })),
      save: jest.fn(async (v) => v),
      update: jest.fn(async () => ({ affected: 1 })),
      findOne: jest.fn(),
      find: jest.fn(async () => []),
    };
    const tenantsRepo = {
      findOne: jest.fn(),
    };
    const txQb = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      execute: jest.fn(async () => ({ affected: 1 })),
    };
    const txManager = {
      createQueryBuilder: jest.fn(() => txQb),
      findOneOrFail: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(async () => ({ affected: 1 })),
      increment: jest.fn(async () => ({ affected: 1 })),
      create: jest.fn((_e, v) => v),
      save: jest.fn(async (_e, v) => v),
    };
    const dataSource = {
      transaction: jest.fn(async (cb: (m: typeof txManager) => unknown) =>
        cb(txManager),
      ),
    } as unknown as DataSource;
    const gateway = {
      request: jest.fn(),
      verify: jest.fn(),
    } as unknown as ZibalGateway;
    const config = {
      get: jest.fn(),
    } as unknown as ConfigService;

    const service = new BillingService(
      ordersRepo as never,
      tenantsRepo as never,
      dataSource,
      gateway,
      config,
    );

    return { service, ordersRepo, tenantsRepo, txManager, txQb, gateway };
  };

  it('adtraceReceipt returns paid amount, rejects unpaid, unknown, and malformed ids', async () => {
    const { service, ordersRepo } = makeFixture();
    const paidId = '22222222-2222-4222-8222-222222222222';
    ordersRepo.findOne.mockResolvedValue({
      id: paidId,
      status: 'PAID',
      amountRial: 70_000_000,
    });
    await expect(service.adtraceReceipt(paidId)).resolves.toEqual({
      orderId: paidId,
      amountRial: 70_000_000,
    });

    ordersRepo.findOne.mockResolvedValue({
      id: paidId,
      status: 'PENDING',
      amountRial: 70_000_000,
    });
    await expect(service.adtraceReceipt(paidId)).rejects.toBeInstanceOf(
      NotFoundException,
    );

    ordersRepo.findOne.mockResolvedValue(null);
    await expect(
      service.adtraceReceipt('33333333-3333-4333-8333-333333333333'),
    ).rejects.toBeInstanceOf(NotFoundException);

    ordersRepo.findOne.mockClear();
    await expect(
      service.adtraceReceipt('------------------------------------'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(ordersRepo.findOne).not.toHaveBeenCalled();
  });

  it('computes calendar month addition and usage units accurately', () => {
    expect(
      addMonths(new Date('2026-01-31T10:00:00.000Z'), 1).toISOString(),
    ).toBe('2026-02-28T10:00:00.000Z');
    expect(tomanToUsageUnits(100_000)).toBe(60_000); // 1,000 min = 60,000 sec
    expect(tomanToUsageUnits(50_000)).toBe(30_000);
  });

  it('blocks Pro renewal when more than 3 days remain or on permanent admin unlimited', async () => {
    const { service, tenantsRepo } = makeFixture();
    const now = new Date('2026-11-01T00:00:00.000Z');

    tenantsRepo.findOne.mockResolvedValue({
      id: 't1',
      planMode: 'unlimited',
      paidUntil: null,
      active: true,
    });
    await expect(service.createProCheckout('t1', now)).rejects.toThrow(
      ConflictException,
    );

    tenantsRepo.findOne.mockResolvedValue({
      id: 't1',
      planMode: 'unlimited',
      paidUntil: new Date('2026-11-10T00:00:00.000Z'),
      active: true,
    });
    await expect(service.createProCheckout('t1', now)).rejects.toThrow(
      ConflictException,
    );
  });

  it('validates usage top-up amount bounds and 100-Toman multiples', async () => {
    const { service } = makeFixture();
    await expect(service.createUsageTopupCheckout('t1', 10_000)).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      service.createUsageTopupCheckout('t1', 50_050),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.createUsageTopupCheckout('t1', 20_000_000),
    ).rejects.toThrow(BadRequestException);
  });

  it('leaves order pending on 503 outage and marks failed on gateway rejection', async () => {
    const { service, ordersRepo, gateway } = makeFixture();
    ordersRepo.findOne.mockResolvedValue({
      id: 'o1',
      tenantId: 't1',
      kind: 'pro_subscription',
      amountRial: PRO_MONTHLY_PRICE_RIAL,
      status: 'PENDING',
      trackId: '123456',
    });

    (gateway.verify as jest.Mock).mockRejectedValueOnce(
      new ServiceUnavailableException('down'),
    );
    await expect(service.settle('123456')).resolves.toEqual({ status: 'pending' });
    expect(ordersRepo.update).not.toHaveBeenCalled();

    (gateway.verify as jest.Mock).mockRejectedValueOnce(
      new BadGatewayException('cancelled'),
    );
    await expect(service.settle('123456')).resolves.toEqual({ status: 'failed' });
    expect(ordersRepo.update).toHaveBeenCalledWith(
      { id: 'o1', status: 'PENDING' },
      { status: 'FAILED' },
    );
  });

  it('activates Pro subscription atomically and ignores duplicate concurrent callbacks', async () => {
    const { service, ordersRepo, txManager, txQb, gateway } = makeFixture();
    const order: Partial<PaymentOrder> = {
      id: 'o1',
      tenantId: 't1',
      kind: 'pro_subscription',
      months: 1,
      units: null,
      amountRial: PRO_MONTHLY_PRICE_RIAL,
      status: 'PENDING',
      trackId: '999999',
    };
    ordersRepo.findOne.mockResolvedValue(order);
    (gateway.verify as jest.Mock).mockResolvedValue({
      kind: 'verified',
      refNumber: 'REF-1',
    });
    txManager.findOneOrFail
      .mockResolvedValueOnce(order)
      .mockResolvedValueOnce({
        id: 't1',
        planMode: 'prepaid',
        paidUntil: null,
      } as Tenant);

    await expect(service.settle('999999')).resolves.toEqual({
      status: 'paid',
      orderId: 'o1',
    });
    expect(txManager.update).toHaveBeenCalledWith(
      Tenant,
      { id: 't1' },
      expect.objectContaining({
        planMode: 'unlimited',
        maxParticipants: PRO_MAX_PARTICIPANTS,
        paidUntil: expect.any(Date),
      }),
    );

    // Concurrent second callback: UPDATE affects 0 rows -> no double grant
    txManager.update.mockClear();
    txQb.execute.mockResolvedValueOnce({ affected: 0 });
    await expect(service.settle('999999')).resolves.toEqual({
      status: 'paid',
      orderId: 'o1',
    });
    expect(txManager.update).not.toHaveBeenCalled();
  });

  it('credits usage units and upgrades prepaid tenant to pay_as_you_go on top-up', async () => {
    const { service, ordersRepo, txManager, gateway } = makeFixture();
    const order: Partial<PaymentOrder> = {
      id: 'o2',
      tenantId: 't2',
      kind: 'usage_topup',
      months: null,
      units: 60_000,
      amountRial: 1_000_000,
      status: 'PENDING',
      trackId: '888888',
    };
    ordersRepo.findOne.mockResolvedValue(order);
    (gateway.verify as jest.Mock).mockResolvedValue({
      kind: 'verified',
      refNumber: 'REF-2',
    });
    txManager.findOneOrFail
      .mockResolvedValueOnce(order)
      .mockResolvedValueOnce({
        id: 't2',
        planMode: 'prepaid',
        paidUntil: null,
      } as Tenant);
    txManager.findOne.mockResolvedValueOnce({
      tenantId: 't2',
      includedUnits: 18_000,
    } as TenantBalance);

    await expect(service.settle('888888')).resolves.toEqual({
      status: 'paid',
      orderId: 'o2',
    });
    expect(txManager.increment).toHaveBeenCalledWith(
      TenantBalance,
      { tenantId: 't2' },
      'includedUnits',
      60_000,
    );
    expect(txManager.update).toHaveBeenCalledWith(
      Tenant,
      { id: 't2' },
      { planMode: 'pay_as_you_go', maxParticipants: null, paidUntil: null },
    );
  });
});
