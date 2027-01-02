import { SqlGameLog, createPgExecutor, migrate, type GameLog } from '@party-games/platform';
import { createLogger } from './log.js';
import { createLogFile, logUncaught } from './logFile.js';
import { createRecentProblems, startOps } from './ops.js';
import { createServer } from './server.js';
import { initTelemetry } from './telemetry.js';

const DEFAULT_PORT = 3001;
const logPath = process.env['LOG_FILE']?.trim();
const fileWriter = logPath ? createLogFile(logPath) : undefined;
let exportLog: (line: string) => void = () => {};
const problems = createRecentProblems();
const logger = createLogger({
  write: (line) => {
    process.stdout.write(`${line}\n`);
    fileWriter?.(line);
    exportLog(line);
    problems.add(line);
  },
});

process.on('uncaughtExceptionMonitor', (err) => logUncaught(logger, err));

async function main(): Promise<void> {
  const rawPort = process.env['PORT'];
  const port = rawPort !== undefined && rawPort.trim() !== '' ? Number(rawPort) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new RangeError(`Invalid PORT: ${String(rawPort)}`);
  }

  const otel = initTelemetry();
  exportLog = (line) => otel.exportLog(line);

  const databaseUrl = process.env['DATABASE_URL']?.trim();
  let gameLog: GameLog | undefined;
  let closeStorage: (() => Promise<void>) | undefined;
  if (databaseUrl) {
    const executor = createPgExecutor(databaseUrl, (err) =>
      logger.error('pg.pool_error', { error: err.message }),
    );
    await migrate(executor);
    gameLog = new SqlGameLog(executor);
    closeStorage = async () => {
      await executor.close?.();
    };
    logger.info('storage.initialized', { storage: 'postgres' });
  } else {
    logger.info('storage.initialized', { storage: 'memory' });
  }

  const server = await createServer({
    port,
    telemetry: otel.telemetry,
    logger,
    gameLog,
  });
  const address = server.httpServer.address();
  const actualPort = typeof address === 'object' && address !== null ? address.port : port;
  logger.info('server.listening', {
    port: actualPort,
    otelEnabled: otel.enabled,
  });

  const ops = await startOps(process.env, {
    server,
    problems,
    storage: gameLog ? 'postgres' : 'memory',
    logger,
  });

  const shutdown = async (): Promise<void> => {
    ops?.closeAllConnections();
    ops?.close();
    await server.close();
    await closeStorage?.();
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
  logger.error('server.fatal', { err });
  process.exitCode = 1;
});
