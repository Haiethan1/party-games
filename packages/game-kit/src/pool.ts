import type { PlayerId } from './plugin.js';

/** Points on the table plus each player's net so far: `pool + sum(balance)` is always zero. */
export interface Pool {
  pool: number;
  balance: Record<PlayerId, number>;
}

export function newPool(players: PlayerId[]): Pool {
  return { pool: 0, balance: Object.fromEntries(players.map((p) => [p, 0])) };
}

/** Everyone puts `each` points into the pool. */
export function stakeAll({ pool, balance }: Pool, each = 1): Pool {
  const players = Object.keys(balance);
  return {
    pool: pool + each * players.length,
    balance: Object.fromEntries(players.map((p) => [p, balance[p]! - each])),
  };
}

/** The winner takes the whole pool. */
export function takePool({ pool, balance }: Pool, winner: PlayerId): Pool {
  if (!Object.hasOwn(balance, winner)) throw new Error(`'${winner}' is not in the pool`);
  return { pool: 0, balance: { ...balance, [winner]: balance[winner]! + pool } };
}

/** Gives an unclaimed pool back, equally (it is always a whole number per player). */
export function refundPool({ pool, balance }: Pool): Pool {
  const players = Object.keys(balance);
  const share = pool / players.length;
  if (!Number.isInteger(share)) throw new Error('An unclaimed pool must split evenly');
  return {
    pool: 0,
    balance: Object.fromEntries(players.map((p) => [p, balance[p]! + share])),
  };
}
