import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ContractFailure } from './contract.js';

/** Fuzz game numbers that failed before; the contract suite always replays them. */
export function loadRegressions(file: string): number[] {
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as number[]) : [];
}

export function saveRegressions(file: string, failures: readonly ContractFailure[]): void {
  const found = failures.flatMap((f) => {
    const match = /^fuzz-(\d+)$/.exec(f.seed ?? '');
    return match ? [Number(match[1])] : [];
  });
  if (found.length === 0) return;
  const all = [...new Set([...loadRegressions(file), ...found])].sort((a, b) => a - b);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(all) + '\n');
}
