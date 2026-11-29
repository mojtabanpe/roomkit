import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { raw } from 'express';
import { AppModule } from './app/app.module';
import { MetricsService } from './app/metrics/metrics.service';
import { startMetricsServer } from './app/metrics/metrics.server';
import { WEBHOOK_PATH } from './app/usage/livekit-webhook.controller';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  const globalPrefix = 'api';
  app.setGlobalPrefix(globalPrefix);

  // LiveKit signs a sha256 of the exact bytes it posted, and sends them as
  // `application/webhook+json` — a content type Nest's JSON parser ignores, so
  // without this the handler would see an empty body. `type: () => true` keeps
  // it working if LiveKit ever changes that header.
  app.use(`/${globalPrefix}/${WEBHOOK_PATH}`, raw({ type: () => true }));

  // Strip unknown properties and reject malformed payloads.
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  // Allow the Angular dev server (and configured origins) to call the API.
  const corsOrigin = process.env.CORS_ORIGIN ?? 'http://localhost:5200';
  app.enableCors({
    origin: corsOrigin === '*' ? true : corsOrigin.split(','),
  });

  const port = process.env.PORT || 5400;
  await app.listen(port);
  startMetricsServer(app.get(MetricsService));
  Logger.log(
    `🚀 Application is running on: http://localhost:${port}/${globalPrefix}`,
  );
}

bootstrap();
