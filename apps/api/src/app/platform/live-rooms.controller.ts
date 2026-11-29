import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Tenant } from '../database/entities/tenant.entity';
import { ApiKeyGuard, CurrentTenant } from '../tenants/api-key.guard';
import { LiveRoomsService, LiveRoomView } from './live-rooms.service';

/**
 * `GET /api/v1/rooms/live`. Its own controller, listed before
 * PlatformController in the module, so `rooms/live` is registered ahead of
 * `rooms/:slug` and never read as a room called "live".
 */
@Controller('v1')
@UseGuards(ApiKeyGuard)
export class LiveRoomsController {
  constructor(private readonly live: LiveRoomsService) {}

  @Get('rooms/live')
  @Header('Cache-Control', 'no-store')
  async liveRooms(
    @CurrentTenant() tenant: Tenant,
    @Query('detail') detail?: string,
  ): Promise<LiveRoomView[]> {
    if (detail !== undefined && detail !== 'participants') {
      throw new BadRequestException('detail فقط می‌تواند participants باشد.');
    }
    this.live.checkRate(tenant.id);
    return this.live.forTenant(tenant.key, detail === 'participants');
  }
}
