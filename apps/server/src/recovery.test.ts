import type { AddressInfo } from 'node:net';
import { solve, type Challenge24View } from '@party-games/challenge24';
import { SqlGameLog, type GameLog, type GameSetup } from '@party-games/platform';
import { io as createClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import { migrate } from '../../../packages/platform/src/ledger/migrations.js';
import { createPgliteExecutor } from '../../../packages/platform/src/ledger/pgliteExecutor.js';
import { createNoopLogger } from './log.js';
import { createServer, type ServerInstance } from './server.js';
import { replayCli } from './replay-cli.js';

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

  it('brings a game back, finishes it, and restores its lobby', async () => {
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
      avatar: '🐱',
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
    expect(second.manager.lobbyInfo(host.code).players.map((p) => p.avatar)).toEqual([
      '🐱',
      undefined,
    ]);

    expect((await answer(ben2, before)).ok).toBe(true);
    await waitFor(() => after.at(-1)!.view.over);
    await servers.splice(0)[0]!.close();
    expect(await gameLog.load(60_000)).toHaveLength(1);
    const saved = await db.query<{ id: number; record: unknown }>(
      'SELECT id, record FROM finished_games',
    );
    expect(saved.rows).toHaveLength(1);
    const serialized = JSON.stringify(saved.rows[0]!.record);
    for (const secret of [host.seatToken, guest.seatToken, 'Ann', 'Ben', host.code]) {
      expect(serialized).not.toContain(secret);
    }
    const output: string[] = [];
    await replayCli(db, String(saved.rows[0]!.id), (line) => output.push(line));
    expect(output.join('\n')).toContain('answer');
    expect(output.join('\n')).toContain('p1');
    expect(output.join('\n')).toContain('"p1":0');
    expect(output.join('\n')).toContain('"p2":0');
    await expect(replayCli(db, '999999', () => {})).rejects.toThrow();

    const third = await boot();
    expect(third.manager.activeRoomCount).toBe(1);
    expect(third.manager.lobbyInfo(host.code).started).toBe(false);
    expect(third.manager.lobbyInfo(host.code).players.map((p) => p.score)).toEqual([0, 0]);
    expect(third.manager.lobbyInfo(host.code).players.map((p) => p.avatar)).toEqual([
      '🐱',
      undefined,
    ]);
  });

  it('restores a private lobby and removes it after everyone leaves', async () => {
    const db = createPgliteExecutor();
    await migrate(db);
    const gameLog = new SqlGameLog(db);
    const boot = async () => {
      const server = await createServer({ port: 0, gameLog, logger: createNoopLogger() });
      servers.push(server);
      return server;
    };
    const first = await boot();
    const ann = await connect(first);
    const host = await emit<Seat>(ann, 'room:create', {
      gameId: 'challenge24',
      name: 'Ann',
      config: { rounds: 2 },
      private: true,
    });
    await servers.splice(0)[0]!.close();
    const second = await boot();
    expect(second.manager.lobbyInfo(host.code).config).toEqual({ rounds: 2 });
    expect(second.manager.lobbyInfo(host.code).password).toBeTruthy();
    const ann2 = await connect(second);
    expect((await emit<Seat>(ann2, 'room:reconnect', { seatToken: host.seatToken })).ok).toBe(true);
    expect((await emit<{ ok: boolean }>(ann2, 'room:leave', {})).ok).toBe(true);
    await servers.splice(0)[0]!.close();
    const third = await boot();
    expect(third.manager.activeRoomCount).toBe(0);
  });

  it('restores waiting seats and can restart again after playAgain and a new game', async () => {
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
    const guest = await emit<Seat>(ben, 'room:join', { code: host.code, name: 'Ben' });
    await emit(ann, 'room:start', {});
    await waitFor(() => views.length === 1);
    const cat = await connect(first);
    const waiter = await emit<Seat>(cat, 'room:join', { code: host.code, name: 'Cat' });
    expect(waiter.ok).toBe(true);
    await emit(ann, 'game:action', {
      action: { type: 'answer', expression: solve(views[0]!.view.hand) },
      expectedVersion: 0,
    });
    await servers.splice(0)[0]!.close();
    const second = await boot();
    // The shutdown drops everyone one by one; that must not move the host.
    expect(second.manager.lobbyInfo(host.code).host).toBe('p1');
    expect(second.manager.lobbyInfo(host.code).players.map((p) => p.name)).toEqual([
      'Ann',
      'Ben',
      'Cat',
    ]);
    expect(second.manager.lobbyInfo(host.code).players.map((p) => p.score)).toEqual([1, -1, 0]);
    const ann2 = await connect(second);
    const ben2 = await connect(second);
    const cat2 = await connect(second);
    for (const [socket, seat] of [
      [ann2, host],
      [ben2, guest],
      [cat2, waiter],
    ] as const) {
      expect((await emit<Seat>(socket, 'room:reconnect', { seatToken: seat.seatToken })).ok).toBe(
        true,
      );
    }
    expect((await emit<{ ok: boolean }>(ann2, 'room:start', {})).ok).toBe(true);
    await servers.splice(0)[0]!.close();
    const third = await boot();
    expect(third.manager.lobbyInfo(host.code).started).toBe(true);
    expect(third.manager.lobbyInfo(host.code).players.map((p) => p.score)).toEqual([1, -1, 0]);
  });

  it('saves a room at shutdown when its first save failed', async () => {
    const db = createPgliteExecutor();
    await migrate(db);
    const gameLog = new SqlGameLog(db);
    let failed = false;
    const flaky: GameLog = {
      start: async (setup) => {
        if (!failed) {
          failed = true;
          throw new Error('database down');
        }
        await gameLog.start(setup);
      },
      append: (...args) => gameLog.append(...args),
      archive: (roomId) => gameLog.archive(roomId),
      remove: (roomId) => gameLog.remove(roomId),
      load: (maxAge) => gameLog.load(maxAge),
    };
    const first = await createServer({ port: 0, gameLog: flaky, logger: createNoopLogger() });
    servers.push(first);
    const ann = await connect(first);
    const host = await emit<Seat>(ann, 'room:create', { gameId: 'challenge24', name: 'Ann' });
    await servers.splice(0)[0]!.close();
    expect(failed).toBe(true);
    expect((await gameLog.load(60_000)).map((g) => g.setup.code)).toEqual([host.code]);
  });

  it('keeps a kicked token invalid after restart', async () => {
    const db = createPgliteExecutor();
    await migrate(db);
    const gameLog = new SqlGameLog(db);
    const first = await createServer({ port: 0, gameLog, logger: createNoopLogger() });
    servers.push(first);
    const ann = await connect(first);
    const ben = await connect(first);
    const host = await emit<Seat>(ann, 'room:create', { gameId: 'challenge24', name: 'Ann' });
    const guest = await emit<Seat & { playerId: string }>(ben, 'room:join', {
      code: host.code,
      name: 'Ben',
    });
    expect((await emit<{ ok: boolean }>(ann, 'room:kick', { playerId: guest.playerId })).ok).toBe(
      true,
    );
    await servers.splice(0)[0]!.close();
    const second = await createServer({ port: 0, gameLog, logger: createNoopLogger() });
    servers.push(second);
    const reconnect = await connect(second);
    expect((await emit<Seat>(reconnect, 'room:reconnect', { seatToken: guest.seatToken })).ok).toBe(
      false,
    );
  });

  it('refreshes an open lobby while a connected player idles', async () => {
    const db = createPgliteExecutor();
    await migrate(db);
    const gameLog = new SqlGameLog(db);
    const first = await createServer({
      port: 0,
      gameLog,
      logger: createNoopLogger(),
      idleMs: 1_000,
      sweepIntervalMs: 20,
    });
    servers.push(first);
    const ann = await connect(first);
    const host = await emit<Seat>(ann, 'room:create', { gameId: 'challenge24', name: 'Ann' });
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(await gameLog.load(1_000)).toHaveLength(1);
    await servers.splice(0)[0]!.close();
    const second = await createServer({
      port: 0,
      gameLog,
      logger: createNoopLogger(),
      idleMs: 1_000,
    });
    servers.push(second);
    expect(second.manager.lobbyInfo(host.code).players).toHaveLength(1);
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
    await servers.splice(0)[0]!.close();
    const lobby = await boot();
    expect(lobby.manager.lobbyInfo(host.code).players.map((p) => p.score)).toEqual([1, -1]);
    const annAgain = await connect(lobby);
    expect((await emit<Seat>(annAgain, 'room:reconnect', { seatToken: host.seatToken })).ok).toBe(
      true,
    );
    expect((await emit<{ ok: boolean }>(annAgain, 'room:start', {})).ok).toBe(true);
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

  it('archives two games played in one room', async () => {
    const db = createPgliteExecutor();
    await migrate(db);
    const server = await createServer({
      port: 0,
      gameLog: new SqlGameLog(db),
      logger: createNoopLogger(),
    });
    servers.push(server);
    const views: ViewEvent[] = [];
    const ann = await connect(server, views);
    const ben = await connect(server);
    const host = await emit<Seat>(ann, 'room:create', {
      gameId: 'challenge24',
      name: 'Ann',
      config: { rounds: 1 },
    });
    await emit(ben, 'room:join', { code: host.code, name: 'Ben' });
    for (let i = 0; i < 2; i++) {
      const before = views.length;
      expect((await emit<{ ok: boolean }>(ann, 'room:start', {})).ok).toBe(true);
      await waitFor(() => views.length > before);
      const view = views.at(-1)!;
      expect(
        (
          await emit<{ ok: boolean }>(ann, 'game:action', {
            action: { type: 'answer', expression: solve(view.view.hand) },
            expectedVersion: view.version,
          })
        ).ok,
      ).toBe(true);
      if (i === 0) expect((await emit<{ ok: boolean }>(ann, 'room:playAgain', {})).ok).toBe(true);
    }
    await servers.splice(0)[0]!.close();
    expect((await db.query('SELECT id FROM finished_games')).rows).toHaveLength(2);
  });

  it('saves the lobby even when archiving fails', async () => {
    const db = createPgliteExecutor();
    await migrate(db);
    const real = new SqlGameLog(db);
    let archiveFailed = false;
    let savedAfterFailure!: () => void;
    const lobbySaved = new Promise<void>((resolve) => {
      savedAfterFailure = resolve;
    });
    const gameLog: GameLog = {
      start: async (setup) => {
        await real.start(setup);
        if (archiveFailed && setup.seed === null) savedAfterFailure();
      },
      append: (...args) => real.append(...args),
      archive: async () => {
        archiveFailed = true;
        throw new Error('archive failed');
      },
      remove: (roomId) => real.remove(roomId),
      load: (age) => real.load(age),
    };
    const server = await createServer({ port: 0, gameLog, logger: createNoopLogger() });
    servers.push(server);
    const views: ViewEvent[] = [];
    const ann = await connect(server, views);
    const ben = await connect(server);
    const host = await emit<Seat>(ann, 'room:create', {
      gameId: 'challenge24',
      name: 'Ann',
      config: { rounds: 1 },
    });
    await emit(ben, 'room:join', { code: host.code, name: 'Ben' });
    await emit(ann, 'room:start', {});
    await waitFor(() => views.length > 0);
    await emit(ann, 'game:action', {
      action: { type: 'answer', expression: solve(views[0]!.view.hand) },
      expectedVersion: views[0]!.version,
    });
    await lobbySaved;
    expect((await real.load(60_000))[0]?.setup.seed).toBeNull();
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
      archive: (roomId) => real.archive(roomId),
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

  it('does not archive a game with a failed write', async () => {
    const db = createPgliteExecutor();
    await migrate(db);
    const real = new SqlGameLog(db);
    const gameLog: GameLog = {
      start: (setup) => real.start(setup),
      append: async () => {
        throw new Error('disk full');
      },
      archive: (roomId) => real.archive(roomId),
      remove: (roomId) => real.remove(roomId),
      load: (maxIdleMs) => real.load(maxIdleMs),
    };
    const server = await createServer({ port: 0, gameLog, logger: createNoopLogger() });
    servers.push(server);
    const views: ViewEvent[] = [];
    const ann = await connect(server, views);
    const ben = await connect(server);
    const host = await emit<Seat>(ann, 'room:create', {
      gameId: 'challenge24',
      name: 'Ann',
      config: { rounds: 1 },
    });
    await emit(ben, 'room:join', { code: host.code, name: 'Ben' });
    await emit(ann, 'room:start', {});
    await waitFor(() => views.length === 1);
    expect(await real.load(60_000)).toHaveLength(1);
    const ack = await emit<{ ok: boolean }>(ann, 'game:action', {
      action: { type: 'answer', expression: solve(views[0]!.view.hand) },
      expectedVersion: 0,
    });
    expect(ack.ok).toBe(true);
    await servers.splice(0)[0]!.close();
    expect((await db.query('SELECT * FROM finished_games')).rows).toEqual([]);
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
