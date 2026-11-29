import { Logger } from '@nestjs/common';
import { createServer, Server } from 'node:http';
import { MetricsService } from './metrics.service';

/** A bare HTTP server answering only `GET /metrics`. Not yet listening. */
export function createMetricsServer(metrics: MetricsService): Server {
  return createServer((req, res) => {
    if (req.method !== 'GET' || req.url?.split('?')[0] !== '/metrics') {
      res.writeHead(404).end();
      return;
    }
    metrics.registry
      .metrics()
      .then((body) => {
        res.writeHead(200, { 'Content-Type': metrics.registry.contentType });
        res.end(body);
      })
      .catch((err: unknown) => {
        Logger.error('metrics scrape failed', err as Error, 'Metrics');
        res.writeHead(500).end();
      });
  });
}

/**
 * Serves `/metrics` on its own port, outside the Nest app.
 *
 * Kept off the app port on purpose: nginx proxies only the app port, so this
 * is unreachable from the internet; compose publishes it to 127.0.0.1 only.
 * `METRICS_PORT=0` disables it.
 */
export function startMetricsServer(
  metrics: MetricsService,
  port = Number(process.env.METRICS_PORT ?? 9464),
  host = process.env.METRICS_HOST ?? '0.0.0.0',
): Server | null {
  if (!port) return null;
  const server = createMetricsServer(metrics);
  server.listen(port, host, () =>
    Logger.log(`metrics on http://${host}:${port}/metrics`, 'Metrics'),
  );
  return server;
}
