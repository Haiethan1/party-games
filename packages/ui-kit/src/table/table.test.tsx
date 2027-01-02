// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CardTable } from './CardTable.js';
import { Pool } from './Pool.js';
import { Scoreboard } from './Scoreboard.js';
import { Seat } from './Seat.js';
import { Timer } from './Timer.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Pool', () => {
  it('displays integer points labelled "Pool" without currency symbols', () => {
    render(<Pool points={48} />);
    const pool = screen.getByTestId('pool-display');
    expect(pool).toHaveTextContent('Pool');
    expect(pool).toHaveTextContent('48');
    expect(pool).toHaveTextContent('pts');
    expect(pool.textContent).not.toMatch(/[$€£¥]/);
  });
});

describe('Timer', () => {
  it('counts down from deadline using injectable clock and fires onExpire once', () => {
    vi.useFakeTimers();
    let fakeNow = 10_000;
    const clock = () => fakeNow;
    const onExpire = vi.fn();

    render(
      <Timer
        deadlineMs={22_000}
        durationMs={15_000}
        now={clock}
        tickIntervalMs={100}
        onExpire={onExpire}
      />,
    );

    const timer = screen.getByRole('timer');
    expect(timer).toHaveTextContent('12s');
    expect(timer).toHaveAttribute('data-expired', 'false');
    expect(onExpire).not.toHaveBeenCalled();

    // Advance injectable clock into urgent zone (3s remaining)
    act(() => {
      fakeNow = 19_000;
      vi.advanceTimersByTime(100);
    });
    expect(screen.getByRole('timer')).toHaveTextContent('3s');
    expect(screen.getByRole('timer')).toHaveAttribute('data-urgent', 'true');
    expect(onExpire).not.toHaveBeenCalled();

    // Advance past deadline -> expires and invokes onExpire once
    act(() => {
      fakeNow = 22_500;
      vi.advanceTimersByTime(100);
    });
    expect(screen.getByRole('timer')).toHaveTextContent('0s');
    expect(screen.getByRole('timer')).toHaveAttribute('data-expired', 'true');
    expect(onExpire).toHaveBeenCalledTimes(1);

    // Further ticks do not re-fire onExpire for same deadline
    act(() => {
      fakeNow = 23_000;
      vi.advanceTimersByTime(200);
    });
    expect(onExpire).toHaveBeenCalledTimes(1);
  });
});

describe('Seat', () => {
  it('renders player name, card count, active turn highlight, and dealer chip', () => {
    const { rerender } = render(<Seat name="Alice" cardCount={13} isActiveTurn isDealer isSelf />);

    const seat = screen.getByTestId('player-seat');
    expect(seat).toHaveAttribute('data-active-turn', 'true');
    expect(seat).toHaveTextContent('Alice');
    expect(seat).toHaveTextContent('(you)');
    expect(screen.getByLabelText('13 cards')).toBeInTheDocument();
    expect(screen.getByLabelText('Dealer')).toBeInTheDocument();
    expect(screen.getByText('Turn')).toBeInTheDocument();

    rerender(<Seat name="Bob" cardCount={1} connected={false} passed />);
    expect(screen.getByTestId('player-seat')).toHaveAttribute('data-active-turn', 'false');
    expect(screen.getByLabelText('1 card')).toBeInTheDocument();
    expect(screen.getByLabelText('Disconnected')).toBeInTheDocument();
    expect(screen.getByText('Passed')).toBeInTheDocument();
    expect(screen.queryByLabelText('Dealer')).toBeNull();

    rerender(<Seat name="Cara" cardCount={0} rank={1} compact />);
    expect(screen.getByLabelText('Finished 1st')).toHaveTextContent('1st');

    rerender(<Seat name="Dan" cardCount={13} knockedOut />);
    expect(screen.getByText('KO')).toBeInTheDocument();

    rerender(<Seat name="Bot 1" cardCount={9} isBot />);
    expect(screen.getByText('Bot')).toBeInTheDocument();
  });
});

describe('Scoreboard', () => {
  it('lists players sorted by score with +/- signed integer deltas and no currency symbol', () => {
    render(
      <Scoreboard
        entries={[
          { id: 'p2', name: 'Bob', score: 12, delta: -6 },
          { id: 'p1', name: 'Alice', score: 30, delta: 12, isSelf: true },
          { id: 'p3', name: 'Cara', score: 18, delta: 0 },
        ]}
      />,
    );

    const board = screen.getByTestId('scoreboard');
    const items = board.querySelectorAll('li');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent('Alice');
    expect(items[0]).toHaveTextContent('+12');
    expect(items[0]).toHaveTextContent('30');
    expect(items[1]).toHaveTextContent('Cara');
    expect(items[1]).toHaveTextContent('0');
    expect(items[2]).toHaveTextContent('Bob');
    expect(items[2]).toHaveTextContent('-6');
    expect(board.textContent).not.toMatch(/[$€£¥]/);

    // Ensure no interactive warning when clicking scoreboard rows
    fireEvent.click(board);
  });

  it('supports optional deltaLabel and scoreLabel for headers and screen readers', () => {
    render(
      <Scoreboard
        title="Rankings"
        deltaLabel="This hand"
        scoreLabel="Room total"
        sortByScore={false}
        entries={[
          { id: 'p1', name: 'Alice', score: 5, delta: 2, isSelf: true },
          { id: 'p2', name: 'Bob', score: -2, delta: -2 },
        ]}
      />,
    );

    const board = screen.getByTestId('scoreboard');
    expect(board).toHaveTextContent('Rankings');
    expect(board).toHaveTextContent('This hand');
    expect(board).toHaveTextContent('Room total');
    expect(board).not.toHaveTextContent('Points');
    const items = board.querySelectorAll('li');
    expect(items[0]).toHaveTextContent('This hand: +2');
    expect(items[0]).toHaveTextContent('Room total: 5');
  });
});

describe('CardTable', () => {
  it('renders 2-, 3-, and 4-player seat configurations with opponentsTestId isolated from center and bottom', () => {
    const { rerender } = render(
      <CardTable
        opponentsTestId="table-opponents"
        leftSeat={<div data-testid="seat-left">Bob</div>}
        topSeat={<div data-testid="seat-top">Cara</div>}
        rightSeat={<div data-testid="seat-right">Dan</div>}
        center={<div data-testid="table-center">Center Play</div>}
        bottom={<div data-testid="table-bottom">Local Hand</div>}
      />,
    );

    const table = screen.getByTestId('card-table');
    const opponents = screen.getByTestId('table-opponents');
    expect(opponents).toHaveAttribute('role', 'region');
    expect(opponents).toHaveAttribute('aria-label', 'Opponents');
    expect(table).toContainElement(opponents);
    expect(opponents).toContainElement(screen.getByTestId('seat-left'));
    expect(opponents).toContainElement(screen.getByTestId('seat-top'));
    expect(opponents).toContainElement(screen.getByTestId('seat-right'));

    // Center and bottom must be inside CardTable but NOT nested inside opponentsTestId
    expect(table).toContainElement(screen.getByTestId('table-center'));
    expect(table).toContainElement(screen.getByTestId('table-bottom'));
    expect(opponents).not.toContainElement(screen.getByTestId('table-center'));
    expect(opponents).not.toContainElement(screen.getByTestId('table-bottom'));

    // 3-player layout: left + right only
    rerender(
      <CardTable
        opponentsTestId="table-opponents"
        leftSeat={<div data-testid="seat-left">Bob</div>}
        rightSeat={<div data-testid="seat-right">Cara</div>}
        center={<div data-testid="table-center">Center Play</div>}
        bottom={<div data-testid="table-bottom">Local Hand</div>}
      />,
    );
    expect(screen.getByTestId('seat-left')).toBeInTheDocument();
    expect(screen.queryByTestId('seat-top')).toBeNull();
    expect(screen.getByTestId('seat-right')).toBeInTheDocument();

    // 2-player layout: top only
    rerender(
      <CardTable
        opponentsTestId="table-opponents"
        topSeat={<div data-testid="seat-top">Bob</div>}
        center={<div data-testid="table-center">Center Play</div>}
        bottom={<div data-testid="table-bottom">Local Hand</div>}
      />,
    );
    expect(screen.queryByTestId('seat-left')).toBeNull();
    expect(screen.getByTestId('seat-top')).toBeInTheDocument();
    expect(screen.queryByTestId('seat-right')).toBeNull();
  });
});
