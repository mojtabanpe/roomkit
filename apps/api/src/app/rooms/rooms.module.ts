import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { MetricsModule } from '../metrics/metrics.module';
import { Room } from '../database/entities/room.entity';
import { RoomsController } from './rooms.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Room]), AuthModule, MetricsModule],
  controllers: [RoomsController],
})
export class RoomsModule {}
