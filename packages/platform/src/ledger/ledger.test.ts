import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';
import { InMemoryLedgerRepo } from './memoryLedger.js';
import { migrate } from './migrations.js';
import { createPgliteExecutor } from './pgliteExecutor.js';
import { SqlLedgerRepo } from './sqlLedger.js';
import type { LedgerRepo, SqlExecutor } from './types.js';

interface RepoFixture {
  repo: LedgerRepo;
  cleanup: () => Promise<void>;
}

function runLedgerContractTests(name: string, createFixture: () => Promise<RepoFixture>): void {
  describe(`LedgerRepo contract (${name})`, () => {
    const cleanups: (() => Promise<void>)[] = [];

    afterEach(async () => {
      while (cleanups.length > 0) {
        const fn = cleanups.pop();
        if (fn) {
          await fn();
        }
      }
    });

    async function setup(): Promise<LedgerRepo> {
      const fixture = await createFixture();
      cleanups.push(fixture.cleanup);
      return fixture.repo;
    }

    it('records a zero-sum settlement and computes balances and history', async () => {
      const repo = await setup();
      const t1 = new Date('2026-01-01T10:00:00.000Z');
      const res = await repo.recordSettlement({
        settlementId: 'ABCD:room-1',
        groupId: 'default',
        gameId: 'challenge24',
        roomCode: 'ABCD',
        deltas: { 'guest:alice': 2, 'guest:bob': -2 },
        at: t1,
      });
      expect(res).toEqual({ recorded: true });

      expect(await repo.balances('default')).toEqual([
        { accountId: 'guest:alice', points: 2 },
        { accountId: 'guest:bob', points: -2 },
      ]);

      const aliceHistory = await repo.history('default', 'guest:alice', 10);
      expect(aliceHistory).toHaveLength(1);
      expect(aliceHistory[0]).toMatchObject({
        settlementId: 'ABCD:room-1',
        groupId: 'default',
        accountId: 'guest:alice',
        gameId: 'challenge24',
        roomCode: 'ABCD',
        delta: 2,
      });
      expect(aliceHistory[0]?.createdAt.getTime()).toBe(t1.getTime());
      expect(typeof aliceHistory[0]?.id).toBe('number');
    });

    it('records games with all-zero deltas', async () => {
      const repo = await setup();
      const res = await repo.recordSettlement({
        settlementId: 'TIE1:room-1',
        groupId: 'default',
        gameId: 'challenge24',
        roomCode: 'TIE1',
        deltas: { 'guest:alice': 0, 'guest:bob': 0 },
        at: new Date('2026-01-01T10:00:00.000Z'),
      });
      expect(res).toEqual({ recorded: true });

      expect(await repo.balances('default')).toEqual([
        { accountId: 'guest:alice', points: 0 },
        { accountId: 'guest:bob', points: 0 },
      ]);
      expect(await repo.history('default', 'guest:alice', 10)).toHaveLength(1);
    });

    it('rejects invalid inputs without recording partial rows', async () => {
      const repo = await setup();
      const at = new Date('2026-01-01T10:00:00.000Z');

      // Fewer than 2 accounts
      await expect(
        repo.recordSettlement({
          settlementId: 'BAD1:1',
          groupId: 'default',
          gameId: 'challenge24',
          roomCode: 'BAD1',
          deltas: { 'guest:alice': 0 },
          at,
        }),
      ).rejects.toThrow();

      // Non-zero sum
      await expect(
        repo.recordSettlement({
          settlementId: 'BAD2:1',
          groupId: 'default',
          gameId: 'challenge24',
          roomCode: 'BAD2',
          deltas: { 'guest:alice': 5, 'guest:bob': -4 },
          at,
        }),
      ).rejects.toThrow();

      // Non-integer / unsafe integer / NaN
      for (const badDelta of [
        1.5,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.MAX_SAFE_INTEGER + 1,
      ]) {
        await expect(
          repo.recordSettlement({
            settlementId: `BAD3:${String(badDelta)}`,
            groupId: 'default',
            gameId: 'challenge24',
            roomCode: 'BAD3',
            deltas: { 'guest:alice': badDelta, 'guest:bob': -badDelta },
            at,
          }),
        ).rejects.toThrow();
      }

      // Empty account id
      await expect(
        repo.recordSettlement({
          settlementId: 'BAD4:1',
          groupId: 'default',
          gameId: 'challenge24',
          roomCode: 'BAD4',
          deltas: { '   ': 1, 'guest:bob': -1 },
          at,
        }),
      ).rejects.toThrow();

      // Empty metadata ids
      await expect(
        repo.recordSettlement({
          settlementId: '',
          groupId: 'default',
          gameId: 'challenge24',
          roomCode: 'BAD5',
          deltas: { 'guest:alice': 1, 'guest:bob': -1 },
          at,
        }),
      ).rejects.toThrow();

      expect(await repo.balances('default')).toEqual([]);
      expect(await repo.history('default', 'guest:bob', 10)).toEqual([]);
    });

    it('is idempotent on duplicate settlementId', async () => {
      const repo = await setup();
      const input = {
        settlementId: 'DUP1:room-1',
        groupId: 'default',
        gameId: 'challenge24',
        roomCode: 'DUP1',
        deltas: { 'guest:alice': 3, 'guest:bob': -3 },
        at: new Date('2026-01-01T10:00:00.000Z'),
      };

      expect(await repo.recordSettlement(input)).toEqual({ recorded: true });
      expect(await repo.recordSettlement(input)).toEqual({ recorded: false });

      expect(await repo.balances('default')).toEqual([
        { accountId: 'guest:alice', points: 3 },
        { accountId: 'guest:bob', points: -3 },
      ]);
      expect(await repo.history('default', 'guest:alice', 10)).toHaveLength(1);
    });

    it('records exactly once under concurrent duplicate calls via Promise.all', async () => {
      const repo = await setup();
      const input = {
        settlementId: 'RACE:room-1',
        groupId: 'default',
        gameId: 'challenge24',
        roomCode: 'RACE',
        deltas: { 'guest:alice': 4, 'guest:bob': -2, 'guest:carol': -2 },
        at: new Date('2026-01-01T10:00:00.000Z'),
      };

      const results = await Promise.all(
        Array.from({ length: 8 }, () => repo.recordSettlement(input)),
      );

      const recordedCount = results.filter((r) => r.recorded).length;
      const skippedCount = results.filter((r) => !r.recorded).length;
      expect(recordedCount).toBe(1);
      expect(skippedCount).toBe(7);

      expect(await repo.balances('default')).toEqual([
        { accountId: 'guest:alice', points: 4 },
        { accountId: 'guest:bob', points: -2 },
        { accountId: 'guest:carol', points: -2 },
      ]);
      expect(await repo.history('default', 'guest:alice', 20)).toHaveLength(1);
    });

    it('orders balances by points desc then accountId asc and isolates groups', async () => {
      const repo = await setup();
      await repo.recordSettlement({
        settlementId: 'G1:1',
        groupId: 'group-a',
        gameId: 'challenge24',
        roomCode: 'AAAA',
        deltas: { 'guest:zoe': 5, 'guest:bob': -5 },
        at: new Date('2026-01-01T10:00:00.000Z'),
      });
      await repo.recordSettlement({
        settlementId: 'G1:2',
        groupId: 'group-a',
        gameId: 'challenge24',
        roomCode: 'AAAB',
        deltas: { 'guest:amy': 5, 'guest:bob': -5 },
        at: new Date('2026-01-01T11:00:00.000Z'),
      });
      await repo.recordSettlement({
        settlementId: 'G2:1',
        groupId: 'group-b',
        gameId: 'challenge24',
        roomCode: 'BBBB',
        deltas: { 'guest:bob': 99, 'guest:amy': -99 },
        at: new Date('2026-01-01T12:00:00.000Z'),
      });

      expect(await repo.balances('group-a')).toEqual([
        { accountId: 'guest:amy', points: 5 },
        { accountId: 'guest:zoe', points: 5 },
        { accountId: 'guest:bob', points: -10 },
      ]);
      expect(await repo.balances('group-b')).toEqual([
        { accountId: 'guest:bob', points: 99 },
        { accountId: 'guest:amy', points: -99 },
      ]);
      expect(await repo.balances('empty-group')).toEqual([]);
    });

    it('returns recent history ordered newest-first with limit', async () => {
      const repo = await setup();
      await repo.recordSettlement({
        settlementId: 'H:1',
        groupId: 'default',
        gameId: 'challenge24',
        roomCode: 'AAA1',
        deltas: { 'guest:alice': 1, 'guest:bob': -1 },
        at: new Date('2026-01-01T10:00:00.000Z'),
      });
      await repo.recordSettlement({
        settlementId: 'H:2',
        groupId: 'default',
        gameId: 'challenge24',
        roomCode: 'AAA2',
        deltas: { 'guest:alice': 2, 'guest:bob': -2 },
        at: new Date('2026-01-01T11:00:00.000Z'),
      });
      await repo.recordSettlement({
        settlementId: 'H:3',
        groupId: 'default',
        gameId: 'challenge24',
        roomCode: 'AAA3',
        deltas: { 'guest:alice': -3, 'guest:bob': 3 },
        at: new Date('2026-01-01T12:00:00.000Z'),
      });

      const recentTwo = await repo.history('default', 'guest:alice', 2);
      expect(recentTwo.map((e) => e.settlementId)).toEqual(['H:3', 'H:2']);
      expect(recentTwo.map((e) => e.delta)).toEqual([-3, 2]);
      expect(await repo.history('default', 'guest:alice', 0)).toEqual([]);
      await expect(repo.history('default', 'guest:alice', -1)).rejects.toThrow();
    });
  });
}

runLedgerContractTests('InMemoryLedgerRepo', async () => ({
  repo: new InMemoryLedgerRepo(),
  cleanup: async () => {},
}));

runLedgerContractTests('SqlLedgerRepo + PGlite', async () => {
  const db = new PGlite();
  const executor = createPgliteExecutor(db);
  await migrate(executor);
  return {
    repo: new SqlLedgerRepo(executor),
    cleanup: async () => {
      await executor.close?.();
    },
  };
});

describe('SqlLedgerRepo Postgres schema, migrations, and append-only triggers (PGlite)', () => {
  const executors: SqlExecutor[] = [];

  afterEach(async () => {
    while (executors.length > 0) {
      await executors.pop()?.close?.();
    }
  });

  it('applies migrations idempotently and tracks schema_migrations', async () => {
    const executor = createPgliteExecutor(new PGlite());
    executors.push(executor);

    const first = await migrate(executor);
    expect(first).toEqual([
      '001_init.sql',
      '002_auth.sql',
      '003_session_expiry.sql',
      '004_shared_names.sql',
      '005_game_log.sql',
      '006_passwords.sql',
    ]);

    const second = await migrate(executor);
    expect(second).toEqual([]);

    const rows = await executor.query<{ id: string }>('SELECT id FROM schema_migrations');
    expect(rows.rows).toEqual([
      { id: '001_init.sql' },
      { id: '002_auth.sql' },
      { id: '003_session_expiry.sql' },
      { id: '004_shared_names.sql' },
      { id: '005_game_log.sql' },
      { id: '006_passwords.sql' },
    ]);
  });

  it('blocks UPDATE, DELETE, and TRUNCATE on ledger_settlements and ledger_entries via triggers', async () => {
    const executor = createPgliteExecutor(new PGlite());
    executors.push(executor);
    await migrate(executor);

    const repo = new SqlLedgerRepo(executor);
    await repo.recordSettlement({
      settlementId: 'IMMUT:1',
      groupId: 'default',
      gameId: 'challenge24',
      roomCode: 'IMMU',
      deltas: { 'guest:alice': 2, 'guest:bob': -2 },
      at: new Date('2026-01-01T10:00:00.000Z'),
    });

    await expect(
      executor.query("UPDATE ledger_entries SET delta = 999 WHERE settlement_id = 'IMMUT:1'"),
    ).rejects.toThrow(/append-only/i);
    await expect(
      executor.query("DELETE FROM ledger_entries WHERE settlement_id = 'IMMUT:1'"),
    ).rejects.toThrow(/append-only/i);
    await expect(
      executor.query(
        "UPDATE ledger_settlements SET room_code = 'XXXX' WHERE settlement_id = 'IMMUT:1'",
      ),
    ).rejects.toThrow(/append-only/i);
    await expect(
      executor.query("DELETE FROM ledger_settlements WHERE settlement_id = 'IMMUT:1'"),
    ).rejects.toThrow(/append-only/i);
    await expect(executor.query('TRUNCATE ledger_entries')).rejects.toThrow(/append-only/i);
    await expect(executor.query('TRUNCATE ledger_settlements CASCADE')).rejects.toThrow(
      /append-only/i,
    );

    expect(await repo.balances('default')).toEqual([
      { accountId: 'guest:alice', points: 2 },
      { accountId: 'guest:bob', points: -2 },
    ]);
  });

  it('enforces table CHECK and NOT NULL constraints in Postgres', async () => {
    const executor = createPgliteExecutor(new PGlite());
    executors.push(executor);
    await migrate(executor);

    await expect(
      executor.query(
        'INSERT INTO ledger_entries (settlement_id, group_id, account_id, delta) VALUES ($1, $2, $3, $4)',
        ['MISSING', 'default', 'guest:alice', 1],
      ),
    ).rejects.toThrow();

    await expect(
      executor.query(
        'INSERT INTO ledger_settlements (settlement_id, group_id, game_id, room_code, created_at) VALUES ($1, $2, $3, $4, $5)',
        ['S1', 'default', 'challenge24', 'ABCD', new Date()],
      ),
    ).resolves.toBeDefined();

    await expect(
      executor.query(
        'INSERT INTO ledger_entries (settlement_id, group_id, account_id, delta) VALUES ($1, $2, $3, $4)',
        ['S1', 'default', '', 1],
      ),
    ).rejects.toThrow();

    await expect(
      executor.query(
        'INSERT INTO ledger_entries (settlement_id, group_id, account_id, delta) VALUES ($1, $2, $3, $4)',
        ['S1', 'default', 'guest:alice', null],
      ),
    ).rejects.toThrow();
  });
});
