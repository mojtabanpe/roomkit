import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Room } from '../database/entities/room.entity';
import { LivekitModule } from '../livekit/livekit.module';
import { RecordingsModule } from '../recordings/recordings.module';
import { TenantsModule } from '../tenants/tenants.module';
import { UsageModule } from '../usage/usage.module';
import { MetricsModule } from '../metrics/metrics.module';
import { LiveRoomsController } from './live-rooms.controller';
import { LiveRoomsService } from './live-rooms.service';
import { PlatformController } from './platform.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([Room]),
    LivekitModule,
    RecordingsModule,
    TenantsModule,
    UsageModule,
    MetricsModule,
  ],
  // LiveRoomsController first: `rooms/live` must register before `rooms/:slug`.
  controllers: [LiveRoomsController, PlatformController],
  providers: [LiveRoomsService],
})
export class PlatformModule {}
