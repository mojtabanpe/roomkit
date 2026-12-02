import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { IsIn, IsString } from 'class-validator';
import { MetricsService } from './metrics.service';

/**
 * The only funnel steps the web app may report. A closed list keeps the
 * label set bounded, so a hostile client cannot inflate metric cardinality.
 */
export const FUNNEL_EVENTS = [
  'landing_view',
  'cta_create_room',
  'cta_guest_join',
  'register_view',
  'register_submit',
  'room_first_join',
] as const;

export class FunnelEventDto {
  @IsString()
  @IsIn(FUNNEL_EVENTS)
  event!: (typeof FUNNEL_EVENTS)[number];
}

/**
 * Anonymous product analytics: one counter bump per event, no body data
 * beyond the event name, nothing stored per user.
 */
@Controller('events')
export class FunnelController {
  constructor(private readonly metrics: MetricsService) {}

  @Post()
  @HttpCode(204)
  record(@Body() dto: FunnelEventDto): void {
    this.metrics.funnel.inc({ event: dto.event });
  }
}
