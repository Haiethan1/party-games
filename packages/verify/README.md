# @party-games/verify

Contract and verification harness for `@party-games/game-kit` plugins and repo-level checks.

## Fuzz game count

Set `FUZZ_GAMES` to override the default number of fuzz games per plugin (default: `200`):

```sh
FUZZ_GAMES=1000 pnpm test
```

A failing fuzz game number is saved to `regressions/<plugin>.json` and replayed on every later run. Commit that file with the fix.

## Full verification

`pnpm verify:full` (`src/verify-full.ts`) runs all four tiers in order even if an earlier tier fails:

1. `pnpm verify:fast`
2. Contract suites (`runContractSuite` test files) with `FUZZ_GAMES=5000`
3. `pnpm coverage`
4. `pnpm e2e`

Exit codes: `0` (`PASS`), `1` (`FAIL`), `2` (`INCOMPLETE`, e.g. port `3101` or `4173` already in use, Playwright Chromium missing, spawn error, or signal). `pnpm mutate` and `pnpm smoke` remain separate manual commands.

`pnpm metrics` reports CI, flake, mutation, and post-release bug metrics; see [Verification metrics](../../docs/VERIFICATION.md#verification-metrics).
