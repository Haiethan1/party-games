import type {
  AccountBalance,
  LedgerHistoryEntry,
  LedgerRepo,
  RecordSettlementInput,
  RecordSettlementResult,
  SqlExecutor,
} from './types.js';
import { assertNonEmptyId, normalizeHistoryLimit, normalizeSettlementInput } from './validation.js';

function toSafeInteger(value: unknown, label: string): number {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw new RangeError(`${label} is not a safe integer: ${value}`);
    }
    return value;
  }
  if (typeof value === 'bigint' || typeof value === 'string') {
    const num = Number(value);
    if (!Number.isSafeInteger(num)) {
      throw new RangeError(`${label} is not a safe integer: ${String(value)}`);
    }
    return num;
  }
  throw new TypeError(`Unexpected ${label} value type: ${typeof value}`);
}

/** Postgres-backed append-only, zero-sum points ledger repository. */
export class SqlLedgerRepo implements LedgerRepo {
  constructor(private readonly executor: SqlExecutor) {}

  async recordSettlement(input: RecordSettlementInput): Promise<RecordSettlementResult> {
    const normalized = normalizeSettlementInput(input);

    return await this.executor.transaction(async (tx) => {
      const inserted = await tx.query<{ settlement_id: string }>(
        `INSERT INTO ledger_settlements (settlement_id, group_id, game_id, room_code, created_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (settlement_id) DO NOTHING
         RETURNING settlement_id`,
        [
          normalized.settlementId,
          normalized.groupId,
          normalized.gameId,
          normalized.roomCode,
          normalized.createdAt,
        ],
      );

      if (inserted.rows.length === 0) {
        return { recorded: false };
      }

      const params: unknown[] = [normalized.settlementId, normalized.groupId];
      const placeholders: string[] = [];
      for (const [accountId, delta] of normalized.entries) {
        const accountIdx = params.length + 1;
        const deltaIdx = params.length + 2;
        params.push(accountId, delta);
        placeholders.push(`($1, $2, $${accountIdx}, $${deltaIdx})`);
      }

      await tx.query(
        `INSERT INTO ledger_entries (settlement_id, group_id, account_id, delta)
         VALUES ${placeholders.join(', ')}`,
        params,
      );

      return { recorded: true };
    });
  }

  async balances(groupId: string): Promise<AccountBalance[]> {
    assertNonEmptyId(groupId, 'groupId');
    const res = await this.executor.query<{ account_id: string; points: unknown }>(
      `SELECT account_id, COALESCE(SUM(delta), 0) AS points
       FROM ledger_entries
       WHERE group_id = $1
       GROUP BY account_id
       ORDER BY points DESC, account_id ASC`,
      [groupId],
    );

    return res.rows.map((row) => ({
      accountId: row.account_id,
      points: toSafeInteger(row.points, 'points'),
    }));
  }

  async history(groupId: string, accountId: string, limit?: number): Promise<LedgerHistoryEntry[]> {
    assertNonEmptyId(groupId, 'groupId');
    assertNonEmptyId(accountId, 'accountId');
    const resolvedLimit = normalizeHistoryLimit(limit);
    if (resolvedLimit === 0) {
      return [];
    }

    const res = await this.executor.query<{
      id: unknown;
      settlement_id: string;
      group_id: string;
      account_id: string;
      game_id: string;
      room_code: string;
      delta: unknown;
      created_at: Date | string;
    }>(
      `SELECT
         e.id,
         e.settlement_id,
         e.group_id,
         e.account_id,
         s.game_id,
         s.room_code,
         e.delta,
         s.created_at
       FROM ledger_entries e
       JOIN ledger_settlements s ON s.settlement_id = e.settlement_id
       WHERE e.group_id = $1 AND e.account_id = $2
       ORDER BY s.created_at DESC, e.id DESC
       LIMIT $3`,
      [groupId, accountId, resolvedLimit],
    );

    return res.rows.map((row) => ({
      id: toSafeInteger(row.id, 'id'),
      settlementId: row.settlement_id,
      groupId: row.group_id,
      accountId: row.account_id,
      gameId: row.game_id,
      roomCode: row.room_code,
      delta: toSafeInteger(row.delta, 'delta'),
      createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    }));
  }
}
