# Code Review Rubric

Review the PR diff and linked issue/description against every item below.
Focus on bugs, security, and invariants—not style nitpicks.

## Checklist

- [ ] **Hidden-info leaks:** Player views, logs, traces/spans, error messages, or serialized state never expose other players' hidden hands, deck order, or secret tokens.
- [ ] **Ledger & settlement:** All point/chip transfers are zero-sum; settlement is idempotent under retries/replays; no negative or NaN/float drift.
- [ ] **Determinism:** Game rules use seeded RNG only; no `Date.now()`, `Math.random()`, or non-deterministic iteration order in rules/reducers.
- [ ] **Tests & verification:** New behavior and bug fixes have meaningful assertions; no weakened assertions, added `.skip`/`.only`/`.todo`, deleted tests, or unmotivated snapshot updates.
- [ ] **Scope creep:** Changes stay scoped to the linked issue without unrelated refactors, speculative abstractions, or extra dependencies.
- [ ] **Protected paths:** Any edits matching `.github/protected-paths.txt` are explicitly flagged as requiring human approval (`needs-human`).
- [ ] **Secrets:** No API keys, tokens, credentials, private keys, or `.env` secrets committed.
- [ ] **Money rule:** No deposits, cashouts, payments, rake, `$` signs, or debt/settle-up wording; UI uses "pool" rather than "pot" or "ante".
- [ ] **Mobile-first UI & a11y:** When UI files change, layout works on mobile viewports first with accessible semantics, labels, and contrast.
- [ ] **PR hygiene:** Description includes `Closes #N` matching the `PG-N` branch and a verification verdict block.

## When the owner must merge

Add a line that is exactly `MERGE: owner` only when the PR does one of these:

- Breaks existing behaviour on purpose: stored data, the client/server protocol, invite links or saved preferences stop working.
- Is very risky: hard to undo, or could expose hidden hands, tokens or personal data, or corrupt scores.
- Removes, skips or narrows a check (`package.json` scripts such as `verify` and `guard`, test or CI settings), or adds a dependency that the linked issue does not need.
- Changes a game rules scenario or a screenshot baseline that the linked issue does not call for.

Otherwise do not mention it.

## Output Format

List findings one per line, max 25 lines total:
`severity | file:line | problem | fix`
(Use severities `blocker`, `major`, or `minor`. If none, write `No findings.`.)

End with a final line containing **exact** verdict text:
`VERDICT: ok`
or
`VERDICT: changes needed`
