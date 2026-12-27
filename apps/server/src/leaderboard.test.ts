import type { AddressInfo } from 'node:net';
import { expect, it } from 'vitest';
import { createServer } from './server.js';

it('keeps no leaderboard across lobbies', async () => {
  const srv = await createServer({ port: 0 });
  const { port } = srv.httpServer.address() as AddressInfo;
  try {
    expect((await fetch(`http://127.0.0.1:${port}/api/leaderboard`)).status).toBe(404);
  } finally {
    await srv.close();
  }
});
