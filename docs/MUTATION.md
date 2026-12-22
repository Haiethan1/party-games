# Mutation testing

`pnpm mutate` breaks the game rules (`games/*/src`) in small ways and checks that a test notices. It uses 2 workers and took 56 minutes on an 8-core-class PC; the HTML report lands in `reports/mutation/`.

**Commit first.** It edits files in place and restores them at the end. If you interrupt it, run `git restore .` and delete `.stryker-tmp/` and `stryker-setup-*.js`.

To check one file: `pnpm mutate --mutate games/thirteen/src/cards.ts`.

## Baseline (2026-12-12)

| Package     | Score                                             |
| ----------- | ------------------------------------------------- |
| challenge24 | 75.6% (lowest: `plugin.ts` 59.6%)                 |
| thirteen    | 67.9% (lowest: `bot.ts` 57.7%, `plugin.ts` 65.1%) |
| total       | 70.2%                                             |

Survivors worth a test:

- `games/thirteen/src/plugin.ts:806`: the player view's chop transfers can be emptied and no test notices.
- `games/thirteen/src/plugin.ts:817`: the unknown-player guard in `secretsOf` is untested.
- `games/challenge24/src/plugin.ts`: 26 mutants no test even reaches.
