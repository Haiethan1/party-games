import {
  AuthService,
  InMemoryLedgerRepo,
  SqlGameLog,
  SqlLedgerRepo,
  createPgExecutor,
  migrate,
  type GameLog,
  type LedgerRepo,
  type SqlExecutor,
} from '@party-games/platform';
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

  const otel = initTelemetry();
  const logger = createLogger({
    write: (line) => {
      process.stdout.write(`${line}\n`);
      otel.exportLog(line);
    },
  });

  const databaseUrl = process.env['DATABASE_URL']?.trim();
  let ledger: LedgerRepo;
  let gameLog: GameLog | undefined;
  let auth: AuthService | undefined;
  let closeStorage: (() => Promise<void>) | undefined;
  if (databaseUrl) {
    const executor = createPgExecutor(databaseUrl, (err) =>
      logger.error('pg.pool_error', { error: err.message }),
    );
    await migrate(executor);
    ledger = new SqlLedgerRepo(executor);
    gameLog = new SqlGameLog(executor);
    if (process.env['REQUIRE_AUTH'] === '1') auth = new AuthService(executor as SqlExecutor);
    closeStorage = async () => {
      await executor.close?.();
    };
    logger.info('ledger.initialized', { storage: 'postgres' });
  } else {
    if (process.env['REQUIRE_AUTH'] === '1') {
      throw new Error('REQUIRE_AUTH=1 needs DATABASE_URL (accounts must be stored in Postgres)');
    }
    ledger = new InMemoryLedgerRepo();
    logger.info('ledger.initialized', { storage: 'memory' });
  }

  const server = await createServer({
    port,
    telemetry: otel.telemetry,
    logger,
    ledger,
    auth,
    gameLog,
  });
  const address = server.httpServer.address();
  const actualPort = typeof address === 'object' && address !== null ? address.port : port;
  logger.info('server.listening', {
    port: actualPort,
    otelEnabled: otel.enabled,
    authRequired: auth !== undefined,
  });

  const shutdown = async (): Promise<void> => {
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
  const logger = createLogger();
  logger.error('server.fatal', { err });
  process.exitCode = 1;
});
