import type { HTMLAttributes, ReactNode } from 'react';

export interface CardTableProps extends HTMLAttributes<HTMLDivElement> {
  topSeat?: ReactNode;
  leftSeat?: ReactNode;
  rightSeat?: ReactNode;
  center: ReactNode;
  bottom: ReactNode;
  /** Optional testid applied solely to the opponents-only region (never enclosing center or bottom). */
  opponentsTestId?: string;
}

function hasSlot(node: ReactNode): boolean {
  return node !== undefined && node !== null && node !== false;
}

/** Top-down green felt card table supporting up to 3 opponent seats, center play area, and bottom hand zone. */
export function CardTable({
  topSeat,
  leftSeat,
  rightSeat,
  center,
  bottom,
  opponentsTestId,
  className = '',
  ...props
}: CardTableProps) {
  const showLeft = hasSlot(leftSeat);
  const showTop = hasSlot(topSeat);
  const showRight = hasSlot(rightSeat);
  const opponentCount = Number(showLeft) + Number(showTop) + Number(showRight);

  const mobileColsClass =
    opponentCount <= 1 ? 'grid-cols-1' : opponentCount === 2 ? 'grid-cols-2' : 'grid-cols-3';

  return (
    <div
      data-testid="card-table"
      className={[
        'pg-dark-island flex w-full min-w-0 flex-col gap-2 rounded-[24px] border-2 border-[#35c48b]/25 bg-gradient-to-b from-[#146b34] via-[#115a2c] to-[#0b4220] p-2.5 shadow-[inset_0_2px_24px_rgba(0,0,0,0.35),0_18px_44px_rgba(5,7,15,0.6)]',
        'md:grid md:grid-cols-[auto_minmax(0,1fr)_auto] md:grid-rows-[auto_auto_auto] md:items-center md:gap-1.5 md:rounded-[30px] md:p-2.5',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      {opponentCount > 0 || opponentsTestId ? (
        <div
          role="region"
          aria-label="Opponents"
          data-testid={opponentsTestId}
          className={[
            'grid w-full min-w-0 items-start gap-1.5',
            mobileColsClass,
            'md:col-start-1 md:col-end-4 md:row-start-1 md:row-end-3 md:grid md:grid-cols-subgrid md:grid-rows-subgrid md:items-center md:gap-1.5 md:pointer-events-none',
          ].join(' ')}
        >
          {showLeft ? (
            <div className="min-w-0 md:col-start-1 md:col-end-2 md:row-start-2 md:justify-self-start md:self-center md:pointer-events-auto">
              {leftSeat}
            </div>
          ) : null}

          {showTop ? (
            <div
              className={[
                'min-w-0 md:col-start-1 md:col-end-4 md:row-start-1 md:w-full md:flex md:justify-center md:pointer-events-auto',
                opponentCount === 3 ? '-translate-y-0.5 md:translate-y-0' : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              {topSeat}
            </div>
          ) : null}

          {showRight ? (
            <div className="min-w-0 md:col-start-3 md:col-end-4 md:row-start-2 md:justify-self-end md:self-center md:pointer-events-auto">
              {rightSeat}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="flex w-full min-w-0 flex-col items-center justify-center md:relative md:z-10 md:has-[details[open]]:z-20 md:col-start-2 md:col-end-3 md:row-start-2">
        {center}
      </div>

      <div className="w-full min-w-0 md:col-start-1 md:col-end-4 md:row-start-3">{bottom}</div>
    </div>
  );
}
