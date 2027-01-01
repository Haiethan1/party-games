# Verification loop

Goal: catch bugs, leaks, and regressions automatically so human review focuses on game rules, UX, and high-blast-radius changes.

## Inner loop (local, agent/developer)

- **Write the failing test or invariant first** (`AGENTS.md`); never weaken, skip, or delete a test to get green.
- `pnpm verify:fast`: runs `typecheck`, `lint`, `format:check`, and `vitest run` (unit tests, `apps/server` WebSocket/reconnect tests, game scenario tests, `packages/verify/src/canary.test.ts`, and plugin contract suites at default `FUZZ_GAMES=200`).
- `pnpm replay -- [--base origin/develop] [--games N] [--ci]`: compare seeded games against the merge base; differences are informational and only tool failures fail the command.
- **Local hooks** only cover Claude Code (`.claude/settings.json`) and Antigravity (`.agents/hooks.json`); other tools and humans get none:
  - `PostToolUse` (`scripts/hooks/post-edit-format.mjs`): runs Prettier only (no typecheck).
  - `Stop` (`scripts/hooks/stop-verify.mjs`): runs `pnpm -s verify:fast` and blocks on failure unless the final line starts with `NEEDS-OWNER:`. When it passes, it runs `pnpm guard --worktree --strict` and blocks on findings until they are fixed, or the message has a `TEST-CHANGES: <why>` line or ends with `NEEDS-OWNER:` (both tools give up after 8 blocks in a row). Antigravity's Stop hook inspects transcript tool calls and misses edits made through shell commands.

## Full local suite & manual checks

- `pnpm verify:full` (`packages/verify/src/verify-full.ts`): runs all 4 tiers in order even if an earlier one fails, printing one line per tier and `verify:full: PASS|FAIL|INCOMPLETE` (exit `0`, `1`, or `2` when a tier could not run, e.g. port 3101/4173 in use or Chromium missing):
  1. `pnpm verify:fast`
  2. Contract suites (`runContractSuite` files) with `FUZZ_GAMES=5000`
  3. `pnpm coverage` (`vitest run --coverage`, `text-summary` reporter, no thresholds)
  4. `pnpm e2e` (Playwright Chromium; screenshot comparison runs only when `CI` is set; accessibility checks are not built)
- Separate manual commands (not in `verify:full` or CI):
  - `pnpm mutate`: Stryker mutation testing on `games/*/src` (~1h; see [MUTATION.md](MUTATION.md)).
  - `pnpm smoke`: Socket.IO smoke check against a running Docker stack (`docker compose up -d --build` first).

## Middle loop (CI and local review)

- **CI (`.github/workflows/`):**
  - `ci.yml`: `build-and-test` runs `scripts/test-check-naming.sh` and `pnpm verify` (which aliases `pnpm verify:fast`, not `verify:full`); `e2e` runs `pnpm e2e`; `images` builds Docker images and runs a Compose smoke test; `build-and-test` also writes a coverage summary to the job summary; there is no threshold, so a coverage drop does not fail CI.
  - `test-guard.yml`: runs `pnpm guard --ci --strict` on PRs not into `main` and fails on findings. The owner accepts them by adding the `test-change-ok` label after the last push; a new push needs the label removed and added again.
  - `replay` runs the seeded comparison on PRs and writes its report to the job summary.
  - `naming.yml` & `linked-issue.yml`: enforce `PG-<issue>` branch/commit names and `Closes #<issue>`.
  - `protected-paths.yml`: runs `packages/verify/src/protected-paths.ts --label <pr>` to apply `needs-human` and comment (label-only; `.github/CODEOWNERS` mirrors `.github/protected-paths.txt`).
- **Reviewer:** reviews follow `REVIEW.md` and end with a `VERDICT:` line. The owner runs them with their own tooling; the repo ships no review script. Automated reviewer runs in CI are **not built**.

## Verification metrics

`pnpm metrics` reads GitHub through the authenticated `gh` CLI and the latest local mutation report. Each metric reports its sample and window; unavailable data is reported without failing the command.

- **CI runtime:** median elapsed time from `startedAt` to `updatedAt` for successful first attempts among the last 100 pull request runs of `ci.yml`.
- **Flake rate:** among completed runs with a final success, failure, or timeout in that window, the percentage that ultimately succeeded after an earlier failure or timeout. Cancelled and in-progress runs are excluded; a failed attempt lookup makes the rate unavailable.
- **Mutation score:** (Killed + Timeout) / (Killed + Timeout + Survived + NoCoverage) in `reports/mutation/mutation.json`. The modification date and file count identify the report; a targeted mutation run overwrites it with a partial report.
- **Bugs after release:** issues currently labelled `bug` created after the earliest published, non-draft GitHub release, including closed issues; also shows how many remain open. Release and issue lists are limited to 1000 each, and hitting either limit makes the count unavailable.

## Screenshot baselines

Playwright compares screenshots only when `CI` is set. Baselines live in `apps/web/e2e/__screenshots__/` and must be rendered by the Ubuntu CI e2e job; never commit images rendered on another machine. This is a high-impact path: both automated reviews are needed, but they cannot see the images, so check the screens before a release. GitHub shows the image diff in the PR.

After an intended UI change, push and let e2e fail, then run `gh run download <run-id> -n playwright-report`. Copy each `<name>-actual.png` over `apps/web/e2e/__screenshots__/<name>.png`, inspect the images, and commit them.

## Outer loop & learning

- **Human judgment calls:** game-rule scenarios (`games/*/scenarios/`), protected paths (`.github/protected-paths.txt`), UI feel, plugin-contract changes, and new dependencies.
- **Fuzz regressions:** `packages/verify/src/regressions.ts` saves failing `FUZZ_GAMES` game numbers to `packages/verify/regressions/<plugin>.json` (created on first failure) for permanent replay.
- **Lessons:** See [LESSONS.md](LESSONS.md) for lessons and the promotion rule.
- **Not built:** accessibility checks in `verify:full`, CI mutation testing, and CI coverage-drop gating.

## Rollout status

| Step | Status            | Notes                                                                                                                                                |
| ---- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| V0   | Done (local & CI) | `verify:fast`, `AGENTS.md` rules, Stop + format-only PostToolUse hooks, local `verify:full` script; CI runs `pnpm verify` + `e2e`, not `verify:full` |
| V1   | Partial           | `CODEOWNERS` + `needs-human` labeler done (label-only); `REVIEW.md` rubric done; automated CI reviewer **not built**                                 |
| V2   | Partial           | `regressions.ts` replay helper done; `docs/LESSONS.md` and its promotion rule exist                                                                  |
| V3   | Partial           | `canary.test.ts` and CI screenshot comparison done; `pnpm mutate` works locally; CI mutation, a11y checks, and coverage gate **not built**           |
