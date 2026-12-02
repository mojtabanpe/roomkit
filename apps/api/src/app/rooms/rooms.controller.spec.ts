import { ConflictException } from '@nestjs/common';
import { MetricsService } from '../metrics/metrics.service';
import { RoomsController } from './rooms.controller';

/**
 * "First room of a host" is counted once per account, server-side. The gate is
 * the conditional UPDATE on users.firstRoomAt; these tests drive it through the
 * controller with fakes standing in for the repository.
 */
function setup(opts: { exists?: boolean; affected?: number[] } = {}) {
  const affected = [...(opts.affected ?? [1])];
  const save = jest.fn(async (room) => ({ id: 'r1', ...room }));
  const update = jest.fn(async () => ({ affected: affected.shift() ?? 0 }));
  const repo = {
    existsBy: jest.fn(async () => opts.exists ?? false),
    create: jest.fn((v) => v),
    save,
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
