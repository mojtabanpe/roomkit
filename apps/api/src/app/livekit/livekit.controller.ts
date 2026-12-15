import { Body, Controller, Post, Req } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Request } from 'express';
import { IsNull, Repository } from 'typeorm';
import { Room } from '../database/entities/room.entity';
import { clientIp } from '../rooms/client-ip';
import { PasscodeGuardService } from '../rooms/passcode-guard.service';
import { JoinTokenDto } from './dto/join-token.dto';
import { JoinTokenResponse, LivekitService } from './livekit.service';

@Controller('livekit')
export class LivekitController {
  constructor(
    private readonly livekit: LivekitService,
    private readonly passcodes: PasscodeGuardService,
    @InjectRepository(Room) private readonly rooms: Repository<Room>,
  ) {}

  /**
   * Issue a join token for a participant. The frontend calls this before
   * connecting to the LiveKit room.
   *
   * This is the *first-party* path — guests, no API key, nobody billed. It can
   * only ever reach rooms with no tenant: the DTO forbids the `~` that
   * namespaces tenant rooms, and the lookup below is scoped to
   * `tenantId IS NULL`.
   */
  @Post('token')
  async token(
    @Body() dto: JoinTokenDto,
    @Req() req: Request,
  ): Promise<JoinTokenResponse> {
    const room = await this.rooms.findOne({
      where: { slug: dto.room, tenantId: IsNull() },
    });

    if (room) {
      await this.passcodes.assertFirstPartyJoin(
        `fp:${room.slug}`,
        room.visibility,
        room.passcodeHash,
        dto.passcode,
        clientIp(req),
      );
    }

    return this.livekit.createJoinToken({
      room: dto.room,
      identity: dto.identity,
      name: dto.name,
    });
  }
}
