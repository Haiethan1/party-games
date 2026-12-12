import type { AddressInfo } from 'node:net';
import { solve, type Challenge24View } from '@party-games/challenge24';
import { InMemoryLedgerRepo, type LedgerRepo } from '@party-games/platform';
import { io as createClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import type { Logger } from './log.js';
import { createServer, type AckError, type ServerInstance } from './server.js';

interface ViewEvent {
  version: number;
  view: Challenge24View;
}

function serverUrl(server: ServerInstance): string {
  const addr = server.httpServer.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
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

describe('Server ledger settlement and GET /api/leaderboard', () => {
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

  async function connect(url: string): Promise<ClientSocket> {
    const socket = createClient(url, { transports: ['websocket'], reconnection: false });
    sockets.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', (err) => reject(err));
    });
    return socket;
  }

  it('records one zero-sum settlement when Challenge 24 finishes, prevents double-recording, and serves /api/leaderboard', async () => {
    const ledger = new InMemoryLedgerRepo();
    let recordCalls = 0;
    const spyLedger: LedgerRepo = {
      async recordSettlement(input) {
        recordCalls += 1;
        return await ledger.recordSettlement(input);
      },
      balances: (groupId) => ledger.balances(groupId),
      history: (groupId, accountId, limit) => ledger.history(groupId, accountId, limit),
    };

    const srv = await createServer({ port: 0, ledger: spyLedger });
    servers.push(srv);
    const url = serverUrl(srv);

    const alice = await connect(url);
    const bob = await connect(url);
    const aliceViews: ViewEvent[] = [];
    alice.on('game:view', (v: ViewEvent) => aliceViews.push(v));

    const created = await emitAck<{ ok: true; code: string }>(alice, 'room:create', {
      gameId: 'challenge24',
      name: '  Alice  ',
      config: { rounds: 1 },
    });
    expect(created.ok).toBe(true);

    const joined = await emitAck<{ ok: true }>(bob, 'room:join', {
      code: created.code,
      name: 'Bob',
    });
    expect(joined.ok).toBe(true);

    expect((await emitAck<{ ok: true }>(alice, 'room:start', {})).ok).toBe(true);
    await waitForCondition(() => aliceViews.length >= 1);

    const view0 = aliceViews[aliceViews.length - 1]!;
    const expr = solve(view0.view.hand);
    expect(expr).not.toBeNull();

    const finishAck = await emitAck<{ ok: true; version: number }>(alice, 'game:action', {
      action: { type: 'answer', expression: expr },
      expectedVersion: view0.version,
    });
    expect(finishAck).toEqual({ ok: true, version: 1 });
    await waitForCondition(() => aliceViews.some((v) => v.view.over));

    expect(recordCalls).toBe(1);
    const balances = await ledger.balances('default');
    expect(balances).toEqual([
      { accountId: 'guest:alice', points: 1 },
      { accountId: 'guest:bob', points: -1 },
    ]);
    const total = balances.reduce((sum, row) => sum + row.points, 0);
    expect(total).toBe(0);

    const aliceHistory = await ledger.history('default', 'guest:alice', 10);
    expect(aliceHistory).toHaveLength(1);
    expect(aliceHistory[0]?.settlementId).toMatch(new RegExp(`^${created.code}:.+$`));

    // Attempt to submit again after game over cannot double-record
    const secondFinish = await emitAck<AckError>(bob, 'game:action', {
      action: { type: 'answer', expression: expr },
      expectedVersion: 1,
    });
    expect(secondFinish.ok).toBe(false);
    expect(secondFinish.error.code).toBe('over');
    expect(recordCalls).toBe(1);
    expect(await ledger.history('default', 'guest:alice', 10)).toHaveLength(1);

    // GET /api/leaderboard returns guest: stripped and defaults group to 'default'
    const resDefault = await fetch(`${url}/api/leaderboard`);
    expect(resDefault.status).toBe(200);
    expect(await resDefault.json()).toEqual([
      { name: 'alice', points: 1 },
      { name: 'bob', points: -1 },
    ]);

    const resExplicit = await fetch(`${url}/api/leaderboard?group=default`);
    expect(resExplicit.status).toBe(200);
    expect(await resExplicit.json()).toEqual([
      { name: 'alice', points: 1 },
      { name: 'bob', points: -1 },
    ]);

    const resOther = await fetch(`${url}/api/leaderboard?group=other`);
    expect(resOther.status).toBe(200);
    expect(await resOther.json()).toEqual([]);
  });

  it('logs settlementId and error message without breaking game over when the ledger throws', async () => {
    const errorLogs: { msg: string; fields?: Record<string, unknown> | undefined }[] = [];
    const logger: Logger = {
      debug() {},
      info() {},
      warn() {},
      error(msg, fields) {
        errorLogs.push({ msg, fields });
      },
    };

    const failingLedger: LedgerRepo = {
      async recordSettlement() {
        throw new Error('pg connection refused');
      },
      async balances() {
        return [];
      },
      async history() {
        return [];
      },
    };

    const srv = await createServer({ port: 0, ledger: failingLedger, logger });
    servers.push(srv);
    const url = serverUrl(srv);

    const alice = await connect(url);
    const bob = await connect(url);
    const aliceViews: ViewEvent[] = [];
    const bobViews: ViewEvent[] = [];
    alice.on('game:view', (v: ViewEvent) => aliceViews.push(v));
    bob.on('game:view', (v: ViewEvent) => bobViews.push(v));

    const created = await emitAck<{ ok: true; code: string }>(alice, 'room:create', {
      gameId: 'challenge24',
      name: 'Alice',
      config: { rounds: 1 },
    });
    await emitAck(bob, 'room:join', { code: created.code, name: 'Bob' });
    await emitAck(alice, 'room:start', {});
    await waitForCondition(() => aliceViews.length >= 1);

    const view0 = aliceViews[aliceViews.length - 1]!;
    const expr = solve(view0.view.hand);
    expect(expr).not.toBeNull();

    const finishAck = await emitAck<{ ok: true; version: number }>(alice, 'game:action', {
      action: { type: 'answer', expression: expr },
      expectedVersion: view0.version,
    });
    expect(finishAck).toEqual({ ok: true, version: 1 });

    await waitForCondition(
      () => aliceViews.some((v) => v.view.over) && bobViews.some((v) => v.view.over),
    );

    expect(errorLogs).toHaveLength(1);
    expect(errorLogs[0]?.msg).toBe('ledger.settlement_failed');
    expect(Object.keys(errorLogs[0]?.fields ?? {}).sort()).toEqual([
      'deltas',
      'error',
      'settlementId',
    ]);
    expect(errorLogs[0]?.fields?.['error']).toBe('pg connection refused');
    expect(String(errorLogs[0]?.fields?.['settlementId'])).toMatch(
      new RegExp(`^${created.code}:.+$`),
    );

    // Server remains healthy for subsequent operations
    const health = await fetch(`${url}/healthz`);
    expect(health.status).toBe(200);
  });
});
