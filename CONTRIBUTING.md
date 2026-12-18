# Contributing

## Workflow

1. **Pick or create an issue** first (link new work to umbrella `#1` when appropriate).
2. **Create a branch** off `develop` named `PG-<issue>` or `PG-<issue>-ShortName` (for example, `PG-12` or `PG-12-RoomReconnect`).
3. **Commit** with subjects starting with `PG-<issue>` (for example, `PG-12: Add reconnect tokens`).
4. **Verify locally** with `pnpm verify` (and `pnpm e2e` if touching web/server behavior).
5. **Open a PR into `develop`** with `Closes #N` in the description (matching your branch's issue number).

## Required CI checks

- `build-and-test` (`pnpm verify`)
- `branch-and-commit-names` (branch and commit subjects start with `PG-<issue>`)
- `linked-issue` (PR description includes `Closes #N`)
- `e2e` (Playwright tests for `@party-games/web`)

## Review and merging

- The repo owner approves every PR and either merges it or lets you merge after approval.
- PRs touching paths in [.github/protected-paths.txt](.github/protected-paths.txt) automatically get the `needs-human` label for human review.
- `pnpm review-pr` is an owner-side review tool; contributors do not need to run it.

## Money rule

The platform never handles money: no deposits, cashouts, payments, rake, or dollar amounts. Points have no cash value. Use "pool", not "pot/ante"; no "$"; no debt list or settle-up export.

## AI agents

AI coding agents are welcome. Read [AGENTS.md](AGENTS.md) before starting.
