import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type ServerInstance } from './server.js';

function serverUrl(server: ServerInstance): string {
  const addr = server.httpServer.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

describe('HTTP /healthz', () => {
  const servers: ServerInstance[] = [];

  afterEach(async () => {
    for (const srv of servers.splice(0)) {
      await srv.close();
    }
  });

  it('responds 200 ok on GET /healthz and 404 on unknown HTTP paths', async () => {
    const srv = await createServer({ port: 0 });
    servers.push(srv);
    const baseUrl = serverUrl(srv);

    const healthRes = await fetch(`${baseUrl}/healthz`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.text()).toBe('ok');

    const missingRes = await fetch(`${baseUrl}/does-not-exist`);
    expect(missingRes.status).toBe(404);
  });
});
