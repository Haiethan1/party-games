// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import type { Socket } from 'socket.io-client';
import { setReportSocket } from '../lib/report.js';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { LobbyInfo } from '@party-games/platform';
import type { HistoryEntry, ThirteenAction, ThirteenView } from '@party-games/thirteen';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThirteenGameOver } from './ThirteenGameOver.js';
import { ThirteenScreen } from './ThirteenScreen.js';

const originalMatchMedia = window.matchMedia;

function setDesktopMatchMedia(matches: boolean): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: originalMatchMedia,
  });
});

const ROOM: LobbyInfo = {
  code: 'ABCD',
  gameId: 'thirteen',
  host: 'p1',
  started: true,
  version: 1,
  gameNumber: 1,
  players: [
    { id: 'p1', name: 'Alice', connected: true, isBot: false },
    { id: 'p2', name: 'Bob', connected: true, isBot: true },
    { id: 'p3', name: 'Cara', connected: true, isBot: false },
    { id: 'p4', name: 'Dan', connected: true, isBot: false },
  ],
};

function makeView(overrides: Partial<ThirteenView> = {}): ThirteenView {
  return {
    players: ['p1', 'p2', 'p3', 'p4'],
    hand: ['3S', '3C', '5D', '6D', '7D', '2H'],
    handCounts: { p1: 6, p2: 10, p3: 0, p4: 8 },
    currentTurn: 'p1',
    trickLeader: 'p1',
    lastPlay: null,
    passed: [],
    finishedOrder: ['p3'],
    knockedOut: [],
    hasPlayed: { p1: true, p2: true, p3: true, p4: true },
    isFirstPlayOfGame: false,
    instantWins: {},
    rankings: null,
    transfers: [],
    history: [],
    earlierPlays: [],
    pointDeltas: null,
    payments: [],
    over: false,
    ...overrides,
    pile:
      overrides.pile ??
      (overrides.lastPlay === undefined ? [] : overrides.lastPlay ? [overrides.lastPlay] : []),
  };
}

describe('ThirteenScreen', () => {
  it('does not reserve a side panel for a spectator without scores', () => {
    setDesktopMatchMedia(true);
    render(
      <ThirteenScreen
        room={ROOM}
        playerId=""
        spectating
        version={1}
        onAction={vi.fn()}
        view={makeView()}
      />,
    );
    expect(screen.queryByRole('complementary', { name: 'Side panel' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /side panel/i })).not.toBeInTheDocument();
  });
  it('shows the full opening lead instruction in both prompts', () => {
    render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        version={1}
        onAction={vi.fn()}
        view={makeView({ isFirstPlayOfGame: true })}
      />,
    );
    expect(screen.getByTestId('play-disabled-reason')).toHaveTextContent(
      /^Your turn — lead any combo with the 3 of spades$/,
    );
    expect(screen.getByTestId('play-disabled-reason')).toHaveClass('line-clamp-2');
    expect(screen.getByTestId('thirteen-last-play')).toHaveTextContent(
      /^Lead any combo with the 3 of spades$/,
    );
  });
  it.each([false, true])('keeps the turn prompt with a chop hint (passed: %s)', (passed) => {
    localStorage.setItem('party-games-thirteen-beginner-hints', 'true');
    const play = { player: 'p2', cards: ['2S'], comboKind: 'single' as const, length: 1 };
    render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        version={1}
        onAction={vi.fn()}
        view={makeView({
          hand: passed ? ['4S', '4C', '5S', '5C', '6S', '6C', '7S', '7C'] : ['2H'],
          lastPlay: play,
          passed: passed ? ['p1'] : [],
        })}
      />,
    );
    expect(screen.getByTestId('play-disabled-reason')).toHaveTextContent(
      passed
        ? 'Your turn — play only 4 consecutive pairs (top breaker), or pass. Chop: 44 55 66 77'
        : "Your turn — beat Bob's single, or pass. Chop: 44 55 66 or four of a kind",
    );
  });
  it('discloses hand options and keeps clear available', () => {
    render(
      <ThirteenScreen room={ROOM} playerId="p1" version={1} onAction={vi.fn()} view={makeView()} />,
    );
    const options = screen.getByRole('button', { name: /Options/ });
    expect(options).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Rank (13)' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /3 of spades/i }));
    expect(screen.getByRole('button', { name: 'Clear (1)' })).toBeVisible();
    fireEvent.click(options);
    expect(options).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Rank (13)' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Beginner hints' }));
    expect(options).toHaveAccessibleDescription(/hints on/i);
  });

  it('clears only when pointerdown and click are on empty felt', () => {
    const play = { player: 'p2', cards: ['4S'], comboKind: 'single' as const, length: 1 };
    render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        version={1}
        onAction={vi.fn()}
        view={makeView({ lastPlay: play, earlierPlays: [play] })}
      />,
    );
    const card = screen.getByRole('button', { name: /3 of spades/i });
    const felt = screen.getByTestId('thirteen-table');
    fireEvent.click(card);
    for (const target of [
      screen.getByTestId('thirteen-last-play').querySelector('[data-card-id]')!,
      screen.getByText('Plays'),
      screen.getAllByTestId('player-seat')[0]!,
      screen.getByTestId('staging-tray'),
    ]) {
      fireEvent.pointerDown(target);
      fireEvent.click(target);
      expect(screen.getByRole('button', { name: 'Clear (1)' })).toBeVisible();
    }
    const opponents = screen.getByTestId('thirteen-opponents');
    const seat = screen.getAllByTestId('player-seat')[0]!;
    fireEvent.pointerDown(seat.firstElementChild!);
    fireEvent.click(seat.firstElementChild!);
    expect(screen.getByRole('button', { name: 'Clear (1)' })).toBeVisible();
    for (const wrapper of [opponents, seat.parentElement!, felt.parentElement!]) {
      fireEvent.pointerDown(wrapper);
      fireEvent.click(wrapper);
      expect(screen.queryByRole('button', { name: 'Clear (1)' })).not.toBeInTheDocument();
      fireEvent.click(card);
    }
    fireEvent.pointerDown(card);
    fireEvent.click(felt);
    expect(screen.getByRole('button', { name: 'Clear (1)' })).toBeVisible();
    fireEvent.pointerDown(felt);
    fireEvent.click(felt);
    expect(screen.queryByRole('button', { name: 'Clear (1)' })).not.toBeInTheDocument();
  });
  it('preserves selection on table information and clears it on the lead box', async () => {
    render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        version={1}
        onAction={vi.fn().mockResolvedValue({ ok: false, errorMessage: 'Rejected' })}
        view={makeView()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '3 of spades' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play Single' }));
    const alert = await screen.findByTestId('thirteen-action-error');
    for (const target of [screen.getByText('You lead this hand.'), alert]) {
      fireEvent.pointerDown(target);
      fireEvent.click(target);
      expect(screen.getByRole('button', { name: 'Clear (1)' })).toBeVisible();
    }
    const lead = screen.getByText('Lead any combo', { exact: true });
    fireEvent.pointerDown(lead);
    fireEvent.click(lead);
    expect(screen.queryByRole('button', { name: 'Clear (1)' })).not.toBeInTheDocument();
  });
  it('throws a play that ends the trick but not a pass reset', () => {
    const old = { player: 'p2', cards: ['4S'], comboKind: 'single' as const, length: 1 };
    const final = { player: 'p1', cards: ['5S'], comboKind: 'single' as const, length: 1 };
    const before = makeView({ currentTurn: 'p1', lastPlay: old, pile: [old] });
    const props = { room: ROOM, playerId: 'p1', version: 1, onAction: async () => ({ ok: true }) };
    const rendered = render(<ThirteenScreen {...props} view={before} />);
    rendered.rerender(
      <ThirteenScreen
        {...props}
        version={2}
        view={makeView({
          lastPlay: null,
          pile: [],
          earlierPlays: [old, final],
          handCounts: { ...before.handCounts, p1: 5 },
        })}
      />,
    );
    expect(
      screen.getByTestId('thirteen-ending-throw').querySelector('.pg-animate-play-to-center'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('thirteen-last-play').querySelectorAll('[data-card-id]'),
    ).toHaveLength(0);
    const older = screen.getByTestId('thirteen-older-plays');
    expect(older.querySelector('[data-card-id="4S"]')).toBeInTheDocument();
    expect(older.querySelector('[data-card-id="5S"]')).not.toBeInTheDocument();
    fireEvent.animationEnd(screen.getByTestId('thirteen-ending-throw').firstElementChild!);
    expect(older.querySelector('[data-card-id="5S"]')).toBeInTheDocument();
    rendered.unmount();
    const next = render(<ThirteenScreen {...props} view={before} />);
    next.rerender(
      <ThirteenScreen
        {...props}
        version={2}
        view={makeView({ lastPlay: null, pile: [], earlierPlays: [old] })}
      />,
    );
    expect(screen.queryByTestId('thirteen-ending-throw')).not.toBeInTheDocument();
  });

  it('omits empty inspector sections', () => {
    const play = { player: 'p2', cards: ['4S'], comboKind: 'single' as const, length: 1 };
    const props = { room: ROOM, playerId: 'p1', version: 1, onAction: vi.fn() };
    const { rerender } = render(
      <ThirteenScreen {...props} view={makeView({ earlierPlays: [play] })} />,
    );
    expect(screen.getByText('Earlier plays')).toBeInTheDocument();
    expect(screen.queryByText('This pile')).not.toBeInTheDocument();
    rerender(<ThirteenScreen {...props} view={makeView({ lastPlay: play, pile: [play, play] })} />);
    expect(screen.getByText('This pile')).toBeInTheDocument();
    expect(screen.queryByText('Earlier plays')).not.toBeInTheDocument();
  });

  it('shows older plays and separates current and earlier tricks in the inspector', () => {
    const earlier = { player: 'p4', cards: ['4S'], comboKind: 'single' as const, length: 1 };
    const old = { player: 'p2', cards: ['5S'], comboKind: 'single' as const, length: 1 };
    const active = { player: 'p1', cards: ['6S'], comboKind: 'single' as const, length: 1 };
    render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ lastPlay: active, pile: [old, active], earlierPlays: [earlier] })}
        version={1}
        onAction={async () => ({ ok: true })}
      />,
    );
    expect(screen.getByTestId('thirteen-older-plays').children).toHaveLength(2);
    expect(
      screen.getByTestId('thirteen-last-play').querySelectorAll('[data-card-id]'),
    ).toHaveLength(1);
    expect(screen.getByText('This pile')).toBeInTheDocument();
    expect(screen.getByText('Earlier plays')).toBeInTheDocument();
    expect(screen.getByText(/Bob: 5 of spades/)).toBeInTheDocument();
    expect(screen.getByText(/Dan: 4 of spades/)).toBeInTheDocument();
  });

  it.each([false, true])(
    'shows room points to spectating=%s without applying transfers',
    (spectating) => {
      const room = {
        ...ROOM,
        players: [
          ...ROOM.players.map((p, i) => ({ ...p, score: [0, -7, 12, 3][i]! })),
          { id: 'waiting', name: 'Waiting', connected: true, isBot: false, score: 99 },
        ],
      };
      render(
        <ThirteenScreen
          room={room}
          playerId={spectating ? '' : 'p1'}
          spectating={spectating}
          version={1}
          onAction={vi.fn()}
          view={makeView({
            transfers: [{ from: 'p2', to: 'p1', amount: 2, reason: 'breaker-on-2' }],
          })}
        />,
      );
      fireEvent.click(screen.getByText('Points', { selector: 'summary' }));
      const panel = screen.getByTestId('thirteen-points');
      expect(panel.closest('details')).toHaveAttribute('open');
      const rows = panel.querySelectorAll('li');
      expect(Array.from(rows).map((row) => row.textContent)).toEqual([
        'Alice0',
        'Bob-7',
        'Cara12',
        'Dan3',
      ]);
    },
  );

  it('does not show points before scores exist', () => {
    render(
      <ThirteenScreen room={ROOM} playerId="p1" version={1} onAction={vi.fn()} view={makeView()} />,
    );
    expect(screen.queryByText('Points', { selector: 'summary' })).not.toBeInTheDocument();
  });

  it('sends the initial hand only once after reconciliation', () => {
    vi.useFakeTimers();
    try {
      const send = vi.fn();
      render(
        <ThirteenScreen
          room={ROOM}
          playerId="p1"
          version={1}
          onAction={vi.fn()}
          view={makeView()}
          onHandMotion={send}
        />,
      );
      act(() => vi.advanceTimersByTime(1000));
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it('does not send a raise and lower that cancel within the throttle window', () => {
    vi.useFakeTimers();
    try {
      const send = vi.fn();
      render(
        <ThirteenScreen
          room={ROOM}
          playerId="p1"
          version={1}
          onAction={vi.fn()}
          view={makeView()}
          onHandMotion={send}
        />,
      );
      send.mockClear();
      fireEvent.click(screen.getByRole('button', { name: '3 of spades' }));
      fireEvent.click(screen.getByRole('button', { name: 'Options' }));
      fireEvent.click(screen.getByRole('button', { name: 'Raise cards' }));
      fireEvent.click(screen.getByRole('button', { name: 'Lower cards' }));
      act(() => vi.advanceTimersByTime(1000));
      expect(send).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  it('coalesces anonymous hand changes while selection and staging send nothing', () => {
    vi.useFakeTimers();
    const send = vi.fn();
    try {
      render(
        <ThirteenScreen
          room={ROOM}
          playerId="p1"
          version={1}
          onAction={vi.fn()}
          view={makeView({ currentTurn: 'p2' })}
          onHandMotion={send}
        />,
      );
      expect(send).toHaveBeenCalledWith({ count: 6, raised: [] });
      send.mockClear();
      fireEvent.click(screen.getByRole('button', { name: '3 of spades' }));
      act(() => vi.advanceTimersByTime(250));
      expect(send).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Stage pre-move' }));
      act(() => vi.advanceTimersByTime(250));
      expect(send).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: '3 of clubs' }));
      fireEvent.click(screen.getByRole('button', { name: 'Options' }));
      fireEvent.click(screen.getByRole('button', { name: 'Raise cards' }));
      expect(send).toHaveBeenCalledTimes(1);
      send.mockClear();
      fireEvent.click(screen.getByRole('button', { name: 'Move card right' }));
      fireEvent.click(screen.getByRole('button', { name: 'Lower cards' }));
      expect(send).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(250));
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0]![0]).toEqual({
        count: 6,
        raised: [],
        move: { type: 'move', from: [1], to: 2 },
      });
      expect(JSON.stringify(send.mock.calls)).not.toMatch(/3S|3C|5D/);
    } finally {
      vi.useRealTimers();
    }
  });
  it('shows spectator motion only when the count matches', () => {
    const motion = { p1: { count: 6, raised: [0], seq: 1 } };
    const { rerender } = render(
      <ThirteenScreen
        room={ROOM}
        playerId=""
        spectating
        version={1}
        onAction={vi.fn()}
        view={makeView()}
        handMotions={motion}
      />,
    );
    expect(screen.getByRole('img', { name: 'Face-down card, raised' })).toBeInTheDocument();
    rerender(
      <ThirteenScreen
        room={ROOM}
        playerId=""
        spectating
        version={1}
        onAction={vi.fn()}
        view={makeView()}
        handMotions={{ p1: { ...motion.p1, count: 5 } }}
      />,
    );
    expect(screen.queryByRole('img', { name: 'Face-down card, raised' })).toBeNull();
  });
  it('keeps raised cards and their order after clearing a playable selection without submitting', () => {
    const onAction = vi.fn();
    render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        version={1}
        onAction={onAction}
        view={makeView()}
      />,
    );
    const first = screen.getByRole('button', { name: '3 of spades' });
    const second = screen.getByRole('button', { name: '3 of clubs' });
    fireEvent.click(first);
    fireEvent.click(second);
    expect(screen.getByRole('button', { name: 'Play Pair' })).toBeEnabled();
    const pointer = (type: string, clientX: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY: 0, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      return event;
    };
    fireEvent(first, pointer('pointerdown', 0));
    fireEvent(window, pointer('pointermove', 100));
    fireEvent(window, pointer('pointerup', 100));
    fireEvent.click(screen.getByRole('button', { name: 'Options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Raise cards' }));
    const order = Array.from(screen.getByTestId('card-hand-track').querySelectorAll('button')).map(
      (card) => card.dataset.cardId,
    );
    expect(order.slice(0, 4)).toEqual(['5D', '3S', '3C', '6D']);
    fireEvent.click(screen.getByRole('button', { name: 'Clear (2)' }));
    expect(first).toHaveAttribute('data-raised', 'true');
    expect(second).toHaveAttribute('aria-description', 'Raised');
    expect(
      Array.from(screen.getByTestId('card-hand-track').querySelectorAll('button')).map(
        (card) => card.dataset.cardId,
      ),
    ).toEqual(order);
    fireEvent.focus(first);
    fireEvent.click(screen.getByRole('button', { name: 'Lower cards' }));
    expect(first).not.toHaveAttribute('data-raised');
    expect(onAction).not.toHaveBeenCalled();
  });

  it('keeps a staged pre-move while arranging cards', () => {
    const onAction = vi.fn();
    render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        version={1}
        onAction={onAction}
        view={makeView({ currentTurn: 'p2' })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '3 of spades' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stage pre-move' }));
    const tray = screen.getByRole('region', { name: 'Staging tray' });
    const before = tray.textContent;
    const card = screen.getByRole('button', { name: '5 of diamonds' });
    const pointer = (type: string, clientX: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY: 0, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      return event;
    };
    fireEvent(card, pointer('pointerdown', 90));
    fireEvent(window, pointer('pointermove', 135));
    fireEvent(window, pointer('pointerup', 135));
    fireEvent.focus(card);
    fireEvent.click(screen.getByRole('button', { name: 'Options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Raise cards' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move card right' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lower cards' }));
    expect(tray.textContent).toBe(before);
    expect(onAction).not.toHaveBeenCalled();
  });

  it('prunes raised cards that leave the hand', () => {
    const props = { room: ROOM, playerId: 'p1', version: 1, onAction: vi.fn() };
    const { rerender } = render(<ThirteenScreen {...props} view={makeView()} />);
    fireEvent.click(screen.getByRole('button', { name: '3 of spades' }));
    fireEvent.click(screen.getByRole('button', { name: 'Options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Raise cards' }));
    rerender(<ThirteenScreen {...props} view={makeView({ hand: ['3C', '5D'] })} />);
    rerender(<ThirteenScreen {...props} view={makeView()} />);
    expect(screen.getByRole('button', { name: '3 of spades' })).not.toHaveAttribute('data-raised');
  });

  it('can raise a hint-disabled card without selecting it', () => {
    render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        version={1}
        onAction={vi.fn()}
        view={makeView({
          lastPlay: { player: 'p2', cards: ['2S'], comboKind: 'single', length: 1 },
        })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Beginner hints' }));
    const card = screen.getByRole('button', { name: '3 of spades' });
    expect(card).toHaveAttribute('aria-disabled', 'true');
    fireEvent.focus(card);
    fireEvent.click(screen.getByRole('button', { name: 'Raise cards' }));
    expect(card).toHaveAttribute('data-raised', 'true');
    expect(card).toHaveAttribute('aria-pressed', 'false');
  });
  it('keeps hints off by default, stages off-turn cards, and deselects cards that become unavailable', () => {
    const props = { room: ROOM, playerId: 'p1', version: 1, onAction: vi.fn() };
    const lastPlay = { player: 'p2', cards: ['2S'], comboKind: 'single' as const, length: 1 };
    const { rerender } = render(
      <ThirteenScreen {...props} view={makeView({ currentTurn: 'p2', lastPlay })} />,
    );
    const card = screen.getByRole('button', { name: '3 of spades' });
    fireEvent.click(screen.getByRole('button', { name: 'Options' }));
    expect(screen.getByRole('button', { name: 'Beginner hints' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Beginner hints' }));
    fireEvent.click(card);
    expect(card).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Stage pre-move' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Stage pre-move' }));
    expect(screen.getByRole('region', { name: 'Staging tray' })).toHaveTextContent('3');
    fireEvent.click(card);
    rerender(<ThirteenScreen {...props} view={makeView({ currentTurn: 'p1', lastPlay })} />);
    expect(card).not.toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(card);
    expect(card).toHaveAttribute('aria-pressed', 'false');
    expect(card).toHaveAttribute('aria-disabled', 'true');
  });

  it('persists hints and sends a pass from the combined recommendation', async () => {
    const onAction = vi.fn().mockResolvedValue({ ok: true });
    const view = makeView({
      hand: ['3S'],
      lastPlay: { player: 'p2', cards: ['2H'], comboKind: 'single', length: 1 },
    });
    const props = { room: ROOM, playerId: 'p1', version: 1, onAction, view };
    const { unmount } = render(<ThirteenScreen {...props} />);
    expect(screen.getByRole('button', { name: /^Pass$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Play$/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Beginner hints' }));
    unmount();
    render(<ThirteenScreen {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Options' }));
    expect(screen.getByRole('button', { name: 'Beginner hints' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('play-disabled-reason')).toHaveTextContent(
      'Nothing can play, so pass. Chop: 44 55 66 or four of a kind',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Pass — no legal play' }));
    await waitFor(() => expect(onAction).toHaveBeenCalledWith({ type: 'pass' }, 1));
    expect(screen.getByRole('button', { name: /^Play$/ })).toBeDisabled();
  });

  it('keeps both Pass and disabled Play when hints recommend passing', async () => {
    const onAction = vi.fn().mockResolvedValue({ ok: true });
    localStorage.setItem('party-games-thirteen-beginner-hints', 'true');
    const view = makeView({
      hand: ['3S'],
      lastPlay: { player: 'p2', cards: ['2H'], comboKind: 'single', length: 1 },
    });
    render(
      <ThirteenScreen room={ROOM} playerId="p1" version={1} onAction={onAction} view={view} />,
    );
    const passBtn = screen.getByRole('button', { name: 'Pass — no legal play' });
    const playBtn = screen.getByRole('button', { name: /^Play$/ });
    expect(passBtn).toBeInTheDocument();
    expect(passBtn).toBeEnabled();
    expect(playBtn).toBeInTheDocument();
    expect(playBtn).toBeDisabled();
    fireEvent.click(passBtn);
    await waitFor(() => expect(onAction).toHaveBeenCalledWith({ type: 'pass' }, 1));
  });
  it('animates the turn badge only on the player’s turn', () => {
    const props = { room: ROOM, playerId: 'p1', version: 1, onAction: vi.fn() };
    const { rerender } = render(<ThirteenScreen {...props} view={makeView()} />);
    expect(screen.getByTestId('thirteen-turn-indicator')).toHaveClass('pg-animate-score-bump');
    rerender(<ThirteenScreen {...props} view={makeView({ currentTurn: 'p2' })} />);
    expect(screen.getByTestId('thirteen-turn-indicator')).not.toHaveClass('pg-animate-score-bump');
  });

  it('renders no player-facing version label', () => {
    const { container } = render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        version={42}
        onAction={vi.fn()}
        view={makeView({ currentTurn: 'p1' })}
      />,
    );
    expect(container.textContent).not.toContain('v42');
    expect(screen.queryByText(/^v\d+$/i)).toBeNull();
    expect(screen.getByTestId('thirteen-turn-indicator')).toHaveTextContent('Your turn');
  });
  it('shows all four public seats without spectator actions', () => {
    render(
      <ThirteenScreen
        room={ROOM}
        playerId=""
        spectating
        view={makeView({ hand: [], passed: ['p2'] })}
        version={1}
        onAction={vi.fn()}
      />,
    );
    const bottom = screen.getByRole('group', { name: /Alice, 6 cards, current turn/ });
    expect(bottom).toHaveAttribute('aria-current', 'step');
    expect(screen.getAllByTestId('player-seat')).toHaveLength(3);
    expect(screen.getByRole('group', { name: /Bob, 10 cards, passed/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Play|Pass)/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Your hand|Your turn/)).not.toBeInTheDocument();
  });

  it('uses disconnected borders for spectator and finished opponent seats', () => {
    const room = {
      ...ROOM,
      players: ROOM.players.map((p) =>
        p.id === 'p1' || p.id === 'p3' ? { ...p, connected: false } : p,
      ),
    };
    render(
      <ThirteenScreen
        room={room}
        playerId=""
        spectating
        view={makeView({ finishedOrder: ['p2', 'p3'] })}
        version={1}
        onAction={vi.fn()}
      />,
    );
    const bottom = screen
      .getByRole('group', { name: /Alice.*disconnected/ })
      .querySelector('span')!;
    const opponent = screen
      .getByRole('group', { name: /Cara.*disconnected/ })
      .querySelector('[data-testid="opponent-name"]')!;
    for (const seat of [bottom, opponent]) {
      expect(seat).toHaveClass('border-dashed', 'border-(--pg-overlay)/30');
      for (const border of [
        'border-transparent',
        'border-(--pg-accent)',
        'border-(--pg-success)/65',
      ]) {
        expect(seat).not.toHaveClass(border);
      }
    }
  });

  it('shows the lobby point stack alongside the hand delta in rank order', () => {
    const room = {
      ...ROOM,
      players: ROOM.players.map((p) => (p.id === 'p1' ? { ...p, score: 5 } : p)),
    };
    render(
      <ThirteenGameOver
        room={room}
        playerId="p1"
        view={makeView({ rankings: ['p1', 'p2'], pointDeltas: { p1: 2, p2: -2 }, over: true })}
        onBackToHub={vi.fn()}
      />,
    );
    const scoreboard = screen.getByTestId('scoreboard');
    expect(scoreboard).toHaveTextContent('Rankings');
    expect(scoreboard).not.toHaveTextContent(/point stacks/i);
    expect(scoreboard).toHaveTextContent('This hand');
    expect(scoreboard).toHaveTextContent('Room total');
    const first = scoreboard.querySelector('li');
    expect(first).toHaveTextContent('Alice');
    expect(first).toHaveTextContent('This hand: +2');
    expect(first).toHaveTextContent('Room total: 5');
  });

  it('renders 3 opponent Seats, empty table message, Hand sort, Play disabled reason, and submits legal play', async () => {
    const onAction = vi
      .fn<(action: ThirteenAction, expectedVersion: number) => Promise<{ ok: boolean }>>()
      .mockResolvedValue({ ok: true });

    render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({
          passed: ['p2'],
        })}
        version={3}
        onAction={onAction}
      />,
    );

    const seats = screen.getAllByTestId('player-seat');
    expect(seats).toHaveLength(3);
    expect(seats[0]).toHaveTextContent('Bob');
    expect(seats[0]).toHaveAttribute('data-passed', 'true');
    expect(seats[0]).toHaveAttribute('aria-label', expect.stringContaining('passed'));
    expect(seats[0]!.querySelectorAll('[data-testid="opponent-card-back"]')).toHaveLength(10);
    expect(seats[1]).toHaveTextContent('Cara');
    expect(seats[1]).toHaveAttribute('data-finished-rank', '1');
    expect(seats[1]).toHaveAttribute('aria-label', expect.stringContaining('finished 1st'));
    expect(seats[1]!.querySelectorAll('[data-testid="opponent-card-back"]')).toHaveLength(0);
    expect(seats[2]).toHaveTextContent('Dan');
    expect(seats[2]!.querySelectorAll('[data-testid="opponent-card-back"]')).toHaveLength(8);

    expect(screen.getByTestId('thirteen-last-play')).toHaveTextContent('Lead any combo');
    expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
    expect(screen.getByTestId('play-disabled-reason')).toHaveTextContent(
      'Your turn — lead any combo',
    );
    expect(screen.getByRole('button', { name: 'Pass' })).toBeDisabled();

    // Select an invalid 2-card combo (3S + 5D) -> Play stays disabled with reason
    fireEvent.click(screen.getByRole('button', { name: '3 of spades' }));
    fireEvent.click(screen.getByRole('button', { name: '5 of diamonds' }));
    expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
    expect(screen.getByTestId('play-disabled-reason')).toHaveTextContent('Not a valid combo');

    // Deselect 5D and select 3C -> Pair is valid -> Play enabled
    fireEvent.click(screen.getByRole('button', { name: '5 of diamonds' }));
    fireEvent.click(screen.getByRole('button', { name: '3 of clubs' }));

    const playBtn = screen.getByRole('button', { name: 'Play Pair' });
    expect(playBtn).toBeEnabled();
    fireEvent.click(playBtn);

    await waitFor(() => {
      expect(onAction).toHaveBeenCalledWith({ type: 'play', cards: ['3S', '3C'] }, 3);
    });
  });

  it.each(['success', 'reject', 'throw'] as const)(
    'defers a queued lead until the first auto action settles: %s',
    async (outcome) => {
      let settle!: (value: { ok: boolean }) => void;
      let reject!: (reason: Error) => void;
      const onAction = vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise((resolve, fail) => {
              settle = resolve;
              reject = fail;
            }),
        )
        .mockResolvedValue({ ok: true });
      const lastPlay = { player: 'p2', cards: ['4S'], comboKind: 'single' as const, length: 1 };
      const initial = makeView({ currentTurn: 'p2', lastPlay });
      const { rerender } = render(
        <ThirteenScreen room={ROOM} playerId="p1" view={initial} version={4} onAction={onAction} />,
      );
      fireEvent.click(screen.getByRole('button', { name: '2 of hearts' }));
      fireEvent.click(screen.getByRole('button', { name: 'Stage pre-move' }));
      fireEvent.click(screen.getByRole('button', { name: '3 of spades' }));
      fireEvent.click(screen.getByRole('button', { name: 'Stage lead' }));
      rerender(
        <ThirteenScreen
          room={ROOM}
          playerId="p1"
          view={{ ...initial, currentTurn: 'p1' }}
          version={5}
          onAction={onAction}
        />,
      );
      expect(onAction).toHaveBeenCalledTimes(1);
      const next = makeView({
        currentTurn: 'p1',
        lastPlay: null,
        hand: initial.hand.filter((id) => id !== '2H'),
      });
      rerender(
        <ThirteenScreen room={ROOM} playerId="p1" view={next} version={6} onAction={onAction} />,
      );
      expect(onAction).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('staging-tray')).toHaveTextContent('lead');
      await act(async () => {
        if (outcome === 'throw') reject(new Error('failed'));
        else settle({ ok: outcome === 'success' });
      });
      if (outcome === 'success') {
        await waitFor(() => expect(onAction).toHaveBeenCalledTimes(2));
        expect(onAction).toHaveBeenLastCalledWith({ type: 'play', cards: ['3S'] }, 6);
        rerender(
          <ThirteenScreen
            room={ROOM}
            playerId="p1"
            view={{ ...next }}
            version={6}
            onAction={onAction}
          />,
        );
        expect(onAction).toHaveBeenCalledTimes(2);
      } else {
        expect(onAction).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('staging-tray')).toHaveTextContent('Empty');
      }
    },
  );

  it('keeps the selection and shows a notice when a card is already queued', () => {
    const onAction = vi.fn();
    render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p2' })}
        version={1}
        onAction={onAction}
      />,
    );
    const card = screen.getByRole('button', { name: '3 of spades' });
    fireEvent.click(card);
    fireEvent.click(screen.getByRole('button', { name: 'Stage pre-move' }));
    fireEvent.click(card);
    fireEvent.click(screen.getByRole('button', { name: '3 of clubs' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stage lead' }));
    expect(screen.getByTestId('pre-move-notice')).toHaveTextContent('Already queued');
    expect(card).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '3 of clubs' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('staging-tray')).not.toHaveTextContent('lead');
    expect(onAction).not.toHaveBeenCalled();
  });

  it('stages, removes and clears without actions or hand motion', () => {
    vi.useFakeTimers();
    try {
      const onAction = vi.fn();
      const onHandMotion = vi.fn();
      render(
        <ThirteenScreen
          room={ROOM}
          playerId="p1"
          view={makeView({ currentTurn: 'p2' })}
          version={1}
          onAction={onAction}
          onHandMotion={onHandMotion}
        />,
      );
      onHandMotion.mockClear();
      fireEvent.click(screen.getByRole('button', { name: '3 of spades' }));
      fireEvent.click(screen.getByRole('button', { name: 'Stage pre-move' }));
      fireEvent.click(screen.getByRole('button', { name: '3 of clubs' }));
      fireEvent.click(screen.getByRole('button', { name: 'Stage lead' }));
      fireEvent.click(screen.getByRole('button', { name: 'Remove stage 1' }));
      expect(screen.getByTestId('staging-tray')).toHaveTextContent(
        'Plays only if you lead the next pile; otherwise the queue stops',
      );
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
      act(() => vi.advanceTimersByTime(250));
      expect(onAction).not.toHaveBeenCalled();
      expect(onHandMotion).not.toHaveBeenCalled();
      expect(screen.getByTestId('staging-tray')).toHaveTextContent('Empty');
    } finally {
      vi.useRealTimers();
    }
  });

  it('automatically plays a staged pre-move when the turn arrives', async () => {
    const onAction = vi.fn(async () => ({ ok: true }));
    const lastPlay = { player: 'p2', cards: ['4S'], comboKind: 'single' as const, length: 1 };
    const { rerender } = render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p2', lastPlay })}
        version={4}
        onAction={onAction}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '2 of hearts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stage pre-move' }));
    rerender(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p1', lastPlay })}
        version={5}
        onAction={onAction}
      />,
    );
    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
    expect(onAction).toHaveBeenCalledWith({ type: 'play', cards: ['2H'] }, 5);
  });

  it('cancels and announces a pre-move when another action is still submitting', () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    const onAction = vi.fn(() => new Promise<{ ok: boolean }>(() => {}));
    const lastPlay = { player: 'p2', cards: ['4S'], comboKind: 'single' as const, length: 1 };
    const { rerender } = render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p2', lastPlay })}
        version={4}
        onAction={onAction}
      />,
    );
    const status = screen.getByRole('status');
    expect(status).toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole('button', { name: '2 of hearts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stage pre-move' }));
    rerender(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p1', lastPlay })}
        version={4}
        onAction={onAction}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '5 of diamonds' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play Single' }));
    rerender(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p1', lastPlay })}
        version={5}
        onAction={onAction}
      />,
    );
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(status).toHaveTextContent('another action is still submitting');
    expect(log).toHaveBeenCalledWith('[pre-move cancelled] another action is still submitting');
    expect(screen.getByTestId('staging-tray')).toHaveTextContent('Empty');
    log.mockRestore();
  });

  it('cancels a pre-move when submission throws and allows another play', async () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    const onAction = vi
      .fn()
      .mockRejectedValueOnce(new Error('Network failed'))
      .mockResolvedValue({ ok: true });
    const lastPlay = { player: 'p2', cards: ['4S'], comboKind: 'single' as const, length: 1 };
    const { rerender } = render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p2', lastPlay })}
        version={4}
        onAction={onAction}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '2 of hearts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stage pre-move' }));
    rerender(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p1', lastPlay })}
        version={5}
        onAction={onAction}
      />,
    );
    await waitFor(() =>
      expect(screen.getByTestId('pre-move-notice')).toHaveTextContent('Network failed'),
    );
    expect(log).toHaveBeenCalledWith('[pre-move cancelled] could not be played: Network failed');
    fireEvent.click(screen.getByRole('button', { name: '2 of hearts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play Single' }));
    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(2));
    log.mockRestore();
  });

  it('reports a fixed code when a pre-move error contains a card', async () => {
    const emit = vi.fn((_event, _payload, ack) => ack({ ok: true }));
    setReportSocket({ connected: true, emit } as unknown as Socket);
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    const onAction = vi
      .fn()
      .mockRejectedValueOnce(new Error('Network failed 3C'))
      .mockResolvedValue({ ok: true });
    const lastPlay = { player: 'p2', cards: ['4S'], comboKind: 'single' as const, length: 1 };
    const { rerender } = render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p2', lastPlay })}
        version={4}
        onAction={onAction}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '2 of hearts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stage pre-move' }));
    rerender(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p1', lastPlay })}
        version={5}
        onAction={onAction}
      />,
    );
    await waitFor(() =>
      expect(screen.getByTestId('pre-move-notice')).toHaveTextContent('Network failed 3C'),
    );
    expect(log).toHaveBeenCalledWith('[pre-move cancelled] could not be played: Network failed 3C');
    fireEvent.click(screen.getByRole('button', { name: '2 of hearts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play Single' }));
    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(2));
    expect(emit).toHaveBeenCalledWith(
      'client:report',
      expect.objectContaining({ kind: 'premove', text: 'rejected' }),
      expect.any(Function),
    );
    expect(JSON.stringify(emit.mock.calls)).not.toContain('3C');
    setReportSocket(undefined);
    log.mockRestore();
  });

  it('waits through another player turn before playing at the current version', async () => {
    const onAction = vi.fn(async () => ({ ok: true }));
    const lastPlay = { player: 'p2', cards: ['4S'], comboKind: 'single' as const, length: 1 };
    const { rerender } = render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p2', lastPlay })}
        version={4}
        onAction={onAction}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '2 of hearts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stage pre-move' }));
    rerender(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p4', lastPlay })}
        version={5}
        onAction={onAction}
      />,
    );
    expect(onAction).not.toHaveBeenCalled();
    rerender(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p1', lastPlay })}
        version={6}
        onAction={onAction}
      />,
    );
    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
    expect(onAction).toHaveBeenCalledWith({ type: 'play', cards: ['2H'] }, 6);
  });

  it('cancels an outplayed pre-move, shows the reason, and allows passing', async () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    const onAction = vi.fn(async () => ({ ok: true }));
    const lastPlay = { player: 'p2', cards: ['4S'], comboKind: 'single' as const, length: 1 };
    const { rerender } = render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p2', lastPlay })}
        version={4}
        onAction={onAction}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '5 of diamonds' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stage pre-move' }));
    rerender(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({
          currentTurn: 'p1',
          lastPlay: { player: 'p4', cards: ['6S'], comboKind: 'single', length: 1 },
        })}
        version={5}
        onAction={onAction}
      />,
    );
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.getByTestId('staging-tray')).toHaveTextContent('Empty');
    expect(screen.getByTestId('staging-tray')).toHaveTextContent('Does not beat current play');
    expect(screen.getByTestId('pre-move-notice')).toHaveTextContent('Does not beat current play');
    expect(log).toHaveBeenCalledWith(
      '[pre-move cancelled] Does not beat current play: needs a higher single',
    );
    expect(screen.getByTestId('pre-move-notice')).toBeVisible();
    expect(screen.getByTestId('play-disabled-reason')).toHaveTextContent(
      /^Your turn — beat Dan's single, or pass$/,
    );
    expect(screen.getByTestId('play-disabled-reason')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Pass' }));
    await waitFor(() => expect(onAction).toHaveBeenCalledWith({ type: 'pass' }, 5));
    log.mockRestore();
  });

  it('clears a rejected automatic play and allows a normal play', async () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    const onAction = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, errorMessage: 'Rejected' })
      .mockResolvedValue({ ok: true });
    const lastPlay = { player: 'p2', cards: ['4S'], comboKind: 'single' as const, length: 1 };
    const { rerender } = render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p2', lastPlay })}
        version={4}
        onAction={onAction}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '2 of hearts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stage pre-move' }));
    rerender(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p1', lastPlay })}
        version={5}
        onAction={onAction}
      />,
    );
    await waitFor(() =>
      expect(screen.getByTestId('thirteen-action-error')).toHaveTextContent('Rejected'),
    );
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('staging-tray')).toHaveTextContent('Empty');
    expect(log).toHaveBeenCalledWith('[pre-move cancelled] could not be played: Rejected');
    expect(screen.getByTestId('pre-move-notice')).toHaveTextContent('Rejected');
    fireEvent.click(screen.getByRole('button', { name: '2 of hearts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play Single' }));
    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(2));
    log.mockRestore();
  });

  it('cancels on trick reset before a new lead and logs the reason', () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    const onAction = vi.fn(async () => ({ ok: true }));
    const lastPlay = { player: 'p2', cards: ['4S'], comboKind: 'single' as const, length: 1 };
    const { rerender } = render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p2', lastPlay })}
        version={4}
        onAction={onAction}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '2 of hearts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stage pre-move' }));
    rerender(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p4', lastPlay: null })}
        version={5}
        onAction={onAction}
      />,
    );
    rerender(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p1', lastPlay })}
        version={6}
        onAction={onAction}
      />,
    );
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.getByTestId('staging-tray')).toHaveTextContent('the trick reset');
    expect(log).toHaveBeenCalledWith('[pre-move cancelled] the trick reset');
    log.mockRestore();
  });

  it('allows a waiting pre-move to be cleared', () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({ currentTurn: 'p2' })}
        version={4}
        onAction={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '2 of hearts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stage pre-move' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByTestId('staging-tray')).toHaveTextContent('cleared by player');
    expect(log).toHaveBeenCalledWith('[pre-move cancelled] cleared by player');
    log.mockRestore();
  });

  it('renders instant-win and knock-out game-over scoreboards with signed integer deltas and no $', () => {
    const onBack = vi.fn();
    const { rerender } = render(
      <ThirteenGameOver
        room={ROOM}
        playerId="p1"
        view={makeView({
          instantWins: { p2: 'six_pairs' },
          rankings: ['p2', 'p1', 'p3', 'p4'],
          pointDeltas: { p1: -3, p2: 9, p3: -3, p4: -3 },
          over: true,
        })}
        onBackToHub={onBack}
      />,
    );

    expect(screen.getByText('Instant Win')).toBeInTheDocument();
    expect(screen.getByText('Bob wins immediately!')).toBeInTheDocument();
    expect(screen.getByTestId('thirteen-instant-win-summary')).toHaveTextContent('6 pairs');
    expect(screen.getByTestId('scoreboard')).toHaveTextContent('+9');
    expect(screen.getByTestId('scoreboard')).toHaveTextContent('-3');
    expect(screen.queryByTestId('thirteen-round-history')).toBeNull();
    expect(screen.getByTestId('thirteen-game-over').textContent).not.toMatch(/[$€£¥]/);

    rerender(
      <ThirteenGameOver
        room={ROOM}
        playerId="p1"
        view={makeView({
          knockedOut: ['p4'],
          rankings: ['p1', 'p2', 'p3', 'p4'],
          pointDeltas: { p1: 6, p2: 1, p3: -1, p4: -6 },
          transfers: [{ from: 'p3', to: 'p1', amount: 2, reason: 'breaker-on-2' }],
          history: [
            {
              type: 'play',
              player: 'p3',
              cards: ['2S'],
              comboKind: 'single',
              length: 1,
              chop: false,
            },
            {
              type: 'play',
              player: 'p1',
              cards: ['3S', '3C', '4S', '4C', '5S', '5C'],
              comboKind: 'pair_run_3',
              length: 6,
              chop: true,
              transfer: { from: 'p3', to: 'p1', amount: 2, reason: 'breaker-on-2' },
            },
          ],
          over: true,
        })}
        onBackToHub={onBack}
      />,
    );

    expect(screen.getByTestId('thirteen-ko-summary')).toHaveTextContent('Dan did not play a card');
    expect(screen.getByTestId('scoreboard')).toHaveTextContent('Dan (KO)');
    expect(screen.getByTestId('scoreboard')).toHaveTextContent('+6');
    expect(screen.getByTestId('scoreboard')).toHaveTextContent('-6');
    const koHistory = screen.getByTestId('thirteen-round-history');
    expect(koHistory).toHaveTextContent('Round History');
    expect(koHistory).toHaveTextContent('Chop');
    expect(koHistory).toHaveTextContent('Cara pays Alice 2 pts');
    expect(koHistory.textContent).not.toMatch(/[$€£¥]/);
  });

  it('renders Round History as an ordered list with plays, passes, chops, transfers, and accessible cards', () => {
    render(
      <ThirteenGameOver
        room={ROOM}
        playerId="p1"
        view={makeView({
          rankings: ['p4', 'p1', 'p2', 'p3'],
          pointDeltas: { p1: 1, p2: -3, p3: -1, p4: 3 },
          transfers: [{ from: 'p2', to: 'p4', amount: 4, reason: 'breaker-on-2' }],
          history: [
            {
              type: 'play',
              player: 'p1',
              cards: ['3S', '4C', '5D'],
              comboKind: 'run',
              length: 3,
              chop: false,
            },
            { type: 'pass', player: 'p2' },
            {
              type: 'play',
              player: 'p3',
              cards: ['2H'],
              comboKind: 'single',
              length: 1,
              chop: false,
            },
            {
              type: 'play',
              player: 'p2',
              cards: ['6S', '6C', '7S', '7C', '8S', '8C'],
              comboKind: 'pair_run_3',
              length: 6,
              chop: true,
            },
            {
              type: 'play',
              player: 'p4',
              cards: ['9S', '9C', '9D', '9H'],
              comboKind: 'quad',
              length: 4,
              chop: true,
              transfer: { from: 'p2', to: 'p4', amount: 4, reason: 'breaker-on-2' },
            },
          ],
          over: true,
        })}
        onBackToHub={vi.fn()}
      />,
    );

    const panel = screen.getByTestId('thirteen-round-history');
    expect(panel).toHaveTextContent('Round History');
    const details = panel.querySelector('details');
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute('open');

    const summary = details!.querySelector('summary');
    expect(summary).not.toBeNull();
    fireEvent.click(summary!);
    expect(details).toHaveAttribute('open');

    const list = panel.querySelector('ol');
    expect(list).not.toBeNull();
    const items = Array.from(list!.querySelectorAll('li'));
    expect(items).toHaveLength(5);

    expect(items[0]).toHaveTextContent('Alice played');
    expect(items[0]!.querySelector('[aria-label="3 of spades"]')).not.toBeNull();
    expect(items[0]!.querySelector('[aria-label="4 of clubs"]')).not.toBeNull();
    expect(items[0]!.querySelector('[aria-label="5 of diamonds"]')).not.toBeNull();
    expect(items[0]!.querySelector('[data-suit-icon="spades"]')).not.toBeNull();
    expect(items[0]).not.toHaveTextContent('Chop');

    expect(items[1]).toHaveTextContent('Bob passed');

    expect(items[2]).toHaveTextContent('Cara played');
    expect(items[2]!.querySelector('[aria-label="2 of hearts"]')).not.toBeNull();
    expect(items[2]!.querySelector('[data-suit-icon="hearts"]')).not.toBeNull();

    expect(items[3]).toHaveTextContent('Bob played');
    expect(items[3]).toHaveTextContent('Chop');
    expect(items[3]).not.toHaveTextContent('pays');

    expect(items[4]).toHaveTextContent('Dan played');
    expect(items[4]).toHaveTextContent('Chop');
    expect(items[4]).toHaveTextContent('Bob pays Dan 4 pts');

    expect(panel.textContent).not.toMatch(/[$€£¥]/);
  });

  it('handles 50+ Round History entries in a scrollable container', () => {
    const manyEntries: HistoryEntry[] = Array.from({ length: 55 }, (_, i) =>
      i % 2 === 0
        ? {
            type: 'play',
            player: 'p1',
            cards: ['3S'],
            comboKind: 'single',
            length: 1,
            chop: false,
          }
        : { type: 'pass', player: 'p2' },
    );

    render(
      <ThirteenGameOver
        room={ROOM}
        playerId="p1"
        view={makeView({
          rankings: ['p1', 'p2', 'p3', 'p4'],
          pointDeltas: { p1: 3, p2: -1, p3: -1, p4: -1 },
          history: manyEntries,
          over: true,
        })}
        onBackToHub={vi.fn()}
      />,
    );

    const panel = screen.getByTestId('thirteen-round-history');
    const list = panel.querySelector('ol');
    expect(list).not.toBeNull();
    expect(list!.querySelectorAll('li')).toHaveLength(55);
    expect(list!.className).toContain('overflow-y-auto');
  });

  it('shows Play again for host or when host is disconnected, and Waiting for non-host otherwise', () => {
    const onPlayAgain = vi.fn();
    const { rerender } = render(
      <ThirteenGameOver
        room={ROOM}
        playerId="p1"
        view={makeView({
          rankings: ['p1', 'p2', 'p3', 'p4'],
          pointDeltas: { p1: 3, p2: -1, p3: -1, p4: -1 },
          over: true,
        })}
        onPlayAgain={onPlayAgain}
        playAgainError="Cannot play again right now."
        onBackToHub={vi.fn()}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Cannot play again right now.');
    fireEvent.click(screen.getByRole('button', { name: 'Play again' }));
    expect(onPlayAgain).toHaveBeenCalledTimes(1);

    rerender(
      <ThirteenGameOver
        room={ROOM}
        playerId="p3"
        view={makeView({
          rankings: ['p1', 'p2', 'p3', 'p4'],
          pointDeltas: { p1: 3, p2: -1, p3: -1, p4: -1 },
          over: true,
        })}
        onPlayAgain={onPlayAgain}
        onBackToHub={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Play again' })).toBeNull();
    expect(screen.getByText(/Waiting for the host/i)).toBeInTheDocument();

    rerender(
      <ThirteenGameOver
        room={{
          ...ROOM,
          players: ROOM.players.map((p) => (p.id === 'p1' ? { ...p, connected: false } : p)),
        }}
        playerId="p3"
        view={makeView({
          rankings: ['p1', 'p2', 'p3', 'p4'],
          pointDeltas: { p1: 3, p2: -1, p3: -1, p4: -1 },
          over: true,
        })}
        onPlayAgain={onPlayAgain}
        onBackToHub={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Play again' })).toBeEnabled();
  });

  it('renders a collapsed payment breakdown with plain reasons and conditional knock-out and chop notes', () => {
    const { rerender } = render(
      <ThirteenGameOver
        room={ROOM}
        playerId="p1"
        view={makeView({
          rankings: ['p1', 'p2', 'p3', 'p4'],
          pointDeltas: { p1: 9, p2: 0, p3: -1, p4: -8 },
          payments: [
            { from: 'p4', to: 'p1', amount: 6, reason: 'knockout' },
            { from: 'p4', to: 'p1', amount: 2, reason: 'twos' },
            { from: 'p3', to: 'p2', amount: 1, reason: 'place' },
            { from: 'p2', to: 'p1', amount: 1, reason: 'chop' },
          ],
          knockedOut: ['p4'],
          over: true,
        })}
        onBackToHub={vi.fn()}
      />,
    );

    const panel = screen.getByTestId('thirteen-payment-breakdown');
    const details = panel.querySelector('details');
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute('open');
    const summary = details!.querySelector('summary')!;
    expect(summary).toHaveTextContent('How the points were counted');
    expect(summary.className).toContain('min-h-11');
    expect(summary.className).toContain('focus-visible:outline-2');
    fireEvent.click(summary);
    expect(details).toHaveAttribute('open');

    expect(panel).toHaveTextContent('Dan gave 6 pts to Alice');
    expect(panel).toHaveTextContent('knock-out');
    expect(panel).toHaveTextContent('Dan gave 2 pts to Alice');
    expect(panel).toHaveTextContent('2s still held');
    expect(panel).toHaveTextContent('Cara gave 1 pt to Bob');
    expect(panel).toHaveTextContent('finishing places');
    expect(panel).toHaveTextContent('Bob gave 1 pt to Alice');
    expect(panel).toHaveTextContent('chop');
    expect(panel).toHaveTextContent(/not played a card when .* went out is knocked out/i);
    expect(panel).toHaveTextContent(/Beating 2s with a chop moves points/i);
    expect(panel).toHaveTextContent(/later chop on top/i);
    expect(panel.textContent).not.toMatch(/[$€£¥]|\b(pot|ante|debt|owes)\b|pay\b.*\bback/i);

    rerender(
      <ThirteenGameOver
        room={ROOM}
        playerId="p1"
        view={makeView({
          instantWins: { p2: 'six_pairs' },
          rankings: ['p2', 'p1', 'p3', 'p4'],
          pointDeltas: { p1: -3, p2: 9, p3: -3, p4: -3 },
          payments: [
            { from: 'p1', to: 'p2', amount: 3, reason: 'instant-win' },
            { from: 'p3', to: 'p2', amount: 3, reason: 'instant-win' },
            { from: 'p4', to: 'p2', amount: 3, reason: 'instant-win' },
          ],
          over: true,
        })}
        onBackToHub={vi.fn()}
      />,
    );

    const iwPanel = screen.getByTestId('thirteen-payment-breakdown');
    expect(iwPanel).toHaveTextContent('Alice gave 3 pts to Bob');
    expect(iwPanel).toHaveTextContent('instant win');
    expect(iwPanel).not.toHaveTextContent(/knocked out/i);
    expect(iwPanel).not.toHaveTextContent(/Beating 2s with a chop/i);
    expect(iwPanel.textContent).not.toMatch(/[$€£¥]|\b(pot|ante|debt|owes)\b|pay\b.*\bback/i);
  });

  it('omits Next deal without room.nextSeats and shows statuses, open seat, leavers, and waiting text with nextSeats', () => {
    const view = makeView({
      rankings: ['p1', 'p2', 'p3', 'p4'],
      pointDeltas: { p1: 3, p2: 1, p3: -1, p4: -3 },
      over: true,
    });

    const { rerender } = render(
      <ThirteenGameOver room={ROOM} playerId="p1" view={view} onBackToHub={vi.fn()} />,
    );
    expect(screen.queryByTestId('thirteen-next-deal')).toBeNull();

    const roomWithNext: LobbyInfo = {
      ...ROOM,
      players: [
        { id: 'p1', name: 'Alice', avatar: '🦊', connected: true, isBot: false },
        { id: 'p2', name: 'Bob', connected: true, isBot: true },
        { id: 'p3', name: 'Cara', connected: false, isBot: false },
        { id: 'p4', name: 'Dan', connected: true, isBot: false, steppingDown: true },
        { id: 'p5', name: 'Eve', connected: false, isBot: false },
      ],
      nextSeats: [
        { id: 'p1', name: 'Alice', avatar: '🦊', connected: true, isBot: false },
        { id: 'p2', name: 'Bob', connected: true, isBot: true },
        { id: 'p3', name: 'Cara', connected: false, isBot: false },
        { name: 'Sam', avatar: '🐼', connected: true, isBot: false },
      ],
    };

    rerender(
      <ThirteenGameOver
        room={roomWithNext}
        playerId="p1"
        view={view}
        onPlayAgain={vi.fn()}
        onBackToHub={vi.fn()}
      />,
    );

    const nextDeal = screen.getByTestId('thirteen-next-deal');
    expect(nextDeal).toHaveTextContent('Next deal');
    expect(nextDeal).toHaveTextContent('ABCD');
    expect(nextDeal).toHaveTextContent('3 of 4 seats ready');

    const seatItems = Array.from(nextDeal.querySelectorAll('ol li'));
    expect(seatItems).toHaveLength(4);
    expect(seatItems[0]).toHaveTextContent('Alice');
    expect(seatItems[0]).toHaveTextContent('🦊');
    expect(seatItems[0]).toHaveTextContent('(you)');
    expect(seatItems[0]).toHaveTextContent('Ready');
    expect(seatItems[1]).toHaveTextContent('Bob');
    expect(seatItems[1]).toHaveTextContent('Bot');
    expect(seatItems[2]).toHaveTextContent('Cara');
    expect(seatItems[2]).toHaveTextContent('Away');
    expect(seatItems[2]).toHaveTextContent(/seat kept/i);
    expect(seatItems[3]).toHaveTextContent('Sam');
    expect(seatItems[3]).toHaveTextContent('🐼');
    expect(seatItems[3]).toHaveTextContent('Joining from queue');

    expect(nextDeal).toHaveTextContent('Dan gives up their seat');
    expect(nextDeal).toHaveTextContent('Eve has left');

    // Open seat and spectator view
    const roomWithOpenSeat: LobbyInfo = {
      ...ROOM,
      players: [
        { id: 'p1', name: 'Alice', connected: true, isBot: false },
        { id: 'p2', name: 'Bob', connected: true, isBot: true },
        { id: 'p4', name: 'Dan', connected: true, isBot: false, steppingDown: true },
      ],
      nextSeats: [
        { id: 'p1', name: 'Alice', connected: true, isBot: false },
        { id: 'p2', name: 'Bob', connected: true, isBot: true },
      ],
    };

    rerender(
      <ThirteenGameOver
        room={roomWithOpenSeat}
        playerId=""
        spectating
        view={view}
        onBackToHub={vi.fn()}
      />,
    );

    const specNextDeal = screen.getByTestId('thirteen-next-deal');
    expect(specNextDeal).toHaveTextContent('2 of 4 seats ready');
    const specSeats = Array.from(specNextDeal.querySelectorAll('ol li'));
    expect(specSeats).toHaveLength(4);
    expect(specSeats[2]).toHaveTextContent('Open seat');
    expect(specSeats[3]).toHaveTextContent('Open seat');
    expect(specNextDeal).not.toHaveTextContent('(you)');
    expect(specNextDeal).toHaveTextContent('Dan gives up their seat');
    expect(screen.getByText(/Waiting for the next deal/i)).toBeInTheDocument();
  });
});

describe('ThirteenScreen turn timer', () => {
  const timed = { ...ROOM, turnMs: 30_000, turnLeftMs: 20_000 };
  const show = (currentTurn: string, room: LobbyInfo) =>
    render(
      <ThirteenScreen
        room={room}
        playerId="p1"
        view={makeView({ currentTurn })}
        version={3}
        onAction={vi.fn()}
      />,
    );

  it('shows the ring on a human turn only, and never without a limit', () => {
    show('p1', timed);
    expect(screen.getByTestId('thirteen-turn-timer')).toBeInTheDocument();
    cleanup();
    show('p2', timed); // Bob is a bot: the server runs no clock for him
    expect(screen.queryByTestId('thirteen-turn-timer')).toBeNull();
    cleanup();
    show('p1', ROOM);
    expect(screen.queryByTestId('thirteen-turn-timer')).toBeNull();
  });
});

describe('ThirteenScreen top-down table and opponent hands', () => {
  it('places 4p opponents around CardTable without enclosing center or local hand', () => {
    render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({
          handCounts: { p1: 13, p2: 13, p3: 13, p4: 13 },
          finishedOrder: [],
        })}
        version={1}
        onAction={vi.fn()}
      />,
    );

    const table = screen.getByTestId('card-table');
    const opponents = screen.getByTestId('thirteen-opponents');
    expect(table).toContainElement(opponents);
    expect(table).toContainElement(screen.getByTestId('thirteen-table'));
    expect(table).toContainElement(screen.getByTestId('card-hand'));
    expect(opponents).not.toContainElement(screen.getByTestId('thirteen-table'));
    expect(opponents).not.toContainElement(screen.getByTestId('card-hand'));

    const seats = screen.getAllByTestId('player-seat');
    expect(seats).toHaveLength(3);
    expect(seats[0]).toHaveAttribute('data-player-id', 'p2');
    expect(seats[0]).toHaveAttribute('data-seat-position', 'left');
    expect(seats[1]).toHaveAttribute('data-player-id', 'p3');
    expect(seats[1]).toHaveAttribute('data-seat-position', 'top');
    expect(seats[2]).toHaveAttribute('data-player-id', 'p4');
    expect(seats[2]).toHaveAttribute('data-seat-position', 'right');
  });

  it('renders an invalid-state fallback when Thirteen receives a non-4-player state', () => {
    const twoPlayerRoom: LobbyInfo = {
      ...ROOM,
      players: ROOM.players.slice(0, 2),
    };
    const { rerender } = render(
      <ThirteenScreen
        room={twoPlayerRoom}
        playerId="p1"
        view={makeView({
          players: ['p1', 'p2'],
          handCounts: { p1: 13, p2: 13 },
          finishedOrder: [],
        })}
        version={1}
        onAction={vi.fn()}
      />,
    );

    expect(screen.getByTestId('thirteen-invalid-state')).toHaveTextContent(
      'Game 13 requires 4 seated players (received 2).',
    );
    expect(screen.queryByTestId('card-table')).toBeNull();

    const threePlayerRoom: LobbyInfo = {
      ...ROOM,
      players: ROOM.players.slice(0, 3),
    };
    rerender(
      <ThirteenScreen
        room={threePlayerRoom}
        playerId="p1"
        view={makeView({
          players: ['p1', 'p2', 'p3'],
          handCounts: { p1: 13, p2: 13, p3: 13 },
          finishedOrder: [],
        })}
        version={1}
        onAction={vi.fn()}
      />,
    );

    expect(screen.getByTestId('thirteen-invalid-state')).toHaveTextContent(
      'Game 13 requires 4 seated players (received 3).',
    );
    expect(screen.queryByTestId('card-table')).toBeNull();
  });

  it('renders exact card counts across 13/8/1/0 and face-down card backs without hidden-info leaks', () => {
    const { container, rerender } = render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({
          handCounts: { p1: 6, p2: 13, p3: 8, p4: 1 },
          finishedOrder: [],
        })}
        version={2}
        onAction={vi.fn()}
      />,
    );

    const expectedCounts: Array<[string, string, number]> = [
      ['p2', 'Bob', 13],
      ['p3', 'Cara', 8],
      ['p4', 'Dan', 1],
    ];

    for (const [id, name, count] of expectedCounts) {
      const seat = container.querySelector(`[data-testid="player-seat"][data-player-id="${id}"]`);
      expect(seat).not.toBeNull();
      expect(seat!.querySelectorAll('[data-testid="opponent-card-back"]')).toHaveLength(count);
      const nameEl = seat!.querySelector('[data-testid="opponent-name"]');
      expect(nameEl).toHaveTextContent(name);
      expect(nameEl!.textContent).toBe(name);
      expect(seat!.textContent?.trim()).toBe(`${name}${count} ${count === 1 ? 'card' : 'cards'}`);
    }

    // Hidden-info DOM guarantees inside opponent seats
    const opponentsRegion = screen.getByTestId('thirteen-opponents');
    expect(opponentsRegion.querySelectorAll('[data-card-id]')).toHaveLength(0);
    expect(opponentsRegion.querySelectorAll('[data-suit]')).toHaveLength(0);
    expect(opponentsRegion.querySelectorAll('[data-rank]')).toHaveLength(0);

    const allOppBacks = opponentsRegion.querySelectorAll('[data-testid="opponent-card-back"]');
    expect(allOppBacks).toHaveLength(22);
    for (const back of allOppBacks) {
      expect(back).toHaveAttribute('data-face-down', 'true');
      expect(back).toHaveAttribute('aria-label', 'Face-down card');
    }

    // Transition p4 down to 0 cards.
    rerender(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({
          handCounts: { p1: 6, p2: 13, p3: 8, p4: 0 },
          finishedOrder: ['p4'],
        })}
        version={3}
        onAction={vi.fn()}
      />,
    );
    const danSeat = container.querySelector('[data-testid="player-seat"][data-player-id="p4"]');
    expect(danSeat!.querySelectorAll('[data-testid="opponent-card-back"]')).toHaveLength(0);
    expect(danSeat!.textContent?.trim()).toBe('Dan0 cards');
  });

  it('exposes accessible states and visible counts and pass status', () => {
    const roomWithDisconnect: LobbyInfo = {
      ...ROOM,
      players: ROOM.players.map((p) => (p.id === 'p4' ? { ...p, connected: false } : p)),
    };

    const { rerender } = render(
      <ThirteenScreen
        room={roomWithDisconnect}
        playerId="p1"
        view={makeView({
          currentTurn: 'p2',
          passed: ['p2'],
          knockedOut: ['p3'],
          finishedOrder: [],
          handCounts: { p1: 6, p2: 5, p3: 13, p4: 7 },
        })}
        version={4}
        onAction={vi.fn()}
      />,
    );

    const seats = screen.getAllByTestId('player-seat');
    expect(seats[0]).toHaveAttribute('role', 'group');
    expect(seats[0]).toHaveAttribute('data-active-turn', 'true');
    expect(seats[0]).toHaveAttribute('aria-current', 'step');
    expect(seats[0]).toHaveAttribute('data-passed', 'true');
    expect(seats[0]).toHaveAttribute('aria-label', expect.stringContaining('5 cards'));
    expect(seats[0]).toHaveAttribute('aria-label', expect.stringContaining('current turn'));
    expect(seats[0]).toHaveAttribute('aria-label', expect.stringContaining('passed'));
    expect(seats[0]!.textContent?.trim()).toBe('Bob5 cardsTurn');

    expect(seats[1]).toHaveAttribute('role', 'group');
    expect(seats[1]).toHaveAttribute('data-knocked-out', 'true');
    expect(seats[1]).toHaveAttribute('aria-label', expect.stringContaining('13 cards'));
    expect(seats[1]).toHaveAttribute('aria-label', expect.stringContaining('knocked out'));
    expect(seats[1]!.textContent?.trim()).toBe('Cara13 cards');

    expect(seats[2]).toHaveAttribute('role', 'group');
    expect(seats[2]).toHaveAttribute('data-connected', 'false');
    expect(seats[2]).toHaveAttribute('aria-label', expect.stringContaining('7 cards'));
    expect(seats[2]).toHaveAttribute('aria-label', expect.stringContaining('disconnected'));
    expect(seats[2]!.textContent?.trim()).toBe('Dan7 cards');

    rerender(
      <ThirteenScreen
        room={roomWithDisconnect}
        playerId="p1"
        view={makeView({
          currentTurn: 'p2',
          passed: [],
          knockedOut: ['p3'],
          finishedOrder: [],
          handCounts: { p1: 6, p2: 5, p3: 13, p4: 7 },
        })}
        version={5}
        onAction={vi.fn()}
      />,
    );
    expect(seats[0]!.textContent?.trim()).toBe('Bob5 cardsTurn');
  });

  it('switches left/right OpponentHand orientation on desktop matchMedia without duplicating DOM card backs', () => {
    setDesktopMatchMedia(true);
    const { container } = render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({
          handCounts: { p1: 6, p2: 13, p3: 8, p4: 4 },
          finishedOrder: [],
        })}
        version={2}
        onAction={vi.fn()}
      />,
    );

    const leftHand = container.querySelector(
      '[data-seat-position="left"] [data-testid="opponent-hand"]',
    );
    const topHand = container.querySelector(
      '[data-seat-position="top"] [data-testid="opponent-hand"]',
    );
    const rightHand = container.querySelector(
      '[data-seat-position="right"] [data-testid="opponent-hand"]',
    );
    expect(leftHand).toHaveAttribute('data-orientation', 'vertical');
    expect(topHand).toHaveAttribute('data-orientation', 'horizontal');
    expect(rightHand).toHaveAttribute('data-orientation', 'vertical');
    expect(screen.getAllByTestId('opponent-card-back')).toHaveLength(25);

    setDesktopMatchMedia(false);
    cleanup();
    render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({
          handCounts: { p1: 6, p2: 13, p3: 8, p4: 4 },
          finishedOrder: [],
        })}
        version={3}
        onAction={vi.fn()}
      />,
    );
    for (const hand of screen.getAllByTestId('opponent-hand')) {
      expect(hand).toHaveAttribute('data-orientation', 'horizontal');
    }
    expect(screen.getAllByTestId('opponent-card-back')).toHaveLength(25);
  });

  it('renders a 12-card run in lastPlay inside thirteen-last-play', () => {
    const twelveRun = ['3S', '4C', '5D', '6H', '7S', '8C', '9D', '10H', 'JS', 'QC', 'KD', 'AH'];
    render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({
          lastPlay: { player: 'p2', cards: twelveRun, comboKind: 'run', length: 12 },
          finishedOrder: [],
        })}
        version={5}
        onAction={vi.fn()}
      />,
    );

    const lastPlay = screen.getByTestId('thirteen-last-play');
    expect(lastPlay.querySelectorAll('[data-card-id]')).toHaveLength(12);
  });

  it('animates newly played cards into center from the playing seat direction without re-triggering on hand selection', () => {
    setDesktopMatchMedia(true);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const left = this.dataset.playerId === 'p2' ? 10 : 100;
      const top = this.hasAttribute('data-hand-origin') ? 300 : 100;
      return {
        left,
        top,
        width: 100,
        height: 100,
        right: left + 100,
        bottom: top + 100,
        x: left,
        y: top,
        toJSON: () => ({}),
      };
    });
    const { rerender } = render(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({
          lastPlay: { player: 'p1', cards: ['3S'], comboKind: 'single', length: 1 },
          finishedOrder: [],
        })}
        version={2}
        onAction={vi.fn()}
      />,
    );

    const firstCardEl = screen
      .getByTestId('thirteen-last-play')
      .querySelector('[data-card-id="3S"]') as HTMLElement;
    expect(firstCardEl).toHaveClass('pg-animate-play-to-center');
    expect(
      screen
        .getByTestId('thirteen-last-play')
        .parentElement!.style.getPropertyValue('--pg-play-from-x'),
    ).toBe('0px');
    expect(
      screen
        .getByTestId('thirteen-last-play')
        .parentElement!.style.getPropertyValue('--pg-play-from-y'),
    ).toBe('200px');

    // Selecting a card in hand must not remount the center card element
    fireEvent.click(screen.getByRole('button', { name: '5 of diamonds' }));
    const sameCardEl = screen
      .getByTestId('thirteen-last-play')
      .querySelector('[data-card-id="3S"]') as HTMLElement;
    expect(sameCardEl).toBe(firstCardEl);

    // Left opponent (p2) plays from its measured seat and mounts new elements.
    rerender(
      <ThirteenScreen
        room={ROOM}
        playerId="p1"
        view={makeView({
          lastPlay: { player: 'p2', cards: ['4S', '4C'], comboKind: 'pair', length: 2 },
          finishedOrder: [],
        })}
        version={3}
        onAction={vi.fn()}
      />,
    );

    const leftPlayCards = screen
      .getByTestId('thirteen-last-play')
      .querySelectorAll<HTMLElement>('[data-card-id]');
    expect(leftPlayCards).toHaveLength(2);
    expect(leftPlayCards[0]).toHaveClass('pg-animate-play-to-center');
    expect(
      screen
        .getByTestId('thirteen-last-play')
        .parentElement!.style.getPropertyValue('--pg-play-from-x'),
    ).toBe('-90px');
    expect(
      screen
        .getByTestId('thirteen-last-play')
        .parentElement!.style.getPropertyValue('--pg-play-from-y'),
    ).toBe('0px');
    expect(leftPlayCards[0]!.style.animationDelay).toBe('0ms');
    expect(leftPlayCards[1]!.style.animationDelay).toBe('24ms');
  });

  it('announces singular card count in player-seat aria-label and attaches ResizeObserver after invalid-to-valid transition', () => {
    const observe = vi.fn();
    const disconnect = vi.fn();
    const OriginalResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      observe = observe;
      unobserve = vi.fn();
      disconnect = disconnect;
    } as unknown as typeof ResizeObserver;

    try {
      const threePlayerRoom: LobbyInfo = {
        ...ROOM,
        players: ROOM.players.slice(0, 3),
      };

      const { rerender } = render(
        <ThirteenScreen
          room={threePlayerRoom}
          playerId="p1"
          view={makeView({
            players: ['p1', 'p2', 'p3'],
            handCounts: { p1: 13, p2: 13, p3: 13 },
            finishedOrder: [],
          })}
          version={1}
          onAction={vi.fn()}
        />,
      );

      expect(screen.getByTestId('thirteen-invalid-state')).toBeInTheDocument();
      expect(observe).not.toHaveBeenCalled();

      rerender(
        <ThirteenScreen
          room={ROOM}
          playerId="p1"
          view={makeView({
            handCounts: { p1: 6, p2: 1, p3: 8, p4: 4 },
            finishedOrder: [],
          })}
          version={2}
          onAction={vi.fn()}
        />,
      );

      expect(screen.getByTestId('thirteen-screen')).toBeInTheDocument();
      expect(observe).toHaveBeenCalledWith(screen.getByTestId('thirteen-table'));

      const seats = screen.getAllByTestId('player-seat');
      expect(seats[0]).toHaveAttribute('role', 'group');
      expect(seats[0]).toHaveAttribute('aria-label', 'Bob, 1 card');
    } finally {
      globalThis.ResizeObserver = OriginalResizeObserver;
    }
  });

  describe('nudge button', () => {
    it('shows Nudge button only when seated, game active, another connected human turn, and onNudge provided', () => {
      const onNudge = vi.fn().mockResolvedValue({ ok: true });
      const { rerender } = render(
        <ThirteenScreen
          room={ROOM}
          playerId="p1"
          version={1}
          onAction={vi.fn()}
          onNudge={onNudge}
          view={makeView({ currentTurn: 'p3' })}
        />,
      );
      expect(screen.getByRole('button', { name: 'Nudge Cara' })).toBeVisible();

      // Own turn: hidden
      rerender(
        <ThirteenScreen
          room={ROOM}
          playerId="p1"
          version={1}
          onAction={vi.fn()}
          onNudge={onNudge}
          view={makeView({ currentTurn: 'p1' })}
        />,
      );
      expect(screen.queryByRole('button', { name: /Nudge / })).not.toBeInTheDocument();

      // Bot turn (p2 is bot): hidden
      rerender(
        <ThirteenScreen
          room={ROOM}
          playerId="p1"
          version={1}
          onAction={vi.fn()}
          onNudge={onNudge}
          view={makeView({ currentTurn: 'p2' })}
        />,
      );
      expect(screen.queryByRole('button', { name: /Nudge / })).not.toBeInTheDocument();

      // Disconnected human turn: hidden
      const disconnectedRoom: LobbyInfo = {
        ...ROOM,
        players: ROOM.players.map((p) => (p.id === 'p3' ? { ...p, connected: false } : p)),
      };
      rerender(
        <ThirteenScreen
          room={disconnectedRoom}
          playerId="p1"
          version={1}
          onAction={vi.fn()}
          onNudge={onNudge}
          view={makeView({ currentTurn: 'p3' })}
        />,
      );
      expect(screen.queryByRole('button', { name: /Nudge / })).not.toBeInTheDocument();

      // Spectating: hidden
      rerender(
        <ThirteenScreen
          room={ROOM}
          playerId=""
          spectating
          version={1}
          onAction={vi.fn()}
          onNudge={onNudge}
          view={makeView({ currentTurn: 'p3' })}
        />,
      );
      expect(screen.queryByRole('button', { name: /Nudge / })).not.toBeInTheDocument();

      // Game over: hidden
      rerender(
        <ThirteenScreen
          room={ROOM}
          playerId="p1"
          version={1}
          onAction={vi.fn()}
          onNudge={onNudge}
          view={makeView({ currentTurn: 'p3', over: true })}
        />,
      );
      expect(screen.queryByRole('button', { name: /Nudge / })).not.toBeInTheDocument();

      // No onNudge prop: hidden
      rerender(
        <ThirteenScreen
          room={ROOM}
          playerId="p1"
          version={1}
          onAction={vi.fn()}
          view={makeView({ currentTurn: 'p3' })}
        />,
      );
      expect(screen.queryByRole('button', { name: /Nudge / })).not.toBeInTheDocument();
    });

    it('calls onNudge with current version, updates aria-label, and stays disabled for 30s', async () => {
      vi.useFakeTimers();
      try {
        const onNudge = vi.fn().mockResolvedValue({ ok: true });
        render(
          <ThirteenScreen
            room={ROOM}
            playerId="p1"
            version={7}
            onAction={vi.fn()}
            onNudge={onNudge}
            view={makeView({ currentTurn: 'p3' })}
          />,
        );
        const btn = screen.getByRole('button', { name: 'Nudge Cara' });
        fireEvent.click(btn);
        expect(onNudge).toHaveBeenCalledWith(7);
        await act(async () => {
          await Promise.resolve();
        });
        expect(btn).toBeDisabled();
        expect(btn).toHaveTextContent('Nudged');
        expect(btn).toHaveAttribute('aria-label', 'Nudged Cara');

        act(() => {
          vi.advanceTimersByTime(29_999);
        });
        expect(btn).toBeDisabled();
        expect(btn).toHaveTextContent('Nudged');

        act(() => {
          vi.advanceTimersByTime(1);
        });
        expect(btn).toBeEnabled();
        expect(btn).toHaveTextContent('Nudge');
        expect(btn).toHaveAttribute('aria-label', 'Nudge Cara');
      } finally {
        vi.useRealTimers();
      }
    });

    it('resets label to Nudge on turn change mid-cooldown while staying disabled until 30s', async () => {
      vi.useFakeTimers();
      try {
        const onNudge = vi.fn().mockResolvedValue({ ok: true });
        const { rerender } = render(
          <ThirteenScreen
            room={ROOM}
            playerId="p1"
            version={7}
            onAction={vi.fn()}
            onNudge={onNudge}
            view={makeView({ currentTurn: 'p3' })}
          />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Nudge Cara' }));
        await act(async () => {
          await Promise.resolve();
        });
        expect(screen.getByRole('button', { name: 'Nudged Cara' })).toBeDisabled();

        rerender(
          <ThirteenScreen
            room={ROOM}
            playerId="p1"
            version={8}
            onAction={vi.fn()}
            onNudge={onNudge}
            view={makeView({ currentTurn: 'p4' })}
          />,
        );
        const btn = screen.getByRole('button', { name: 'Nudge Dan' });
        expect(btn).toHaveTextContent('Nudge');
        expect(btn).toBeDisabled();

        act(() => {
          vi.advanceTimersByTime(29_999);
        });
        expect(btn).toBeDisabled();

        act(() => {
          vi.advanceTimersByTime(1);
        });
        expect(btn).toBeEnabled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not show Nudged when an ack resolves after the version advanced', async () => {
      vi.useFakeTimers();
      try {
        let resolveAck!: (v: { ok: boolean }) => void;
        const onNudge = vi.fn(
          () =>
            new Promise<{ ok: boolean }>((resolve) => {
              resolveAck = resolve;
            }),
        );
        const { rerender } = render(
          <ThirteenScreen
            room={ROOM}
            playerId="p1"
            version={7}
            onAction={vi.fn()}
            onNudge={onNudge}
            view={makeView({ currentTurn: 'p3' })}
          />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Nudge Cara' }));

        rerender(
          <ThirteenScreen
            room={ROOM}
            playerId="p1"
            version={8}
            onAction={vi.fn()}
            onNudge={onNudge}
            view={makeView({ currentTurn: 'p4' })}
          />,
        );

        await act(async () => {
          resolveAck({ ok: true });
          await Promise.resolve();
        });

        const btn = screen.getByRole('button', { name: 'Nudge Dan' });
        expect(btn).toHaveTextContent('Nudge');
        expect(btn).toBeDisabled();

        act(() => {
          vi.advanceTimersByTime(30_000);
        });
        expect(btn).toBeEnabled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('leaves the button enabled when a nudge is rejected', async () => {
      const onNudge = vi.fn().mockResolvedValue({ ok: false, errorMessage: 'Wait' });
      render(
        <ThirteenScreen
          room={ROOM}
          playerId="p1"
          version={7}
          onAction={vi.fn()}
          onNudge={onNudge}
          view={makeView({ currentTurn: 'p3' })}
        />,
      );
      const btn = screen.getByRole('button', { name: 'Nudge Cara' });
      fireEvent.click(btn);
      await waitFor(() => {
        expect(onNudge).toHaveBeenCalledWith(7);
        expect(btn).toBeEnabled();
        expect(btn).toHaveTextContent('Nudge');
        expect(btn).toHaveAttribute('aria-label', 'Nudge Cara');
      });
    });

    it('keeps nudge cooldown across unmount and remount for the same room and seat', async () => {
      vi.useFakeTimers();
      try {
        const onNudge = vi.fn().mockResolvedValue({ ok: true });
        const { unmount } = render(
          <ThirteenScreen
            room={ROOM}
            playerId="p1"
            version={7}
            onAction={vi.fn()}
            onNudge={onNudge}
            view={makeView({ currentTurn: 'p3' })}
          />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Nudge Cara' }));
        await act(async () => {
          await Promise.resolve();
        });
        expect(screen.getByRole('button', { name: 'Nudged Cara' })).toBeDisabled();

        unmount();
        act(() => {
          vi.advanceTimersByTime(10_000);
        });

        const remounted = render(
          <ThirteenScreen
            room={ROOM}
            playerId="p1"
            version={7}
            onAction={vi.fn()}
            onNudge={onNudge}
            view={makeView({ currentTurn: 'p3' })}
          />,
        );
        const btn = screen.getByRole('button', { name: 'Nudged Cara' });
        expect(btn).toBeDisabled();

        act(() => {
          vi.advanceTimersByTime(19_999);
        });
        expect(btn).toBeDisabled();

        act(() => {
          vi.advanceTimersByTime(1);
        });
        expect(btn).toBeEnabled();
        expect(btn).toHaveTextContent('Nudge');
        remounted.unmount();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

it('anchors a single contextual prompt to the active hand, including the passed exception', () => {
  const play = { player: 'p2', cards: ['4S'], comboKind: 'single' as const, length: 1 };
  const { container } = render(
    <ThirteenScreen
      room={ROOM}
      playerId="p1"
      version={1}
      onAction={vi.fn()}
      view={makeView({ lastPlay: play, passed: ['p1'] })}
    />,
  );
  expect(container.querySelector('[data-table-info]')).toHaveTextContent('You passed.');
  expect(container.querySelector('[data-table-info]')).not.toHaveTextContent('Your turn');
  expect(screen.getByTestId('play-disabled-reason')).toHaveTextContent(
    'Your turn — play only 4 consecutive pairs (top breaker), or pass',
  );
  expect(container.querySelector('[data-hand-origin][aria-current="step"]')).toContainElement(
    screen.getByTestId('play-disabled-reason'),
  );
});
