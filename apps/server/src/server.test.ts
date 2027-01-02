import type { AddressInfo } from 'node:net';
import { createLogger } from './log.js';
import { createNoopTelemetry } from './telemetry.js';
import { challenge24, solve, type Challenge24View } from '@party-games/challenge24';
import { RoomManager, type LobbyInfo, type LobbyPlayerInfo } from '@party-games/platform';
import {
  DEFAULT_THIRTEEN_CONFIG,
  THREE_OF_SPADES,
  classifyCombo,
  enumerateLegalPlays,
  parseCardId,
  thirteen,
  type Card,
  type ThirteenAction,
  type ThirteenView,
} from '@party-games/thirteen';
import { io as createClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createServer,
  ROOM_RATE_LIMIT_CAPACITY,
  ROOM_RATE_LIMIT_REFILL_PER_SEC,
  type AckError,
  type ServerInstance,
} from './server.js';

interface ViewEvent {
  version: number;
  view: Challenge24View;
}

function serverUrl(server: ServerInstance): string {
  const addr = server.httpServer.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

async function connectClient(url: string, captured: unknown[]): Promise<ClientSocket> {
  const socket = createClient(url, {
    transports: ['websocket'],
    reconnection: false,
  });
  socket.onAny((_event, ...args) => {
    captured.push(...args);
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', (err) => reject(err));
  });
  return socket;
}

async function emitAck<T>(socket: ClientSocket, event: string, payload: unknown): Promise<T> {
  return await new Promise<T>((resolve) => {
    socket.emit(event, payload, (res: T) => resolve(res));
  });
}

function waitForCondition(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  if (predicate()) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error('Timed out waiting for condition'));
      }
    }, 10);
  });
}

describe('Socket.IO room server', () => {
  const servers: ServerInstance[] = [];
  const sockets: ClientSocket[] = [];

  afterEach(async () => {
    for (const s of sockets.splice(0)) {
      if (s.connected) {
        s.disconnect();
      }
      s.close();
    }
    for (const srv of servers.splice(0)) {
      await srv.close();
    }
  });

  it('restores the 3S opening rule after a seat swap, but carries the winner without one', () => {
    const nextDeal = (swap: boolean) => {
      let counter = 7;
      const manager = new RoomManager(
        { thirteen },
        {
          randomBytes: (n) => Uint8Array.from({ length: n }, () => counter++ & 255),
        },
      );
      const host = manager.createRoom('thirteen', 'Alice');
      for (const name of ['Bob', 'Cat', 'Dan']) manager.join(host.code, name);
      manager.start(host.code, host.playerId);
      for (let i = 0; i < 500; i++) {
        const { view, version } = manager.viewFor(host.code, host.playerId) as {
          view: ThirteenView;
          version: number;
        };
        if (view.over) break;
        manager.submitTimeout(host.code, view.currentTurn!, version);
      }
      const finished = manager.viewFor(host.code, host.playerId).view as ThirteenView;
      expect(finished.over).toBe(true);
      const winner = finished.rankings![0]!;
      const departing = manager
        .lobbyInfo(host.code)
        .players.find((p) => p.id !== host.playerId && p.id !== winner)!;
      manager.enqueue(manager.watch(host.code), 'Eve');
      manager.setSteppingDown(host.code, departing.id, true);
      if (!swap) manager.setSteppingDown(host.code, departing.id, false);
      expect(manager.settleIfTerminal(host.code)).not.toBeNull();
      manager.playAgain(host.code, host.playerId);
      expect(manager.takeSteppedDown(host.code).map((p) => p.playerId)).toEqual(
        swap ? [departing.id] : [],
      );
      expect(manager.takeAdmitted(host.code).map((p) => p.name)).toEqual(swap ? ['Eve'] : []);
      manager.start(host.code, host.playerId);
      const players = manager.lobbyInfo(host.code).players;
      const views = players.map((p) => ({
        id: p.id,
        ...(manager.viewFor(host.code, p.id) as { view: ThirteenView; version: number }),
      }));
      const holder = views.find((v) => v.view.hand.includes(THREE_OF_SPADES))!;
      expect(holder.id).not.toBe(winner);
      expect(holder.view.over).toBe(false);
      return { manager, host, winner, holder, views };
    };
    const control = nextDeal(false);
    expect(control.holder.view.currentTurn).toBe(control.winner);
    expect(control.holder.view.isFirstPlayOfGame).toBe(false);
    const swapped = nextDeal(true);
    expect(swapped.holder.view.currentTurn).toBe(swapped.holder.id);
    expect(swapped.holder.view.isFirstPlayOfGame).toBe(true);
    const otherCard = swapped.holder.view.hand.find((card) => card !== THREE_OF_SPADES)!;
    expect(() =>
      swapped.manager.submit(
        swapped.host.code,
        swapped.holder.id,
        { type: 'play', cards: [otherCard] },
        swapped.holder.version,
      ),
    ).toThrow(expect.objectContaining({ code: 'invalid', message: 'First play must include 3S' }));
  });

  it('carries preset avatars through create, join, queue, admission and step down', async () => {
    const srv = await createServer({ port: 0 });
    servers.push(srv);
    const host = await connectClient(serverUrl(srv), []);
    const guest = await connectClient(serverUrl(srv), []);
    const watcher = await connectClient(serverUrl(srv), []);
    sockets.push(host, guest, watcher);
    const room = await emitAck<{ code: string }>(host, 'room:create', {
      gameId: 'challenge24',
      name: 'Ann',
      avatar: '🐱',
    });
    expect(
      await emitAck(guest, 'room:join', { code: room.code, name: 'Bo', avatar: '<img>' }),
    ).toMatchObject({ ok: false, error: { code: 'invalid-payload' } });
    await emitAck(guest, 'room:join', { code: room.code, name: 'Bo', avatar: '🐶' });
    await emitAck(host, 'room:start', {});
    await emitAck(watcher, 'room:watch', { code: room.code });
    await emitAck(watcher, 'queue:join', { name: 'Cy', avatar: '🦊' });
    expect(srv.manager.lobbyInfo(room.code).queue).toMatchObject([{ name: 'Cy', avatar: '🦊' }]);

    let seated: unknown;
    let steppedDown: unknown;
    watcher.on('room:seated', (seat: unknown, ack: () => void) => {
      seated = seat;
      ack();
    });
    host.on('room:steppedDown', (seat: unknown) => {
      steppedDown = seat;
    });
    await emitAck(host, 'room:standDown', { down: true });
    await emitAck(host, 'room:cancel', {});
    await waitForCondition(() => seated !== undefined && steppedDown !== undefined);
    expect(seated).toMatchObject({ name: 'Cy', avatar: '🦊' });
    expect(steppedDown).toMatchObject({ name: 'Ann', avatar: '🐱' });
    expect(srv.manager.lobbyInfo(room.code).players).toMatchObject([
      { name: 'Bo', avatar: '🐶' },
      { name: 'Cy', avatar: '🦊' },
    ]);
  });

  it('preserves bot and turn timers when a player stands down', async () => {
    type State = { n: number };
    const timed = {
      id: 'challenge24',
      turnTimeout: true,
      minPlayers: 2,
      maxPlayers: 2,
      init: (): State => ({ n: 0 }),
      validate: () => ({ ok: true as const }),
      apply: (state: State): State => ({ n: state.n + 1 }),
      legalActions: (state: State, actor: string) =>
        (state.n === 0 && actor === 'p2') || (state.n === 1 && actor === 'p1')
          ? [{ type: 'move' }]
          : [],
      bot: () => ({ type: 'move' }),
      isTerminal: (state: State) => state.n >= 2,
      viewFor: (state: State) => state,
      settle: () => ({ p1: 0, p2: 0 }),
      secretsOf: () => [],
    };
    const srv = await createServer({
      port: 0,
      botDelayMs: 300,
      registry: { challenge24: timed as never },
    });
    servers.push(srv);
    const alice = await connectClient(serverUrl(srv), []);
    sockets.push(alice);
    const room = await emitAck<{ code: string }>(alice, 'room:create', {
      gameId: 'challenge24',
      name: 'Alice',
      turnSeconds: 5,
    });
    expect(await emitAck(alice, 'room:addBot', {})).toMatchObject({ ok: true });
    expect(await emitAck(alice, 'room:start', {})).toEqual({ ok: true });
    expect(await emitAck(alice, 'room:standDown', { down: true })).toEqual({ ok: true });
    await waitForCondition(() => srv.manager.lobbyInfo(room.code).version === 1, 1500);
    const startedAt = Date.now();
    const initial = srv.manager.lobbyInfo(room.code).turnLeftMs!;
    await new Promise((resolve) => setTimeout(resolve, 1800));
    expect(await emitAck(alice, 'room:standDown', { down: false })).toEqual({ ok: true });
    const remaining = srv.manager.lobbyInfo(room.code).turnLeftMs!;
    expect(remaining).toBeLessThan(initial - 1500);
    expect(remaining).toBeGreaterThan(initial - 2400);
    await waitForCondition(() => srv.manager.lobbyInfo(room.code).version === 2, 4000);
    expect(Date.now() - startedAt).toBeLessThan(6000);
  }, 10000);

  it('accepts seated reports with isolated per-visitor limits and safe structured logs', async () => {
    const lines: string[] = [];
    const srv = await createServer({
      port: 0,
      logger: createLogger({ write: (line) => lines.push(line) }),
    });
    servers.push(srv);
    const first = await connectClient(serverUrl(srv), []);
    const second = await connectClient(serverUrl(srv), []);
    sockets.push(first, second);
    const automatic = { kind: 'action', text: 'game:action invalid', version: 'index-Ab12.js' };
    expect(await emitAck(first, 'client:report', automatic)).toMatchObject({
      error: { code: 'not-in-room' },
    });
    const created = await emitAck<{ code: string; seatToken: string }>(first, 'room:create', {
      gameId: 'challenge24',
      name: 'Alice',
    });
    await emitAck(second, 'room:join', { code: created.code, name: 'Bob' });
    expect(
      await emitAck(first, 'client:report', { ...automatic, text: 'bad\ntext' }),
    ).toMatchObject({ error: { code: 'invalid' } });
    for (const [kind, text] of [
      ['error', '3C'],
      ['action', '3C 4D'],
      ['action', 'game:action 3C'],
      ['premove', '3C'],
    ]) {
      expect(await emitAck(first, 'client:report', { ...automatic, kind, text })).toMatchObject({
        error: { code: 'invalid' },
      });
    }
    expect(
      await emitAck(first, 'client:report', { ...automatic, kind: 'note', text: 'x'.repeat(501) }),
    ).toMatchObject({ error: { code: 'invalid' } });
    for (let i = 0; i < 20; i++)
      expect(await emitAck(i % 2 ? first : second, 'client:report', automatic)).toEqual({
        ok: true,
      });
    expect(await emitAck(first, 'client:report', automatic)).toMatchObject({
      error: { code: 'rate-limited' },
    });
    const reconnected = await connectClient(serverUrl(srv), []);
    sockets.push(reconnected);
    await emitAck(reconnected, 'room:reconnect', { seatToken: created.seatToken });
    expect(await emitAck(reconnected, 'client:report', automatic)).toMatchObject({
      error: { code: 'rate-limited' },
    });
    expect(
      await emitAck(second, 'client:report', {
        ...automatic,
        kind: 'note',
        text: 'hello\n<img>@all',
        hand: '3C',
        seatToken: 'secret',
        message: 'private',
      }),
    ).toEqual({ ok: true });
    for (const text of ['bad\u0085', 'bad\u202e', 'bad\u2028'])
      expect(
        await emitAck(first, 'client:report', { ...automatic, kind: 'note', text }),
      ).toMatchObject({ error: { code: 'invalid' } });
    const reports = lines
      .map((line) => JSON.parse(line))
      .filter((line) => line.msg === 'client.report');
    expect(reports).toHaveLength(21);
    expect(reports.at(-1).report).toBe('hello ‹img›(at)all');
    expect(JSON.stringify(reports)).not.toMatch(/3C|secret|private|<|>|@/);
  });

  it('normalises newlines, carriage returns and tabs in report notes', async () => {
    const lines: string[] = [];
    const srv = await createServer({
      port: 0,
      logger: createLogger({ write: (line) => lines.push(line) }),
    });
    servers.push(srv);
    const socket = await connectClient(serverUrl(srv), []);
    sockets.push(socket);
    await emitAck(socket, 'room:create', { gameId: 'challenge24', name: 'Alice' });
    expect(
      await emitAck(socket, 'client:report', {
        kind: 'note',
        version: 'index.js',
        text: 'one\ntwo\rthree\tfour',
      }),
    ).toEqual({ ok: true });
    const report = lines
      .map((line) => JSON.parse(line))
      .find((line) => line.msg === 'client.report');
    expect(report.report).toBe('one two three four');
  });

  it('limits chat from sockets without seats', async () => {
    const srv = await createServer({ port: 0 });
    servers.push(srv);
    const socket = await connectClient(serverUrl(srv), []);
    sockets.push(socket);
    let code = '';
    for (let i = 0; i < 40; i++) {
      code = (await emitAck<AckError>(socket, 'chat:send', { text: 'hello' })).error.code;
    }
    expect(code).toBe('rate-limited');
    // Another device on the same IP can still join.
    const other = await connectClient(serverUrl(srv), []);
    sockets.push(other);
    expect(
      await emitAck(other, 'room:create', { gameId: 'challenge24', name: 'Alice' }),
    ).toMatchObject({ ok: true });
  });

  it('rejects invisible-only messages while allowing joined emoji', async () => {
    const srv = await createServer({ port: 0 });
    servers.push(srv);
    const socket = await connectClient(serverUrl(srv), []);
    sockets.push(socket);
    await emitAck(socket, 'room:create', { gameId: 'challenge24', name: 'Alice' });
    for (const text of ['\u200b', '\ufeff', '\u3164', '\u2800']) {
      expect((await emitAck<AckError>(socket, 'chat:send', { text })).error.code).toBe('invalid');
    }
    expect(await emitAck(socket, 'chat:send', { text: '👩‍🚀' })).toEqual({ ok: true });
  });

  it('limits chat per seat', async () => {
    const srv = await createServer({ port: 0 });
    servers.push(srv);
    const alice = await connectClient(serverUrl(srv), []);
    const tab = await connectClient(serverUrl(srv), []);
    sockets.push(alice, tab);
    const created = await emitAck<{ code: string; seatToken: string; playerId: string }>(
      alice,
      'room:create',
      { gameId: 'challenge24', name: 'Alice' },
    );
    await emitAck(tab, 'room:reconnect', { seatToken: created.seatToken });
    const messages: unknown[] = [];
    tab.on('chat:message', (message: unknown) => messages.push(message));
    for (let i = 0; i < 5; i++) {
      expect(await emitAck(alice, 'chat:send', { text: 'hello' })).toEqual({ ok: true });
    }
    const limited = await emitAck<AckError>(tab, 'chat:send', { text: 'hello' });
    expect(limited.error.code).toBe('rate-limited');
    await waitForCondition(() => messages.length === 5);
    expect(messages).toEqual(Array(5).fill({ playerId: created.playerId, text: 'hello' }));
  });

  it('charges invalid chat messages against the seat rate limit', async () => {
    const srv = await createServer({ port: 0 });
    servers.push(srv);
    const alice = await connectClient(serverUrl(srv), []);
    sockets.push(alice);
    await emitAck(alice, 'room:create', { gameId: 'challenge24', name: 'Alice' });
    const messages: unknown[] = [];
    alice.on('chat:message', (message: unknown) => messages.push(message));
    for (const text of ['', 'x'.repeat(101), 'bad\ntext', '', '']) {
      const ack = await emitAck<AckError>(alice, 'chat:send', { text });
      expect(ack.error.code).toBe('invalid');
    }
    expect((await emitAck<AckError>(alice, 'chat:send', { text: '' })).error.code).toBe(
      'rate-limited',
    );
    expect(messages).toEqual([]);
  });

  it('delivers chat only to current seats, including waiting seats', async () => {
    const srv = await createServer({ port: 0 });
    servers.push(srv);
    const [host, guest, spectator, other, waiting] = await Promise.all(
      Array.from({ length: 5 }, () => connectClient(serverUrl(srv), [])),
    );
    sockets.push(host!, guest!, spectator!, other!, waiting!);
    const created = await emitAck<{ code: string; playerId: string }>(host!, 'room:create', {
      gameId: 'challenge24',
      name: 'Alice',
    });
    const joined = await emitAck<{ playerId: string }>(guest!, 'room:join', {
      code: created.code,
      name: 'Bob',
    });
    await emitAck(spectator!, 'room:watch', { code: created.code });
    const report = { kind: 'premove', text: 'rejected', version: 'index-ab.js' };
    expect(await emitAck(spectator!, 'client:report', report)).toMatchObject({
      error: { code: 'not-in-room' },
    });
    await emitAck(other!, 'room:create', { gameId: 'challenge24', name: 'Other' });
    const received = new Map<ClientSocket, unknown[]>();
    for (const socket of [host!, guest!, spectator!, other!, waiting!]) {
      const items: unknown[] = [];
      received.set(socket, items);
      socket.on('chat:message', (message: unknown) => items.push(message));
    }
    expect((await emitAck<AckError>(spectator!, 'chat:send', { text: 'no' })).error.code).toBe(
      'not-in-room',
    );
    await emitAck(host!, 'room:start', {});
    await emitAck(waiting!, 'room:join', { code: created.code, name: 'Waiting' });
    expect(await emitAck(waiting!, 'chat:send', { text: 'hello' })).toEqual({ ok: true });
    expect(await emitAck(waiting!, 'client:report', report)).toEqual({ ok: true });
    await waitForCondition(
      () =>
        received.get(host!)!.length === 1 &&
        received.get(guest!)!.length === 1 &&
        received.get(waiting!)!.length === 1,
    );
    expect(received.get(spectator!)).toHaveLength(0);
    expect(received.get(other!)).toHaveLength(0);
    await emitAck(host!, 'room:cancel', {});
    await emitAck(host!, 'room:kick', { playerId: joined.playerId });
    expect(await emitAck(guest!, 'client:report', report)).toMatchObject({
      error: { code: 'not-in-room' },
    });
    expect((await emitAck<AckError>(guest!, 'chat:send', { text: 'no' })).error.code).toBe(
      'not-in-room',
    );
    await emitAck(host!, 'chat:send', { text: 'after removal' });
    await waitForCondition(() => received.get(waiting!)!.length === 2);
    expect(received.get(guest!)).toHaveLength(1);
  });

  it('keeps message content out of logs and telemetry', async () => {
    const calls: unknown[] = [];
    const capture = (...args: unknown[]) => {
      calls.push(args);
    };
    const telemetry = createNoopTelemetry();
    const actionSpan = vi.spyOn(telemetry, 'withActionSpan');
    const traced = {
      ...telemetry,
      recordReconnect: vi.fn(capture),
      recordRejectedAction: vi.fn(capture),
      recordActionDuration: vi.fn(capture),
    };
    const srv = await createServer({
      port: 0,
      logger: { debug: capture, info: capture, warn: capture, error: capture },
      telemetry: traced,
    });
    servers.push(srv);
    const alice = await connectClient(serverUrl(srv), []);
    sockets.push(alice);
    await emitAck(alice, 'room:create', { gameId: 'challenge24', name: 'Alice' });
    const secret = 'unique-chat-message-for-privacy-check';
    await emitAck(alice, 'chat:send', { text: secret });
    await emitAck(alice, 'chat:send', { text: secret + '\n' });
    expect(JSON.stringify(calls)).not.toContain(secret);
    expect(JSON.stringify(actionSpan.mock.calls)).not.toContain(secret);
    expect(actionSpan).not.toHaveBeenCalled();
  });

  it('plays a full challenge24 round, handles late join and reconnect, and never leaks seed', async () => {
    const srv = await createServer({ port: 0 });
    servers.push(srv);
    const url = serverUrl(srv);

    const capturedAll: unknown[] = [];
    const alice = await connectClient(url, capturedAll);
    const bob = await connectClient(url, capturedAll);
    sockets.push(alice, bob);

    const aliceStates: LobbyInfo[] = [];
    const aliceViews: ViewEvent[] = [];
    const bobViews: ViewEvent[] = [];
    alice.on('room:state', (info: LobbyInfo) => aliceStates.push(info));
    alice.on('game:view', (view: ViewEvent) => aliceViews.push(view));
    bob.on('game:view', (view: ViewEvent) => bobViews.push(view));

    const createAck = await emitAck<{
      ok: true;
      code: string;
      playerId: string;
      seatToken: string;
    }>(alice, 'room:create', { gameId: 'challenge24', name: 'Alice', config: { rounds: 2 } });
    capturedAll.push(createAck);
    expect(createAck.ok).toBe(true);
    expect(createAck.code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/);

    const joinAck = await emitAck<{
      ok: true;
      code: string;
      playerId: string;
      seatToken: string;
    }>(bob, 'room:join', { code: createAck.code, name: 'Bob' });
    capturedAll.push(joinAck);
    expect(joinAck.ok).toBe(true);

    const startAck = await emitAck<{ ok: true }>(alice, 'room:start', {});
    capturedAll.push(startAck);
    expect(startAck.ok).toBe(true);

    await waitForCondition(() => aliceViews.length >= 1 && bobViews.length >= 1);

    // Read seed from manager internals to verify it is never leaked over the wire
    const internalRooms = (
      srv.manager as unknown as { rooms: Map<string, { seed: string | null }> }
    ).rooms;
    const seed = internalRooms.get(createAck.code)?.seed;
    expect(seed).toMatch(/^[0-9a-f]{32}$/);

    // Third client waits for the next game
    const charlie = await connectClient(url, capturedAll);
    sockets.push(charlie);
    const charlieViews: ViewEvent[] = [];
    charlie.on('game:view', (view: ViewEvent) => charlieViews.push(view));
    const lateJoinAck = await emitAck<{ ok: true }>(charlie, 'room:join', {
      code: createAck.code,
      name: 'Charlie',
    });
    capturedAll.push(lateJoinAck);
    expect(lateJoinAck.ok).toBe(true);
    expect(charlieViews).toHaveLength(0);

    // Solve round 0
    const initialView = aliceViews[aliceViews.length - 1]!;
    expect(initialView.version).toBe(0);
    const expr0 = solve(initialView.view.hand);
    expect(expr0).not.toBeNull();

    const actionAck = await emitAck<{ ok: true; version: number }>(alice, 'game:action', {
      action: { type: 'answer', expression: expr0 },
      expectedVersion: initialView.version,
    });
    capturedAll.push(actionAck);
    expect(actionAck.ok).toBe(true);
    expect(actionAck.version).toBe(1);

    await waitForCondition(
      () => aliceViews.some((v) => v.version === 1) && bobViews.some((v) => v.version === 1),
    );
    expect(charlieViews).toHaveLength(0);

    // Stale expectedVersion (0) is rejected
    const staleAck = await emitAck<AckError>(bob, 'game:action', {
      action: { type: 'answer', expression: expr0 },
      expectedVersion: 0,
    });
    capturedAll.push(staleAck);
    expect(staleAck.ok).toBe(false);
    expect(staleAck.error.code).toBe('stale');

    // Disconnect Bob and verify Alice sees connected flip to false
    const statesBeforeDisconnect = aliceStates.length;
    bob.disconnect();
    await waitForCondition(
      () =>
        aliceStates.length > statesBeforeDisconnect &&
        aliceStates[aliceStates.length - 1]?.players.find((p) => p.id === joinAck.playerId)
          ?.connected === false,
    );

    // Reconnect Bob on a new socket using seatToken
    const bobNew = await connectClient(url, capturedAll);
    sockets.push(bobNew);
    const bobNewViews: ViewEvent[] = [];
    bobNew.on('game:view', (view: ViewEvent) => bobNewViews.push(view));

    const statesBeforeReconnect = aliceStates.length;
    const reconnectAck = await emitAck<{ ok: true; code: string; playerId: string }>(
      bobNew,
      'room:reconnect',
      { seatToken: joinAck.seatToken },
    );
    capturedAll.push(reconnectAck);
    expect(reconnectAck.ok).toBe(true);
    expect(reconnectAck.code).toBe(createAck.code);
    expect(reconnectAck.playerId).toBe(joinAck.playerId);

    await waitForCondition(
      () =>
        bobNewViews.length >= 1 &&
        aliceStates.length > statesBeforeReconnect &&
        aliceStates[aliceStates.length - 1]?.players.find((p) => p.id === joinAck.playerId)
          ?.connected === true,
    );
    expect(bobNewViews[bobNewViews.length - 1]?.version).toBe(1);

    // Complete round 1 to reach terminal state
    const view1 = bobNewViews[bobNewViews.length - 1]!;
    const expr1 = solve(view1.view.hand);
    expect(expr1).not.toBeNull();
    const finishAck = await emitAck<{ ok: true; version: number }>(bobNew, 'game:action', {
      action: { type: 'answer', expression: expr1 },
      expectedVersion: view1.version,
    });
    capturedAll.push(finishAck);
    expect(finishAck.ok).toBe(true);
    expect(finishAck.version).toBe(2);

    await waitForCondition(() => aliceViews.some((v) => v.version === 2));
    expect(aliceViews[aliceViews.length - 1]?.view.over).toBe(true);

    expect(charlieViews).toHaveLength(0);
    expect(await emitAck<{ ok: true }>(alice, 'room:playAgain', {})).toEqual({ ok: true });
    expect(await emitAck<{ ok: true }>(alice, 'room:start', {})).toEqual({ ok: true });
    await waitForCondition(() => charlieViews.length > 0);

    // Verify every captured message and ack payload never contains the game seed
    expect(capturedAll.length).toBeGreaterThan(0);
    for (const msg of capturedAll) {
      expect(JSON.stringify(msg)).not.toContain(seed as string);
    }
  });

  it('rate limits bursts of game:action and handles malformed or oversized payloads safely', async () => {
    let nowMs = 1_000_000;
    const srv = await createServer({ port: 0, now: () => nowMs });
    servers.push(srv);
    const url = serverUrl(srv);

    const captured: unknown[] = [];
    const alice = await connectClient(url, captured);
    const bob = await connectClient(url, captured);
    sockets.push(alice, bob);

    // Malformed payloads return structured errors without crashing
    const badCreate = await emitAck<AckError>(alice, 'room:create', 'not-an-object');
    expect(badCreate.ok).toBe(false);
    expect(badCreate.error.code).toBe('invalid-payload');

    const createAck = await emitAck<{ ok: true; code: string }>(alice, 'room:create', {
      gameId: 'challenge24',
      name: 'Alice',
    });
    expect(createAck.ok).toBe(true);
    await emitAck(bob, 'room:join', { code: createAck.code, name: 'Bob' });
    await emitAck(alice, 'room:start', {});

    // Burst 25 game:action requests at fixed clock; capacity is 20 -> at least last 5 are rate-limited
    const results = await Promise.all(
      Array.from({ length: 25 }, () =>
        emitAck<AckError | { ok: true }>(alice, 'game:action', {
          action: { type: 'answer', expression: '1+1+1+1' },
          expectedVersion: 0,
        }),
      ),
    );
    const rateLimited = results.filter((r) => !r.ok && r.error.code === 'rate-limited');
    expect(rateLimited.length).toBeGreaterThanOrEqual(5);

    // Advance clock so bucket refills
    nowMs += 1_000;
    const afterRefill = await emitAck<AckError>(alice, 'game:action', {
      action: { type: 'answer', expression: '1+1+1+1' },
      expectedVersion: 0,
    });
    expect(afterRefill.error.code).toBe('invalid');

    // Oversized payload (> 16KB) disconnects offending client without crashing server
    const abusive = await connectClient(url, captured);
    sockets.push(abusive);
    const disconnectPromise = new Promise<void>((resolve) => {
      abusive.once('disconnect', () => resolve());
    });
    abusive.emit('game:action', {
      action: { type: 'answer', expression: 'x'.repeat(32 * 1024) },
      expectedVersion: 0,
    });
    await disconnectPromise;

    // Server remains healthy for existing clients
    const pingAck = await emitAck<AckError>(alice, 'room:start', {});
    expect(pingAck.ok).toBe(false);
    expect(pingAck.error.code).toBe('already-started');
  });

  it('keeps existing room membership untouched on failed join/create/reconnect and stays connected on same-seat reconnect', async () => {
    const srv = await createServer({ port: 0 });
    servers.push(srv);
    const url = serverUrl(srv);

    const captured: unknown[] = [];
    const alice = await connectClient(url, captured);
    const bob = await connectClient(url, captured);
    sockets.push(alice, bob);

    const bobViews: ViewEvent[] = [];
    bob.on('game:view', (view: ViewEvent) => bobViews.push(view));

    const created = await emitAck<{ ok: true; code: string; playerId: string; seatToken: string }>(
      alice,
      'room:create',
      { gameId: 'challenge24', name: 'Alice', config: { rounds: 1 } },
    );
    expect(created.ok).toBe(true);

    const joined = await emitAck<{ ok: true; code: string; playerId: string; seatToken: string }>(
      bob,
      'room:join',
      { code: created.code, name: 'Bob' },
    );
    expect(joined.ok).toBe(true);

    // Failed join, create, and reconnect must not detach Bob from his existing room
    const failedJoin = await emitAck<AckError>(bob, 'room:join', {
      code: 'ZZZZ',
      name: 'Bob',
    });
    expect(failedJoin.ok).toBe(false);
    expect(failedJoin.error.code).toBe('not-found');

    const failedCreate = await emitAck<AckError>(bob, 'room:create', {
      gameId: 'no-such-game',
      name: 'Bob',
    });
    expect(failedCreate.ok).toBe(false);
    expect(failedCreate.error.code).toBe('unknown-game');

    const failedReconnect = await emitAck<AckError>(bob, 'room:reconnect', {
      seatToken: 'bad-token',
    });
    expect(failedReconnect.ok).toBe(false);
    expect(failedReconnect.error.code).toBe('invalid-token');

    // Reconnecting to the same seat on the same socket must not mark it disconnected
    const sameSeatReconnect = await emitAck<{ ok: true; code: string; playerId: string }>(
      bob,
      'room:reconnect',
      { seatToken: joined.seatToken },
    );
    expect(sameSeatReconnect).toEqual({
      ok: true,
      code: created.code,
      playerId: joined.playerId,
    });

    const bobSeat = srv.manager
      .lobbyInfo(created.code)
      .players.find((p) => p.id === joined.playerId);
    expect(bobSeat?.connected).toBe(true);

    // Start the game and verify Bob still receives game:view and can submit actions
    const startAck = await emitAck<{ ok: true }>(alice, 'room:start', {});
    expect(startAck.ok).toBe(true);
    await waitForCondition(() => bobViews.length >= 1);

    const view0 = bobViews[bobViews.length - 1]!;
    const expr = solve(view0.view.hand);
    expect(expr).not.toBeNull();
    const actionAck = await emitAck<{ ok: true; version: number }>(bob, 'game:action', {
      action: { type: 'answer', expression: expr },
      expectedVersion: view0.version,
    });
    expect(actionAck).toEqual({ ok: true, version: 1 });
  });

  it('allows a visitor to exceed the default room and IP limits when raised', async () => {
    const srv = await createServer({
      port: 0,
      now: () => 3_000_000,
      maxRoomsPerVisitor: 40,
      ipRateLimitCapacity: 40,
    });
    servers.push(srv);
    for (let i = 0; i < 35; i++) {
      const s = await connectClient(serverUrl(srv), []);
      sockets.push(s);
      const result = await emitAck<{ ok: boolean }>(s, 'room:create', {
        gameId: 'challenge24',
        name: 'A',
      });
      expect(result.ok).toBe(true);
    }
    expect(srv.manager.activeRoomCount).toBe(35);
  });

  it('rate limits room joins per IP across fresh connections', async () => {
    const srv = await createServer({ port: 0, now: () => 3_000_000 });
    servers.push(srv);
    const captured: unknown[] = [];
    const results: AckError[] = [];
    for (let i = 0; i < 35; i++) {
      const s = await connectClient(serverUrl(srv), captured);
      sockets.push(s);
      results.push(await emitAck<AckError>(s, 'room:join', { code: 'ZZZZ', name: 'x' }));
    }
    expect(results.slice(0, 30).every((r) => r.error.code === 'not-found')).toBe(true);
    expect(results.slice(30).every((r) => r.error.code === 'rate-limited')).toBe(true);
  });

  it('stops one visitor from holding more than a few rooms', async () => {
    const srv = await createServer({ port: 0, now: () => 3_000_000, trustProxy: true });
    servers.push(srv);
    const open = async (ip: string): Promise<ClientSocket> => {
      const s = createClient(serverUrl(srv), {
        transports: ['websocket'],
        reconnection: false,
        extraHeaders: { 'x-real-ip': ip },
      });
      sockets.push(s);
      await new Promise<void>((resolve) => s.once('connect', () => resolve()));
      return s;
    };
    const create = async (ip: string): Promise<AckError> =>
      emitAck<AckError>(await open(ip), 'room:create', { gameId: 'challenge24', name: 'A' });

    // Privacy addresses inside one IPv6 /64 are one visitor.
    for (let i = 0; i < 10; i++) expect((await create(`2001:db8:0:1::${i + 1}`)).ok).toBe(true);
    for (const s of sockets) s.close();
    expect((await create('2001:db8::1:aaaa:bbbb:cccc:dddd')).error.code).toBe('too-many-rooms');
    expect((await create('2001:db8:0:2::1')).ok).toBe(true);
    // IPv4-mapped addresses are not lumped together, even written in hex (cb00:7105 is 203.0.113.5).
    for (let i = 0; i < 10; i++) expect((await create('::ffff:cb00:7105')).ok).toBe(true);
    expect((await create('::ffff:cb00:7106')).ok).toBe(true);
    // Every spelling of one IPv4 address is one visitor.
    for (const same of ['203.0.113.5', '::ffff:203.0.113.5', '0:0:0:0:0:FFFF:CB00:7105']) {
      expect((await create(same)).error.code).toBe('too-many-rooms');
    }
    expect(srv.manager.activeRoomCount).toBe(22);
  });

  it('rate limits room:start, and room:leave without the other lobby events using it up', async () => {
    const srv = await createServer({ port: 0, now: () => 3_000_000 });
    servers.push(srv);
    const host = await connectClient(serverUrl(srv), []);
    sockets.push(host);
    await emitAck(host, 'room:create', { gameId: 'challenge24', name: 'Alice' });
    const starts: AckError[] = [];
    for (let i = 0; i < 8; i++) starts.push(await emitAck<AckError>(host, 'room:start', {}));
    expect(starts[0]!.error.code).toBe('not-enough-players');
    expect(starts[7]!.error.code).toBe('rate-limited');
    // A rejected leave would strand a ghost seat: the client does not retry it.
    expect(await emitAck(host, 'room:leave', {})).toEqual({ ok: true });

    const leaves: AckError[] = [];
    for (let i = 0; i < 25; i++) leaves.push(await emitAck<AckError>(host, 'room:leave', {}));
    expect(leaves[0]!.error.code).toBe('not-in-room');
    expect(leaves[24]!.error.code).toBe('rate-limited');
  });

  it('rate limits room:create/join/reconnect with a separate stricter bucket and surfaces server-full via ack', async () => {
    let nowMs = 2_000_000;
    const srv = await createServer({ port: 0, now: () => nowMs, maxRooms: 1 });
    servers.push(srv);
    const url = serverUrl(srv);

    const captured: unknown[] = [];
    const alice = await connectClient(url, captured);
    const bob = await connectClient(url, captured);
    const brute = await connectClient(url, captured);
    sockets.push(alice, bob, brute);

    const aliceViews: ViewEvent[] = [];
    alice.on('game:view', (view: ViewEvent) => aliceViews.push(view));

    // Fill room cap (maxRooms: 1)
    const created = await emitAck<{ ok: true; code: string; playerId: string; seatToken: string }>(
      alice,
      'room:create',
      { gameId: 'challenge24', name: 'Alice', config: { rounds: 1 } },
    );
    expect(created.ok).toBe(true);

    const joined = await emitAck<{ ok: true; code: string }>(bob, 'room:join', {
      code: created.code,
      name: 'Bob',
    });
    expect(joined.ok).toBe(true);
    expect((await emitAck<{ ok: true }>(alice, 'room:start', {})).ok).toBe(true);
    await waitForCondition(() => aliceViews.length >= 1);

    // Next room:create from another socket hits server-full via ack
    const serverFullAck = await emitAck<AckError>(bob, 'room:create', {
      gameId: 'challenge24',
      name: 'BobRoom',
    });
    expect(serverFullAck.ok).toBe(false);
    expect(serverFullAck.error.code).toBe('server-full');

    // Brute-force burst of room:join with wrong codes gets rate-limited after ROOM_RATE_LIMIT_CAPACITY
    const burstCount = ROOM_RATE_LIMIT_CAPACITY + 3;
    const burstResults = await Promise.all(
      Array.from({ length: burstCount }, () =>
        emitAck<AckError>(brute, 'room:join', { code: 'ZZZZ', name: 'Brute' }),
      ),
    );
    expect(
      burstResults
        .slice(0, ROOM_RATE_LIMIT_CAPACITY)
        .every((r) => !r.ok && r.error.code === 'not-found'),
    ).toBe(true);
    expect(
      burstResults
        .slice(ROOM_RATE_LIMIT_CAPACITY)
        .every((r) => !r.ok && r.error.code === 'rate-limited'),
    ).toBe(true);

    // Refill 1 token after 1s
    nowMs += Math.ceil(1000 / ROOM_RATE_LIMIT_REFILL_PER_SEC);
    const refilledAck = await emitAck<AckError>(brute, 'room:join', {
      code: 'ZZZZ',
      name: 'Brute',
    });
    expect(refilledAck.error.code).toBe('not-found');
    const exhaustedAgain = await emitAck<AckError>(brute, 'room:reconnect', { seatToken: 'x' });
    expect(exhaustedAgain.error.code).toBe('rate-limited');

    // Exhaust Alice's room bucket (refilled to full capacity after +1s) and verify game:action uses a separate bucket
    for (let i = 0; i < ROOM_RATE_LIMIT_CAPACITY; i++) {
      const res = await emitAck<AckError>(alice, 'room:join', { code: 'ZZZZ', name: 'Alice' });
      expect(res.error.code).toBe('not-found');
    }
    const aliceRoomLimited = await emitAck<AckError>(alice, 'room:create', {
      gameId: 'challenge24',
      name: 'Alice2',
    });
    expect(aliceRoomLimited.error.code).toBe('rate-limited');

    const view0 = aliceViews[aliceViews.length - 1]!;
    const expr = solve(view0.view.hand);
    expect(expr).not.toBeNull();
    const actionAck = await emitAck<{ ok: true; version: number }>(alice, 'game:action', {
      action: { type: 'answer', expression: expr },
      expectedVersion: view0.version,
    });
    expect(actionAck).toEqual({ ok: true, version: 1 });
  });

  it('validates and rate-limits room:addBot / room:removeBot and plays a full 1-human + 3-bot thirteen game', async () => {
    let nowMs = 5_000_000;
    const srv = await createServer({ port: 0, now: () => nowMs, botDelayMs: 0 });
    servers.push(srv);
    const url = serverUrl(srv);

    const captured: unknown[] = [];
    const alice = await connectClient(url, captured);
    const bob = await connectClient(url, captured);
    sockets.push(alice, bob);

    // Challenge 24 room rejects room:addBot
    const c24Create = await emitAck<{ ok: true; code: string }>(bob, 'room:create', {
      gameId: 'challenge24',
      name: 'Bob',
    });
    expect(c24Create.ok).toBe(true);
    const c24BotErr = await emitAck<AckError>(bob, 'room:addBot', {});
    expect(c24BotErr.ok).toBe(false);
    expect(c24BotErr.error.code).toBe('invalid');

    const aliceStates: LobbyInfo[] = [];
    const aliceViews: { version: number; view: ThirteenView }[] = [];
    alice.on('room:state', (info: LobbyInfo) => aliceStates.push(info));
    alice.on('game:view', (payload: { version: number; view: ThirteenView }) =>
      aliceViews.push(payload),
    );

    const created = await emitAck<{ ok: true; code: string; playerId: string; seatToken: string }>(
      alice,
      'room:create',
      { gameId: 'thirteen', name: 'Alice' },
    );
    expect(created.ok).toBe(true);
    expect(srv.manager.hasBots(created.code)).toBe(false);

    // Invalid payloads on addBot / removeBot
    const badAdd = await emitAck<AckError>(alice, 'room:addBot', 'bad');
    expect(badAdd.ok).toBe(false);
    expect(badAdd.error.code).toBe('invalid-payload');

    const badRemove = await emitAck<AckError>(alice, 'room:removeBot', { botPlayerId: '' });
    expect(badRemove.ok).toBe(false);
    expect(badRemove.error.code).toBe('invalid-payload');

    // Add 1 bot, remove it, add again (5th bot-bucket token), then 6th call hits rate-limited
    const add1 = await emitAck<{ ok: true; bot: LobbyPlayerInfo }>(alice, 'room:addBot', {});
    expect(add1.ok).toBe(true);
    expect(add1.bot).toMatchObject({ name: 'Bot 1', isBot: true, connected: true });
    expect(srv.manager.hasBots(created.code)).toBe(true);

    const rem1 = await emitAck<{ ok: true }>(alice, 'room:removeBot', {
      botPlayerId: add1.bot.id,
    });
    expect(rem1.ok).toBe(true);

    const add2 = await emitAck<{ ok: true; bot: LobbyPlayerInfo }>(alice, 'room:addBot', {});
    expect(add2.ok).toBe(true);

    const rateLimitedBot = await emitAck<AckError>(alice, 'room:addBot', {});
    expect(rateLimitedBot.ok).toBe(false);
    expect(rateLimitedBot.error.code).toBe('rate-limited');

    // Refill bucket and add remaining 2 bots
    nowMs += 5_000;
    const addB = await emitAck<{ ok: true; bot: LobbyPlayerInfo }>(alice, 'room:addBot', {});
    const addC = await emitAck<{ ok: true; bot: LobbyPlayerInfo }>(alice, 'room:addBot', {});
    expect(addB.ok).toBe(true);
    expect(addC.ok).toBe(true);
    expect(srv.manager.lobbyInfo(created.code).players).toHaveLength(4);
    expect(srv.manager.connectedPlayerCount).toBe(2); // Alice + Bob only; bots excluded

    // Start game and play until terminal state
    const startAck = await emitAck<{ ok: true }>(alice, 'room:start', {});
    expect(startAck.ok).toBe(true);
    await waitForCondition(() => aliceViews.length >= 1);

    let lastActedVersion = -1;
    for (let step = 0; step < 300; step++) {
      await waitForCondition(() => {
        const latest = aliceViews[aliceViews.length - 1];
        if (!latest) return false;
        return (
          latest.view.over ||
          (latest.view.currentTurn === created.playerId && latest.version > lastActedVersion)
        );
      }, 5000);

      const latest = aliceViews[aliceViews.length - 1]!;
      if (latest.view.over) {
        break;
      }

      lastActedVersion = latest.version;
      const view = latest.view;
      let prevCombo = null;
      if (view.lastPlay) {
        const prevCards = view.lastPlay.cards
          .map((id) => parseCardId(id))
          .filter((c): c is Card => c !== null);
        prevCombo = classifyCombo(prevCards, DEFAULT_THIRTEEN_CONFIG.suitOrder);
      }

      const plays = enumerateLegalPlays(view.hand, prevCombo, DEFAULT_THIRTEEN_CONFIG, {
        mustIncludeCard: view.isFirstPlayOfGame ? THREE_OF_SPADES : undefined,
        onlyTopBreaker: view.passed.includes(created.playerId),
      });

      const action: ThirteenAction =
        plays.length > 0
          ? { type: 'play', cards: plays[0]!.cards.map((c) => c.id) }
          : { type: 'pass' };

      const actAck = await emitAck<{ ok: true; version: number }>(alice, 'game:action', {
        action,
        expectedVersion: latest.version,
      });
      expect(actAck.ok).toBe(true);
    }

    const finalPayload = aliceViews[aliceViews.length - 1]!;
    expect(finalPayload.view.over).toBe(true);
    expect(finalPayload.view.pointDeltas).not.toBeNull();
    const sum = Object.values(finalPayload.view.pointDeltas ?? {}).reduce((a, b) => a + b, 0);
    expect(sum).toBe(0);
    expect(srv.manager.hasBots(created.code)).toBe(true);

    // Reconnecting after game over still delivers the final view (including history).
    alice.disconnect();
    const aliceRejoined = await connectClient(url, captured);
    sockets.push(aliceRejoined);
    const rejoinedViews: { version: number; view: ThirteenView }[] = [];
    aliceRejoined.on('game:view', (payload: { version: number; view: ThirteenView }) =>
      rejoinedViews.push(payload),
    );
    const rejoinAck = await emitAck<{ ok: true }>(aliceRejoined, 'room:reconnect', {
      seatToken: created.seatToken,
    });
    expect(rejoinAck.ok).toBe(true);
    await waitForCondition(() => rejoinedViews.length >= 1);
    // Only an instant win leaves the history empty.
    expect(finalPayload.view.history.length > 0).toBe(
      Object.keys(finalPayload.view.instantWins).length === 0,
    );
    expect(rejoinedViews[rejoinedViews.length - 1]!.view.history).toEqual(
      finalPayload.view.history,
    );
  });

  it('cancels pending bot timers on room idle sweep and server close', async () => {
    let nowMs = 8_000_000;
    const srv = await createServer({
      port: 0,
      now: () => nowMs,
      idleMs: 100,
      sweepIntervalMs: 30,
      botDelayMs: 120_000,
    });
    servers.push(srv);
    const url = serverUrl(srv);

    const captured: unknown[] = [];
    const alice = await connectClient(url, captured);
    sockets.push(alice);

    const created = await emitAck<{ ok: true; code: string; playerId: string }>(
      alice,
      'room:create',
      { gameId: 'thirteen', name: 'Alice' },
    );
    expect(created.ok).toBe(true);
    await emitAck(alice, 'room:addBot', {});
    await emitAck(alice, 'room:addBot', {});
    await emitAck(alice, 'room:addBot', {});

    const aliceViews: { version: number; view: ThirteenView }[] = [];
    alice.on('game:view', (payload: { version: number; view: ThirteenView }) =>
      aliceViews.push(payload),
    );

    const BOT_DELAY = 120_000;
    const botTimers: unknown[] = [];
    const realSetTimeout = globalThis.setTimeout;
    const setSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      fn: () => void,
      ms?: number,
      ...rest: unknown[]
    ) => {
      const handle = (realSetTimeout as (...a: unknown[]) => unknown)(fn, ms, ...rest);
      if (ms === BOT_DELAY) botTimers.push(handle);
      return handle;
    }) as unknown as typeof setTimeout);
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    const playOpeningIfOurTurn = async (
      views: { version: number; view: ThirteenView }[],
      playerId: string,
    ): Promise<void> => {
      await waitForCondition(() => views.length >= 1);
      const v = views[views.length - 1]!;
      if (!v.view.over && v.view.currentTurn === playerId) {
        await emitAck(alice, 'game:action', {
          action: { type: 'play', cards: [THREE_OF_SPADES] },
          expectedVersion: v.version,
        });
      }
    };

    // About 1 in 13 deals is an instant win (6 pairs) that ends the game at the deal, so no bot turn
    // is pending. Redeal into a fresh room until the game is playable.
    const startPlayable = async (
      views: { version: number; view: ThirteenView }[],
    ): Promise<void> => {
      for (let attempt = 0; attempt < 25; attempt++) {
        views.length = 0;
        expect((await emitAck<{ ok: true }>(alice, 'room:start', {})).ok).toBe(true);
        await waitForCondition(() => views.length >= 1);
        if (!views[views.length - 1]!.view.over) return;
        nowMs += 10_000; // rate-limit buckets refill on the fake clock; the abandoned room is swept
        const again = await emitAck<{ ok: true }>(alice, 'room:create', {
          gameId: 'thirteen',
          name: 'Alice',
        });
        expect(again.ok).toBe(true);
        for (let i = 0; i < 3; i++)
          expect((await emitAck<{ ok: true }>(alice, 'room:addBot', {})).ok).toBe(true);
      }
      throw new Error('no playable deal after 25 attempts');
    };

    await startPlayable(aliceViews);
    await playOpeningIfOurTurn(aliceViews, created.playerId);

    // A bot turn is pending now; advancing the clock lets the idle sweep cancel it.
    await waitForCondition(() => botTimers.length > 0);
    await emitAck(alice, 'room:leave', {}); // only rooms with no connected human are swept
    nowMs += 200;
    await waitForCondition(() => srv.manager.activeRoomCount === 0);
    for (const h of botTimers) expect(clearSpy).toHaveBeenCalledWith(h);

    // Second room: close() must cancel its pending bot timer too.
    botTimers.length = 0;
    nowMs += 5_000;
    const created2 = await emitAck<{ ok: true; code: string; playerId: string }>(
      alice,
      'room:create',
      { gameId: 'thirteen', name: 'Alice' },
    );
    expect(created2.ok).toBe(true);
    for (let i = 0; i < 3; i++) {
      expect((await emitAck<{ ok: true }>(alice, 'room:addBot', {})).ok).toBe(true);
    }
    const views2: { version: number; view: ThirteenView }[] = [];
    alice.on('game:view', (payload: { version: number; view: ThirteenView }) =>
      views2.push(payload),
    );
    await startPlayable(views2);
    await playOpeningIfOurTurn(views2, created2.playerId);
    await waitForCondition(() => botTimers.length > 0);
    await srv.close();
    for (const h of botTimers) expect(clearSpy).toHaveBeenCalledWith(h);
    clearSpy.mockRestore();
    setSpy.mockRestore();
  });

  it('rejects invalid challenge24 config values and unknown keys with invalid-config', async () => {
    const srv = await createServer({ port: 0 });
    servers.push(srv);
    const s1 = await connectClient(serverUrl(srv), []);
    sockets.push(s1);

    for (const config of [{ rounds: 1e9 }, { maxNumber: 14 }, { extra: 1 }]) {
      const ack = await emitAck<AckError>(s1, 'room:create', {
        gameId: 'challenge24',
        name: 'Alice',
        config,
      });
      expect(ack.ok).toBe(false);
      expect(ack.error.code).toBe('invalid-config');
    }
  });

  it('rejects any thirteen config key with invalid-config and accepts empty object', async () => {
    const srv = await createServer({ port: 0 });
    servers.push(srv);
    const s1 = await connectClient(serverUrl(srv), []);
    sockets.push(s1);

    const bad = await emitAck<AckError>(s1, 'room:create', {
      gameId: 'thirteen',
      name: 'Alice',
      config: { knockoutMultiplier: 1000 },
    });
    expect(bad.ok).toBe(false);
    expect(bad.error.code).toBe('invalid-config');

    const empty = await emitAck<{ ok: true; code: string }>(s1, 'room:create', {
      gameId: 'thirteen',
      name: 'Alice',
      config: {},
    });
    expect(empty.ok).toBe(true);
  });

  it('rejects non-plain-object room configs with invalid-config', async () => {
    const srv = await createServer({ port: 0 });
    servers.push(srv);
    const s1 = await connectClient(serverUrl(srv), []);
    sockets.push(s1);

    for (const config of ['x', [], null]) {
      const ack = await emitAck<AckError>(s1, 'room:create', {
        gameId: 'challenge24',
        name: 'Alice',
        config,
      });
      expect(ack.ok).toBe(false);
      expect(ack.error.code).toBe('invalid-config');
    }
  });

  it('accepts valid challenge24 room config', async () => {
    const srv = await createServer({ port: 0 });
    servers.push(srv);
    const s1 = await connectClient(serverUrl(srv), []);
    sockets.push(s1);

    const okAck = await emitAck<{ ok: true; code: string }>(s1, 'room:create', {
      gameId: 'challenge24',
      name: 'Alice',
      config: { rounds: 2 },
    });
    expect(okAck.ok).toBe(true);
  });
});

describe('a random tunnel address', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('connects without being listed in ALLOWED_ORIGINS', async () => {
    vi.stubEnv('ALLOWED_ORIGINS', 'http://localhost:8080');
    const srv = await createServer({ port: 0 });
    const socket = createClient(
      `http://127.0.0.1:${(srv.httpServer.address() as AddressInfo).port}`,
      { reconnection: false, extraHeaders: { Origin: 'https://random.trycloudflare.com' } },
    );
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', () => resolve());
        socket.once('connect_error', reject);
      });
    } finally {
      socket.close();
      await srv.close();
    }
  });
});

describe('a deal that ends the game outright', () => {
  it('is scored at once and can be played again', async () => {
    const instant = {
      ...challenge24,
      isTerminal: () => true,
      settle: () => ({ p1: 1, p2: -1 }),
    };
    const srv = await createServer({ port: 0, registry: { challenge24: instant } });
    const url = `http://127.0.0.1:${(srv.httpServer.address() as AddressInfo).port}`;
    const [ann, ben] = [0, 1].map(() => createClient(url, { reconnection: false }));
    const ask = <T>(s: typeof ann, event: string, payload: unknown) =>
      new Promise<T>((resolve) => s!.emit(event, payload, resolve));
    try {
      const { code } = await ask<{ code: string }>(ann, 'room:create', {
        gameId: 'challenge24',
        name: 'Ann',
      });
      await ask(ben, 'room:join', { code, name: 'Ben' });
      await ask(ann, 'room:start', {});
      expect(srv.manager.lobbyInfo(code).players.map((p) => p.score)).toEqual([1, -1]);
      expect(await ask(ann, 'room:playAgain', {})).toEqual({ ok: true });
    } finally {
      ann!.close();
      ben!.close();
      await srv.close();
    }
  });
});

describe('cancelling a running game', () => {
  it('lets a player quit to the lobby, and does so when a player stays gone', async () => {
    let nowMs = 1_000_000;
    const srv = await createServer({
      port: 0,
      now: () => nowMs,
      sweepIntervalMs: 20,
      disconnectGraceMs: 1000,
    });
    const url = `http://127.0.0.1:${(srv.httpServer.address() as AddressInfo).port}`;
    const [ann, ben] = [0, 1].map(() => createClient(url, { reconnection: false }));
    const ask = <T>(s: typeof ann, event: string, payload: unknown) =>
      new Promise<T>((resolve) => s!.emit(event, payload, resolve));
    try {
      const { code } = await ask<{ code: string }>(ann, 'room:create', {
        gameId: 'challenge24',
        name: 'Ann',
      });
      await ask(ben, 'room:join', { code, name: 'Ben' });
      await ask(ann, 'room:start', {});
      expect(await ask(ben, 'room:cancel', {})).toEqual({ ok: true });
      expect(srv.manager.lobbyInfo(code).started).toBe(false);

      await ask(ann, 'room:start', {});
      ben!.close();
      await waitForCondition(() => !srv.manager.lobbyInfo(code).players[1]!.connected);
      nowMs += 1001;
      await waitForCondition(() => !srv.manager.lobbyInfo(code).started);
    } finally {
      ann!.close();
      ben!.close();
      await srv.close();
    }
  });
});

describe('a lobby whose host dropped', () => {
  it('passes host to a connected player, who can then start', async () => {
    let nowMs = 1_000_000;
    const srv = await createServer({
      port: 0,
      now: () => nowMs,
      sweepIntervalMs: 20,
      disconnectGraceMs: 1000,
    });
    const url = `http://127.0.0.1:${(srv.httpServer.address() as AddressInfo).port}`;
    const [ann, ben] = [0, 1].map(() => createClient(url, { reconnection: false }));
    const ask = <T>(s: typeof ann, event: string, payload: unknown) =>
      new Promise<T>((resolve) => s!.emit(event, payload, resolve));
    try {
      const { code } = await ask<{ code: string }>(ann, 'room:create', {
        gameId: 'challenge24',
        name: 'Ann',
      });
      await ask(ben, 'room:join', { code, name: 'Ben' });
      const hosts: string[] = [];
      ben!.on('room:state', (info: { host: string }) => hosts.push(info.host));
      ann!.close();
      await waitForCondition(() => !srv.manager.lobbyInfo(code).players[0]!.connected);
      nowMs += 1001;
      await waitForCondition(() => hosts.includes('p2'));
      expect(await ask(ben, 'room:start', {})).toEqual({ ok: true });
    } finally {
      ann!.close();
      ben!.close();
      await srv.close();
    }
  });
});

describe('kicking a player', () => {
  it('sends the kicked player home and keeps non-hosts from kicking', async () => {
    const srv = await createServer({ port: 0 });
    const url = `http://127.0.0.1:${(srv.httpServer.address() as AddressInfo).port}`;
    const [ann, ben] = [0, 1].map(() => createClient(url, { reconnection: false }));
    const ask = <T>(s: typeof ann, event: string, payload: unknown) =>
      new Promise<T>((resolve) => s!.emit(event, payload, resolve));
    try {
      const { code } = await ask<{ code: string }>(ann, 'room:create', {
        gameId: 'challenge24',
        name: 'Ann',
      });
      await ask(ben, 'room:join', { code, name: 'Ben' });
      const sentHome = new Promise<unknown>((resolve) => ben!.once('room:left', resolve));
      const denied = await ask<{ ok: boolean }>(ben, 'room:kick', { playerId: 'p1' });
      expect(denied.ok).toBe(false);
      expect(await ask(ann, 'room:kick', { playerId: 'p2' })).toEqual({ ok: true });
      expect(await sentHome).toEqual({ code, reason: 'kicked' });
      expect(srv.manager.lobbyInfo(code).players).toHaveLength(1);
    } finally {
      ann!.close();
      ben!.close();
      await srv.close();
    }
  });

  it('rejects a kicked player rejoining with the same clientId and never leaks clientId', async () => {
    const srv = await createServer({ port: 0 });
    const url = `http://127.0.0.1:${(srv.httpServer.address() as AddressInfo).port}`;
    const [ann, ben, carol] = [0, 1, 2].map(() => createClient(url, { reconnection: false }));
    const ask = <T>(s: typeof ann, event: string, payload: unknown) =>
      new Promise<T>((resolve) => s!.emit(event, payload, resolve));
    try {
      const states: unknown[] = [];
      ann!.on('room:state', (s: unknown) => states.push(s));

      const createAck = await ask<{ ok: true; code: string; seatToken: string }>(
        ann,
        'room:create',
        { gameId: 'challenge24', name: 'Ann', clientId: 'cid-ann' },
      );
      expect(JSON.stringify(createAck)).not.toContain('cid-ann');

      const joinAck = await ask<{ ok: true; seatToken: string }>(ben, 'room:join', {
        code: createAck.code,
        name: 'Ben',
        clientId: 'cid-ben',
      });
      expect(JSON.stringify(joinAck)).not.toContain('cid-ben');

      const sentHome = new Promise<void>((resolve) => ben!.once('room:left', () => resolve()));
      expect(await ask(ann, 'room:kick', { playerId: 'p2' })).toEqual({ ok: true });
      await sentHome;

      const rejoinAck = await ask<{ ok: false; error: { code: string; message: string } }>(
        ben,
        'room:join',
        { code: createAck.code, name: 'Ben2', clientId: 'cid-ben' },
      );
      expect(rejoinAck).toEqual({
        ok: false,
        error: { code: 'removed', message: 'You were removed from this room' },
      });

      const carolAck = await ask<{ ok: boolean }>(carol, 'room:join', {
        code: createAck.code,
        name: 'Carol',
        clientId: 'cid-carol',
      });
      expect(carolAck.ok).toBe(true);
      expect(JSON.stringify(states)).not.toContain('cid-');
    } finally {
      ann!.close();
      ben!.close();
      carol!.close();
      await srv.close();
    }
  });

  it('ignores out-of-range or non-string clientId values', async () => {
    const srv = await createServer({ port: 0 });
    const url = `http://127.0.0.1:${(srv.httpServer.address() as AddressInfo).port}`;
    const [ann, ben, carol] = [0, 1, 2].map(() => createClient(url, { reconnection: false }));
    const ask = <T>(s: typeof ann, event: string, payload: unknown) =>
      new Promise<T>((resolve) => s!.emit(event, payload, resolve));
    try {
      const { code } = await ask<{ code: string }>(ann, 'room:create', {
        gameId: 'challenge24',
        name: 'Ann',
        clientId: '',
      });
      expect(
        await ask<{ ok: boolean }>(ben, 'room:join', { code, name: 'Ben', clientId: 123 }),
      ).toMatchObject({
        ok: true,
      });
      expect(await ask(ann, 'room:kick', { playerId: 'p2' })).toEqual({ ok: true });
      // Neither player had a valid clientId, so another invalid clientId is treated as absent.
      expect(
        await ask<{ ok: boolean }>(carol, 'room:join', {
          code,
          name: 'Carol',
          clientId: 'x'.repeat(65),
        }),
      ).toMatchObject({ ok: true });
    } finally {
      ann!.close();
      ben!.close();
      carol!.close();
      await srv.close();
    }
  });
});

describe('leaving from another tab', () => {
  it('sends the other tab home without a reason', async () => {
    const srv = await createServer({ port: 0 });
    const url = `http://127.0.0.1:${(srv.httpServer.address() as AddressInfo).port}`;
    const [tabA, tabB] = [0, 1].map(() => createClient(url, { reconnection: false }));
    const ask = <T>(s: typeof tabA, event: string, payload: unknown) =>
      new Promise<T>((resolve) => s!.emit(event, payload, resolve));
    try {
      const { code, seatToken } = await ask<{ code: string; seatToken: string }>(
        tabA,
        'room:create',
        { gameId: 'challenge24', name: 'Ann' },
      );
      await ask(tabB, 'room:reconnect', { seatToken });
      const sentHome = new Promise<unknown>((resolve) => tabB!.once('room:left', resolve));
      await ask(tabA, 'room:leave', {});
      expect(await sentHome).toEqual({ code });
    } finally {
      tabA!.close();
      tabB!.close();
      await srv.close();
    }
  });
});

describe('private rooms', () => {
  it('turn away a guest without the password and let one in with it', async () => {
    const srv = await createServer({ port: 0 });
    const url = `http://127.0.0.1:${(srv.httpServer.address() as AddressInfo).port}`;
    const [ann, ben] = [0, 1].map(() => createClient(url, { reconnection: false }));
    const ask = <T>(s: typeof ann, event: string, payload: unknown) =>
      new Promise<T>((resolve) => s!.emit(event, payload, resolve));
    try {
      const made = await ask<{ code: string; password: string }>(ann, 'room:create', {
        gameId: 'challenge24',
        name: 'Ann',
        private: true,
      });
      expect(made.password).toMatch(/^[0-9a-f]{12}$/);
      const denied = await ask<{ ok: boolean; error: { code: string } }>(ben, 'room:join', {
        code: made.code,
        name: 'Ben',
      });
      expect(denied.error.code).toBe('wrong-password');
      const hidden = await ask<object>(ben, 'room:peek', { code: made.code });
      expect(hidden).toEqual({
        ok: false,
        error: expect.objectContaining({ code: 'wrong-password' }),
      });
      const seen = await ask<object>(ben, 'room:peek', {
        code: ` ${made.code.toLowerCase()} `,
        password: made.password,
      });
      expect(seen).toEqual({ ok: true, gameId: 'challenge24', started: false, full: false });
      const joined = await ask<{ ok: boolean }>(ben, 'room:join', {
        code: made.code,
        name: 'Ben',
        password: made.password,
      });
      expect(joined.ok).toBe(true);
    } finally {
      ann!.close();
      ben!.close();
      await srv.close();
    }
  });
});

describe('turn timer', () => {
  it('broadcasts the reopened lobby to a waiter when an unattended game settles', async () => {
    let releaseAppend!: () => void;
    const appendPending = new Promise<void>((resolve) => {
      releaseAppend = resolve;
    });
    const srv = await createServer({
      port: 0,
      gameLog: {
        start: async () => {},
        append: async () => appendPending,
        archive: async () => {},
        remove: async () => {},
        load: async () => [],
      },
    });
    const url = serverUrl(srv);
    const [ann, ben, waiter] = await Promise.all([0, 1, 2].map(() => connectClient(url, [])));
    const states: LobbyInfo[] = [];
    waiter!.on('room:state', (info: LobbyInfo) => states.push(info));
    try {
      const host = await emitAck<{ code: string }>(ann!, 'room:create', {
        gameId: 'challenge24',
        name: 'Ann',
        config: { rounds: 1 },
        turnSeconds: 5,
      });
      await emitAck(ben!, 'room:join', { code: host.code, name: 'Ben' });
      await emitAck(ann!, 'room:start', {});
      const joined = await emitAck<{ playerId: string }>(waiter!, 'room:join', {
        code: host.code,
        name: 'Charlie',
      });
      ann!.disconnect();
      ben!.disconnect();
      await waitForCondition(() =>
        srv.manager.lobbyInfo(host.code).players.every((p) => !p.connected),
      );
      await waitForCondition(() => !srv.manager.lobbyInfo(host.code).started, 8000);
      await waitForCondition(() => states.some((s) => !s.started && s.host === joined.playerId));
      expect(states.at(-1)?.players.map((p) => p.id)).toContain(joined.playerId);
    } finally {
      releaseAppend();
      ann!.close();
      ben!.close();
      waiter!.close();
      await srv.close();
    }
  }, 15_000);

  it('passes a stalled turn on its own and puts the next player on the clock', async () => {
    type S = { n: number };
    const timed = {
      id: 'challenge24',
      turnTimeout: true,
      minPlayers: 2,
      maxPlayers: 2,
      init: (): S => ({ n: 0 }),
      validate: () => ({ ok: true as const }),
      apply: (state: S): S => ({ n: state.n + 1 }),
      legalActions: (state: S, actor: string) =>
        (state.n === 0 && actor === 'p1') || (state.n === 1 && actor === 'p2')
          ? [{ type: 'move' }]
          : [],
      isTerminal: (state: S) => state.n >= 2,
      viewFor: (state: S) => state,
      settle: () => ({ p1: 0, p2: 0 }),
      secretsOf: () => [],
    };
    const srv = await createServer({ port: 0, registry: { challenge24: timed as never } });
    const url = `http://127.0.0.1:${(srv.httpServer.address() as AddressInfo).port}`;
    const [ann, ben] = [0, 1].map(() => createClient(url, { reconnection: false }));
    const ask = <T>(s: typeof ann, event: string, payload: unknown) =>
      new Promise<T>((resolve) => s!.emit(event, payload, resolve));
    try {
      const tooShort = await ask<{ ok: boolean }>(ann, 'room:create', {
        gameId: 'challenge24',
        name: 'Ann',
        turnSeconds: 1,
      });
      expect(tooShort.ok).toBe(false);
      const { code } = await ask<{ code: string }>(ann, 'room:create', {
        gameId: 'challenge24',
        name: 'Ann',
        turnSeconds: 5,
      });
      await ask(ben, 'room:join', { code, name: 'Ben' });
      await ask(ann, 'room:start', {});
      expect(srv.manager.lobbyInfo(code).turnLeftMs).toBeGreaterThan(4000);
      expect(srv.manager.turnTimer(code)?.playerId).toBe('p1');
      expect(await ask(ann, 'chat:send', { text: 'hello' })).toEqual({ ok: true });
      await waitForCondition(() => srv.manager.lobbyInfo(code).version === 1, 8000);
      expect(srv.manager.turnTimer(code)?.playerId).toBe('p2');
    } finally {
      ann!.close();
      ben!.close();
      await srv.close();
    }
  }, 15_000);

  it('ends an unsolved challenge24 hand when the timer expires and carries the pool', async () => {
    const srv = await createServer({ port: 0 });
    const url = serverUrl(srv);
    const [ann, ben] = [0, 1].map(() => createClient(url, { reconnection: false }));
    const ask = <T>(s: typeof ann, event: string, payload: unknown) =>
      new Promise<T>((resolve) => s!.emit(event, payload, resolve));
    const annViews: ViewEvent[] = [];
    ann!.on('game:view', (payload: ViewEvent) => annViews.push(payload));

    try {
      const created = await ask<{
        ok: boolean;
        code?: string;
        error?: { code: string; message: string };
      }>(ann, 'room:create', {
        gameId: 'challenge24',
        name: 'Ann',
        turnSeconds: 5,
      });
      expect(created).toEqual(expect.objectContaining({ ok: true }));
      const code = created.code!;
      await ask(ben, 'room:join', { code, name: 'Ben' });
      await ask(ann, 'room:start', {});
      await waitForCondition(() => annViews.some((v) => v.version === 0));
      const initialView = annViews.find((v) => v.version === 0)!.view;
      expect(initialView.round).toBe(0);
      expect(initialView.pool).toBe(2);

      await waitForCondition(() => annViews.some((v) => v.version === 1), 8000);
      const nextView = annViews.find((v) => v.version === 1)!.view;
      expect(nextView.round).toBe(initialView.round + 1);
      expect(nextView.wins).toEqual(initialView.wins);
      expect(nextView.pool).toBe(2 * 2);
    } finally {
      ann!.close();
      ben!.close();
      await srv.close();
    }
  }, 15_000);

  it('handles room:settings: rejects non-host, invalid config, mid-game; broadcasts update on success', async () => {
    const srv = await createServer({ port: 0 });
    const url = serverUrl(srv);

    const capturedAll: unknown[] = [];
    const alice = await connectClient(url, capturedAll);
    const bob = await connectClient(url, capturedAll);

    try {
      const bobStates: LobbyInfo[] = [];
      bob.on('room:state', (info: LobbyInfo) => bobStates.push(info));

      const fractionalCreate = await emitAck<AckError>(alice, 'room:create', {
        gameId: 'challenge24',
        name: 'Alice',
        turnSeconds: 30.5,
      });
      expect(fractionalCreate.error.code).toBe('invalid-payload');

      const created = await emitAck<{
        ok: true;
        code: string;
        playerId: string;
        seatToken: string;
      }>(alice, 'room:create', {
        gameId: 'challenge24',
        name: 'Alice',
        config: { rounds: 5 },
        turnSeconds: 60,
      });
      expect(created.ok).toBe(true);

      const joined = await emitAck<{
        ok: true;
        code: string;
        playerId: string;
        seatToken: string;
      }>(bob, 'room:join', { code: created.code, name: 'Bob' });
      expect(joined.ok).toBe(true);

      // Non-host rejected
      const nonHostAck = await emitAck<AckError>(bob, 'room:settings', {
        config: { rounds: 8 },
        turnSeconds: 30,
      });
      expect(nonHostAck.ok).toBe(false);
      expect(nonHostAck.error.code).toBe('not-host');

      // Invalid config rejected
      const invalidConfigAck = await emitAck<AckError>(alice, 'room:settings', {
        config: { rounds: 0 },
        turnSeconds: 30,
      });
      expect(invalidConfigAck.ok).toBe(false);
      expect(invalidConfigAck.error.code).toBe('invalid-config');

      // Invalid payload (turnSeconds not a number) rejected
      const invalidTurnAck = await emitAck<AckError>(alice, 'room:settings', {
        turnSeconds: 'fast',
      });
      expect(invalidTurnAck.ok).toBe(false);
      expect(invalidTurnAck.error.code).toBe('invalid-payload');

      const fractionalSettings = await emitAck<AckError>(alice, 'room:settings', {
        turnSeconds: 30.5,
      });
      expect(fractionalSettings.error.code).toBe('invalid-payload');

      // Success: host updates settings and non-host receives room:state update
      const beforeCount = bobStates.length;
      const okAck = await emitAck<{ ok: true }>(alice, 'room:settings', {
        config: { rounds: 12, maxNumber: 13 },
        turnSeconds: 45,
      });
      expect(okAck).toEqual({ ok: true });

      await waitForCondition(() => bobStates.length > beforeCount);
      const latest = bobStates[bobStates.length - 1]!;
      expect(latest.config).toEqual({ rounds: 12, maxNumber: 13 });
      expect(latest.turnMs).toBe(45_000);

      // Mid-game rejected
      const startAck = await emitAck<{ ok: true }>(alice, 'room:start', {});
      expect(startAck.ok).toBe(true);

      const midGameAck = await emitAck<AckError>(alice, 'room:settings', {
        config: { rounds: 3 },
        turnSeconds: 20,
      });
      expect(midGameAck.ok).toBe(false);
      expect(midGameAck.error.code).toBe('already-started');
    } finally {
      alice.close();
      bob.close();
      await srv.close();
    }
  });
});

describe('spectators', () => {
  const servers: ServerInstance[] = [];
  const sockets: ClientSocket[] = [];

  afterEach(async () => {
    for (const s of sockets.splice(0)) s.close();
    for (const srv of servers.splice(0)) await srv.close();
  });

  const start = async (seatAckTimeoutMs?: number) => {
    const srv = await createServer({
      port: 0,
      ...(seatAckTimeoutMs === undefined
        ? {}
        : {
            seatAckTimeoutMs,
            registry: { challenge24: { ...challenge24, maxPlayers: 2 } },
          }),
    });
    servers.push(srv);
    return async () => {
      const captured: unknown[] = [];
      const socket = await connectClient(serverUrl(srv), captured);
      sockets.push(socket);
      const views: { version: number; view: ThirteenView }[] = [];
      const left: unknown[] = [];
      socket.on('game:view', (v: { version: number; view: ThirteenView }) => views.push(v));
      socket.on('room:left', (v: unknown) => left.push(v));
      return { socket, captured, views, left };
    };
  };

  it('converts both tabs of a stepped-down seat without sending them home', async () => {
    const connect = await start(1000);
    const host = await connect();
    const tab = await connect();
    const guest = await connect();
    const watcher = await connect();
    const room = await emitAck<{ code: string; seatToken: string }>(host.socket, 'room:create', {
      gameId: 'challenge24',
      name: 'Ann',
    });
    await emitAck(tab.socket, 'room:reconnect', { seatToken: room.seatToken });
    await emitAck(guest.socket, 'room:join', { code: room.code, name: 'Bob' });
    await emitAck(host.socket, 'room:start', {});
    await emitAck(watcher.socket, 'room:watch', { code: room.code });
    await emitAck(watcher.socket, 'queue:join', { name: 'Cat' });
    let seated = false;
    watcher.socket.on('room:seated', (_seat: unknown, ack: () => void) => {
      seated = true;
      ack();
    });
    const stepped: unknown[] = [];
    host.socket.on('room:steppedDown', (v: unknown) => stepped.push(v));
    tab.socket.on('room:steppedDown', (v: unknown) => stepped.push(v));
    await emitAck(host.socket, 'room:standDown', { down: true });
    await emitAck(guest.socket, 'room:cancel', {});
    await waitForCondition(() => stepped.length === 2 && seated);
    expect(host.left).toEqual([]);
    expect(tab.left).toEqual([]);
    expect(await emitAck(host.socket, 'room:cancel', {})).toMatchObject({
      ok: false,
      error: { code: 'not-in-room' },
    });
  });

  it.each(['timeout', 'ack', 'reconnect'] as const)(
    'handles a queued seat after %s',
    async (mode) => {
      const connect = await start(100);
      const host = await connect();
      const guest = await connect();
      const first = await connect();
      const next = await connect();
      const room = await emitAck<{ code: string }>(host.socket, 'room:create', {
        gameId: 'challenge24',
        name: 'Ann',
      });
      await emitAck(guest.socket, 'room:join', { code: room.code, name: 'Bo' });
      await emitAck(host.socket, 'room:start', {});
      await emitAck(first.socket, 'room:watch', { code: room.code });
      await emitAck(next.socket, 'room:watch', { code: room.code });
      await emitAck(first.socket, 'queue:join', { name: 'Cy' });
      await emitAck(next.socket, 'queue:join', { name: 'Di' });
      let token = '';
      let nextSeated = false;
      first.socket.on('room:seated', (seat: { seatToken: string }, ack: () => void) => {
        token = seat.seatToken;
        if (mode === 'ack') ack();
      });
      next.socket.on('room:seated', (_seat: unknown, ack: () => void) => {
        nextSeated = true;
        ack();
      });
      await emitAck(guest.socket, 'room:leave', {});
      await emitAck(host.socket, 'room:cancel', {});
      await waitForCondition(() => token !== '');
      if (mode === 'reconnect') await emitAck(first.socket, 'room:reconnect', { seatToken: token });
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(nextSeated).toBe(mode === 'timeout');
      expect(
        ((await emitAck(first.socket, 'room:reconnect', { seatToken: token })) as { ok: boolean })
          .ok,
      ).toBe(mode !== 'timeout');
    },
  );

  it('shows queue changes and sends admission credentials only to the admitted socket', async () => {
    const connect = await start();
    const host = await connect();
    const guest = await connect();
    const watcher = await connect();
    const other = await connect();
    const created = await emitAck<{ code: string }>(host.socket, 'room:create', {
      gameId: 'challenge24',
      name: 'Ann',
    });
    await emitAck(guest.socket, 'room:join', { code: created.code, name: 'Bo' });
    await emitAck(host.socket, 'room:start', {});
    await emitAck(watcher.socket, 'room:watch', { code: created.code });
    await emitAck(other.socket, 'room:watch', { code: created.code });
    const states: LobbyInfo[] = [];
    host.socket.on('room:state', (state: LobbyInfo) => states.push(state));
    await emitAck(watcher.socket, 'queue:join', { name: 'Cy' });
    await waitForCondition(() =>
      states.some((state) => state.queue?.some((p) => p.name === 'Cy') === true),
    );
    const viewsBeforeLeave = host.views.length;
    await emitAck(watcher.socket, 'queue:leave', {});
    await waitForCondition(() => states.length > 1 && !states.at(-1)?.queue);
    expect(host.views).toHaveLength(viewsBeforeLeave);
    const statesAfterLeave = states.length;
    await emitAck(watcher.socket, 'queue:leave', {});
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(states).toHaveLength(statesAfterLeave);
    await emitAck(watcher.socket, 'queue:join', { name: 'Cy' });
    await emitAck(other.socket, 'queue:join', { name: 'Di' });
    await waitForCondition(() => states.at(-1)?.queue?.length === 2);
    other.socket.disconnect();
    await waitForCondition(() => states.at(-1)?.queue?.length === 1);
    const seated: { seatToken: string }[] = [];
    watcher.socket.on('room:seated', (seat: { seatToken: string }, ack: () => void) => {
      seated.push(seat);
      ack();
    });
    await emitAck(guest.socket, 'room:leave', {});
    await emitAck(host.socket, 'room:cancel', {});
    await waitForCondition(() => seated.length === 1);
    expect(JSON.stringify(host.captured)).not.toContain(seated[0]!.seatToken);
    expect(JSON.stringify(other.captured)).not.toContain(seated[0]!.seatToken);
    expect(JSON.stringify(states)).not.toContain('seatToken');
    expect(await emitAck(watcher.socket, 'room:start', {})).toMatchObject({
      error: { code: 'not-host' },
    });
  });

  it('broadcasts a private, distinct roster through reconnects and room changes', async () => {
    const connect = await start();
    const host = await connect();
    const room = await emitAck<{ code: string }>(host.socket, 'room:create', {
      gameId: 'challenge24',
      name: 'Ann',
    });
    const otherHost = await connect();
    const other = await emitAck<{ code: string }>(otherHost.socket, 'room:create', {
      gameId: 'challenge24',
      name: 'Bo',
    });
    const states: LobbyInfo[] = [];
    host.socket.on('room:state', (state: LobbyInfo) => states.push(state));
    const first = await connect();
    const second = await connect();
    const clientId = 'spectator-client-identity-12345';
    await emitAck(first.socket, 'room:watch', { code: room.code, clientId });
    await waitForCondition(() => states.at(-1)?.spectators?.[0] === 'Spectator 1');
    const views = host.views.length;
    await emitAck(second.socket, 'room:watch', { code: room.code, clientId });
    await waitForCondition(() => states.length >= 2);
    expect(states.at(-1)?.spectators).toEqual(['Spectator 1']);
    expect(host.views).toHaveLength(views);
    expect(JSON.stringify(states)).not.toContain(clientId);
    expect(JSON.stringify(states)).not.toContain(first.socket.id);
    await emitAck(first.socket, 'room:leave', {});
    await waitForCondition(() => states.length >= 3);
    expect(states.at(-1)?.spectators).toEqual(['Spectator 1']);
    second.socket.close();
    await waitForCondition(() => states.at(-1)?.spectators === undefined);
    const back = await connect();
    await emitAck(back.socket, 'room:watch', { code: room.code, clientId });
    await waitForCondition(() => states.at(-1)?.spectators?.[0] === 'Spectator 1');
    const named = await connect();
    await emitAck(named.socket, 'room:watch', { code: room.code, name: '  Casey  ' });
    await waitForCondition(() => states.at(-1)?.spectators?.includes('Casey') === true);
    await emitAck(back.socket, 'room:watch', { code: other.code, clientId });
    await waitForCondition(() => states.at(-1)?.spectators?.length === 1);
    expect(states.at(-1)?.spectators).toEqual(['Casey']);
  });

  it('treats invalid names as anonymous and removes a viewer who takes a seat', async () => {
    const connect = await start();
    const host = await connect();
    const room = await emitAck<{ code: string }>(host.socket, 'room:create', {
      gameId: 'challenge24',
      name: 'Ann',
    });
    const states: LobbyInfo[] = [];
    host.socket.on('room:state', (state: LobbyInfo) => states.push(state));
    const watcher = await connect();
    await emitAck(watcher.socket, 'room:watch', { code: room.code, name: 'x'.repeat(25) });
    await waitForCondition(() => states.at(-1)?.spectators?.[0] === 'Spectator 1');
    await emitAck(watcher.socket, 'room:join', { code: room.code, name: 'Bo' });
    await waitForCondition(() => states.at(-1)?.players.length === 2);
    expect(states.at(-1)?.spectators).toBeUndefined();
  });

  it('keeps the live roster when a closed room code is reused before the sweep', async () => {
    const connect = await start();
    Object.defineProperty(servers.at(-1)!.manager, 'randomBytes', {
      value: (n: number) => new Uint8Array(n),
    });
    const oldHost = await connect();
    const oldRoom = await emitAck<{ code: string; playerId: string }>(
      oldHost.socket,
      'room:create',
      {
        gameId: 'challenge24',
        name: 'Ann',
      },
    );
    const oldWatcher = await connect();
    await emitAck(oldWatcher.socket, 'room:watch', { code: oldRoom.code });
    servers.at(-1)!.manager.leave(oldRoom.code, oldRoom.playerId);
    const room = servers.at(-1)!.manager.createRoom('challenge24', 'Bo');
    const host = await connect();
    expect(room.code).toBe(oldRoom.code);
    const watcher = await connect();
    await emitAck(watcher.socket, 'room:watch', { code: room.code, name: 'Casey' });
    const states: LobbyInfo[] = [];
    host.socket.on('room:state', (state: LobbyInfo) => states.push(state));
    await emitAck(host.socket, 'room:join', { code: room.code, name: 'Di' });
    await waitForCondition(() => states.some((state) => state.players.length === 2));
    expect(states.at(-1)?.spectators).toEqual(['Casey']);
  });

  it('sees only public state and cannot act', async () => {
    const connect = await start();
    const host = await connect();
    const created = await emitAck<{ code: string }>(host.socket, 'room:create', {
      gameId: 'thirteen',
      name: 'Ann',
    });
    const players = [host];
    for (const name of ['Bo', 'Cy', 'Di']) {
      const player = await connect();
      await emitAck(player.socket, 'room:join', { code: created.code, name });
      players.push(player);
    }
    // Some deals win instantly; redeal until there is a turn to watch.
    for (let attempt = 0; attempt < 5; attempt++) {
      for (const p of players) p.views.length = 0;
      await emitAck(host.socket, 'room:start', {});
      await waitForCondition(() => players.every((p) => p.views.length > 0));
      if (!host.views[0]!.view.over) break;
      await emitAck(host.socket, 'room:playAgain', {});
    }

    const watcher = await connect();
    const hostViewsBeforeWatch = host.views.length;
    expect(await emitAck(watcher.socket, 'room:watch', { code: created.code })).toEqual({
      ok: true,
      code: created.code,
    });
    await waitForCondition(() => watcher.views.length > 0);
    expect(host.views).toHaveLength(hostViewsBeforeWatch);

    // Lead one card so there is a move for the watcher to receive.
    const turn = host.views[0]!.view.currentTurn!;
    const actor = players[Number(turn.slice(1)) - 1]!;
    const hands = players.map((p) => p.views[0]!.view.hand);
    const card = hands[Number(turn.slice(1)) - 1]!.includes(THREE_OF_SPADES)
      ? THREE_OF_SPADES
      : hands[Number(turn.slice(1)) - 1]![0]!;
    const played = await emitAck<{ ok: boolean }>(actor.socket, 'game:action', {
      action: { type: 'play', cards: [card] },
      expectedVersion: host.views[0]!.version,
    });
    expect(played.ok).toBe(true);
    await waitForCondition(() => watcher.views.length > 1);
    expect(watcher.views[1]!.view.lastPlay?.cards).toEqual([card]);

    const hidden = hands.flat().filter((id) => id !== card);
    const seen = JSON.stringify(watcher.captured);
    expect(hidden.filter((id) => seen.includes(`"${id}"`))).toEqual([]);
    expect(seen).not.toContain('seatToken');
    for (const v of watcher.views) expect(v.view.hand).toEqual([]);

    const version = watcher.views[1]!.version;
    for (const [event, payload] of [
      ['game:action', { action: { type: 'pass' }, expectedVersion: version }],
      ['room:start', {}],
      ['room:cancel', {}],
      ['room:playAgain', {}],
      ['room:kick', { playerId: 'p2' }],
      ['room:addBot', {}],
    ] as const) {
      expect(await emitAck(watcher.socket, event, payload), event).toMatchObject({
        ok: false,
        error: { code: 'not-in-room' },
      });
    }
    expect(watcher.views.at(-1)!.version).toBe(version);

    expect(await emitAck(watcher.socket, 'room:leave', {})).toEqual({ ok: true });
    const count = watcher.views.length;
    await emitAck(host.socket, 'room:cancel', {});
    await emitAck(host.socket, 'room:start', {});
    await waitForCondition(() => host.views.length > 2);
    expect(watcher.views).toHaveLength(count);
  });

  it('relays only slot numbers of a hand, to the others and to late arrivals', async () => {
    const connect = await start();
    const host = await connect();
    const created = await emitAck<{ code: string }>(host.socket, 'room:create', {
      gameId: 'thirteen',
      name: 'Ann',
    });
    const players = [host];
    let seatToken = '';
    for (const name of ['Bo', 'Cy', 'Di']) {
      const player = await connect();
      const joined = await emitAck<{ seatToken: string }>(player.socket, 'room:join', {
        code: created.code,
        name,
      });
      if (name === 'Bo') seatToken = joined.seatToken;
      players.push(player);
    }
    const [, bo] = players as [typeof host, typeof host];
    const heard = (client: typeof host) => {
      const motions: unknown[] = [];
      client.socket.on('hand:motion', (m: unknown) => motions.push(m));
      return motions;
    };
    const atHost = heard(host);
    const atBo = heard(bo);
    // Some deals win instantly; redeal until there is a running game.
    for (let attempt = 0; attempt < 5; attempt++) {
      for (const p of players) {
        p.views.length = 0;
        // A redeal's earlier cards would read as leaks below.
        p.captured.length = 0;
      }
      await emitAck(host.socket, 'room:start', {});
      await waitForCondition(() => players.every((p) => p.views.length > 0));
      if (!host.views[0]!.view.over) break;
      await emitAck(host.socket, 'room:playAgain', {});
    }
    const watcher = await connect();
    const atWatcher = heard(watcher);
    await emitAck(watcher.socket, 'room:watch', { code: created.code });

    const card = host.views[0]!.view.hand[0]!;
    // Handled in order, so the ack of a later event means these were already dropped.
    const flush = (client: typeof host) => emitAck(client.socket, 'room:start', {});
    for (const bad of [
      { count: 13, raised: [], cards: [card] },
      { count: 13, raised: [card] },
      { count: 12, raised: [] },
      { count: 13, raised: [13] },
      { count: 13, raised: [], move: { type: 'move', from: [0], to: 1, card } },
      { count: 13, raised: [], staged: [0] },
      card,
    ]) {
      host.socket.emit('hand:motion', bad);
    }
    watcher.socket.emit('hand:motion', { count: 13, raised: [0] });
    await flush(host);
    await flush(watcher);
    await flush(bo);
    expect([atHost, atBo, atWatcher]).toEqual([[], [], []]);

    const move = { type: 'move', from: [0, 1], to: 5 };
    host.socket.emit('hand:motion', { count: 13, raised: [5, 6], move });
    await waitForCondition(() => atBo.length > 0 && atWatcher.length > 0);
    const relayed = { playerId: 'p1', count: 13, raised: [5, 6], move };
    expect(atBo).toEqual([relayed]);
    expect(atWatcher).toEqual([relayed]);
    await flush(host);
    expect(atHost).toEqual([]);
    for (const p of [bo, watcher]) {
      const seen = JSON.stringify(p.captured);
      expect(host.views[0]!.view.hand.filter((id) => seen.includes(`"${id}"`))).toEqual([]);
    }

    // A late onlooker and a returning player get the raised slots, not the old movement.
    const state = { playerId: 'p1', count: 13, raised: [5, 6] };
    const late = await connect();
    const atLate = heard(late);
    await emitAck(late.socket, 'room:watch', { code: created.code });
    await waitForCondition(() => atLate.length > 0);
    expect(atLate).toEqual([state]);
    const back = await connect();
    const atBack = heard(back);
    await emitAck(back.socket, 'room:reconnect', { seatToken });
    await waitForCondition(() => atBack.length > 0);
    expect(atBack).toEqual([state]);

    // A new game forgets them.
    await emitAck(host.socket, 'room:cancel', {});
    await emitAck(host.socket, 'room:start', {});
    const next = await connect();
    const atNext = heard(next);
    await emitAck(next.socket, 'room:watch', { code: created.code });
    await flush(next);
    expect(atNext).toEqual([]);
  });

  it('gives up the seat on watching, and is sent home when the room closes', async () => {
    const connect = await start();
    const host = await connect();
    const created = await emitAck<{ code: string }>(host.socket, 'room:create', {
      gameId: 'challenge24',
      name: 'Ann',
    });
    const watcher = await connect();
    await emitAck(watcher.socket, 'room:create', { gameId: 'challenge24', name: 'Zed' });
    await emitAck(watcher.socket, 'room:watch', { code: created.code });
    expect(await emitAck(watcher.socket, 'room:start', {})).toMatchObject({
      error: { code: 'not-in-room' },
    });

    await emitAck(host.socket, 'room:leave', {});
    await waitForCondition(() => watcher.left.length > 0);
    expect(watcher.left).toEqual([{ code: created.code, reason: 'closed' }]);
  });

  it('refuses a private room without its password', async () => {
    const connect = await start();
    const host = await connect();
    const created = await emitAck<{ code: string }>(host.socket, 'room:create', {
      gameId: 'challenge24',
      name: 'Ann',
      private: true,
    });
    const watcher = await connect();
    expect(await emitAck(watcher.socket, 'room:watch', { code: created.code })).toMatchObject({
      ok: false,
      error: { code: 'wrong-password' },
    });
    expect(watcher.captured).toEqual([]);
  });
});

describe('game:nudge', () => {
  const servers: ServerInstance[] = [];
  const sockets: ClientSocket[] = [];

  afterEach(async () => {
    for (const s of sockets.splice(0)) {
      if (s.connected) s.disconnect();
      s.close();
    }
    for (const srv of servers.splice(0)) {
      await srv.close();
    }
  });

  function makeTurnPlugin() {
    return {
      id: 'turns',
      minPlayers: 2,
      maxPlayers: 4,
      init: (_seed: string, _config: unknown, players: string[]) => ({
        players: [...players],
        turnIndex: 0,
        over: false,
      }),
      validate: (
        state: { players: string[]; turnIndex: number; over: boolean },
        action: { type: string },
        actor: string,
      ) => {
        if (state.over) return { ok: false as const, reason: 'over' };
        if (action.type !== 'pass') return { ok: false as const, reason: 'invalid' };
        if (state.players[state.turnIndex] !== actor) {
          return { ok: false as const, reason: 'not your turn' };
        }
        return { ok: true as const };
      },
      apply: (state: { players: string[]; turnIndex: number; over: boolean }) => ({
        ...state,
        turnIndex: (state.turnIndex + 1) % state.players.length,
      }),
      legalActions: (
        state: { players: string[]; turnIndex: number; over: boolean },
        actor: string,
      ) => (!state.over && state.players[state.turnIndex] === actor ? [{ type: 'pass' }] : []),
      isTerminal: (state: { over: boolean }) => state.over,
      viewFor: (state: unknown) => state,
      settle: (state: { players: string[] }) =>
        Object.fromEntries(state.players.map((p) => [p, 0])),
      secretsOf: () => [],
    };
  }

  async function setup(initialNow = 10_000) {
    let clock = initialNow;
    const srv = await createServer({
      registry: { turns: makeTurnPlugin() },
      now: () => clock,
    });
    servers.push(srv);
    const url = serverUrl(srv);
    const connect = async () => {
      const nudges: { playerId: string; version: number; gameNumber: number }[] = [];
      const captured: unknown[] = [];
      const socket = await connectClient(url, captured);
      socket.on('nudge', (msg: { playerId: string; version: number; gameNumber: number }) =>
        nudges.push(msg),
      );
      sockets.push(socket);
      return { socket, nudges, captured };
    };
    const p1 = await connect();
    const p2 = await connect();
    const p3 = await connect();
    const p4 = await connect();
    const watcher = await connect();

    const created = await emitAck<{ ok: true; code: string; playerId: string; seatToken: string }>(
      p1.socket,
      'room:create',
      { gameId: 'turns', name: 'Alice' },
    );
    const j2 = await emitAck<{ ok: true; playerId: string; seatToken: string }>(
      p2.socket,
      'room:join',
      { code: created.code, name: 'Bob' },
    );
    const j3 = await emitAck<{ ok: true; playerId: string; seatToken: string }>(
      p3.socket,
      'room:join',
      { code: created.code, name: 'Cara' },
    );
    const j4 = await emitAck<{ ok: true; playerId: string; seatToken: string }>(
      p4.socket,
      'room:join',
      { code: created.code, name: 'Dan' },
    );
    await emitAck(watcher.socket, 'room:watch', { code: created.code });
    await emitAck(p1.socket, 'room:start', {});

    return {
      connect,
      code: created.code,
      p1: { ...p1, ...created },
      p2: { ...p2, ...j2 },
      p3: { ...p3, ...j3 },
      p4: { ...p4, ...j4 },
      watcher,
      advance: (ms: number) => {
        clock += ms;
      },
    };
  }

  it('rejects spectators, emits only to the recipient, and preserves limits across reconnects', async () => {
    const { connect, code, p1, p2, p3, p4, watcher, advance } = await setup();

    // Spectator is rejected.
    expect(
      await emitAck(watcher.socket, 'game:nudge', { expectedVersion: 0, expectedGame: 1 }),
    ).toMatchObject({
      ok: false,
      error: { code: 'not-in-room' },
    });

    // Invalid payload rejected.
    expect(
      await emitAck(p2.socket, 'game:nudge', { expectedVersion: '0', expectedGame: 1 }),
    ).toMatchObject({
      ok: false,
      error: { code: 'invalid-payload' },
    });
    expect(
      await emitAck(p2.socket, 'game:nudge', { expectedVersion: 0, expectedGame: '1' }),
    ).toMatchObject({
      ok: false,
      error: { code: 'invalid-payload' },
    });
    expect(await emitAck(p2.socket, 'game:nudge', { expectedVersion: 0 })).toMatchObject({
      ok: false,
      error: { code: 'invalid-payload' },
    });

    // p2 nudges p1: only p1 receives the event, including gameNumber.
    expect(
      await emitAck(p2.socket, 'game:nudge', { expectedVersion: 0, expectedGame: 1 }),
    ).toMatchObject({
      ok: true,
    });
    await waitForCondition(() => p1.nudges.length === 1);
    expect(p1.nudges).toEqual([{ playerId: p2.playerId, version: 0, gameNumber: 1 }]);
    expect(p2.nudges).toEqual([]);
    expect(p3.nudges).toEqual([]);
    expect(p4.nudges).toEqual([]);
    expect(watcher.nudges).toEqual([]);

    // Sender reconnecting on a new socket is still rate-limited.
    p2.socket.disconnect();
    const p2Reconnected = await connect();
    await emitAck(p2Reconnected.socket, 'room:reconnect', { seatToken: p2.seatToken });
    advance(15_000);
    expect(
      await emitAck(p2Reconnected.socket, 'game:nudge', { expectedVersion: 0, expectedGame: 1 }),
    ).toMatchObject({
      ok: false,
      error: { code: 'rate-limited' },
    });

    // Recipient reconnecting on a new socket is still protected by recipient cooldown.
    p1.socket.disconnect();
    const p1Reconnected = await connect();
    await emitAck(p1Reconnected.socket, 'room:reconnect', { seatToken: p1.seatToken });
    expect(
      await emitAck(p3.socket, 'game:nudge', { expectedVersion: 0, expectedGame: 1 }),
    ).toMatchObject({
      ok: true,
    });
    await waitForCondition(() => p1Reconnected.nudges.length === 1);
    expect(p1Reconnected.nudges).toEqual([{ playerId: p3.playerId, version: 0, gameNumber: 1 }]);

    // Reconnect p1 immediately after being nudged: recipient cooldown still holds.
    p1Reconnected.socket.disconnect();
    const p1Reconnected2 = await connect();
    await emitAck(p1Reconnected2.socket, 'room:reconnect', { seatToken: p1.seatToken });
    expect(
      await emitAck(p4.socket, 'game:nudge', { expectedVersion: 0, expectedGame: 1 }),
    ).toMatchObject({
      ok: false,
      error: { code: 'rate-limited' },
    });

    // After recipient cooldown, 3rd nudge succeeds.
    advance(10_000);
    expect(
      await emitAck(p4.socket, 'game:nudge', { expectedVersion: 0, expectedGame: 1 }),
    ).toMatchObject({
      ok: true,
    });
    await waitForCondition(() => p1Reconnected2.nudges.length === 1);

    // Per-turn cap still holds after reconnects and cooldown expiry.
    advance(30_000);
    expect(
      await emitAck(p2Reconnected.socket, 'game:nudge', { expectedVersion: 0, expectedGame: 1 }),
    ).toMatchObject({
      ok: false,
      error: { code: 'rate-limited' },
    });

    // Cancel and restart: old expectedGame is rejected with stale and consumes nothing.
    expect(await emitAck(p1Reconnected2.socket, 'room:cancel', {})).toMatchObject({ ok: true });
    expect(await emitAck(p1Reconnected2.socket, 'room:start', {})).toMatchObject({ ok: true });
    expect(
      await emitAck(p2Reconnected.socket, 'game:nudge', { expectedVersion: 0, expectedGame: 1 }),
    ).toMatchObject({
      ok: false,
      error: { code: 'stale' },
    });
    expect(
      await emitAck(p2Reconnected.socket, 'game:nudge', { expectedVersion: 0, expectedGame: 2 }),
    ).toMatchObject({
      ok: true,
    });
    await waitForCondition(() => p1Reconnected2.nudges.length === 2);
    expect(p1Reconnected2.nudges[1]).toEqual({
      playerId: p2.playerId,
      version: 0,
      gameNumber: 2,
    });
    expect(code).toHaveLength(4);
  });
});
