# Adding a Game

Step-by-step checklist for adding a new game with id `<id>` (e.g. `thirteen`). Use `<id>` consistently for the directory name, `plugin.id`, and registry key.

## What is automatic

Once `games/<id>/package.json` and `games/<id>/src/` exist, these pick them up with no edits:

- **Workspace & build:** `pnpm-workspace.yaml` (`games/*`) and `Dockerfile` (`COPY --parents ... games/*/package.json ./` and `COPY games ./games`).
- **Typecheck, lint & format:** `tsconfig.json` (`games/**/*.ts`), `eslint.config.js`, and Prettier.
- **Tests & coverage:** `vitest.config.ts` (`{packages,apps,games}/**/*.{test,spec}.*` and coverage).
- **Fuzz discovery:** `packages/verify/src/verify-full.ts` (`findContractTestFiles`) scans `apps/`, `games/`, `packages/` for `*.{test,spec}.{ts,tsx,js,mjs}` calling `runContractSuite(`.
- **Mutation testing:** `stryker.config.json` (`games/*/src/**/*.ts`, excluding `*.test.ts` and `index.ts`).
- **Scenario protection:** `.github/protected-paths.txt` (`games/*/scenarios/**`).

## 1. Create the game package

Create `games/<id>/package.json` (see `games/thirteen/package.json`):

```json
{
  "name": "@party-games/<id>",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": { ".": "./src/index.ts" },
  "dependencies": { "@party-games/game-kit": "workspace:*" },
  "devDependencies": { "@party-games/verify": "workspace:*" }
}
```

Implement `GamePlugin<State, Action, View, Config>` from `@party-games/game-kit` (`packages/game-kit/src/plugin.ts`) and export the plugin and public types from `games/<id>/src/index.ts`:

- **Required:** `id`, `minPlayers`, `maxPlayers`, `init(seed, config, players)`, `validate(state, action, actor, ctx)`, `apply(state, action, actor, ctx)` (pure; never mutate input `state`), `legalActions(state, actor)`, `isTerminal(state)`, `viewFor(state, player)`, `settle(state)` (integer deltas summing to `0`), `secretsOf(state, player)` (strings only `player` may see; `[]` if none or unknown player). Spectators get `viewFor(state, SPECTATOR_ID)`, so for an id that is not seated `viewFor` must return public state only and `legalActions` must return `[]`; the contract suite checks both.
- **Optional:**
  - `validateConfig?(config)`: validates room config at `room:create` (throw on bad keys/values; omitting it rejects any config).
  - `turnTimeout?: true`: opts into server turn timers via `system/timeout`.
  - `winnerOf?(state)`: returns winner id to carry over as `config.leader` on Play Again.
  - `bot?(view, legalActions, rng, difficulty?)`: picks a bot action using only the bot's own `view` and `legalActions`; `difficulty` is `easy`, `normal` (the default) or `hard`.

## 2. Rules invariants (`REVIEW.md` & `AGENTS.md`)

- **Determinism:** Use `createRng` / `rngFor` from `@party-games/game-kit` only. Never read `Math.random()`, `Date.now()`, `ctx.at`, or rely on non-deterministic iteration order in rules or reducers.
- **Hidden info:** `viewFor()`, errors, logs, and traces must never expose `seed`, other players' hidden hands, deck order, or secret tokens.
- **Points & money rule:** Use `newPool`/`stakeAll`/`takePool`/`refundPool` (`packages/game-kit/src/pool.ts`) or integer transfers. `settle()` must be zero-sum, integer-only, and idempotent. Never use money/debt wording (`pot`, `ante`, `$`, `owe`, `debt`, `deposit`, `cash out`) — `apps/web/src/wording.test.ts` enforces this in UI code; use `pool` and `points` (no cash value).

## 3. Contract tests and scenarios

1. **Contract suite (`games/<id>/src/plugin.test.ts`):** call `runContractSuite(plugin, opts?)` from `@party-games/verify/contract-suite` (see `packages/verify/README.md` and `games/thirteen/src/plugin.test.ts`). Default `FUZZ_GAMES=200`; `pnpm verify:full` runs it with `FUZZ_GAMES=5000`. Any failing seed is saved to `packages/verify/regressions/<id>.json` — commit it with the fix.
2. **Scenario tables (`games/<id>/scenarios/` + `games/<id>/src/scenarios.test.ts`):** add human-reviewable JSON rule tables and tests (see `games/thirteen/scenarios/`). Because `games/*/scenarios/**` is in `.github/high-impact-paths.txt`, PRs touching it need both automated reviews; a rules change the issue does not call for goes to the owner.

## 4. Register in server and web

1. **Dependencies & lockfile:** add `"@party-games/<id>": "workspace:*"` to `apps/server/package.json` (`dependencies`) and `apps/web/package.json` (`dependencies`, or `devDependencies` if imported for types/tests only), then run `pnpm install` to update `pnpm-lock.yaml` (required by `Dockerfile`'s `--frozen-lockfile`).
2. **Server registry:** import the plugin and register `[plugin.id]: plugin` in `createRegistry()` in `apps/server/src/registry.ts` (`apps/server/src/registry.test.ts` asserts every `games/<id>` with a `package.json` is registered there).
3. **Web UI (`apps/web/src/`):**
   - `pages/HubPage.tsx`: add `<id>` to `SelectableGameId`, render a selector button (`data-testid="game-card-<id>"`), and handle any per-game `room:create` config/timer inputs.
   - `components/LobbyView.tsx`: add `<id>` to `getLobbyLimits(gameId)` (`label`, `minPlayers`, `maxPlayers`, `supportsBots`).
   - `pages/RoomPage.tsx`: extend `GameViewPayload`, action union, type guard, and `renderStartedGame` to render your game screen and game-over screen (`components/GameOverScreen.tsx` is Challenge 24-specific; Thirteen uses `thirteen/ThirteenGameOver.tsx`). Your screens must hide every control when `spectating` is set.

## 5. E2E, smoke, and verification

1. **E2E tests:** add Playwright spec(s) in `apps/web/e2e/<id>.spec.ts` using `game-card-<id>`.
2. **Smoke script:** optionally add a room/start check in `scripts/smoke.mjs` (currently exercises `thirteen` and `challenge24`).
3. **Existing fixtures:** server, platform, web unit tests (`server.test.ts`, `rooms.test.ts`, `HubPage.test.tsx`, `RoomPage.test.tsx`, `LobbyView.test.tsx`) and `load/challenge24.js` reference `'challenge24'`/`'thirteen'` directly; add matching unit tests for `<id>`.
4. **Verify:** run `pnpm verify:fast` (or `pnpm verify:full`), `pnpm e2e`, and `pnpm smoke` against `docker compose up -d --build`.
