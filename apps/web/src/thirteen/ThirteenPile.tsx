import type { ThirteenView } from '@party-games/thirteen';
import type { LobbyInfo } from '@party-games/platform';
import { Card, formatCardLabel } from '@party-games/ui-kit';
import { toPlayingCards } from './logic.js';

type Props = { view: ThirteenView; playerMap: Map<string, LobbyInfo['players'][number]> };

export function OlderPlays({
  view,
  activeWidth,
  reserve,
  endingPlay,
}: {
  view: ThirteenView;
  activeWidth: number;
  reserve: number;
  endingPlay: ThirteenView['lastPlay'];
}) {
  const older = [
    ...view.earlierPlays
      .slice(0, endingPlay ? -1 : undefined)
      .slice(-3)
      .map((play) => ({ play, current: false })),
    ...view.pile.slice(-4, -1).map((play) => ({ play, current: true })),
  ].slice(-3);
  return (
    <div
      aria-hidden="true"
      data-testid="thirteen-older-plays"
      className="pointer-events-none absolute inset-0 isolate overflow-hidden"
    >
      {older.map(({ play, current }, i) => (
        <div
          key={i}
          data-trick={current ? 'current' : 'earlier'}
          className={`pointer-events-auto absolute top-1/2 flex -translate-y-1/2 ${current ? 'opacity-70' : 'opacity-35 grayscale'}`}
          style={{
            right: `min(calc(50% + ${view.lastPlay ? activeWidth / 2 - reserve / 2 : 75}px + ${(older.length - 1 - i) * 16}px), calc(100% - 16px))`,
            rotate: `${(i - older.length) * 3}deg`,
            zIndex: i,
          }}
        >
          {toPlayingCards(play.cards).map((card, index) => (
            <Card
              key={card.id}
              card={card}
              size="sm"
              interactive={false}
              style={{ marginLeft: index ? -34 : 0 }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

export function PileInspector({ view, playerMap }: Props) {
  if (view.earlierPlays.length + Math.max(0, view.pile.length - 1) === 0) return null;
  return (
    <details className="relative shrink-0 text-left">
      <summary className="flex min-h-[44px] min-w-[44px] cursor-pointer list-none items-center justify-center rounded-md border border-(--pg-overlay)/20 px-2 text-xs font-semibold text-(--pg-text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring) [&::-webkit-details-marker]:hidden">
        Plays
      </summary>
      <div
        data-testid="thirteen-pile-inspector"
        className="absolute left-0 top-full z-50 max-h-[50vh] w-[min(300px,90vw)] overflow-y-auto rounded-lg border border-(--pg-overlay)/20 bg-(--pg-surface-2) p-2 text-xs text-(--pg-text) shadow-lg"
      >
        {(
          [
            ['This pile', view.pile],
            ['Earlier plays', view.earlierPlays],
          ] as const
        )
          .filter(([, plays]) => plays.length > 0)
          .map(([title, plays]) => (
            <section key={title}>
              <h3 className="font-semibold">{title}</h3>
              <ul>
                {plays.map((play, i) => (
                  <li className="break-words py-0.5" key={i}>
                    {playerMap.get(play.player)?.name ?? play.player}:{' '}
                    {toPlayingCards(play.cards).map(formatCardLabel).join(', ')}
                  </li>
                ))}
              </ul>
            </section>
          ))}
      </div>
    </details>
  );
}
