import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { MetricsService } from '../metrics/metrics.service';
import { RoomsController } from './rooms.controller';

/**
 * "First room of a host" is counted once per account, server-side. The gate is
 * the conditional UPDATE on users.firstRoomAt; these tests drive it through the
 * controller with fakes standing in for the repository.
 */
type RoomRow = {
  id: string;
  slug: string;
  name: string;
  ownerId: string;
  tenantId: null;
  visibility: 'public' | 'private';
  passcodeHash: string | null;
};

function setup(
  opts: {
    exists?: boolean;
    affected?: number[];
    room?: Partial<RoomRow> | null;
  } = {},
) {
  const affected = [...(opts.affected ?? [1])];
  let row: RoomRow | null =
    opts.room === null
      ? null
      : {
          id: 'r1',
          slug: 'class-1',
          name: 'Class 1',
          ownerId: 'u1',
          tenantId: null,
          visibility: 'public',
          passcodeHash: null,
          ...opts.room,
        };
  const save = jest.fn(async (room: RoomRow) => {
    row = { ...row!, ...room };
    return row;
  });
  const update = jest.fn(async () => ({ affected: affected.shift() ?? 0 }));
  const repo = {
    existsBy: jest.fn(async () => opts.exists ?? false),
    create: jest.fn((v) => v),
    save,
    findOne: jest.fn(async () => row),
    manager: { update },
  };
  const inc = jest.fn();
  const metrics = { hostFirstRooms: { inc } } as unknown as MetricsService;
  const controller = new RoomsController(repo as never, metrics);
  return { controller, inc, update, save };
}

const user = { id: 'u1', email: 'a@b.test', username: 'a', displayName: 'A' };
const dto = { slug: 'class-1', name: 'Class 1' };

describe('RoomsController first-room metric', () => {
  it('counts the first room an account claims', async () => {
    const { controller, inc, update } = setup({ affected: [1] });
    await controller.create(dto, user as never);
    expect(update).toHaveBeenCalledTimes(1);
    expect(inc).toHaveBeenCalledTimes(1);
  });

  it('does not count later rooms of the same account', async () => {
    const { controller, inc } = setup({ affected: [1, 0, 0] });
    await controller.create(dto, user as never);
    await controller.create({ ...dto, slug: 'class-2' }, user as never);
    await controller.create({ ...dto, slug: 'class-3' }, user as never);
    expect(inc).toHaveBeenCalledTimes(1);
  });

  it('does not count a create that conflicts or is rejected', async () => {
    const { controller, inc, update, save } = setup({ exists: true });
    await expect(controller.create(dto, user as never)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(save).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(inc).not.toHaveBeenCalled();
  });
});

describe('RoomsController.update', () => {
  it('lets the owner set a private passcode', async () => {
    const { controller } = setup();
    const view = await controller.update(
      'class-1',
      { visibility: 'private', passcode: '4821' },
      user as never,
    );
    expect(view.visibility).toBe('private');
    expect(view).not.toHaveProperty('passcodeHash');
  });

  it('rejects non-owners and missing rooms', async () => {
    const other = setup({ room: { ownerId: 'u2' } });
    await expect(
      other.controller.update('class-1', { passcode: '4821' }, user as never),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const missing = setup({ room: null });
    await expect(
      missing.controller.update('class-1', { passcode: '4821' }, user as never),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('removing the passcode makes the room public', async () => {
    const { controller, save } = setup({
      room: { visibility: 'private', passcodeHash: 'h' },
    });
    const view = await controller.update(
      'class-1',
      { passcode: null },
      user as never,
    );
    expect(view.visibility).toBe('public');
    const saved = await save.mock.results.at(-1)?.value;
    expect(saved.passcodeHash).toBeNull();
  });

  it('refuses private without a passcode', async () => {
    const { controller } = setup();
    await expect(
      controller.update('class-1', { visibility: 'private' }, user as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('hashes a new passcode without returning it', async () => {
    const { controller, save } = setup();
    await controller.update('class-1', { passcode: '9912' }, user as never);
    const saved = await save.mock.results.at(-1)?.value;
    expect(saved.passcodeHash).not.toBe('9912');
    expect(await bcrypt.compare('9912', saved.passcodeHash ?? '')).toBe(true);
  });
});
