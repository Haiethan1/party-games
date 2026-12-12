import type { RecordSettlementInput } from './types.js';

const DEFAULT_HISTORY_LIMIT = 50;

export interface NormalizedSettlement {
  settlementId: string;
  groupId: string;
  gameId: string;
  roomCode: string;
  createdAt: Date;
  entries: [string, number][];
}

export function assertNonEmptyId(value: string, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new RangeError(`${label} must be a non-empty string`);
  }
  return value;
}

export function normalizeHistoryLimit(limit: number | undefined): number {
  if (limit === undefined) {
    return DEFAULT_HISTORY_LIMIT;
  }
  if (!Number.isInteger(limit) || limit < 0) {
    throw new RangeError(`limit must be a non-negative integer, got ${String(limit)}`);
  }
  return limit;
}

export function compareAccountIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function normalizeSettlementInput(input: RecordSettlementInput): NormalizedSettlement {
  const settlementId = assertNonEmptyId(input.settlementId, 'settlementId');
  const groupId = assertNonEmptyId(input.groupId, 'groupId');
  const gameId = assertNonEmptyId(input.gameId, 'gameId');
  const roomCode = assertNonEmptyId(input.roomCode, 'roomCode');

  const createdAt = input.at instanceof Date ? new Date(input.at.getTime()) : new Date(input.at);
  if (Number.isNaN(createdAt.getTime())) {
    throw new RangeError('at must be a valid Date or timestamp');
  }

  if (input.deltas === null || typeof input.deltas !== 'object' || Array.isArray(input.deltas)) {
    throw new TypeError('deltas must be a plain object mapping accountId to integer delta');
  }

  const rawEntries = Object.entries(input.deltas);
  if (rawEntries.length < 2) {
    throw new RangeError(`Settlement requires at least 2 accounts, got ${rawEntries.length}`);
  }

  let sum = 0;
  const entries: [string, number][] = [];
  for (const [accountId, delta] of rawEntries) {
    assertNonEmptyId(accountId, 'accountId');
    if (typeof delta !== 'number' || !Number.isSafeInteger(delta)) {
      throw new RangeError(
        `Delta for account '${accountId}' must be a safe integer, got ${String(delta)}`,
      );
    }
    sum += delta;
    entries.push([accountId, delta === 0 ? 0 : delta]);
  }

  if (sum !== 0) {
    throw new RangeError(`Settlement deltas must sum to 0, got ${sum}`);
  }

  entries.sort(([a], [b]) => compareAccountIds(a, b));
  return { settlementId, groupId, gameId, roomCode, createdAt, entries };
}
