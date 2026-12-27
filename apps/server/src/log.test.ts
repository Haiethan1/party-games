import type { AddressInfo } from 'node:net';
import { solve, type Challenge24View } from '@party-games/challenge24';
import { io as createClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger, redactLogData } from './log.js';
import { createServer, type AckError, type ServerInstance } from './server.js';

describe('redactLogData and JSON logger', () => {
  it('strips sensitive keys recursively across nested objects and arrays', () => {
    const input = {
      code: 'ABCD',
      gameId: 'challenge24',
      seed: 'deadbeef',
      seatToken: 'secret-seat-token',
      token: 'bearer-123',
      hand: [1, 2, 3, 4],
      hands: { p1: ['AS'] },
      state: { round: 1 },
      view: { cards: ['KH'] },
      action: { type: 'answer', expression: '6*4' },
      payload: { raw: true },
      nested: {
        playerId: 'p1',
        roomSeed: 'nested-seed',
        authToken: 'nested-token',
        actionPayload: { expr: '1+2' },
        deep: {
          hand: ['2C'],
          state: { secret: 'hidden' },
          safeField: 'kept',
        },
      },
      players: [
        { id: 'p1', seatToken: 'p1-token', connected: true },
        { id: 'p2', token: 'p2-token', view: { hidden: true }, connected: false },
      ],
    };

    const redacted = redactLogData(input) as Record<string, unknown>;

    expect(redacted).toEqual({
      code: 'ABCD',
      gameId: 'challenge24',
      nested: {
        playerId: 'p1',
        deep: {
          safeField: 'kept',
        },
      },
      players: [
        { id: 'p1', connected: true },
        { id: 'p2', connected: false },
      ],
    });

    const serialized = JSON.stringify(redacted);
    for (const secret of [
      'deadbeef',
      'secret-seat-token',
      'bearer-123',
      'nested-seed',
      'nested-token',
      'p1-token',
      'p2-token',
      '6*4',
      '1+2',
      'hidden',
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('handles circular references safely', () => {
    const circular: Record<string, unknown> = { ok: true, token: 'secret' };
    circular['self'] = circular;

    const redacted = redactLogData(circular) as Record<string, unknown>;
    expect(redacted['ok']).toBe(true);
    expect(redacted['token']).toBeUndefined();
    expect(redacted['self']).toBe('[Circular]');
  });

  it('writes single-line JSON entries with redacted fields and respects log level', () => {
    const lines: string[] = [];
    const fixedDate = new Date('2026-01-01T00:00:00.000Z');
    const logger = createLogger({
      level: 'info',
      write: (line) => lines.push(line),
      now: () => fixedDate,
    });

    logger.debug('ignored', { code: 'ABCD' });
    logger.info('room.joined', { code: 'ABCD', playerId: 'p2', seatToken: 'top-secret' });

    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]!) as Record<string, unknown>;
    expect(parsed).toEqual({
      ts: '2026-01-01T00:00:00.000Z',
      level: 'info',
      msg: 'room.joined',
      code: 'ABCD',
      playerId: 'p2',
    });
    expect(lines[0]).not.toContain('top-secret');
  });
});

describe('Server logging privacy', () => {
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

  it('never logs seat tokens, seeds, or action payloads during a join/action/reconnect flow', async () => {
    const logLines: string[] = [];
    const logger = createLogger({ write: (line) => logLines.push(line) });
    const srv = await createServer({ port: 0, logger });
    servers.push(srv);
    const addr = srv.httpServer.address() as AddressInfo;
    const url = `http://127.0.0.1:${addr.port}`;

    const connect = async (): Promise<ClientSocket> => {
      const sock = createClient(url, { transports: ['websocket'], reconnection: false });
      sockets.push(sock);
      await new Promise<void>((resolve, reject) => {
        sock.once('connect', () => resolve());
        sock.once('connect_error', (err) => reject(err));
      });
      return sock;
    };

    const emitAck = <T>(sock: ClientSocket, event: string, payload: unknown): Promise<T> =>
      new Promise<T>((resolve) => {
        sock.emit(event, payload, (res: T) => resolve(res));
      });

    const alice = await connect();
    const bob = await connect();

    const aliceViews: { version: number; view: Challenge24View }[] = [];
    alice.on('game:view', (v: { version: number; view: Challenge24View }) => aliceViews.push(v));

    const created = await emitAck<{ ok: true; code: string; playerId: string; seatToken: string }>(
      alice,
      'room:create',
      { gameId: 'challenge24', name: 'Alice', config: { rounds: 1 } },
    );
    const joined = await emitAck<{ ok: true; code: string; playerId: string; seatToken: string }>(
      bob,
      'room:join',
      { code: created.code, name: 'Bob' },
    );
    await emitAck(alice, 'room:start', {});

    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        if (aliceViews.length >= 1) {
          clearInterval(check);
          resolve();
        }
      }, 10);
    });

    const internalRooms = (
      srv.manager as unknown as { rooms: Map<string, { seed: string | null }> }
    ).rooms;
    const seed = internalRooms.get(created.code)?.seed;
    expect(seed).toBeTruthy();

    const view0 = aliceViews[aliceViews.length - 1]!;
    const expr = solve(view0.view.hand);
    expect(expr).not.toBeNull();

    await emitAck(alice, 'game:action', {
      action: { type: 'answer', expression: expr },
      expectedVersion: view0.version,
    });
    await emitAck<AckError>(bob, 'game:action', {
      action: { type: 'answer', expression: '1+1+1+1' },
      expectedVersion: 0,
    });

    bob.disconnect();
    const bobReconnected = await connect();
    await emitAck(bobReconnected, 'room:reconnect', { seatToken: joined.seatToken });

    expect(logLines.length).toBeGreaterThanOrEqual(5);
    const joinedLogs = logLines.join('\n');
    expect(joinedLogs).not.toContain(created.seatToken);
    expect(joinedLogs).not.toContain(joined.seatToken);
    expect(joinedLogs).not.toContain(seed!);
    expect(joinedLogs).not.toContain(expr!);

    const messages = logLines.map((l) => (JSON.parse(l) as { msg: string }).msg);
    expect(messages).toContain('room.created');
    expect(messages).toContain('room.joined');
    expect(messages).toContain('game.action');
    expect(messages).toContain('game.action.rejected');
    expect(messages).toContain('room.reconnected');
  });
});
