# Thirteen Bot Difficulties

Casual rooms and practice games support three bot difficulty levels: **Easy**, **Normal** (default), and **Hard**.

- **Easy**: takes an immediate winning play if legal; otherwise, with a seeded ~50% chance, picks a random legal action, else plays Normal.
- **Normal**: the original greedy heuristic (unchanged, identical RNG consumption).
- **Hard**: scores each legal play (and pass when following) against a memoized minimum-combo hand plan over rank counts (singles, pairs, triples, quads, runs, and pair-runs), valuing 2s, high cards, and breakers as control, avoiding breaking combos unnecessarily, reacting to public opponent card counts (including avoiding low single leads into a 1-card opponent and spending 2s when someone is close to winning or holding 2s risks points), and using public `hasPlayed` to avoid getting knocked out.

All levels inspect only the bot's own `ThirteenView` (own hand plus public table info) and choose exclusively from the supplied `legalActions`. Decisions are deterministic and seeded via `rngFor(seed, version)`. Each bot's difficulty is saved with room state and archived in `finished_games` under `bots` for reproducible replays (`apps/server/src/replay-cli.ts`).

## Comparing policies

Run:

```sh
node --import tsx games/thirteen/src/bot-compare.ts [seed] [deals]
```

Defaults are `bot-compare-311` and `500`. Each non-instant-win deal is played four times per tested policy (Hard vs 3× Normal, then Easy vs 3× Normal), rotating the tested policy through all four seats on the exact same deal. Neutral mean finish position is `2.500` (lower is better).

### Measured results (`bot-compare-311`, 500 deals)

480 played deals (20 instant-win deals skipped), 4 seat rotations each = 1,920 games per policy:

| Policy vs 3× Normal | Mean finish | 1st | 2nd | 3rd | 4th | Decisions | Mean time | p95 time | Max time |
| ------------------- | ----------: | --: | --: | --: | --: | --------: | --------: | -------: | -------: |
| Hard                |       2.274 | 655 | 461 | 426 | 378 |    22,215 |  0.0055ms | 0.0168ms | 0.3905ms |
| Easy                |       2.987 | 260 | 321 | 522 | 817 |    27,588 |  0.0006ms | 0.0018ms | 0.0568ms |

Wall-clock decision times are reported only by the CLI script; `games/thirteen/src/bot-compare.test.ts` checks deterministic finish ordering and repeatability.
