import {
  BadRequestException,
  HttpException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { Room } from '../database/entities/room.entity';
import { Tenant } from '../database/entities/tenant.entity';
import { TenantRoomPolicyService } from '../tenants/tenant-room-policy.service';
import { PlatformController, UpdateRoomDto } from './platform.controller';

const tenant = (overrides: Partial<Tenant> = {}): Tenant =>
  ({
    id: 'tenant-1',
    key: 'gamschools',
    active: true,
    planMode: 'unlimited',
    paidUntil: null,
    maxParticipants: 300,
    maxSessionSeconds: null,
    ...overrides,
  }) as Tenant;

const room = (overrides: Partial<Room> = {}): Room =>
  ({
    id: 'room-1',
    tenantId: 'tenant-1',
    slug: 'jalase-kofd36',
    name: 'کلاس ریاضی',
    visibility: 'public',
    passcodeHash: null,
    maxParticipants: 20,
    createdAt: new Date('2026-11-29T07:00:00Z'),
    ...overrides,
  }) as Room;

function setup(existing: Room | null = room()) {
  const rooms = {
    findOne: jest.fn().mockResolvedValue(existing),
    save: jest.fn(async (r: Room) => r),
    remove: jest.fn(),
  };
  const livekit = {
    ensureRoom: jest.fn(),
    deleteRoom: jest.fn(),
    closeRoom: jest.fn(),
    activeParticipantCount: jest.fn().mockResolvedValue(0),
    createJoinToken: jest.fn().mockResolvedValue({ token: 't' }),
  };
  const policies = new TenantRoomPolicyService(
    {} as never,
    {} as never,
    {} as never,
  );
  jest
    .spyOn(policies, 'admission')
    .mockResolvedValue({ allowed: true } as never);
  const controller = new PlatformController(
    rooms as never,
    livekit as never,
    {} as never,
    policies,
    {} as never,
  );
  return { controller, rooms, livekit };
}

/** The same pipe main.ts installs, so this is what a real request meets. */
const pipe = new ValidationPipe({ whitelist: true, transform: true });
const parse = (body: unknown): Promise<UpdateRoomDto> =>
  pipe.transform(body, { type: 'body', metatype: UpdateRoomDto });

describe('PlatformController PATCH rooms/:slug', () => {
  it('raises the cap in place without touching the live LiveKit room', async () => {
    const { controller, rooms, livekit } = setup();
    const view = await controller.updateRoom(
      tenant(),
      'jalase-kofd36',
      await parse({ maxParticipants: 100 }),
    );
    expect(view).toMatchObject({
      slug: 'jalase-kofd36',
      maxParticipants: 100,
      livekitRoom: 'gamschools~jalase-kofd36',
      hasPasscode: false,
    });
    expect(rooms.save).toHaveBeenCalledTimes(1);
    expect(rooms.remove).not.toHaveBeenCalled();
    expect(livekit.deleteRoom).not.toHaveBeenCalled();
    expect(livekit.closeRoom).not.toHaveBeenCalled();
  });

  it('changes only the fields that were sent', async () => {
    const { controller } = setup(room({ passcodeHash: 'old-hash' }));
    const view = await controller.updateRoom(
      tenant(),
      'jalase-kofd36',
      await parse({ name: 'کلاس جدید' }),
    );
    expect(view).toMatchObject({
      name: 'کلاس جدید',
      visibility: 'public',
      hasPasscode: true,
      maxParticipants: 20,
    });
  });

  it('clamps the cap to the plan ceiling, as POST does', async () => {
    const { controller } = setup();
    const view = await controller.updateRoom(
      tenant({ maxParticipants: 50 }),
      'jalase-kofd36',
      await parse({ maxParticipants: 500 }),
    );
    expect(view.maxParticipants).toBe(50);
  });

  it('drops back to the plan cap when maxParticipants is null', async () => {
    const { controller } = setup();
    const view = await controller.updateRoom(
      tenant({ maxParticipants: 300 }),
      'jalase-kofd36',
      await parse({ maxParticipants: null }),
    );
    expect(view.maxParticipants).toBe(300);
  });

  it('hashes a new passcode and can remove it from a public room', async () => {
    const { controller, rooms } = setup();
    await controller.updateRoom(
      tenant(),
      'jalase-kofd36',
      await parse({ passcode: '4821' }),
    );
    const saved = rooms.save.mock.calls[0][0] as Room;
    expect(saved.passcodeHash).not.toBe('4821');
    await expect(
      bcrypt.compare('4821', saved.passcodeHash ?? ''),
    ).resolves.toBe(true);

    const view = await controller.updateRoom(
      tenant(),
      'jalase-kofd36',
      await parse({ passcode: null }),
    );
    expect(view.hasPasscode).toBe(false);
  });

  it('refuses a private room without a passcode with 400', async () => {
    const { controller, rooms } = setup();
    await expect(
      controller.updateRoom(
        tenant(),
        'jalase-kofd36',
        await parse({ visibility: 'private' }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    const { controller: c2 } = setup(
      room({ visibility: 'private', passcodeHash: 'h' }),
    );
    await expect(
      c2.updateRoom(tenant(), 'jalase-kofd36', await parse({ passcode: null })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(rooms.save).not.toHaveBeenCalled();
  });

  it('answers 404 for a missing room or one of another tenant', async () => {
    const { controller, rooms } = setup(null);
    await expect(
      controller.updateRoom(
        tenant(),
        'other-tenant-room',
        await parse({ name: 'x' }),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(rooms.findOne).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-1', slug: 'other-tenant-room' },
    });
  });

  it('answers 400 for an empty body', async () => {
    const { controller } = setup();
    await expect(
      controller.updateRoom(tenant(), 'jalase-kofd36', await parse({})),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([
    [{ maxParticipants: 1 }],
    [{ maxParticipants: 1001 }],
    [{ maxParticipants: 2.5 }],
    [{ maxParticipants: '100' }],
    [{ passcode: '12' }],
    [{ passcode: 1234 }],
    [{ visibility: 'secret' }],
    [{ name: '' }],
    [{ name: 'x'.repeat(121) }],
  ])('rejects invalid input %j with 400', async (body) => {
    await expect(parse(body)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('PlatformController POST rooms/:slug/tokens', () => {
  it('creates the LiveKit room with the plan ceiling, not the room cap', async () => {
    const { controller, livekit } = setup(room({ maxParticipants: 20 }));
    await controller.mintToken(
      tenant({ maxParticipants: 300 }),
      'jalase-kofd36',
      {
        identity: 'u-1',
      } as never,
    );
    expect(livekit.ensureRoom).toHaveBeenCalledWith(
      'gamschools~jalase-kofd36',
      300,
    );
    expect(livekit.createJoinToken).toHaveBeenCalledWith(
      expect.objectContaining({
        limits: expect.objectContaining({ maxParticipants: 20 }),
      }),
    );
  });

  it('answers 409 with code room_full once the room cap is reached', async () => {
    const { controller, livekit } = setup(room({ maxParticipants: 20 }));
    livekit.activeParticipantCount.mockResolvedValue(20);
    const error = await controller
      .mintToken(tenant(), 'jalase-kofd36', { identity: 'u-1' } as never)
      .then(
        () => null,
        (e: HttpException) => e,
      );
    expect(error).toBeInstanceOf(HttpException);
    expect(error?.getStatus()).toBe(409);
    // Same message as before for old clients, plus the machine-readable code.
    expect(error?.getResponse()).toEqual({
      statusCode: 409,
      code: 'room_full',
      message: 'ظرفیت این اتاق تکمیل است.',
    });
    expect(livekit.ensureRoom).not.toHaveBeenCalled();
  });
});

describe('PlatformController POST rooms', () => {
  it('refuses the reserved slug "live" (it is GET rooms/live)', async () => {
    const { controller, rooms } = setup(null);
    (rooms as unknown as { existsBy: jest.Mock }).existsBy = jest
      .fn()
      .mockResolvedValue(false);
    await expect(
      controller.createRoom(tenant(), { slug: 'live', name: 'x' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(rooms.save).not.toHaveBeenCalled();
  });
});
