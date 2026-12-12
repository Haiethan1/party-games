import { createServer } from '../../server/src/server.js';

process.env['ALLOWED_ORIGINS'] ??=
  'http://localhost:4173,http://127.0.0.1:4173,http://localhost:5173,http://127.0.0.1:5173';

const rawPort = process.env['PORT'];
const port = rawPort !== undefined && rawPort.trim() !== '' ? Number(rawPort) : 3101;
const rawBotDelay = process.env['BOT_DELAY_MS'];
const botDelayMs =
  rawBotDelay !== undefined && rawBotDelay.trim() !== '' ? Number(rawBotDelay) : undefined;

async function main(): Promise<void> {
  const server = await createServer({ port, botDelayMs });
  console.log(`e2e server listening on http://localhost:${port}`);

  const shutdown = () => {
    void server.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
