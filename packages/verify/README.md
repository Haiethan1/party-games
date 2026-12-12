# @party-games/verify

Contract and verification harness for `@party-games/game-kit` plugins.

## Fuzz game count

Set `FUZZ_GAMES` to override the default number of fuzz games per plugin (default: `200`):

```sh
FUZZ_GAMES=1000 pnpm test
```

A failing fuzz game number is saved to `regressions/<plugin>.json` and replayed on every later run. Commit that file with the fix.
