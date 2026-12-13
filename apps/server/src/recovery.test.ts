import type { AddressInfo } from 'node:net';
import { solve, type Challenge24View } from '@party-games/challenge24';
import { InMemoryLedgerRepo, SqlGameLog } from '@party-games/platform';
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

  it('brings a game back, lets players finish it, and records it once', async () => {
    const db = createPgliteExecutor();
    await migrate(db);
    const gameLog = new SqlGameLog(db);
    const ledger = new InMemoryLedgerRepo();
    const boot = async () => {
      const server = await createServer({
        port: 0,
        ledger,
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
    expect(await ledger.history('default', 'guest:ann', 10)).toHaveLength(1);

    // A finished, recorded game is not brought back again.
    const third = await boot();
    expect(third.manager.activeRoomCount).toBe(0);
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
});
