# Thirteen Scenario Tables

Human-reviewable test cases derived from `games/thirteen/RULES.md`.

## Card Notation

Cards are `<rank><suit>`: ranks `3..10, J, Q, K, A, 2` and suits `S` (spades), `C` (clubs), `D` (diamonds), `H` (hearts). Example: `3S`, `10H`, `2D`.

## File Guide

- `combos-and-beating.json`: `classify` checks combo kind/top card (`null` = invalid); `beats` checks if `next` beats `prev`.
- `chops-and-chop-on-chop.json`: `beats` for breakers vs `2`s/breakers, plus `play` sequences verifying chop transfers, chop-on-chop, and `pair_run_4` pass-lockout override.
- `knock-out.json`: `play` sequences where 1, 2, or 3 players have not played when 1st goes out, checking `knockedOut`, `rankings`, `over`, and `payouts`.
- `payouts-settlement.json`: `play` sequences verifying base payouts, held-`2` penalties, and chop transfers folding into `settle()`. All `payouts` sum to `0`.
- `instant-wins.json`: `detect` for single hands and `deal` for 4-seat deals, checking `instantWinner`, `instantWinReason`, `over`, and `payouts`.

## Reviewing a Case

1. Read `name` for the plain-English rule being tested.
2. Check `hands` / `cards` / `actions` against `RULES.md`.
3. Verify `expected` (`payouts` always `[p1, p2, p3, p4]` summing to `0`).
