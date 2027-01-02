import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Panel } from '@party-games/ui-kit';
import { getGame } from '../games/registry.js';
import { useRoomSocket } from '../lib/RoomSocketContext.js';
import { emitAck } from '../lib/socket.js';
import { clearSeat, loadSeats, type StoredSeat } from '../lib/storage.js';

interface SeatCheck {
  code: string;
  gameId: string;
}

type CheckState =
  | { status: 'checking' }
  | { status: 'done'; results: Record<string, SeatCheck | null> }
  | { status: 'error' };

const MAX_CHECKED_SEATS = 5;
const DISCONNECTED_FALLBACK_MS = 4000;

const PRIMARY_LINK_CLASSES =
  'inline-flex min-h-[46px] shrink-0 items-center justify-center rounded-[14px] border border-(--pg-overlay)/15 bg-gradient-to-b from-(--pg-primary) to-(--pg-primary-gradient-bottom) px-5 py-2.5 text-base font-semibold text-(--pg-on-primary) shadow-(--pg-shadow-primary-button) transition-all duration-150 ease-out hover:from-(--pg-primary-hover-top) hover:to-(--pg-primary-hover-bottom) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring)';

const SECONDARY_LINK_CLASSES =
  'inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-[12px] border border-(--pg-border) bg-(--pg-surface-2) px-4 py-2 text-sm font-semibold text-(--pg-text) transition-all duration-150 ease-out hover:border-(--pg-border-strong) hover:bg-(--pg-surface-3) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring)';

const PLAIN_LINK_CLASSES =
  'inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-[12px] border border-(--pg-border) bg-(--pg-inset) px-3.5 py-2 text-sm font-medium text-(--pg-text) underline underline-offset-2 transition-colors hover:border-(--pg-primary)/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring)';

/** Checks saved seats with the server and lets players resume active rooms or remove closed ones. */
export function ResumeRooms() {
  const { socket, connected } = useRoomSocket();
  const [seats, setSeats] = useState<StoredSeat[]>(() => loadSeats().slice(0, MAX_CHECKED_SEATS));
  const [checkState, setCheckState] = useState<CheckState>({ status: 'checking' });
  const [retryCount, setRetryCount] = useState(0);
  const seatsRef = useRef(seats);
  const socketRef = useRef(socket);
  const headingRef = useRef<HTMLHeadingElement>(null);

  seatsRef.current = seats;
  socketRef.current = socket;

  useEffect(() => {
    if (seatsRef.current.length === 0) {
      return;
    }

    const tokens = seatsRef.current.map((seat) => seat.seatToken);
    let cancelled = false;
    setCheckState({ status: 'checking' });

    if (!connected) {
      const timer = window.setTimeout(() => {
        if (!cancelled) {
          setCheckState({ status: 'error' });
        }
      }, DISCONNECTED_FALLBACK_MS);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }

    void emitAck<{ seats: (SeatCheck | null)[] }>(socketRef.current, 'room:checkSeats', {
      seatTokens: tokens,
    }).then((ack) => {
      if (cancelled) {
        return;
      }
      if (!ack.ok || !Array.isArray(ack.seats) || ack.seats.length !== tokens.length) {
        setCheckState({ status: 'error' });
        return;
      }
      const results: Record<string, SeatCheck | null> = {};
      for (let i = 0; i < tokens.length; i++) {
        results[tokens[i]!] = ack.seats[i] ?? null;
      }
      setCheckState({ status: 'done', results });
    });

    return () => {
      cancelled = true;
    };
  }, [connected, retryCount]);

  if (seats.length === 0) {
    return null;
  }

  const handleRemove = (code: string) => {
    clearSeat(code);
    setSeats((current) => current.filter((seat) => seat.code !== code));
    headingRef.current?.focus();
  };

  const handleRetry = () => {
    setRetryCount((count) => count + 1);
    headingRef.current?.focus();
  };

  const available: { seat: StoredSeat; info: SeatCheck }[] = [];
  const gone: StoredSeat[] = [];

  if (checkState.status === 'done') {
    for (const seat of seats) {
      const info = checkState.results[seat.seatToken];
      if (info) {
        available.push({ seat, info });
      } else if (info === null) {
        gone.push(seat);
      }
    }
  }

  const primary = available[0];
  const secondary = available.slice(1);

  return (
    <Panel variant="elevated" className="min-w-0">
      <section aria-labelledby="resume-heading" className="flex min-w-0 flex-col gap-3">
        <h2
          id="resume-heading"
          ref={headingRef}
          tabIndex={-1}
          className="font-display text-lg font-semibold text-(--pg-text)"
        >
          Resume a room
        </h2>

        {checkState.status === 'checking' ? (
          <div className="flex min-w-0 flex-col gap-3">
            <p role="status" className="text-sm text-(--pg-text-muted)">
              Checking your saved rooms…
            </p>
            <ul className="flex flex-wrap gap-2">
              {seats.map((seat) => (
                <li key={seat.code}>
                  <Link to={`/r/${seat.code}`} className={PLAIN_LINK_CLASSES}>
                    Room {seat.code}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {checkState.status === 'error' ? (
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p role="status" className="min-w-0 break-words text-sm text-(--pg-text-secondary)">
                Couldn&apos;t check your saved rooms right now.
              </p>
              <Button variant="secondary" size="sm" onClick={handleRetry}>
                Try again
              </Button>
            </div>
            <ul className="flex flex-wrap gap-2">
              {seats.map((seat) => (
                <li key={seat.code}>
                  <Link to={`/r/${seat.code}`} className={PLAIN_LINK_CLASSES}>
                    Room {seat.code}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {checkState.status === 'done' ? (
          <div className="flex min-w-0 flex-col gap-3">
            {primary ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-(--pg-primary)/45 bg-(--pg-primary)/10 p-3.5 sm:p-4">
                <div className="min-w-0 flex-1">
                  <p className="font-display text-lg font-bold break-words text-(--pg-text)">
                    {getGame(primary.info.gameId)?.label ?? primary.info.gameId}
                  </p>
                  <p className="mt-0.5 text-sm text-(--pg-text-secondary)">
                    Room <span className="font-semibold text-(--pg-text)">{primary.seat.code}</span>
                  </p>
                </div>
                <Link
                  to={`/r/${primary.seat.code}`}
                  data-primary="true"
                  aria-label={`Resume ${getGame(primary.info.gameId)?.label ?? primary.info.gameId} in room ${primary.seat.code}`}
                  className={PRIMARY_LINK_CLASSES}
                >
                  Resume
                </Link>
              </div>
            ) : null}

            {secondary.length > 0 ? (
              <ul className="flex min-w-0 flex-col gap-2">
                {secondary.map(({ seat, info }) => {
                  const gameLabel = getGame(info.gameId)?.label ?? info.gameId;
                  return (
                    <li
                      key={seat.code}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-(--pg-border) bg-(--pg-inset) px-3.5 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold break-words text-(--pg-text)">
                          {gameLabel}
                        </p>
                        <p className="text-xs text-(--pg-text-muted)">Room {seat.code}</p>
                      </div>
                      <Link
                        to={`/r/${seat.code}`}
                        aria-label={`Resume ${gameLabel} in room ${seat.code}`}
                        className={SECONDARY_LINK_CLASSES}
                      >
                        Resume
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : null}

            {gone.length > 0 ? (
              <ul className="flex min-w-0 flex-col gap-2">
                {gone.map((seat) => (
                  <li
                    key={seat.code}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-(--pg-border) bg-(--pg-inset) px-3.5 py-2.5"
                  >
                    <p className="min-w-0 flex-1 break-words text-sm text-(--pg-text-muted)">
                      Room {seat.code} has closed, or you are no longer in it.
                    </p>
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={`Remove room ${seat.code}`}
                      onClick={() => handleRemove(seat.code)}
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </section>
    </Panel>
  );
}
