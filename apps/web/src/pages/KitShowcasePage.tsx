import { useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Hand,
  Panel,
  Pool,
  Scoreboard,
  Seat,
  StagingTray,
  Timer,
  compareThirteenByRank,
  compareThirteenBySuit,
  makeCard,
  type HandSortOption,
  type PlayingCard,
} from '@party-games/ui-kit';

const INITIAL_THIRTEEN_HAND: PlayingCard[] = [
  makeCard('3', 'spades'),
  makeCard('2', 'hearts'),
  makeCard('7', 'clubs'),
  makeCard('A', 'spades'),
  makeCard('5', 'diamonds'),
  makeCard('K', 'hearts'),
  makeCard('4', 'spades'),
  makeCard('10', 'diamonds'),
  makeCard('8', 'hearts'),
  makeCard('J', 'clubs'),
  makeCard('6', 'diamonds'),
  makeCard('Q', 'spades'),
  makeCard('9', 'clubs'),
];

const SORT_OPTIONS: readonly HandSortOption[] = [
  { id: 'rank', label: 'Rank (13)', comparator: compareThirteenByRank },
  { id: 'suit', label: 'Suit', comparator: compareThirteenBySuit },
];

const TIMER_DURATION_MS = 30_000;

/** Dev-only UI Kit showcase for card-game table components at mobile and desktop viewports. */
export function KitShowcasePage() {
  const [hand, setHand] = useState<PlayingCard[]>(INITIAL_THIRTEEN_HAND);
  const [selectedIds, setSelectedIds] = useState<string[]>(['AS', 'KH']);
  const [stateVersion, setStateVersion] = useState<number>(3);
  const [stagedCards, setStagedCards] = useState<PlayingCard[]>([
    makeCard('7', 'clubs'),
    makeCard('7', 'diamonds'),
  ]);
  const [stagedAtVersion, setStagedAtVersion] = useState<number | null>(3);
  const [poolPoints, setPoolPoints] = useState<number>(120);
  const [lastAction, setLastAction] = useState<string>('Ready');
  const [deadlineMs, setDeadlineMs] = useState<number>(() => Date.now() + TIMER_DURATION_MS);

  const selectedCards = useMemo(
    () => hand.filter((c) => selectedIds.includes(c.id)),
    [hand, selectedIds],
  );

  const handleStageSelected = () => {
    if (selectedCards.length === 0) {
      return;
    }
    setStagedCards(selectedCards);
    setStagedAtVersion(stateVersion);
    setLastAction(`Staged ${selectedCards.length} card(s) at v${stateVersion}`);
  };

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-3.5 py-6 sm:px-6 sm:py-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Badge variant="accent">Dev Showcase</Badge>
          <h1 className="mt-1.5 font-display text-2xl sm:text-3xl font-bold text-(--pg-text)">
            Card Game UI Kit
          </h1>
          <p className="text-xs sm:text-sm text-(--pg-text-muted)">{lastAction}</p>
        </div>

        <div className="flex items-center gap-3">
          <Pool points={poolPoints} />
          <Timer
            deadlineMs={deadlineMs}
            durationMs={TIMER_DURATION_MS}
            onExpire={() => setLastAction('Turn timer expired')}
          />
        </div>
      </header>

      {/* Table seats */}
      <section aria-label="Table seats" className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Seat name="Alice" cardCount={13} isActiveTurn isDealer isSelf score={42} />
        <Seat name="Bob" cardCount={9} score={18} />
        <Seat name="Cara" cardCount={11} passed score={25} />
        <Seat name="Dan" cardCount={6} connected={false} score={-10} />
      </section>

      {/* Card states showcase */}
      <Panel className="flex flex-col gap-3">
        <h2 className="font-display text-base font-semibold text-(--pg-text)">Card States</h2>
        <div className="flex flex-wrap items-center gap-3">
          <Card card={makeCard('A', 'spades')} interactive={false} />
          <Card card={makeCard('Q', 'hearts')} selected interactive={false} />
          <Card card={makeCard('10', 'diamonds')} disabled interactive={false} />
          <Card card={makeCard('2', 'clubs')} faceDown interactive={false} />
        </div>
      </Panel>

      {/* 13-card interactive hand */}
      <Panel variant="elevated" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-(--pg-text)">
            13-Card Hand ({selectedIds.length} selected)
          </h2>
          <Button
            size="sm"
            variant="primary"
            disabled={selectedCards.length === 0}
            onClick={handleStageSelected}
          >
            Stage selected
          </Button>
        </div>

        <Hand
          cards={hand}
          selectedIds={selectedIds}
          onSelect={setSelectedIds}
          onChange={setHand}
          sortOptions={SORT_OPTIONS}
        />
      </Panel>

      {/* Staging tray / pre-move */}
      <div className="flex flex-col gap-2">
        <StagingTray
          cards={stagedCards}
          stateVersion={stateVersion}
          stagedAtVersion={stagedAtVersion}
          onSubmit={() => {
            setPoolPoints((p) => p + stagedCards.length * 10);
            setLastAction(`Submitted ${stagedCards.length} staged card(s) at v${stateVersion}`);
            setStagedCards([]);
            setStagedAtVersion(null);
          }}
          onClear={() => {
            setStagedCards([]);
            setStagedAtVersion(null);
            setLastAction('Cleared staging tray');
          }}
          onRecheck={() => {
            setStagedAtVersion(stateVersion);
            setLastAction(`Re-checked staged cards for v${stateVersion}`);
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setStateVersion((v) => v + 1);
              setLastAction(`Board advanced to v${stateVersion + 1}`);
            }}
          >
            Advance board version
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setDeadlineMs(Date.now() + TIMER_DURATION_MS);
              setLastAction('Timer reset to 30s');
            }}
          >
            Reset timer
          </Button>
        </div>
      </div>

      {/* Scoreboard */}
      <Scoreboard
        entries={[
          { id: 'p1', name: 'Alice', score: 42, delta: 18, isSelf: true },
          { id: 'p2', name: 'Cara', score: 25, delta: 0 },
          { id: 'p3', name: 'Bob', score: 18, delta: -6 },
          { id: 'p4', name: 'Dan', score: -10, delta: -12, connected: false },
        ]}
      />
    </main>
  );
}
