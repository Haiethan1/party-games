# Thirteen chop odds

Run `node --import tsx games/thirteen/src/chop-odds.ts chop-odds-277 100000 3`.
Arguments are seed, deals per style, and riffles; those values are also the defaults.
The sample contains 100,000 deals (400,000 hands) per style. As a rough guide,
independent-deal binomial 95% margins are at most 0.31 percentage points for
per-deal rates; hands within a deal and successive table-shuffle deals are
correlated, so actual uncertainty can differ.

| Breaker held        | Today per hand | Today per deal | Table per hand | Table per deal |
| ------------------- | -------------: | -------------: | -------------: | -------------: |
| Any                 |         11.60% |         38.01% |         10.58% |         35.27% |
| Quad                |          3.46% |         12.95% |          3.00% |         11.32% |
| 3 consecutive pairs |          8.30% |         28.92% |          7.69% |         27.10% |
| 4 consecutive pairs |          0.98% |          3.82% |          0.85% |          3.36% |

With 12 riffles, table-shuffle “any” rates move toward today’s: 11.68% per hand
and 38.24% per deal.

A chop hand holds a quad, three consecutive pairs, or four consecutive pairs;
2s cannot appear in pair runs. A four-pair run also counts as a three-pair run,
so categories overlap. Instant wins are not themselves chops. Instant-win deals
are still counted as dealt, although no chop can be played: 3,023 today and 2,821
with the table shuffle.

Today uses the game's seeded dealer. The candidate chains games played by the
existing bots, not humans, with the previous winner leading. Its pile contains
played cards in play order, followed by unplayed cards in seat order. It applies
three Gilbert-Shannon-Reeds riffles (binomial split and proportional drops),
then a uniformly random cut at one of the 52 positions, and deals one card at a
time around the table. The initial uniform deal seeds the chain and is excluded
from the table statistics. This is a model for comparison, not a game change.
