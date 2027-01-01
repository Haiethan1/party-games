import { pathToFileURL } from 'node:url';
import { createRng, rngFor, type Rng } from '@party-games/game-kit';
import { RANKS, createDeck, dealHands, parseCardId, sortCardIds, type CardId } from './cards.js';
import { DEFAULT_THIRTEEN_CONFIG } from './config.js';
import { chooseBotAction } from './bot.js';
import { initThirteenFromHands, thirteen, type ThirteenState } from './plugin.js';

const players = ['p1', 'p2', 'p3', 'p4'];
const kinds = ['any', 'quad', 'pair3', 'pair4'] as const;
type Kind = (typeof kinds)[number];
type Hands = [CardId[], CardId[], CardId[], CardId[]];
type Counts = Record<Kind, number>;
interface Stats {
  hands: Counts;
  deals: Counts;
  instantWins: number;
}

export function classifyChops(hand: readonly CardId[]): Record<Exclude<Kind, 'any'>, boolean> {
  const counts = new Map<string, number>();
  for (const id of hand) {
    const card = parseCardId(id);
    if (!card) throw new Error(`Invalid card: ${id}`);
    counts.set(card.rank, (counts.get(card.rank) ?? 0) + 1);
  }
  let run = 0;
  let pair3 = false;
  let pair4 = false;
  for (const rank of RANKS.slice(0, -1)) {
    run = (counts.get(rank) ?? 0) >= 2 ? run + 1 : 0;
    if (run >= 3) pair3 = true;
    if (run >= 4) pair4 = true;
  }
  return { quad: [...counts.values()].some((count) => count === 4), pair3, pair4 };
}

export function riffleAndCut(deck: readonly CardId[], riffles: number, rng: Rng): CardId[] {
  let cards = [...deck];
  for (let r = 0; r < riffles; r++) {
    let leftCount = 0;
    for (let i = 0; i < cards.length; i++) if (rng.int(2) === 0) leftCount++;
    const left = cards.slice(0, leftCount);
    const right = cards.slice(leftCount);
    let a = 0;
    let b = 0;
    const result: CardId[] = [];
    while (a < left.length || b < right.length) {
      const remainingLeft = left.length - a;
      const remainingRight = right.length - b;
      if (rng.int(remainingLeft + remainingRight) < remainingLeft) result.push(left[a++]!);
      else result.push(right[b++]!);
    }
    cards = result;
  }
  const cut = rng.int(cards.length);
  return [...cards.slice(cut), ...cards.slice(0, cut)];
}

export function collectPile(state: ThirteenState): CardId[] {
  if (!state.over) throw new Error('Game must be over');
  const pile = [
    ...state.history.flatMap((event) => (event.type === 'play' ? event.cards : [])),
    ...state.players.flatMap((player) => state.hands[player] ?? []),
  ];
  const deck = new Set(createDeck().map((card) => card.id));
  if (pile.length !== 52 || new Set(pile).size !== 52 || pile.some((card) => !deck.has(card))) {
    throw new Error('Pile must contain all 52 unique cards');
  }
  return pile;
}

export function playGame(initial: ThirteenState, rng: Rng): ThirteenState {
  let state = initial;
  let step = 0;
  while (!state.over) {
    const actor = state.currentTurn;
    if (!actor) throw new Error('Missing current turn');
    const actions = thirteen.legalActions(state, actor);
    const action = chooseBotAction(thirteen.viewFor(state, actor), actions, rng.int);
    state = thirteen.apply(state, action, actor, { seed: state.seed, step: step++, at: 0 });
  }
  return state;
}

function emptyStats(): Stats {
  return {
    hands: { any: 0, quad: 0, pair3: 0, pair4: 0 },
    deals: { any: 0, quad: 0, pair3: 0, pair4: 0 },
    instantWins: 0,
  };
}
function record(stats: Stats, hands: Hands, state: ThirteenState): void {
  const found = hands.map((hand) => {
    const chop = classifyChops(hand);
    return { any: chop.quad || chop.pair3 || chop.pair4, ...chop };
  });
  for (const kind of kinds) {
    stats.hands[kind] += found.filter((hand) => hand[kind]).length;
    if (found.some((hand) => hand[kind])) stats.deals[kind]++;
  }
  if (Object.keys(state.instantWins).length > 0) stats.instantWins++;
}
function dealRoundRobin(deck: readonly CardId[]): Hands {
  const hands: Hands = [[], [], [], []];
  deck.forEach((card, i) => hands[i % 4]!.push(card));
  return hands.map((hand) => sortCardIds(hand, DEFAULT_THIRTEEN_CONFIG.suitOrder)) as Hands;
}

export function simulate(
  seed: string,
  deals: number,
  riffles: number,
): { today: Stats; table: Stats } {
  if (!Number.isSafeInteger(deals) || deals < 1 || !Number.isSafeInteger(riffles) || riffles < 0)
    throw new RangeError('Deals must be positive and riffles non-negative integers');
  const today = emptyStats();
  const table = emptyStats();
  const shuffleRng = createRng(`${seed}:table-shuffle`);
  const botRng = createRng(`${seed}:bots`);
  let state = initThirteenFromHands(
    dealHands(rngFor(`${seed}:warmup`, 0), DEFAULT_THIRTEEN_CONFIG.suitOrder),
    undefined,
    players,
  );
  for (let i = 0; i < deals; i++) {
    const uniformSeed = `${seed}:today:${i}`;
    const uniformHands = dealHands(rngFor(uniformSeed, 0), DEFAULT_THIRTEEN_CONFIG.suitOrder);
    record(
      today,
      uniformHands,
      initThirteenFromHands(uniformHands, undefined, players, uniformSeed),
    );
    state = playGame(state, botRng);
    const leader = state.rankings?.[0];
    if (!leader) throw new Error('Missing winner');
    const hands = dealRoundRobin(riffleAndCut(collectPile(state), riffles, shuffleRng));
    state = initThirteenFromHands(hands, { leader }, players);
    record(table, hands, state);
  }
  return { today, table };
}

function main(): void {
  const seed = process.argv[2] ?? 'chop-odds-277';
  const deals = Number(process.argv[3] ?? '100000');
  const riffles = Number(process.argv[4] ?? '3');
  const result = simulate(seed, deals, riffles);
  console.log(`Seed: ${seed}; deals per style: ${deals}; riffles: ${riffles}`);
  for (const [name, stats] of Object.entries(result)) {
    console.log(`\n${name}: instant-win deals ${stats.instantWins}/${deals}`);
    for (const kind of kinds)
      console.log(
        `${kind}: hands ${((100 * stats.hands[kind]) / (4 * deals)).toFixed(2)}% (${stats.hands[kind]}/${4 * deals}); deals ${((100 * stats.deals[kind]) / deals).toFixed(2)}% (${stats.deals[kind]}/${deals})`,
      );
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
