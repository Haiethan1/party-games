import type { AddressInfo } from 'node:net';
import { solve, type Challenge24View } from '@party-games/challenge24';
import { SqlGameLog, type GameLog, type GameSetup } from '@party-games/platform';
import { io as createClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import { migrate } from '../../../packages/platform/src/ledger/migrations.js';
import { createPgliteExecutor } from '../../../packages/platform/src/ledger/pgliteExecutor.js';
import { createNoopLogger } from './log.js';
import { createServer, type ServerInstance } from './server.js';

interface ViewEvent {
  version: number;
  view: Challenge24View;
}
interface Seat {
  ok: boolean;
  code: string;
  seatToken: string;
}

const emit = <T>(s: ClientSocket, event: string, payload: unknown): Promise<T> =>
  new Promise<T>((resolve) => s.emit(event, payload, (res: T) => resolve(res)));

async function waitFor(pred: () => boolean): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > 3000) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('recovery after a restart', () => {
  const servers: ServerInstance[] = [];
  const sockets: ClientSocket[] = [];
  afterEach(async () => {
    for (const s of sockets.splice(0)) s.close();
    for (const s of servers.splice(0)) await s.close();
  });

  async function connect(server: ServerInstance, views: ViewEvent[] = []): Promise<ClientSocket> {
    const { port } = server.httpServer.address() as AddressInfo;
    const socket = createClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      reconnection: false,
    });
    sockets.push(socket);
    socket.on('game:view', (v: ViewEvent) => views.push(v));
    await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
    return socket;
  }

  it('brings a game back, lets players finish it, and drops its log', async () => {
    const db = createPgliteExecutor();
    await migrate(db);
    const gameLog = new SqlGameLog(db);
    const boot = async () => {
      const server = await createServer({
        port: 0,
        gameLog,
        logger: createNoopLogger(),
      });
      servers.push(server);
      return server;
    };

    const first = await boot();
    const views: ViewEvent[] = [];
    const ann = await connect(first, views);
    const ben = await connect(first);
    const host = await emit<Seat>(ann, 'room:create', {
      gameId: 'challenge24',
      name: 'Ann',
      config: { rounds: 2 },
    });
    const guest = await emit<Seat>(ben, 'room:join', { code: host.code, name: 'Ben' });
    await emit(ann, 'room:start', {});
    await waitFor(() => views.length === 1);
    const answer = (s: ClientSocket, v: ViewEvent) =>
      emit<{ ok: boolean }>(s, 'game:action', {
        action: { type: 'answer', expression: solve(v.view.hand) },
        expectedVersion: v.version,
      });
    expect((await answer(ann, views[0]!)).ok).toBe(true);
    await waitFor(() => views.length === 2);
    const before = views[1]!;
    await servers.splice(0)[0]!.close();

    const second = await boot();
    const after: ViewEvent[] = [];
    const ann2 = await connect(second, after);
    const ben2 = await connect(second);
    expect((await emit<Seat>(ann2, 'room:reconnect', { seatToken: host.seatToken })).ok).toBe(true);
    expect((await emit<Seat>(ben2, 'room:reconnect', { seatToken: guest.seatToken })).ok).toBe(
      true,
    );
    await waitFor(() => after.length > 0);
    expect(after.at(-1)).toEqual(before);

    expect((await answer(ben2, before)).ok).toBe(true);
    await waitFor(() => after.at(-1)!.view.over);
    await servers.splice(0)[0]!.close();
    expect(await gameLog.load(60_000)).toEqual([]);

    // A finished game is not brought back again.
    const third = await boot();
    expect(third.manager.activeRoomCount).toBe(0);
  });

  it('restores a game logged by the old server, which also stored account fields', async () => {
    const db = createPgliteExecutor();
    await migrate(db);
    const gameLog = new SqlGameLog(db);
    await gameLog.start({
      roomId: 'r-old',
      code: 'WXYZ',
      gameId: 'challenge24',
      config: undefined,
      seed: 'seed',
      hostId: 'p1',
      groupId: 'g1',
      players: ['p1', 'p2'].map((id) => ({
        id,
        name: id,
        seatToken: `tok-${id}`,
        accountId: `m_${id}`,
        isBot: false,
      })),
    } as GameSetup);
    const server = await createServer({ port: 0, gameLog, logger: createNoopLogger() });
    servers.push(server);
    const views: ViewEvent[] = [];
    const ann = await connect(server, views);
    expect((await emit<Seat>(ann, 'room:reconnect', { seatToken: 'tok-p1' })).ok).toBe(true);
    await waitFor(() => views.length === 1);
    const ack = await emit<{ ok: boolean }>(ann, 'game:action', {
      action: { type: 'answer', expression: solve(views[0]!.view.hand) },
      expectedVersion: views[0]!.version,
    });
    expect(ack.ok).toBe(true);
  });

  it('keeps lobby scores and seats when restarted during a second game', async () => {
    const db = createPgliteExecutor();
    await migrate(db);
    const gameLog = new SqlGameLog(db);
    const boot = async () => {
      const server = await createServer({ port: 0, gameLog, logger: createNoopLogger() });
      servers.push(server);
      return server;
    };
    const first = await boot();
    const views: ViewEvent[] = [];
    const ann = await connect(first, views);
    const ben = await connect(first);
    const host = await emit<Seat>(ann, 'room:create', {
      gameId: 'challenge24',
      name: 'Ann',
      config: { rounds: 1 },
    });
    await emit(ben, 'room:join', { code: host.code, name: 'Ben' });
    await emit(ann, 'room:start', {});
    await waitFor(() => views.length === 1);
    await emit(ann, 'game:action', {
      action: { type: 'answer', expression: solve(views[0]!.view.hand) },
      expectedVersion: 0,
    });
    expect((await emit<{ ok: boolean }>(ann, 'room:playAgain', {})).ok).toBe(true);
    expect((await emit<{ ok: boolean }>(ann, 'room:start', {})).ok).toBe(true);
    await servers.splice(0)[0]!.close();

    const second = await boot();
    expect(second.manager.lobbyInfo(host.code).players.map((p) => p.score)).toEqual([1, -1]);
  });

  it('drops a saved game with a missing move instead of guessing', async () => {
    const db = createPgliteExecutor();
    await migrate(db);
    const gameLog = new SqlGameLog(db);
    await gameLog.start({
      roomId: 'r1',
      code: 'ABCD',
      gameId: 'challenge24',
      config: undefined,
      seed: 'seed',
      hostId: 'p1',
      players: [],
    });
    await gameLog.append('r1', 2, { playerId: 'p1', action: { type: 'answer' }, at: 1 });
    expect(await gameLog.load(60_000)).toEqual([]);
  });

  async function startGame(server: ServerInstance): Promise<void> {
    const ann = await connect(server);
    const ben = await connect(server);
    const host = await emit<Seat>(ann, 'room:create', { gameId: 'challenge24', name: 'Ann' });
    await emit(ben, 'room:join', { code: host.code, name: 'Ben' });
    await emit(ann, 'room:start', {});
  }

  it('forgets a game it could not log, rather than rewinding it', async () => {
    const db = createPgliteExecutor();
    await migrate(db);
    const real = new SqlGameLog(db);
    const gameLog: GameLog = {
      start: (setup) => real.start(setup),
      append: async () => {
        throw new Error('disk full');
      },
      remove: (roomId) => real.remove(roomId),
      load: (maxIdleMs) => real.load(maxIdleMs),
    };
    const server = await createServer({ port: 0, gameLog, logger: createNoopLogger() });
    servers.push(server);
    const views: ViewEvent[] = [];
    const ann = await connect(server, views);
    const ben = await connect(server);
    const host = await emit<Seat>(ann, 'room:create', { gameId: 'challenge24', name: 'Ann' });
    await emit(ben, 'room:join', { code: host.code, name: 'Ben' });
    await emit(ann, 'room:start', {});
    await waitFor(() => views.length === 1);
    expect(await real.load(60_000)).toHaveLength(1);
    const ack = await emit<{ ok: boolean }>(ann, 'game:action', {
      action: { type: 'answer', expression: solve(views[0]!.view.hand) },
      expectedVersion: 0,
    });
    expect(ack.ok).toBe(true);
    expect(await real.load(60_000)).toEqual([]);
  });

  it('deletes the log of a room swept for being idle', async () => {
    const db = createPgliteExecutor();
    await migrate(db);
    const gameLog = new SqlGameLog(db);
    let clock = Date.now();
    const server = await createServer({
      port: 0,
      gameLog,
      logger: createNoopLogger(),
      now: () => clock,
      idleMs: 60_000,
      sweepIntervalMs: 20,
    });
    servers.push(server);
    await startGame(server);
    expect(await gameLog.load(60_000)).toHaveLength(1);
    for (const socket of sockets) socket.close(); // only rooms with no connected human are swept
    await waitFor(() => server.manager.connectedPlayerCount === 0);
    clock += 120_000;
    await waitFor(() => server.manager.activeRoomCount === 0);
    await servers.splice(0)[0]!.close();
    expect(await gameLog.load(60_000)).toEqual([]);
  });

  it('keeps the newer of two saved games that share a room code', async () => {
    const db = createPgliteExecutor();
    await migrate(db);
    const gameLog = new SqlGameLog(db);
    const setup = {
      code: 'ABCD',
      gameId: 'challenge24',
      config: undefined,
      seed: 'seed',
      hostId: 'p1',
      players: ['p1', 'p2'].map((id) => ({ id, name: id, seatToken: id, isBot: false })),
    };
    await gameLog.start({ ...setup, roomId: 'a-old' });
    await new Promise((r) => setTimeout(r, 20));
    await gameLog.start({ ...setup, roomId: 'b-new' });
    expect((await gameLog.load(60_000)).map((g) => g.setup.roomId)).toEqual(['b-new', 'a-old']);
    const server = await createServer({ port: 0, gameLog, logger: createNoopLogger() });
    servers.push(server);
    expect(server.manager.gameSetup('ABCD').roomId).toBe('b-new');
  });
});
