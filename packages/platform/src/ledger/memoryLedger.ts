import type {
  AccountBalance,
  LedgerHistoryEntry,
  LedgerRepo,
  RecordSettlementInput,
  RecordSettlementResult,
} from './types.js';
import {
  assertNonEmptyId,
  compareAccountIds,
  normalizeHistoryLimit,
  normalizeSettlementInput,
} from './validation.js';

interface StoredSettlement {
  settlementId: string;
  groupId: string;
  gameId: string;
  roomCode: string;
  createdAt: Date;
}

/** In-memory points ledger repository matching SqlLedgerRepo semantics (used when DATABASE_URL is unset). */
export class InMemoryLedgerRepo implements LedgerRepo {
  private readonly settlements = new Map<string, StoredSettlement>();
  private readonly entries: LedgerHistoryEntry[] = [];
  private nextEntryId = 1;

  async recordSettlement(input: RecordSettlementInput): Promise<RecordSettlementResult> {
    const normalized = normalizeSettlementInput(input);

    if (this.settlements.has(normalized.settlementId)) {
      return { recorded: false };
    }

    this.settlements.set(normalized.settlementId, {
      settlementId: normalized.settlementId,
      groupId: normalized.groupId,
      gameId: normalized.gameId,
      roomCode: normalized.roomCode,
      createdAt: new Date(normalized.createdAt.getTime()),
    });

    for (const [accountId, delta] of normalized.entries) {
      this.entries.push({
        id: this.nextEntryId++,
        settlementId: normalized.settlementId,
        groupId: normalized.groupId,
        accountId,
        gameId: normalized.gameId,
        roomCode: normalized.roomCode,
        delta,
        createdAt: new Date(normalized.createdAt.getTime()),
      });
    }

    return { recorded: true };
  }

  async balances(groupId: string): Promise<AccountBalance[]> {
    assertNonEmptyId(groupId, 'groupId');
    const totals = new Map<string, number>();

    for (const entry of this.entries) {
      if (entry.groupId === groupId) {
        totals.set(entry.accountId, (totals.get(entry.accountId) ?? 0) + entry.delta);
      }
    }

    return Array.from(totals.entries())
      .map(([accountId, points]) => ({ accountId, points }))
      .sort((a, b) => b.points - a.points || compareAccountIds(a.accountId, b.accountId));
  }

  async history(groupId: string, accountId: string, limit?: number): Promise<LedgerHistoryEntry[]> {
    assertNonEmptyId(groupId, 'groupId');
    assertNonEmptyId(accountId, 'accountId');
    const resolvedLimit = normalizeHistoryLimit(limit);
    if (resolvedLimit === 0) {
      return [];
    }

    return this.entries
      .filter((entry) => entry.groupId === groupId && entry.accountId === accountId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id)
      .slice(0, resolvedLimit)
      .map((entry) => ({
        ...entry,
        createdAt: new Date(entry.createdAt.getTime()),
      }));
  }
}
