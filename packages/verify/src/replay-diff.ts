import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createRng, SPECTATOR_ID, type GamePlugin, type SystemAction } from '@party-games/game-kit';

type Action = { type: string };
class PluginError extends Error {
  constructor(
    readonly side: string,
    readonly field: string,
    readonly original: unknown,
  ) {
    super(String(original));
  }
}

type Plugin = GamePlugin<unknown, Action, unknown, undefined>;
export type Difference = {
  game: string;
  path: string;
  games: number;
  seed: string;
  step: number;
  base: unknown;
  head: unknown;
};

function canonical(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? String(value);
}

/** Compare observable behavior while replaying actions chosen from the base plugin. */
export function comparePlugins<S, A extends Action, V, C>(
  base: GamePlugin<S, A, V, C>,
  head: GamePlugin<S, A, V, C>,
  games: number,
): Difference[] {
  const wrap = (plugin: typeof head, side: string): typeof head =>
    new Proxy(plugin, {
      get(target, key, receiver) {
        const value: unknown = Reflect.get(target, key, receiver);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          try {
            return Reflect.apply(value, target, args) as unknown;
          } catch (error) {
            throw new PluginError(side, String(key), error);
          }
        };
      },
    });
  base = wrap(base, 'base');
  head = wrap(head, 'head');
  const groups = new Map<string, Difference & { seeds: Set<string> }>();
  const settings: Difference[] = [];
  for (const key of ['minPlayers', 'maxPlayers', 'turnTimeout', 'firstTurnExtraMs'] as const) {
    if (base[key] !== head[key])
      settings.push({
        game: base.id,
        path: key,
        games: 0,
        seed: '-',
        step: 0,
        base: base[key],
        head: head[key],
      });
  }
  for (let g = 0; g < games; g++) {
    const seed = `fuzz-${g}`;
    const rng = createRng(seed);
    const count = base.minPlayers + (g % (base.maxPlayers - base.minPlayers + 1));
    const players = Array.from({ length: count }, (_, i) => `p${i + 1}`);
    let step = 0;
    const record = (field: string, a: unknown, b: unknown): void => {
      let entry = groups.get(field);
      if (!entry) {
        entry = {
          game: base.id,
          path: field,
          games: 0,
          seed,
          step,
          base: a,
          head: b,
          seeds: new Set(),
        };
        groups.set(field, entry);
      }
      entry.seeds.add(seed);
      entry.games = entry.seeds.size;
    };
    const compareView = (a: unknown, b: unknown, field: string): void => {
      if (canonical(a) === canonical(b)) return;
      if (
        a !== null &&
        b !== null &&
        typeof a === 'object' &&
        typeof b === 'object' &&
        !Array.isArray(a) &&
        !Array.isArray(b)
      ) {
        const left = a as Record<string, unknown>;
        const right = b as Record<string, unknown>;
        for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
          const path = `${field}.${players.includes(key) ? '*' : key}`;
          if (!(key in left) || !(key in right))
            record(
              path,
              key in left ? left[key] : '[missing]',
              key in right ? right[key] : '[missing]',
            );
          else compareView(left[key], right[key], path);
        }
      } else if (Array.isArray(a) && Array.isArray(b)) {
        if (a.length !== b.length) record(`${field}.length`, a.length, b.length);
        for (let i = 0; i < Math.max(a.length, b.length); i++)
          compareView(a[i], b[i], `${field}[]`);
      } else record(field, a, b);
    };
    let baseState: S;
    let headState: S;
    const recordError = (
      error: unknown,
      selected?: { actor: string; action: A | SystemAction },
    ): void => {
      if (!(error instanceof PluginError)) throw error;
      const detail = selected
        ? { ...selected, error: String(error.original) }
        : String(error.original);
      record(
        error.field,
        error.side === 'base' ? detail : 'success',
        error.side === 'head' ? detail : 'success',
      );
    };
    try {
      baseState = base.init(seed, undefined as C, [...players]);
      headState = head.init(seed, undefined as C, [...players]);
    } catch (error) {
      recordError(error);
      continue;
    }
    let selected: { actor: string; action: A | SystemAction } | undefined;
    for (step = 0; step <= 2000; step++) {
      selected = undefined;
      try {
        const baseTerminal = base.isTerminal(baseState);
        const headTerminal = head.isTerminal(headState);
        if (baseTerminal !== headTerminal) record('isTerminal', baseTerminal, headTerminal);
        for (const player of [...players, SPECTATOR_ID]) {
          compareView(base.viewFor(baseState, player), head.viewFor(headState, player), 'viewFor');
        }
        const candidates: { actor: string; action: A | SystemAction }[] = [];
        for (const player of players)
          compareView(
            base.secretsOf(baseState, player),
            head.secretsOf(headState, player),
            'secretsOf',
          );
        for (const player of [...players, SPECTATOR_ID]) {
          const left = base.legalActions(baseState, player);
          const right = head.legalActions(headState, player);
          const leftSet = [...new Set(left.map(canonical))].sort();
          const rightSet = [...new Set(right.map(canonical))].sort();
          if (canonical(leftSet) !== canonical(rightSet))
            record(
              'legalActions',
              left.filter((x) => !rightSet.includes(canonical(x))),
              right.filter((x) => !leftSet.includes(canonical(x))),
            );
          if (player !== SPECTATOR_ID)
            for (const action of left) candidates.push({ actor: player, action });
        }
        if (baseTerminal) {
          const a = base.settle(baseState);
          const b = head.settle(headState);
          if (canonical(a) !== canonical(b)) record('settle', a, b);
          const aw = base.winnerOf?.(baseState);
          const bw = head.winnerOf?.(headState);
          if (canonical(aw) !== canonical(bw)) record('winnerOf', aw, bw);
          break;
        }
        if (step === 2000) break;
        const ctx = { seed, step, at: 1_700_000_000_000 + step };
        const timeout: SystemAction = { type: 'system/timeout' };
        if (
          (rng.int(8) === 0 || candidates.length === 0) &&
          base.validate(baseState, timeout, 'system', ctx).ok
        )
          candidates.push({ actor: 'system', action: timeout });
        if (candidates.length === 0)
          throw new Error(`Base has no legal action at ${seed}, step ${step}`);
        // Uniform play almost never knocks anyone out, so odd games have one or two players who only pass.
        const quiet = g % 2 ? players.slice(0, g % 4 === 1 ? 1 : 2) : [];
        const pass = candidates.find((c) => quiet.includes(c.actor) && c.action.type === 'pass');
        selected = candidates.find((c) => c.actor === 'system') ?? pass ?? rng.pick(candidates);
        const verdict = base.validate(baseState, selected.action, selected.actor, ctx);
        if (!verdict.ok) throw new Error(`Base rejected its legal action: ${verdict.reason}`);
        const headVerdict = head.validate(headState, selected.action, selected.actor, ctx);
        if (!headVerdict.ok) {
          record('validate', { ...selected, verdict }, { ...selected, verdict: headVerdict });
          break;
        }
        baseState = base.apply(baseState, selected.action, selected.actor, ctx);
        headState = head.apply(headState, selected.action, selected.actor, ctx);
      } catch (error) {
        recordError(error, selected);
        break;
      }
    }
  }
  // `seeds` only counts games; drop it from the result.
  const found = [...groups.values()].map(({ game, path, games, seed, step, base, head }) => {
    return { game, path, games, seed, step, base, head };
  });
  return [...settings, ...found];
}

async function discover(root: string): Promise<Map<string, Plugin>> {
  const found = new Map<string, Plugin>();
  const gamesDir = path.join(root, 'games');
  if (!existsSync(gamesDir)) return found;
  for (const dir of readdirSync(gamesDir).sort()) {
    const entry = path.join(gamesDir, dir, 'src/index.ts');
    if (!existsSync(entry)) continue;
    const exports = (await import(pathToFileURL(entry).href)) as Record<string, unknown>;
    for (const value of Object.values(exports)) {
      if (!value || typeof value !== 'object') continue;
      const candidate = value as Record<string, unknown>;
      if (
        typeof candidate.id !== 'string' ||
        !['init', 'validate', 'apply', 'legalActions', 'viewFor', 'isTerminal', 'settle'].every(
          (key) => typeof candidate[key] === 'function',
        )
      )
        continue;
      if (found.has(candidate.id)) throw new Error(`Duplicate game id: ${candidate.id}`);
      found.set(candidate.id, value as Plugin);
    }
  }
  return found;
}

function display(value: unknown): string {
  const text = canonical(value)
    .replace(/\|/g, '\\|')
    .replace(/[\r\n]/g, ' ');
  return text.length > 180 ? `${text.slice(0, 177)}...` : text;
}

export function report(differences: Difference[], games: number): string {
  const lines = ['### Seeded replay comparison', ''];
  for (const d of differences.slice(0, 100)) {
    let left = display(d.base);
    let right = display(d.head);
    if (left === right && canonical(d.base) !== canonical(d.head)) {
      const a = canonical(d.base);
      const b = canonical(d.head);
      let i = 0;
      while (i < a.length && i < b.length && a[i] === b[i]) i++;
      const start = Math.max(0, i - 40);
      left = display(a.slice(start, i + 100));
      right = display(b.slice(start, i + 100));
    }
    lines.push(
      `- **${display(d.game)} / ${display(d.path)}**: ${d.games} games; seed ${display(d.seed)}, step ${d.step}: ${left} → ${right}`,
    );
  }
  if (differences.length > 100)
    lines.push(`- ${differences.length - 100} additional groups omitted.`);
  lines.push(
    '',
    differences.length
      ? `DIFFERENT: ${differences.length} difference groups in ${games} games per game.`
      : `IDENTICAL: no differences in ${games} games per game.`,
  );
  return `${lines.join('\n')}\n`;
}

export function comparePluginMaps<S, A extends Action, V, C>(
  base: Map<string, GamePlugin<S, A, V, C>>,
  head: Map<string, GamePlugin<S, A, V, C>>,
  games: number,
): Difference[] {
  const differences: Difference[] = [];
  for (const id of [...new Set([...base.keys(), ...head.keys()])].sort()) {
    const a = base.get(id);
    const b = head.get(id);
    if (!a || !b)
      differences.push({
        game: id,
        path: 'plugin',
        games: 0,
        seed: '-',
        step: 0,
        base: a ? 'present' : 'missing',
        head: b ? 'present' : 'missing',
      });
    else differences.push(...comparePlugins(a, b, games));
  }
  return differences;
}

async function main(): Promise<number> {
  let options;
  try {
    const args = process.argv.slice(2);
    options = parseArgs({
      args: args[0] === '--' ? args.slice(1) : args,
      options: {
        base: { type: 'string', default: 'origin/develop' },
        games: { type: 'string', default: '1000' },
        ci: { type: 'boolean', default: false },
      },
      strict: true,
    }).values;
    if (
      !options.base ||
      !/^[1-9]\d*$/.test(options.games) ||
      !Number.isSafeInteger(Number(options.games))
    )
      throw new Error('Expected a non-empty base and positive integer games count');
  } catch (error) {
    console.error(`Invalid arguments: ${String(error)}`);
    return 2;
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'replay-diff-'));
  try {
    const commit = execFileSync('git', ['merge-base', options.base, 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
    }).trim();
    const archive = path.join(tmp, 'base.tar');
    execFileSync('git', ['archive', '--format=tar', `--output=${archive}`, commit], { cwd: root });
    execFileSync('tar', ['-xf', archive, '-C', tmp]);
    execFileSync('pnpm', ['install', '--frozen-lockfile', '--prefer-offline', '--ignore-scripts'], {
      cwd: tmp,
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    const base = await discover(tmp);
    const head = await discover(root);
    const differences = comparePluginMaps(base, head, Number(options.games));
    const output = report(differences, Number(options.games));
    if (options.ci && process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, output);
    process.stdout.write(output);
    return 0;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(realpathSync(entry)).href) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      console.error(`Replay comparison failed: ${String(error)}`);
      process.exitCode = 1;
    });
}
