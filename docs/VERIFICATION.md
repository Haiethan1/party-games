# Verification loop design

Goal: be able to trust AI-written code and builds without reading every line, with a human approving only the things that need human judgment.

Grounding: this follows what Anthropic has published (Claude Code best practices; engineering posts on long-running agent harnesses). Two ideas carry most of the weight: (1) give the agent a runnable check so it knows when it is done, and (2) separate the agent that generates from the agent that evaluates, because self-evaluation tends toward confident praise. Anthropic's internal setup isn't public, so don't assume more than that. Verify the details against the original posts before relying on them.

## Three loops, plus a learning loop

```
INNER (agent, minutes)      write check first -> implement -> verify:fast -> fix -> repeat
MIDDLE (per PR, CI)         verify:full + independent reviewer agent -> findings -> fix
OUTER (human, async)        approval queue for judgment calls -> approve / deny / comment
LEARNING (after any fail)   failure -> regression test | new invariant | written lesson (human-approved)
```

### Inner loop: the agent checks itself

- `pnpm verify:fast` (types, lint, unit, contract suite, a few hundred fuzz games): target under 60 seconds.
- A Claude Code **Stop hook** runs it and refuses to let the agent finish while it is red (Claude Code stops blocking after 8 consecutive blocks, so an impossible check can't loop forever). A PostToolUse hook does format + typecheck after edits. Antigravity runs the same two scripts from `.agents/hooks.json`.
- Rule for agents (in the repo's CLAUDE.md): write the failing test or invariant first; never weaken, skip or delete a test to get green; stuck after 3 attempts means stop and report.
- Long tasks use a progress file and a feature list (JSON, agent may flip only `passes`), so a fresh session can pick up cold.

### Middle loop: CI and an independent reviewer

- `pnpm verify:full`: everything in fast, plus 5,000+ fuzz games, mutation testing on rules code, WebSocket integration with reconnects, Playwright phone + desktop screenshots, accessibility checks.
- CI also fails on: deleted or skipped tests, coverage dropping, edits to protected paths without code-owner approval.
- **Reviewer agent** (a different agent, fresh context, read-only, never the author): reads the diff and the code it touches against a written rubric (hidden-info leaks, ledger zero-sum, determinism, scope creep, did the tests actually assert something). Posts findings as PR comments. The author agent fixes and re-runs.
- Rubric lives in the repo (REVIEW.md) so it improves over time.

### Outer loop: human in the loop, asynchronous

You are not a gate on every PR. You are the gate on judgment calls:

| Needs you                                                                                                             | Why                                                                              |
| --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Scenario tables for game rules (13, 24)                                                                               | You are the source of truth for how the game is played; the AI can't verify this |
| Anything in protected paths (CODEOWNERS): scenario tables, ledger/settle code, hidden-info filtering, auth, CI config | High blast radius                                                                |
| UI look and feel (screenshots attached to the PR)                                                                     | Taste can't be tested                                                            |
| Plugin-contract changes, new dependencies                                                                             | Long-term cost                                                                   |
| Reviewer agent flagged something it can't resolve                                                                     | Disagreement between agents                                                      |

Everything else (green verify + reviewer pass + not in a protected path) can auto-merge once you trust the loop; start with approving everything, then relax per category as the metrics earn it. Mechanism: GitHub PR with a `needs-human` label and a short summary written by the agent (what changed, evidence it works, what it's unsure about). Approve, deny, or comment from your phone; a push notification pings you when something is waiting.

### Learning loop: errors become durable knowledge

Every red verify, reviewer finding, or human denial gets triaged into exactly one of:

1. **Regression test:** a real bug becomes a permanent test. Fuzz failures save their seed to `packages/verify/regressions/`, so the exact game replays forever.
2. **New invariant or lint rule:** if the mistake could recur in other places (e.g. a card ID leaked in a log), encode it as a check in the contract suite.
3. **Written lesson:** conventions and gotchas go in `docs/LESSONS.md` as: the fact, the evidence (test, seed, PR link), why it matters, how to apply. Short ones are promoted into CLAUDE.md.

The agent proposes the lesson as a PR; **you approve it**, so wrong "facts" don't get baked in. Lessons without evidence are rejected. Periodically prune stale ones.

## Who verifies the verifier

- **Mutation testing** (Stryker): mutate the rules code; if tests still pass, the tests are weak.
- **Canary bugs:** a meta-test deliberately injects known bugs (leak a hand, break zero-sum, break determinism) and asserts verify goes red. If it doesn't, the harness is broken.
- **Independence:** game-rule truth comes from your approved scenario tables, not from AI-written tests.
- **Metrics (tracked, even in a text file at first):** bugs found after merge ("escaped"), flaky test rate, mutation score, verify runtime, share of PRs the reviewer caught something real in.

## Rollout

| Step | When            | What                                                                             |
| ---- | --------------- | -------------------------------------------------------------------------------- |
| V0   | Phase 1 start   | `verify:fast`, CLAUDE.md rules, Stop + PostToolUse hooks, CI running verify:full |
| V1   | Phase 1         | Reviewer agent on PRs, CODEOWNERS + protected paths, `needs-human` flow          |
| V2   | First game done | Regression corpus + LESSONS.md loop                                              |
| V3   | Phase 4-5       | Mutation testing in CI, canary bugs, metrics                                     |

Anything in V0 must exist before the first game rule is written.
