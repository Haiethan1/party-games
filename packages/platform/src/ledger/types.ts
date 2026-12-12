export interface SqlQueryResult<Row extends Record<string, unknown> = Record<string, unknown>> {
  rows: Row[];
  rowCount: number | null;
}

export interface SqlClient {
  query<Row extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<SqlQueryResult<Row>>;
  exec?(sql: string): Promise<void>;
}

export interface SqlExecutor extends SqlClient {
  transaction<T>(fn: (tx: SqlClient) => Promise<T>): Promise<T>;
  close?(): Promise<void>;
}

export interface RecordSettlementInput {
  settlementId: string;
  groupId: string;
  gameId: string;
  roomCode: string;
  deltas: Record<string, number>;
  at: Date | number;
}

export interface RecordSettlementResult {
  recorded: boolean;
}

export interface AccountBalance {
  accountId: string;
  points: number;
}

export interface LedgerHistoryEntry {
  id: number;
  settlementId: string;
  groupId: string;
  accountId: string;
  gameId: string;
  roomCode: string;
  delta: number;
  createdAt: Date;
}

/** Append-only, zero-sum points ledger repository. */
export interface LedgerRepo {
  recordSettlement(input: RecordSettlementInput): Promise<RecordSettlementResult>;
  balances(groupId: string): Promise<AccountBalance[]>;
  history(groupId: string, accountId: string, limit?: number): Promise<LedgerHistoryEntry[]>;
}
