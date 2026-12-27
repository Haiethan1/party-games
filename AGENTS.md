# AGENTS.md: party-games

Instructions for AI coding agents (Claude Code, Antigravity/Gemini, etc.). `CLAUDE.md` imports this file.

Online versions of real-life party games (Challenge 24, 13, ...) for a friend group. Design: [PLAN.md](PLAN.md). Verification loop: [docs/VERIFICATION.md](docs/VERIFICATION.md). Releases: [docs/RELEASING.md](docs/RELEASING.md). Workflow: develop and try changes in Docker on the dev PC; only then does the NAS get them (RELEASING.md, "Day to day"). Roadmap: umbrella issue #1.

## Conventions

- **Every change has a GitHub issue.** If none exists, create one first (link it to the umbrella #1).
- **Branch:** `PG-<issue>` or `PG-<issue>-ShortName` (e.g. `PG-12`, `PG-12-RoomReconnect`).
- **Commits:** subject starts with the same `PG-<issue>` (e.g. `PG-12: Add reconnect tokens`).
- **PR into `develop`** closes its issue: `Closes #N` in the description. Merging `develop` into `main` is a release (see docs/RELEASING.md).
- CI enforces all of this (`branch-and-commit-names`, `linked-issue`, `build-and-test`). Don't edit `scripts/check-naming.sh` or workflows to get around it.
- Mark progress by closing issues. #1 lists the releases, and each release issue's "Up next" list sets the order; edit them only when the owner asks.
- Backlog lives in GitHub issues (`gh issue list`).

## Commands

- `pnpm install`: install workspace dependencies.
- `pnpm dev:server`: run the Socket.IO server locally on port 3001.
- `pnpm dev:web`: run the Vite web app locally on port 5173.
- `docker compose up --build`: run Postgres, server, and web behind nginx on `127.0.0.1:8080` (see [docs/RUNNING.md](docs/RUNNING.md)).
- `pnpm verify:fast`: run typecheck, lint, format check, and unit tests in sequence (fail fast).
- `pnpm coverage`: run `vitest run --coverage` (`text-summary` reporter, no thresholds).
- `pnpm e2e`: run Playwright end-to-end tests for `@party-games/web` (starts server + web app on ports 3101 and 4173).
- `pnpm verify:full`: run `verify:fast`, contract suites with `FUZZ_GAMES=5000`, `coverage`, and `e2e` in order (prints per-tier status and `verify:full: PASS|FAIL|INCOMPLETE`, exiting 0, 1, or 2). `pnpm mutate` (~1h) and `pnpm smoke` (needs Docker) stay separate manual commands.
- `pnpm verify`: run the CI verification gate (aliases `pnpm verify:fast`).
- `pnpm smoke`: smoke-test the running Docker stack (`docker compose up -d --build` first). Required, together with the owner's manual QA, before any NAS update; agents never update the NAS themselves.
- `pnpm replay -- [--base origin/develop] [--games N] [--ci]`: compare seeded game behavior against the merge base (default 1000 games per game).
- `pnpm guard`: inspect the git diff against `origin/develop` for potential test-weakening changes.
- Local hooks only cover Claude Code and Antigravity (configured in `.claude/settings.json` and `.agents/hooks.json`; other tools and humans get none, and the Antigravity hooks miss edits made through shell commands), so CI is the gate. PostToolUse formats edited files; Stop runs `pnpm verify:fast`, then the test-weakening guard (blocks until findings are fixed or explained on a `TEST-CHANGES: <why>` line).

## Money rule

The platform never handles money: no deposits, cashouts, payments, rake, or dollar amounts. Points have no cash value. UI wording: "pool", not "pot/ante"; no "$"; no debt list or settle-up export.

## Agent loop rules

- Never weaken the suite to get green: don't delete or loosen an assertion, skip a test, or re-approve a snapshot unless the issue calls for it, and say why in the PR.
- A bug fix ships with a test that fails on the old code.
- Write the failing test or invariant first. Stuck after 3 attempts: stop and report.
- No hardcoded stand-ins for missing plumbing. If the right fix needs something that doesn't exist yet, say so and stop.
- Blocked on the owner? Say so in one line and end with `NEEDS-OWNER: <what you need>`.
- Turn corrections into checks: propose a rule, a test, or a CI check (prefer the check).
- Definition of done: `pnpm verify` green and its verdict in the PR description.

## Protected paths and review

- Protected path globs live in `.github/protected-paths.txt` (mirrored in `.github/CODEOWNERS`).
- High-impact paths (logins, secrets, stored data, releases) are listed in `.github/high-impact-paths.txt`; a PR touching one needs two independent reviews against `REVIEW.md`.
- Any PR touching a protected path gets the `needs-human` label; the agent must NOT merge it—stop and report `NEEDS-OWNER: <reason>`.
- Agents must never apply a `human-approved` or `test-change-ok` label.
- A PR that changes the ledger, auth, hidden-card views, stored data or deploy files may merge, but needs a
  `## Check before release` section: what changed, how to check it, any deploy step.
- Every PR needs the owner's approval. The owner's agents merge the owner's own PRs with `gh pr merge --admin` (only with all checks green, and where the rules above allow), and never merge or approve a contributor's PR.
- Owner-side, before merging any PR: it is reviewed against `REVIEW.md` and fixed until the review ends with `VERDICT: ok`. Contributors skip this: run `pnpm verify` and open the PR for the owner to review.
- Never commit personal setup (tool names you alone use, home-folder paths, tokens). Put it in `CLAUDE.local.md` or another `*.local.*` file.
- Never merge a PR whose reviewer verdict is `changes needed` or `unknown`.
