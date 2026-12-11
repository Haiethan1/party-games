import { createServer } from './server.js';

const DEFAULT_PORT = 3001;

async function main(): Promise<void> {
  const rawPort = process.env['PORT'];
  const port = rawPort !== undefined && rawPort.trim() !== '' ? Number(rawPort) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new RangeError(`Invalid PORT: ${String(rawPort)}`);
  }

  const { httpServer } = await createServer({ port });
  const address = httpServer.address();
  const actualPort = typeof address === 'object' && address !== null ? address.port : port;
  console.log(`party-games server listening on port ${actualPort}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
