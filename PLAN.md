# party-games — Plan

Online versions of real-life party games (Challenge 24, 13, more later) for friends. Deliberately over-engineered as a learning project: Docker, Kubernetes, OpenTelemetry/Grafana, GitOps, load + chaos testing.

## Decisions

- One monorepo, one platform, many games as plugins.
- Frontend: React + Vite + Tailwind + Motion. **Mobile-first** (most friends join from phones). UI quality is first-class: design tokens + minimal ui-kit exist before any game screen (phase 1); use ui-ux-pro-max / ui-styling skills.
- Backend: Node + TypeScript, WebSocket (Socket.IO), server-authoritative. Hand-rolled rooms (not Colyseus) for learning.
- Hosting: dev on the PC; production on the user's Ugreen NAS (Docker installed; model/RAM/CPU arch unchecked) or a Raspberry Pi, undecided. Images multi-arch (amd64 + arm64). Publishing is by Cloudflare quick tunnel; play is guest-only (display name, no accounts, decided 2026-12-14).
- **Points, not gambling.** Per lobby, zero-sum, gone when the lobby closes; no group leaderboard. The platform never handles money: no deposits, cashouts, payment integration, rake, or in-app dollar conversion. Friends may treat points as money off-site; the platform does not facilitate it. Adults, no public discovery. UI wording avoids casino/finance language (say "pool", not "ante/pot"; no "$"; no debt list, "who owes whom", or settle-up export). Short terms: points have no cash value. Not legal advice; see a lawyer before ever going public.

## Workflow

Issue-per-change, branches and commits `PG-<issue>`, PRs into `develop` close their issue, `develop` -> `main` is a release. See [AGENTS.md](AGENTS.md) and [docs/RELEASING.md](docs/RELEASING.md). Roadmap: umbrella issue #1.

## Layout

```
packages/platform   rooms, lobby, reconnect, auth, ledger, telemetry
packages/game-kit   shared engine primitives (Deck, TurnOrder, Pool, Banker/Dealer, settle helpers)
packages/ui-kit     design system + table components (Card, Hand, Staging tray, Pool, Timer, Seat)
packages/verify     verification harness: contract tests, fuzz bots, invariants, fixtures
games/challenge24   rules (server) + UI (client)
games/thirteen      rules (server) + UI (client)
apps/web            hub site (React SPA)
apps/server         WebSocket server, loads game modules
deploy/             Dockerfiles, compose, k8s manifests, Grafana dashboards
```

## Shared building blocks

**UI (ui-kit):** Card, Hand (fan layout, auto-sort, drag-to-reorder, multi-select), **staging tray / pre-move**, Pool, Timer, Seat/PlayerBadge, Dealer chip, Scoreboard, Toasts. Touch drag, keyboard accessible.

- Pre-move: queued selection is browser-only, nothing leaks. Mobile browsers suspend background tabs, so a queued auto-play may never fire. Every action carries a **state version**; the server rejects stale ones. Alternative if needed: keep pre-moves server-side as private state (covered by the leak tests).
  **Engine (game-kit):** seeded Deck/shuffle, zones, TurnOrder, **Pool** (stakes in, payout out), **Banker/Dealer role**, settle helpers. All points movement goes through the ledger. Pool must be empty at round end; an abandoned game refunds the pool.

## Game plugin contract (draft v2)

Server: `init(seed, config)`, `validate(state, action, actor)`, `apply(state, action, actor)`, `legalActions(state, actor)`, `isTerminal(state)`, `viewFor(state, playerId)`, `settle(finalState) -> pointDeltas` (platform asserts sum is 0), player count, timers.

- **Simultaneous / real-time games (Challenge 24):** "fastest correct answer" is ordered by server arrival time.
- **System actions:** timer expiry, disconnect, auto-pass, abandonment are logged as actions, with time passed in as an input, so replay from (seed + log) is deterministic.
- Invariants are per game (52-card conservation only for full-deck games).
  Client: React component receiving `view` and `send(action)`. Revisit when game #3 arrives.

## Verification loop (phase 1, before any game)

Full design: [docs/VERIFICATION.md](docs/VERIFICATION.md) (inner agent loop, CI + reviewer agent, async human approval queue, learning loop, who-verifies-the-verifier).
Goal: trust AI-written code without reading every line. `pnpm verify` is the gate for humans, agents and CI.

- **Static:** strict TypeScript, lint, format.
- **Deterministic:** seeded RNG; any game replays from (seed + action log). Seed is per-game, from a secure source, never sent to clients before game end.
- **Contract suite per plugin:** only legal actions accepted; `settle()` sums to zero; pool ends empty; per-game card invariants; **no hidden-info leaks**: for every player's view, compute which card IDs it reveals and assert none are private. Also assert nothing private reaches logs, spans, error messages or history/replay endpoints.
- **Rules correctness is independent of the AI:** human-approved scenario tables for each game, in protected paths (CODEOWNERS) agents cannot change without review. Invariants and fuzzing check conservation, not whether the rules are right.
- **Property-based + fuzz bots:** thousands of random games per run; failures print the seed.
- **Anti-cheating-the-tests:** mutation testing (Stryker) on rules code from phase 1; coverage floor; CI flags deleted or skipped tests.
- **Integration:** real server + WebSocket clients, including reconnect mid-game and stale-version actions.
- **UI:** Playwright at phone + desktop viewports, screenshot diffs (pinned fonts and browser image so diffs aren't flaky), accessibility checks.
- **CI:** GitHub Actions runs verify on every PR; merge blocked on red.
- **Agent workflow:** write the check first; work isn't done until verify is green; a separate reviewer agent (code-review) reads each PR; optional Claude Code Stop hook runs verify.

## Phases (each ends playable + observable)

1. **Skeleton + verify:** Monorepo, pnpm verify, CI, seeded RNG, plugin contract suite, design tokens + minimal ui-kit, Postgres in compose, rate limiting, rooms (create/join, reconnect), Challenge 24 (no pool yet), Docker + compose. Tailnet-only access.
2. **Telemetry:** OTel -> Collector -> Prometheus/Loki/Tempo -> Grafana in compose. Redact game state from logs and spans.
3. **UI foundation:** Full ui-kit: Card, Hand (sort/drag/select), staging tray, Pool, Timer, Seat. Phone + desktop screenshot checks.
4. **Per-lobby points:** settle() hook and running scores per lobby (#95), Pool for Challenge 24. (The group ledger and invite login built here were dropped for guest play, #111.)
5. **Game 13:** Human-approved scenario tables, rules, bot players, card UI.
6. **Split services:** lobby-api + game-server, Redis (room registry), write-ahead action log, rebuild rooms after pod crash.
7. **Kubernetes:** k3d locally, then k3s on the Pi or NAS. Tailscale operator ingress, probes. HPA/PDB as exercises only (single node).
8. **GitOps / CI:** GitHub Actions -> GHCR (multi-arch) -> Argo CD/Flux, sealed-secrets/SOPS, cert-manager, OpenTofu.
9. **Hardening:** k6 load tests, chaos (kill pods mid-game), replays, OIDC option.

## Hosting notes

- Full Prometheus/Loki/Tempo/Grafana + k3s + Postgres + Redis wants roughly 3 GB+: comfortable on an 8 GB Pi 5 or a NAS, tight on 4 GB. Use an SSD, not an SD card. Fallbacks: Grafana on the PC, or Grafana Cloud free tier.
- Verify that Tailscale Funnel carries WebSockets before relying on it.

## Delegation

- agy (Gemini): Dockerfiles, compose stack, Grafana dashboard JSON, k6 scripts, lobby UI scaffolding, card-face SVGs / visual directions, first drafts of scenario-table tests from human-approved specs.
- Claude: plugin interface, room-affinity routing, reconnect logic, hidden-hand filtering, ledger + settlement, k8s manifest review, final UI review.

## Open questions

- 13 rule variant and payout rules (user decides later; plugin keeps them configurable).
- NAS vs Pi for production (check NAS CPU arch and RAM).
