import { createLogger } from './log.js';
import { createServer } from './server.js';
import { initTelemetry } from './telemetry.js';

const DEFAULT_PORT = 3001;

async function main(): Promise<void> {
  const rawPort = process.env['PORT'];
  const port = rawPort !== undefined && rawPort.trim() !== '' ? Number(rawPort) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new RangeError(`Invalid PORT: ${String(rawPort)}`);
  }

  const logger = createLogger();
  const otel = initTelemetry();
  const server = await createServer({ port, telemetry: otel.telemetry, logger });
  const address = server.httpServer.address();
  const actualPort = typeof address === 'object' && address !== null ? address.port : port;
  logger.info('server.listening', { port: actualPort, otelEnabled: otel.enabled });

  const shutdown = async (): Promise<void> => {
    await server.close();
    await otel.shutdown();
  };
  process.once('SIGINT', () => {
    void shutdown().finally(() => process.exit(0));
  });
  process.once('SIGTERM', () => {
    void shutdown().finally(() => process.exit(0));
  });
}

main().catch((err) => {
  const logger = createLogger();
  logger.error('server.fatal', { err });
  process.exitCode = 1;
});
