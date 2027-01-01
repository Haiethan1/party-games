/** What an opponent may see of a hand being rearranged: slot numbers only, never cards. */
export type HandMove =
  // A sort carries no permutation: it would show how the ranks and suits are spread.
  { type: 'sort' } | { type: 'move'; from: number[]; to: number };

export interface HandMotion {
  count: number;
  raised: number[];
  move?: HandMove;
}

function hasOnly(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).every((key) => keys.includes(key))
  );
}

/** Ascending, unique slot numbers below `count`, copied; null for anything else. */
function slots(value: unknown, count: number): number[] | null {
  if (!Array.isArray(value) || value.length > count) return null;
  const out: number[] = [];
  for (const slot of value as unknown[]) {
    if (!Number.isInteger(slot) || (slot as number) >= count) return null;
    if ((slot as number) <= (out.at(-1) ?? -1)) return null;
    out.push(slot as number);
  }
  return out;
}

function parseMove(value: unknown, count: number): HandMove | null {
  if (!hasOnly(value, ['type', 'from', 'to'])) return null;
  if (value['type'] === 'sort') return Object.keys(value).length === 1 ? { type: 'sort' } : null;
  const from = slots(value['from'], count);
  const to = value['to'];
  if (value['type'] !== 'move' || !from?.length || !Number.isInteger(to)) return null;
  if ((to as number) < 0 || (to as number) > count - from.length) return null;
  return { type: 'move', from, to: to as number };
}

/** Rebuilds a client's message field by field, so nothing else it sent can be passed on. */
export function parseHandMotion(raw: unknown, handCount: number): HandMotion | null {
  if (!hasOnly(raw, ['count', 'raised', 'move']) || raw['count'] !== handCount) return null;
  const raised = slots(raw['raised'], handCount);
  if (!raised) return null;
  if (raw['move'] === undefined) return { count: handCount, raised };
  const move = parseMove(raw['move'], handCount);
  return move ? { count: handCount, raised, move } : null;
}
