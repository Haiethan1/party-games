import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { resolve } from 'node:path';
import { io as createClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger, createNoopLogger } from './log.js';
import { createRecentProblems, startOps, type RecentProblems } from './ops.js';
import { createServer, type ServerInstance } from './server.js';

const PASSWORD = 'correct-horse-battery-staple';
const basic = (password: string): string =>
  `Basic ${Buffer.from(`owner:${password}`).toString('base64')}`;

const servers: ServerInstance[] = [];
const opsServers: Server[] = [];
const sockets: ClientSocket[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.close();
  for (const ops of opsServers.splice(0)) {
    ops.closeAllConnections();
    ops.close();
  }
  for (const server of servers.splice(0)) await server.close();
});

const url = (server: Server): string =>
  `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

async function setup(problems: RecentProblems = createRecentProblems()) {
  const game = await createServer({ port: 0, logger: createNoopLogger() });
  servers.push(game);
  const ops = await startOps(
    { OPS_PASSWORD: PASSWORD, OPS_PORT: '0' },
    { server: game, problems, storage: 'memory', logger: createNoopLogger() },
  );
  opsServers.push(ops!);
  return { game, ops: ops!, opsUrl: url(ops!) };
}

async function connect(game: ServerInstance): Promise<ClientSocket> {
  const socket = createClient(url(game.httpServer), {
    transports: ['websocket'],
    reconnection: false,
  });
  sockets.push(socket);
  await new Promise<void>((done) => socket.once('connect', () => done()));
  return socket;
}

async function send(socket: ClientSocket, event: string, payload: unknown) {
  const res = (await socket.emitWithAck(event, payload)) as Record<string, unknown>;
  expect(res['ok'], `${event}: ${JSON.stringify(res)}`).toBe(true);
  return res;
}

const page = async (opsUrl: string): Promise<string> =>
  (await fetch(opsUrl, { headers: { authorization: basic(PASSWORD) } })).text();

/** The cells of the table row that starts with this label. */
const row = (html: string, label: string): string[] => {
  const found = html.match(new RegExp(`<tr><th scope="row">${label}</th>(.*?)</tr>`));
  return [...(found?.[1] ?? '').matchAll(/<td>(.*?)<\/td>/g)].map((m) => m[1]!);
};

describe('operator view', () => {
  it('stays off without a password, and refuses a short one', async () => {
    const game = await createServer({ port: 0, logger: createNoopLogger() });
    servers.push(game);
    const deps = {
      server: game,
      problems: createRecentProblems(),
      storage: 'memory',
      logger: createNoopLogger(),
    };
    expect(await startOps({}, deps)).toBeUndefined();
    expect(await startOps({ OPS_PASSWORD: '', OPS_PORT: '0' }, deps)).toBeUndefined();
    expect(await startOps({ OPS_PASSWORD: 'short', OPS_PORT: '0' }, deps)).toBeUndefined();
  });

  it('leaves the game server running when its port is taken', async () => {
    const { game, ops } = await setup();
    const port = String((ops.address() as AddressInfo).port);
    const second = await startOps(
      { OPS_PASSWORD: PASSWORD, OPS_PORT: port },
      {
        server: game,
        problems: createRecentProblems(),
        storage: 'memory',
        logger: createNoopLogger(),
      },
    );
    expect(second).toBeUndefined();
  });

  it('survives errors on its listener after it has started', async () => {
    const { ops } = await setup();
    // An unhandled `error` event would end the game server with it.
    for (let i = 0; i < 2; i++) expect(() => ops.emit('error', new Error('x'))).not.toThrow();
  });

  it('denies everyone without the password, including a seated player', async () => {
    const { game, opsUrl } = await setup();
    const host = await connect(game);
    const created = await send(host, 'room:create', { gameId: 'thirteen', name: 'Alice' });
    for (const authorization of [
      undefined,
      basic('wrong-password-wrong'),
      basic(String(created['seatToken'])),
      `Bearer ${String(created['seatToken'])}`,
    ]) {
      for (const method of ['GET', 'POST']) {
        const res = await fetch(opsUrl, {
          method,
          headers: authorization ? { authorization } : {},
        });
        expect(res.status).toBe(401);
        expect(res.headers.get('www-authenticate')).toContain('Basic');
        expect(await res.text()).not.toContain('Game server');
      }
    }
  });

  it('is read-only, uncached, and not served on the game port', async () => {
    const { game, opsUrl } = await setup();
    const headers = { authorization: basic(PASSWORD) };
    const ok = await fetch(opsUrl, { headers });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toBe('no-store');
    expect(ok.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect((await fetch(opsUrl, { method: 'POST', headers })).status).toBe(405);
    expect((await fetch(`${opsUrl}/other`, { headers })).status).toBe(404);
    for (const path of ['/', '/ops']) {
      expect((await fetch(`${url(game.httpServer)}${path}`, { headers })).status).toBe(404);
    }
  });

  it('counts rooms by game, connected players and spectators once each', async () => {
    const { game, opsUrl } = await setup();
    // Challenge 24 in progress: a random Game 13 deal can be an instant win, already over.
    const host = await connect(game);
    const playing = await send(host, 'room:create', { gameId: 'challenge24', name: 'Alice' });
    await send(await connect(game), 'room:join', { code: playing['code'], name: 'Carol' });
    await send(host, 'room:start', {});
    const lobbyHost = await connect(game);
    await send(lobbyHost, 'room:create', { gameId: 'thirteen', name: 'Bob' });
    for (let tab = 0; tab < 2; tab++) {
      await send(await connect(game), 'room:watch', { code: playing['code'], clientId: 'viewer' });
    }
    const html = await page(opsUrl);
    // in progress, waiting
    expect(row(html, 'challenge24')).toEqual(['1', '0']);
    expect(row(html, 'thirteen')).toEqual(['0', '1']);
    expect(row(html, 'Connected players')).toEqual(['3']);
    expect(row(html, 'Spectators')).toEqual(['1']);
    expect(row(html, 'Storage')).toEqual(['memory']);
  });

  it('shows recent problems without codes, names, tokens, chat, reports or error text', async () => {
    const problems = createRecentProblems();
    const game = await createServer({
      port: 0,
      logger: createLogger({ write: problems.add }),
    });
    servers.push(game);
    const ops = await startOps(
      { OPS_PASSWORD: PASSWORD, OPS_PORT: '0' },
      { server: game, problems, storage: 'postgres', logger: createNoopLogger() },
    );
    opsServers.push(ops!);
    const host = await connect(game);
    const created = await send(host, 'room:create', { gameId: 'thirteen', name: 'Zelda-Name' });
    await send(host, 'chat:send', { text: 'chat-secret-words' });
    await send(host, 'client:report', {
      kind: 'note',
      version: '1.0.0',
      text: 'report-secret-words',
    });
    for (let bot = 0; bot < 3; bot++) await send(host, 'room:addBot', {});
    await send(host, 'room:start', {});
    const setupData = game.manager.gameSetup(String(created['code']));
    const logger = createLogger({ write: problems.add });
    logger.error('gamelog.write_failed', {
      code: created['code'],
      error: `duplicate key: seed=${setupData.seed}`,
    });
    logger.error('<script>x</script>', { reason: '<b>', event: 'has spaces and text' });
    logger.warn('game.action.rejected', { reason: 'player-triggered' });

    const html = await page(ops ? url(ops) : '');
    expect(html).toContain('gamelog.write_failed');
    expect(html).toContain('&#60;script&#62;x&#60;/script&#62;');
    for (const secret of [
      String(created['code']),
      String(created['seatToken']),
      setupData.seed,
      'Zelda-Name',
      'chat-secret-words',
      'report-secret-words',
      'duplicate key',
      'player-triggered',
      'has spaces and text',
      '<script>',
      '<b>',
    ]) {
      expect(html).not.toContain(secret);
    }
  });

  it('keeps only the newest problems', () => {
    const problems = createRecentProblems(2);
    const logger = createLogger({ write: problems.add });
    for (const msg of ['first', 'second', 'third']) logger.error(msg);
    expect(problems.list().map((p) => p.msg)).toEqual(['third', 'second']);
  });

  it('is published on the host loopback only and never proxied', () => {
    const root = resolve(import.meta.dirname, '../../..');
    const read = (path: string) => readFileSync(resolve(root, path), 'utf8');
    expect(read('deploy/nginx.conf')).not.toContain('3002');
    for (const [file, hostPort] of [
      // A second project from this file (docs/LOAD.md) needs its own host port.
      ['compose.yaml', '${OPS_HOST_PORT:-3002}'],
      ['deploy/nas-compose.yaml', '3002'],
    ] as const) {
      const published = read(file).match(/^.*:3002'$/gm);
      expect(published, file).toEqual([`      - '127.0.0.1:${hostPort}:3002'`]);
    }
  });
});
