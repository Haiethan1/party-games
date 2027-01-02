# Thirteen (13 / Tiến Lên) Rules & Config Defaults

Plugin ID: `thirteen` (`@party-games/thirteen`).

## Overview

- **Players:** Fixed 4 players (`minPlayers: 4`, `maxPlayers: 4`).
- **Deck:** Standard 52-card deck, 13 cards dealt to each player using deterministic seeded RNG (`rngFor(seed, 0)`).
- **Card IDs:** `<rank><suitCode>` where ranks are `3..10, J, Q, K, A, 2` and suit codes are `S` (spades), `C` (clubs), `D` (diamonds), `H` (hearts), e.g., `3S`, `10H`, `AD`.
- **Rank order (low to high):** `3 < 4 < 5 < 6 < 7 < 8 < 9 < 10 < J < Q < K < A < 2`.
- **Suit order (low to high, default):** `spades < clubs < diamonds < hearts`.
- **Card strength:** Rank first, then suit.

## Deal & Instant Win

Immediately after dealing, before any play begins, each hand is checked for an instant win:

- **13-card straight:** One card of every rank (`3` through `2`).
- **Four 2s.**
- **5 consecutive pairs** (`3..A`).
- **6 pairs:** At least six disjoint pairs of matching rank (`sum(floor(count[rank] / 2)) >= 6`, so a quad counts as 2 pairs and a triple counts as 1 pair).

Every player who qualifies wins, the game enters terminal state (`over: true`), and each non-winner pays each winner `instantWinPerOpponent` points (default `3`: one winner is `+9` / `-3` / `-3` / `-3`, two winners `+6` / `+6` / `-6` / `-6`).

Several winners are ordered by hand type (four 2s, straight, 5 consecutive pairs, 6 pairs), then by their highest paired card (the top of the run for 5 consecutive pairs, the highest card for a straight), rank then suit. The first of them takes first place.

## First Play & Trick Flow

- The holder of `3S` (3 of spades) leads the very first trick, and the first play **must include `3S`** (in any valid combo).
- In later games in the same lobby the previous winner leads with any combo. Any seat change (join, leave, reorder, bot added or removed) goes back to the `3S` rule.
- On subsequent tricks, the trick winner leads with any valid combo.
- **Leading:** The leader cannot pass.
- **Following:** Players take turns clockwise in seat order. A player must either play a combo that beats the current trick play, or `pass`.
- **Pass lockout & 4-pair exception:** A player who passes is locked out for the remainder of the trick until the trick resets—**except** for the top breaker (`pair_run_4`, 4 consecutive pairs), which a passed player may still play on their turn whenever it legally beats the current play (and they have not already declined that exact play).
- **Trick reset:** Once all other active players have passed (or cannot beat the play), the last player to play wins the trick and leads the next trick. If that trick winner has already emptied their hand, the lead passes to the next active player in seat order.

## Valid Combinations

- **Single (`single`):** 1 card.
- **Pair (`pair`):** 2 cards of the same rank.
- **Triple (`triple`):** 3 cards of the same rank.
- **Quad (`quad`):** 4 cards of the same rank.
- **Run (`run`):** 3 to 12 cards of consecutive ranks (`3..A`). **`2` is never allowed in a run; Ace is high only (no wraparound).**
- **Pair-run (`pair_run_3`, `pair_run_4`):** 3 or 4 consecutive ranks, each as a pair (6 or 8 cards). **`2` is never included.**

To beat the current play normally, a play must have the **same combo kind and length** and a **strictly higher top card** (rank then suit of the highest card).

## Breakers

Special combos can beat `2`-combos and lower breakers according to `breakerRules`:

- **`pair_run_3`** (3 consecutive pairs) beats a single `2`.
- **`quad`** (four of a kind) beats a single `2` or a pair of `2`s.
- **`pair_run_4`** (4 consecutive pairs) beats a single `2` or a pair of `2`s (nothing beats a triple), and also beats `pair_run_3` and `quad`.
- **Breaker ladder (low to high):** `pair_run_3 < quad < pair_run_4`. A higher tier beats any lower tier; same-tier breakers compare by top card.

## Winning, Knock-Out, & Scoring (Points Only)

All settlements are integer point deltas summing to `0` (`settle(state)`).

- **Winning order:** Players leave active play as their hands become empty, earning 1st, 2nd, and 3rd place; the last remaining player takes 4th.
- **Knock-out:** When the 1st-place player empties their hand, any opponent who has not played a single card (`hasPlayed === false`) is immediately knocked out (frozen) and ranked below all non-knocked-out players (ties broken by seat order). Remaining active players continue play if 2 or more remain to decide 2nd/3rd.
- **Base payouts:**
  - Normal (0 knock-outs): 4th pays 1st `basePayouts.fourthToFirst` (`2`); 3rd pays 2nd `basePayouts.thirdToSecond` (`1`).
  - With knock-outs: each knocked-out player pays 1st `basePayouts.fourthToFirst * knockoutMultiplier` (`2 * 1 = 2` by default, so a knocked-out player pays the normal amount plus held-2 penalties). If exactly 1 player was knocked out, 3rd still pays 2nd `basePayouts.thirdToSecond` (`1`). If 2 or 3 players were knocked out, no 3rd-to-2nd payment applies.
- **Held 2s at game end:** `penalties.blackTwo` (`1`) per black `2` and `penalties.redTwo` (`2`) per red `2`, paid to whoever beat the holder. Knocked-out players pay 1st. The last player holding cards pays the last player who went out. With 2 or more knock-outs the automatic 2nd pays nothing for 2s.
- **Breaker-on-2 transfer:** Whenever a breaker beats a non-breaker combo containing `2`s, the broken player immediately records a transfer to the breaker's player for **every `2` played in the trick** (`1` per black `2`, `2` per red `2`); whoever played the earlier `2`s pays nothing. **Chop-on-chop** moves that debt up and adds `chopBonus` (`2`) for each chop beaten: the player just chopped pays the whole amount to the new chopper, and only the latest chopper collects. Chops with no `2` underneath pay nothing. A player whose chopped play was their last card pays nothing and keeps their placing; earlier debts stand, and chopping that chop still pays. All transfers fold into `settle()`.

## Actions & System Contract

- **Player actions:** `{ type: 'play', cards: string[] }`, `{ type: 'pass' }`.
- **`legalActions(state, actor)`:** Enumerates legal plays for `currentTurn` (interleaving singles, pairs, triples, quads, pair-runs, and runs, capped at `MAX_LEGAL_ACTIONS = 64`) plus `pass` when legal.
- **System actions:** Only `system/timeout` is accepted (matching `challenge24`). On timeout, `currentTurn` auto-passes if legal, otherwise plays the lowest legal card/combo. `system/disconnect`, `system/reconnect`, and `system/abandon` are rejected.
- **Hidden info:** `secretsOf(state, player)` returns the card IDs in `player`'s hand; `viewFor(state, player)` never exposes `seed` or other players' hands.

## Config Defaults (`DEFAULT_THIRTEEN_CONFIG`)

| Option                        | Default                                                                                          | Description                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| `suitOrder`                   | `['spades', 'clubs', 'diamonds', 'hearts']`                                                      | Suit strength low to high                             |
| `breakerRules.ladder`         | `['pair_run_3', 'quad', 'pair_run_4']`                                                           | Breaker hierarchy low to high                         |
| `breakerRules.beatsTwoCombos` | `{ pair_run_3: ['single_2'], quad: ['single_2', 'pair_2'], pair_run_4: ['single_2', 'pair_2'] }` | Which 2-combos each breaker beats                     |
| `instantWinPerOpponent`       | `3`                                                                                              | Points each opponent pays instant-win winner          |
| `knockoutMultiplier`          | `1`                                                                                              | Multiplier on `fourthToFirst` for knocked-out players |
| `penalties.blackTwo`          | `1`                                                                                              | Points per black `2` (`2S`, `2C`)                     |
| `penalties.redTwo`            | `2`                                                                                              | Points per red `2` (`2D`, `2H`)                       |
| `basePayouts.fourthToFirst`   | `2`                                                                                              | Base payment from 4th place to 1st place              |
| `basePayouts.thirdToSecond`   | `1`                                                                                              | Base payment from 3rd place to 2nd place              |

## Bot Players

- **Lobby setup:** The host can add or remove bots (`Bot 1`..) in the lobby before starting (up to 4 total seats). Bots count toward the 4-player start requirement, have no seat token (cannot reconnect), and are excluded from connected-human counts.
- **Hidden-info isolation:** `thirteen.bot(view, legalActions, rng, difficulty?)` calls `chooseBotAction(...)` using only that bot's own `ThirteenView` and legal actions—never raw game state or other players' hands.
- **Turn execution:** The server schedules bot moves on an ~900 ms delay and submits them through the normal versioned `RoomManager.submit` pipeline.
- **Ledger exclusion:** Rooms with bots report `manager.hasBots(code) === true` so future points-ledger hooks skip bot matches.
