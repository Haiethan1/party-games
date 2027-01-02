// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSeat, saveSeat } from '../lib/storage.js';
import { RoomPage } from './RoomPage.js';
import * as sound from '../lib/sound.js';

type Listener = (...args: unknown[]) => void;

function createMockSocket() {
  const listeners = new Map<string, Set<Listener>>();

  return {
    connected: false,
    connect: vi.fn(),
    disconnect: vi.fn(),
    emit: vi.fn(),
    on: vi.fn((event: string, fn: Listener) => {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(fn);
    }),
    off: vi.fn((event: string, fn: Listener) => {
      listeners.get(event)?.delete(fn);
    }),
    trigger(event: string, ...args: unknown[]) {
      for (const fn of listeners.get(event) ?? []) {
        fn(...args);
      }
    },
  };
}

let mockSocket = createMockSocket();

vi.mock('../lib/RoomSocketContext.js', () => ({
  useRoomSocket: () => ({
    socket: mockSocket,
    connected: mockSocket.connected,
    everConnected: false,
  }),
}));

function HubStub() {
  const state = useLocation().state as { notice?: string } | null;
  return (
    <>
      <div>Hub page</div>
      <div data-testid="notice">{state?.notice}</div>
    </>
  );
}

function renderRoomPage() {
  return render(
    <MemoryRouter initialEntries={['/r/ABCD']}>
      <Routes>
        <Route path="/r/:code" element={<RoomPage />} />
        <Route path="/" element={<HubStub />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mockSocket = createMockSocket();
  window.localStorage.clear();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('RoomPage connection error handling', () => {
  it('shows error state with Try again and Back to hub when socket never connects', () => {
    renderRoomPage();

    expect(screen.getByText('Connecting to room ABCD...')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(8000);
    });

    expect(screen.queryByText('Connecting to room ABCD...')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/could not connect/i);

    const retryButton = screen.getByRole('button', { name: 'Try again' });
    const backLink = screen.getByRole('link', { name: 'Back to hub' });
    expect(retryButton).toBeInTheDocument();
    expect(backLink).toHaveAttribute('href', '/');

    fireEvent.click(retryButton);
    expect(mockSocket.connect).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Connecting to room ABCD...')).toBeInTheDocument();
  });

  it('shows error state immediately when socket emits connect_error', () => {
    renderRoomPage();

    expect(screen.getByText('Connecting to room ABCD...')).toBeInTheDocument();

    act(() => {
      mockSocket.trigger('connect_error', new Error('xhr poll error'));
    });

    expect(screen.queryByText('Connecting to room ABCD...')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/could not connect/i);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to hub' })).toHaveAttribute('href', '/');
  });
});

describe('RoomPage mid-game reconnect handling', () => {
  const seat = { seatToken: 'tok-123', code: 'ABCD', name: 'Alice' };

  it('resends the latest raised cards only after the reconnect ack', async () => {
    saveSeat(seat);
    mockSocket.connected = true;
    let reconnectAck: ((response: unknown) => void) | undefined;
    let calls = 0;
    mockSocket.emit.mockImplementation((event: string, _payload: unknown, ack?: unknown) => {
      if (event !== 'room:reconnect' || typeof ack !== 'function') return;
      if (++calls === 1) (ack as (response: unknown) => void)({ ok: true, playerId: 'p1' });
      else reconnectAck = ack as (response: unknown) => void;
    });
    renderRoomPage();
    await act(async () => {});
    act(() => {
      mockSocket.trigger('room:state', {
        code: 'ABCD',
        gameId: 'thirteen',
        host: 'p1',
        started: true,
        version: 1,
        players: [
          { id: 'p1', name: 'Alice', connected: true, isBot: false },
          { id: 'p2', name: 'Bob', connected: true, isBot: false },
          { id: 'p3', name: 'Cara', connected: true, isBot: false },
          { id: 'p4', name: 'Dan', connected: true, isBot: false },
        ],
      });
      mockSocket.trigger('game:view', {
        version: 1,
        view: {
          players: ['p1', 'p2', 'p3', 'p4'],
          hand: ['3S', '3C', '5D'],
          handCounts: { p1: 3, p2: 3, p3: 3, p4: 3 },
          currentTurn: 'p1',
          trickLeader: 'p1',
          lastPlay: null,
          passed: [],
          finishedOrder: [],
          knockedOut: [],
          hasPlayed: { p1: true, p2: true },
          isFirstPlayOfGame: false,
          instantWins: {},
          rankings: null,
          transfers: [],
          history: [],
          pile: [],
          earlierPlays: [],
          pointDeltas: null,
          over: false,
        },
      });
    });
    mockSocket.connected = false;
    act(() => mockSocket.trigger('disconnect'));
    fireEvent.click(screen.getByRole('button', { name: '3 of spades' }));
    fireEvent.click(screen.getByRole('button', { name: 'Options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Raise cards' }));
    act(() => vi.advanceTimersByTime(250));
    expect(mockSocket.emit).toHaveBeenLastCalledWith('hand:motion', { count: 3, raised: [0] });
    mockSocket.emit.mockClear();
    mockSocket.connected = true;
    await act(async () => mockSocket.trigger('connect'));
    expect(reconnectAck).toBeDefined();
    expect(mockSocket.emit.mock.calls.filter(([event]) => event === 'hand:motion')).toHaveLength(0);
    await act(async () => reconnectAck?.({ ok: true, playerId: 'p1' }));
    expect(mockSocket.emit.mock.calls.filter(([event]) => event === 'hand:motion')).toEqual([
      ['hand:motion', { count: 3, raised: [0] }],
    ]);
  });

  async function enterMidGame(
    onReconnect: (payload: unknown, ack: (res: unknown) => void) => void,
  ): Promise<void> {
    saveSeat(seat);
    mockSocket.connected = true;

    let initialDone = false;
    mockSocket.emit.mockImplementation((event: string, payload: unknown, ack?: unknown) => {
      if (event !== 'room:reconnect' || typeof ack !== 'function') {
        return;
      }
      if (!initialDone) {
        initialDone = true;
        (ack as (res: unknown) => void)({ ok: true, code: 'ABCD', playerId: 'p1' });
        return;
      }
      onReconnect(payload, ack as (res: unknown) => void);
    });

    renderRoomPage();
    await act(async () => {});

    act(() => {
      mockSocket.trigger('room:state', {
        code: 'ABCD',
        gameId: 'challenge24',
        host: 'p1',
        started: true,
        version: 1,
        players: [
          { id: 'p1', name: 'Alice', connected: true, isBot: false },
          { id: 'p2', name: 'Bob', connected: true, isBot: false },
        ],
      });
      mockSocket.trigger('game:view', {
        version: 1,
        view: {
          players: ['p1', 'p2'],
          round: 0,
          rounds: 10,
          hand: [1, 2, 3, 4],
          wins: { p1: 0, p2: 0 },
          pool: 2,
          over: false,
        },
      });
    });

    expect(screen.getByTestId('round-indicator')).toHaveTextContent('Round 1 / 10');
  }

  it('keeps the announcer mounted when the game ends', async () => {
    await enterMidGame(() => {});
    const announcer = screen.getByTestId('game-announcer');
    act(() =>
      mockSocket.trigger('game:view', {
        version: 2,
        view: {
          players: ['p1', 'p2'],
          round: 0,
          rounds: 10,
          hand: [1, 2, 3, 4],
          wins: { p1: 1, p2: 0 },
          pool: 2,
          over: true,
        },
      }),
    );
    expect(screen.getByTestId('game-announcer')).toBe(announcer);
    expect(announcer).toHaveTextContent('You won the hand');
    act(() => mockSocket.trigger('room:state', { code: 'ABCD', started: false, players: [] }));
    expect(announcer).toBeEmptyDOMElement();
  });

  it('shows retry banner on mid-game room:reconnect timeout and succeeds on retry', async () => {
    let shouldSucceed = false;
    await enterMidGame((_payload, ack) => {
      if (shouldSucceed) {
        ack({ ok: true, code: 'ABCD', playerId: 'p1' });
      }
      // Otherwise leave ack uncalled so emitAck times out after 8000ms.
    });

    await act(async () => {
      mockSocket.trigger('connect');
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000);
    });

    expect(loadSeat('ABCD')).toEqual(seat);
    expect(screen.getByTestId('round-indicator')).toHaveTextContent('Round 1 / 10');
    expect(screen.getByRole('alert')).toHaveTextContent(/timed out/i);
    const retryButton = screen.getByRole('button', { name: 'Retry' });
    expect(retryButton).toBeInTheDocument();

    shouldSucceed = true;
    await act(async () => {
      fireEvent.click(retryButton);
    });

    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('round-indicator')).toHaveTextContent('Round 1 / 10');
    expect(loadSeat('ABCD')).toEqual(seat);
  });

  it('retries with backoff on rate-limited up to 3 automatic tries and allows manual retry', async () => {
    let midGameCalls = 0;
    let shouldSucceed = false;

    await enterMidGame((payload, ack) => {
      expect(payload).toEqual({ seatToken: 'tok-123' });
      midGameCalls += 1;
      if (shouldSucceed) {
        ack({ ok: true, code: 'ABCD', playerId: 'p1' });
        return;
      }
      ack({ ok: false, error: { code: 'rate-limited', message: 'Rate limit exceeded' } });
    });

    await act(async () => {
      mockSocket.trigger('connect');
    });

    expect(midGameCalls).toBe(1);
    expect(loadSeat('ABCD')).toEqual(seat);
    expect(screen.getByRole('alert')).toHaveTextContent(/too many requests/i);
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();

    // Verify exponential backoff for up to 3 automatic retries (1s, 2s, 4s).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(999);
    });
    expect(midGameCalls).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(midGameCalls).toBe(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1999);
    });
    expect(midGameCalls).toBe(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(midGameCalls).toBe(3);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3999);
    });
    expect(midGameCalls).toBe(3);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(midGameCalls).toBe(4);

    // No further automatic retries after max 3 tries.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20000);
    });
    expect(midGameCalls).toBe(4);
    expect(loadSeat('ABCD')).toEqual(seat);
    expect(screen.getByRole('alert')).toHaveTextContent(/too many requests/i);

    shouldSucceed = true;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    });

    expect(midGameCalls).toBe(5);
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('clears the seat and returns to hub on invalid-token', async () => {
    await enterMidGame((_payload, ack) => {
      ack({ ok: false, error: { code: 'invalid-token', message: 'Invalid seat token' } });
    });

    await act(async () => {
      mockSocket.trigger('connect');
    });

    expect(loadSeat('ABCD')).toBeNull();
    expect(screen.getByText('Hub page')).toBeInTheDocument();
    expect(screen.getByTestId('notice')).toHaveTextContent(
      /room has closed, or you are no longer/i,
    );
  });

  it.each([
    [{ code: 'ABCD', reason: 'kicked' }, 'You were removed by the host.'],
    [{ code: 'ABCD' }, ''],
  ])('tells the hub why room:left %o happened', async (payload, notice) => {
    await enterMidGame(() => {});

    act(() => {
      mockSocket.trigger('room:left', payload);
    });

    expect(screen.getByTestId('notice').textContent).toBe(notice);
  });

  it('keeps other room seats intact when invalid-token or room:left happens in current room', async () => {
    const otherSeat = { seatToken: 'tok-999', code: 'WXYZ', name: 'Bob' };
    saveSeat(otherSeat);

    await enterMidGame((_payload, ack) => {
      ack({ ok: false, error: { code: 'invalid-token', message: 'Invalid seat token' } });
    });

    await act(async () => {
      mockSocket.trigger('connect');
    });

    expect(loadSeat('ABCD')).toBeNull();
    expect(loadSeat('WXYZ')).toEqual(otherSeat);
  });

  it('keeps other room seats intact on room:left in current room', async () => {
    const otherSeat = { seatToken: 'tok-999', code: 'WXYZ', name: 'Bob' };
    saveSeat(otherSeat);

    await enterMidGame(() => {});

    act(() => {
      mockSocket.trigger('room:left', { code: 'ABCD' });
    });

    expect(loadSeat('ABCD')).toBeNull();
    expect(loadSeat('WXYZ')).toEqual(otherSeat);
  });
});

describe('RoomPage play again and seat controls', () => {
  it('returns to lobby on room:state started=false, resets toast refs, and emits seat actions', async () => {
    saveSeat({ seatToken: 'tok-123', code: 'ABCD', name: 'Alice' });
    mockSocket.connected = true;

    const emitted: Array<{ event: string; payload: unknown }> = [];
    mockSocket.emit.mockImplementation((event: string, payload: unknown, ack?: unknown) => {
      emitted.push({ event, payload });
      if (typeof ack !== 'function') return;
      if (event === 'room:reconnect') {
        (ack as (res: unknown) => void)({ ok: true, code: 'ABCD', playerId: 'p1' });
        return;
      }
      if (event === 'room:shuffleSeats') {
        (ack as (res: unknown) => void)({
          ok: false,
          error: { code: 'rate-limited', message: 'Rate limit exceeded' },
        });
        return;
      }
      (ack as (res: unknown) => void)({ ok: true });
    });

    renderRoomPage();
    await act(async () => {});

    // Game 1 finishes
    act(() => {
      mockSocket.trigger('room:state', {
        code: 'ABCD',
        gameId: 'challenge24',
        host: 'p1',
        started: true,
        version: 1,
        players: [
          { id: 'p1', name: 'Alice', connected: true, isBot: false },
          { id: 'p2', name: 'Bob', connected: true, isBot: false },
        ],
      });
      mockSocket.trigger('game:view', {
        version: 1,
        view: {
          players: ['p1', 'p2'],
          round: 10,
          rounds: 10,
          hand: [1, 2, 3, 4],
          wins: { p1: 6, p2: 4 },
          pool: 2,
          over: true,
        },
      });
    });

    const playAgainBtn = screen.getByRole('button', { name: 'Play again' });
    await act(async () => {
      fireEvent.click(playAgainBtn);
    });
    expect(emitted).toContainEqual({ event: 'room:playAgain', payload: {} });

    // Server broadcasts room:state with started=false and running scores
    act(() => {
      mockSocket.trigger('room:state', {
        code: 'ABCD',
        gameId: 'challenge24',
        host: 'p1',
        started: false,
        version: 2,
        players: [
          { id: 'p1', name: 'Alice', connected: true, isBot: false, score: 6 },
          { id: 'p2', name: 'Bob', connected: true, isBot: false, score: 4 },
        ],
      });
    });

    expect(screen.getByTestId('lobby-room-code')).toHaveTextContent('ABCD');
    expect(screen.getByTestId('lobby-players')).toHaveTextContent('6 points');
    expect(screen.getByTestId('lobby-players')).toHaveTextContent('4 points');

    // Seat controls emit and format errors
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Shuffle seats' }));
    });
    expect(emitted).toContainEqual({ event: 'room:shuffleSeats', payload: {} });
    expect(screen.getByRole('alert')).toHaveTextContent(/too many requests/i);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Move Alice down' }));
    });
    expect(emitted).toContainEqual({
      event: 'room:moveSeat',
      payload: { playerId: 'p1', offset: 1 },
    });

    // Game 2 starts: prevViewRef was reset, so wins=0 -> wins=1 fires toast cleanly
    act(() => {
      mockSocket.trigger('room:state', {
        code: 'ABCD',
        gameId: 'challenge24',
        host: 'p1',
        started: true,
        version: 3,
        players: [
          { id: 'p1', name: 'Alice', connected: true, isBot: false, score: 6 },
          { id: 'p2', name: 'Bob', connected: true, isBot: false, score: 4 },
        ],
      });
      mockSocket.trigger('game:view', {
        version: 1,
        view: {
          players: ['p1', 'p2'],
          round: 0,
          rounds: 10,
          hand: [1, 2, 3, 4],
          wins: { p1: 0, p2: 0 },
          pool: 2,
          over: false,
        },
      });
    });

    expect(screen.getByTestId('round-indicator')).toHaveTextContent('Round 1 / 10');

    act(() => {
      mockSocket.trigger('game:view', {
        version: 2,
        view: {
          players: ['p1', 'p2'],
          round: 1,
          rounds: 10,
          hand: [2, 3, 4, 6],
          wins: { p1: 1, p2: 0 },
          pool: 2,
          over: false,
        },
      });
    });

    expect(screen.getByText('Alice got it!')).toBeInTheDocument();
  });
});

describe('RoomPage settings errors', () => {
  it('clears a settings error when another client starts the game', async () => {
    saveSeat({ seatToken: 'tok-123', code: 'ABCD', name: 'Alice' });
    mockSocket.connected = true;
    mockSocket.emit.mockImplementation((event: string, _payload: unknown, ack?: unknown) => {
      if (typeof ack !== 'function') return;
      (ack as (res: unknown) => void)(
        event === 'room:reconnect'
          ? { ok: true, code: 'ABCD', playerId: 'p1' }
          : { ok: false, error: { code: 'invalid-config', message: 'Invalid settings' } },
      );
    });
    renderRoomPage();
    await act(async () => {});
    const room = {
      code: 'ABCD',
      gameId: 'challenge24',
      host: 'p1',
      version: 0,
      players: [{ id: 'p1', name: 'Alice', connected: true, isBot: false }],
    };
    act(() => mockSocket.trigger('room:state', { ...room, started: false }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save settings' })));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    act(() => mockSocket.trigger('room:state', { ...room, started: true }));
    act(() => mockSocket.trigger('room:state', { ...room, started: false }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('RoomPage cancel bar', () => {
  it('asks before quitting, and skips the wait without asking when a player is gone', async () => {
    saveSeat({ seatToken: 'tok-123', code: 'ABCD', name: 'Alice' });
    mockSocket.connected = true;
    const emitted: string[] = [];
    mockSocket.emit.mockImplementation((event: string, _payload: unknown, ack?: unknown) => {
      emitted.push(event);
      if (typeof ack !== 'function') return;
      (ack as (res: unknown) => void)(
        event === 'room:reconnect' ? { ok: true, code: 'ABCD', playerId: 'p1' } : { ok: true },
      );
    });
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);

    renderRoomPage();
    await act(async () => {});
    const room = (bobConnected: boolean) => ({
      code: 'ABCD',
      gameId: 'challenge24',
      host: 'p1',
      started: true,
      version: 1,
      players: [
        { id: 'p1', name: 'Alice', connected: true, isBot: false },
        { id: 'p2', name: 'Bob', connected: bobConnected, isBot: false },
      ],
    });
    act(() => {
      mockSocket.trigger('room:state', room(true));
      mockSocket.trigger('game:view', {
        version: 1,
        view: {
          players: ['p1', 'p2'],
          round: 1,
          rounds: 10,
          hand: [1, 2, 3, 4],
          wins: {},
          pool: 2,
          over: false,
        },
      });
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Quit to lobby' }));
    });
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(emitted).not.toContain('room:cancel');

    act(() => mockSocket.trigger('room:state', room(false)));
    expect(screen.getByText(/Bob disconnected/)).toHaveAttribute('role', 'status');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Skip the wait' }));
    });
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(emitted).toContain('room:cancel');
    confirmSpy.mockRestore();
  });
});

describe('RoomPage join-by-link', () => {
  it('sends clientId on room:join and shows the removed message when rejected', async () => {
    mockSocket.connected = true;
    mockSocket.emit.mockImplementation((event: string, _payload: unknown, ack?: unknown) => {
      if (event === 'room:join' && typeof ack === 'function') {
        (ack as (res: unknown) => void)({
          ok: false,
          error: { code: 'removed', message: 'You were removed from this room' },
        });
      }
    });

    renderRoomPage();
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Bob' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
    });

    expect(mockSocket.emit).toHaveBeenCalledWith(
      'room:join',
      {
        code: 'ABCD',
        name: 'Bob',
        password: '',
        clientId: expect.stringMatching(/^[0-9a-f]{32}$/),
      },
      expect.any(Function),
    );
    expect(screen.getByText(/You were removed from this room/)).toBeInTheDocument();
  });
});

describe('RoomPage step-down control', () => {
  it.each([true, false])(
    'clears step-down errors when room state changes to started=%s',
    async (started) => {
      saveSeat({ code: 'ABCD', seatToken: 'token', name: 'Alice' });
      mockSocket.connected = true;
      mockSocket.emit.mockImplementation((event: string, _payload: unknown, ack?: unknown) => {
        if (event === 'room:reconnect' && typeof ack === 'function')
          (ack as (value: unknown) => void)({ ok: true, playerId: 'p1' });
        if (event === 'room:standDown' && typeof ack === 'function')
          (ack as (value: unknown) => void)({
            ok: false,
            error: { code: 'invalid', message: 'Cannot step down' },
          });
      });
      await act(async () => renderRoomPage());
      const room = {
        code: 'ABCD',
        gameId: 'challenge24',
        host: 'p1',
        started: !started,
        version: 1,
        spectators: ['Bob'],
        players: [{ id: 'p1', name: 'Alice', connected: true, isBot: false }],
      };
      act(() => mockSocket.trigger('room:state', room));
      await act(async () => {
        fireEvent.click(
          screen.getByRole('button', {
            name: started ? 'Give up my seat' : 'Give up seat after this game',
          }),
        );
      });
      expect(screen.getByRole('alert')).toHaveTextContent('Cannot step down');
      act(() => mockSocket.trigger('room:state', { ...room, started }));
      expect(screen.queryByText('Cannot step down')).not.toBeInTheDocument();
    },
  );

  it('keeps the active Thirteen control in the cancel bar, disables pending requests, and clears errors when seated', async () => {
    saveSeat({ code: 'ABCD', seatToken: 'token', name: 'Alice' });
    mockSocket.connected = true;
    let standDownAck: ((value: unknown) => void) | undefined;
    mockSocket.emit.mockImplementation((event: string, _payload: unknown, ack?: unknown) => {
      if (event === 'room:reconnect' && typeof ack === 'function')
        (ack as (value: unknown) => void)({ ok: true, playerId: 'p1' });
      if (event === 'room:standDown') standDownAck = ack as (value: unknown) => void;
    });
    await act(async () => {
      renderRoomPage();
    });
    const room = {
      code: 'ABCD',
      gameId: 'thirteen',
      host: 'p1',
      started: true,
      version: 1,
      spectators: ['Bob'],
      players: ['p1', 'p2', 'p3', 'p4'].map((id) => ({
        id,
        name: id,
        connected: true,
        isBot: false,
      })),
    };
    act(() => {
      mockSocket.trigger('room:state', room);
      mockSocket.trigger('game:view', {
        version: 1,
        view: {
          players: ['p1', 'p2', 'p3', 'p4'],
          hand: ['3S'],
          handCounts: { p1: 1, p2: 1, p3: 1, p4: 1 },
          currentTurn: 'p1',
          trickLeader: 'p1',
          lastPlay: null,
          passed: [],
          finishedOrder: [],
          knockedOut: [],
          hasPlayed: {},
          isFirstPlayOfGame: false,
          instantWins: {},
          rankings: null,
          transfers: [],
          history: [],
          pile: [],
          earlierPlays: [],
          pointDeltas: null,
          over: false,
        },
      });
    });
    const button = screen.getByRole('button', { name: 'Step down after this game' });
    expect(button).toHaveTextContent('Step down');
    expect(button.parentElement).toBe(
      screen.getByRole('button', { name: 'Quit to lobby' }).parentElement,
    );
    fireEvent.click(button);
    expect(button).toBeDisabled();
    await act(async () =>
      standDownAck?.({ ok: false, error: { code: 'invalid', message: 'Cannot step down' } }),
    );
    expect(button).toBeEnabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Cannot step down');
    act(() =>
      mockSocket.trigger(
        'room:seated',
        { code: 'ABCD', playerId: 'p1', seatToken: 'token', name: 'Alice' },
        vi.fn(),
      ),
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    act(() =>
      mockSocket.trigger('room:state', {
        ...room,
        players: room.players.map((player) =>
          player.id === 'p1' ? { ...player, steppingDown: true } : player,
        ),
      }),
    );
    expect(screen.getByRole('button', { name: 'Keep seat' })).toHaveTextContent('Keep seat');
    expect(screen.queryByText('Giving up your seat after this game.')).not.toBeInTheDocument();
  });
});

describe('RoomPage spectating', () => {
  beforeEach(() => window.sessionStorage.clear());

  it('offers step-down only with spectators and converts a seat to watching', async () => {
    saveSeat({ code: 'ABCD', seatToken: 'token', name: 'Alice' });
    mockSocket.connected = true;
    mockSocket.emit.mockImplementation((event: string, _payload: unknown, ack?: unknown) => {
      if (event === 'room:reconnect' && typeof ack === 'function')
        (ack as (v: unknown) => void)({ ok: true, playerId: 'p1' });
    });
    await act(async () => {
      renderRoomPage();
    });
    const room = {
      code: 'ABCD',
      gameId: 'challenge24',
      host: 'p1',
      started: false,
      version: 0,
      players: [{ id: 'p1', name: 'Alice', connected: true, isBot: false }],
    };
    act(() => mockSocket.trigger('room:state', room));
    expect(screen.queryByRole('button', { name: 'Give up my seat' })).not.toBeInTheDocument();
    act(() =>
      mockSocket.trigger('room:state', { ...room, spectators: ['Bob'], password: 'secret' }),
    );
    expect(screen.getByRole('button', { name: 'Give up my seat' })).toBeInTheDocument();
    act(() =>
      mockSocket.trigger('room:steppedDown', { code: 'ABCD', playerId: 'p1', name: 'Alice' }),
    );
    expect(loadSeat('ABCD')).toBeNull();
    expect(window.sessionStorage.getItem('party-games:watch:ABCD')).toBe('1');
    expect(window.location.hash).toBe('#secret');
    window.history.replaceState(null, '', window.location.pathname);
  });

  it('watches with the room password when a flagged seat was swapped while offline', async () => {
    saveSeat({ code: 'ABCD', seatToken: 'token', name: 'Alice' });
    mockSocket.connected = true;
    let reconnects = 0;
    mockSocket.emit.mockImplementation((event: string, _payload: unknown, ack?: unknown) => {
      if (typeof ack !== 'function') return;
      if (event === 'room:reconnect') {
        (ack as (v: unknown) => void)(
          ++reconnects === 1
            ? { ok: true, playerId: 'p1' }
            : { ok: false, error: { code: 'invalid-token', message: 'Unknown token' } },
        );
      }
      if (event === 'room:watch') (ack as (v: unknown) => void)({ ok: true, code: 'ABCD' });
    });
    await act(async () => {
      renderRoomPage();
    });
    act(() =>
      mockSocket.trigger('room:state', {
        code: 'ABCD',
        gameId: 'challenge24',
        host: 'p1',
        started: true,
        version: 0,
        password: 'private',
        players: [{ id: 'p1', name: 'Alice', connected: true, isBot: false, steppingDown: true }],
      }),
    );
    await act(async () => {
      mockSocket.trigger('connect');
    });
    expect(mockSocket.emit).toHaveBeenCalledWith(
      'room:watch',
      expect.objectContaining({ password: 'private', name: 'Alice' }),
      expect.any(Function),
    );
    expect(screen.queryByText('Hub page')).not.toBeInTheDocument();
    window.history.replaceState(null, '', window.location.pathname);
  });

  it('saves an admitted seat before acknowledging it and ignores other rooms', () => {
    renderRoomPage();
    const seat = { code: 'ABCD', playerId: 'p2', seatToken: 'seat-token', name: 'Cy' };
    const ack = vi.fn(() => expect(loadSeat('ABCD')).toMatchObject(seat));
    act(() => mockSocket.trigger('room:seated', { ...seat, code: 'OTHER' }, ack));
    expect(ack).not.toHaveBeenCalled();
    act(() => mockSocket.trigger('room:seated', seat, ack));
    expect(ack).toHaveBeenCalledOnce();
  });

  it('shows avatars to a spectator waiting for the next game', async () => {
    window.sessionStorage.setItem('party-games:watch:ABCD', '1');
    mockSocket.connected = true;
    mockSocket.emit.mockImplementation((event: string, _payload: unknown, ack?: unknown) => {
      if (event === 'room:watch' && typeof ack === 'function')
        (ack as (res: unknown) => void)({ ok: true, code: 'ABCD' });
    });
    await act(async () => {
      renderRoomPage();
    });
    act(() =>
      mockSocket.trigger('room:state', {
        code: 'ABCD',
        gameId: 'challenge24',
        host: 'p1',
        started: false,
        version: 0,
        players: [{ id: 'p1', name: 'Alice', avatar: '🐱', connected: true, isBot: false }],
      }),
    );
    expect(screen.getByRole('list', { name: 'Players' })).toHaveTextContent('🐱 Alice');
  });

  it('leaves the queue when the spectator page unmounts', async () => {
    window.sessionStorage.setItem('party-games:watch:ABCD', '1');
    mockSocket.connected = true;
    mockSocket.emit.mockImplementation((event: string, _payload: unknown, ack?: unknown) => {
      if (event === 'room:watch' && typeof ack === 'function')
        (ack as (res: unknown) => void)({ ok: true, code: 'ABCD' });
    });
    let page: ReturnType<typeof renderRoomPage>;
    await act(async () => {
      page = renderRoomPage();
    });
    page!.unmount();
    expect(mockSocket.emit).toHaveBeenCalledWith('queue:leave', {});
  });

  it('shows an expandable roster and resends the saved watch name', async () => {
    window.sessionStorage.setItem('party-games:watch:ABCD', '1');
    window.sessionStorage.setItem('party-games:watch-name:ABCD', 'Casey');
    mockSocket.connected = true;
    mockSocket.emit.mockImplementation((event: string, _payload: unknown, ack?: unknown) => {
      if (event === 'room:watch' && typeof ack === 'function')
        (ack as (res: unknown) => void)({ ok: true, code: 'ABCD' });
    });
    await act(async () => {
      renderRoomPage();
    });
    expect(mockSocket.emit).toHaveBeenCalledWith(
      'room:watch',
      expect.objectContaining({ name: 'Casey' }),
      expect.any(Function),
    );
    const room = {
      code: 'ABCD',
      gameId: 'challenge24',
      host: 'p1',
      started: false,
      version: 0,
      players: [],
    };
    act(() => mockSocket.trigger('room:state', room));
    expect(screen.queryByText('1 spectator')).not.toBeInTheDocument();
    act(() => mockSocket.trigger('room:state', { ...room, spectators: ['Casey'] }));
    fireEvent.click(screen.getByText('1 spectator'));
    expect(screen.getByText('Casey')).toBeVisible();
  });

  const watchThenReconnect = async (second: unknown) => {
    let calls = 0;
    mockSocket.connected = true;
    mockSocket.emit.mockImplementation((event: string, _payload: unknown, ack?: unknown) => {
      if (event !== 'room:watch' || typeof ack !== 'function') return;
      calls += 1;
      (ack as (res: unknown) => void)(calls === 2 ? second : { ok: true, code: 'ABCD' });
    });
    renderRoomPage();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Watch' }));
    });
    await act(async () => {
      mockSocket.trigger('connect');
    });
    return () => calls;
  };

  it('keeps watching through a rate limit on reconnect', async () => {
    const calls = await watchThenReconnect({
      ok: false,
      error: { code: 'rate-limited', message: 'Rate limit exceeded' },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(calls()).toBe(3);
    expect(screen.queryByRole('button', { name: 'Watch' })).not.toBeInTheDocument();
  });

  it('leaves a seat saved by another tab in place', async () => {
    await watchThenReconnect({ ok: true, code: 'ABCD' });
    act(() => {
      mockSocket.trigger('room:state', {
        code: 'ABCD',
        gameId: 'challenge24',
        host: 'p1',
        started: false,
        version: 0,
        players: [{ id: 'p1', name: 'Ann', connected: true, isBot: false }],
      });
    });
    const seat = { seatToken: 'tok-9', code: 'ABCD', name: 'Ann' };
    saveSeat(seat);
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    expect(loadSeat('ABCD')).toEqual(seat);
  });

  it('reconnects to a newly saved seat instead of watching again', async () => {
    window.sessionStorage.setItem('party-games:watch:ABCD', '1');
    saveSeat({ seatToken: 'tok-9', code: 'ABCD', name: 'Ann' });
    mockSocket.connected = true;
    await act(async () => {
      renderRoomPage();
    });
    expect(mockSocket.emit.mock.calls.map((c) => c[0])).toEqual(['room:reconnect']);
  });

  it('waits for the watch ack without flashing an error when room:state comes first', async () => {
    mockSocket.connected = true;
    renderRoomPage();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Watch' }));
    });
    act(() => {
      mockSocket.trigger('room:state', {
        code: 'ABCD',
        gameId: 'challenge24',
        host: 'p1',
        started: false,
        version: 0,
        players: [],
      });
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Watch' })).toBeInTheDocument();
  });
});

describe('Thirteen instant win sound', () => {
  it('plays once after a lobby and stays silent on a fresh finished-game mount', async () => {
    const playCues = vi.spyOn(sound, 'playCues').mockImplementation(() => {});
    const room = {
      code: 'ABCD',
      gameId: 'thirteen',
      host: 'p1',
      started: false,
      version: 1,
      players: [],
    };
    const view = {
      players: ['p1', 'p2', 'p3', 'p4'],
      hand: [],
      handCounts: { p1: 13, p2: 13, p3: 13, p4: 13 },
      currentTurn: null,
      trickLeader: 'p1',
      lastPlay: null,
      passed: [],
      finishedOrder: [],
      knockedOut: [],
      hasPlayed: {},
      isFirstPlayOfGame: true,
      instantWins: { p1: 'dragon' },
      rankings: ['p1', 'p2', 'p3', 'p4'],
      transfers: [],
      history: [],
      pile: [],
      earlierPlays: [],
      pointDeltas: null,
      over: true,
    };
    const first = renderRoomPage();
    act(() => {
      mockSocket.trigger('room:state', room);
      mockSocket.trigger('room:state', { ...room, started: true });
      mockSocket.trigger('game:view', { version: 1, view });
      mockSocket.trigger('game:view', { version: 1, view });
    });
    expect(playCues).toHaveBeenCalledTimes(1);
    expect(playCues).toHaveBeenCalledWith(['win']);
    first.unmount();
    playCues.mockClear();
    renderRoomPage();
    act(() => {
      mockSocket.trigger('room:state', { ...room, started: true });
      mockSocket.trigger('game:view', { version: 1, view });
    });
    expect(playCues).not.toHaveBeenCalled();
    playCues.mockRestore();
  });
});

describe('invite preview', () => {
  it.each([
    [{ ok: true, gameId: 'thirteen', started: false, full: false }, /ready to join/i, true],
    [{ ok: true, gameId: 'thirteen', started: true, full: false }, /next game/i, true],
    [{ ok: true, gameId: 'thirteen', started: false, full: true }, /room is full/i, false],
    [{ ok: false, error: { code: 'timeout', message: 'Timed out' } }, /enter your name/i, true],
    [{ ok: false, error: { code: 'wrong-password', message: 'wrong' } }, /room is private/i, true],
  ])('shows the appropriate prompt for %o', async (response, copy, canJoin) => {
    mockSocket.connected = true;
    mockSocket.emit.mockImplementation(
      (event: string, _payload: unknown, ack: (value: unknown) => void) => {
        if (event === 'room:peek') ack(response);
      },
    );
    renderRoomPage();
    await act(async () => {});
    expect(screen.getByText(copy)).toBeInTheDocument();
    expect(Boolean(screen.queryByRole('button', { name: 'Join room' }))).toBe(canJoin);
    expect(screen.getByRole('button', { name: 'Watch' })).toBeInTheDocument();
    if (response.ok) expect(screen.getByText('13', { exact: true })).toBeInTheDocument();
  });

  it('switches to watching when a join finds the room full', async () => {
    mockSocket.connected = true;
    mockSocket.emit.mockImplementation(
      (event: string, _payload: unknown, ack: (value: unknown) => void) => {
        if (event === 'room:peek')
          ack({ ok: true, gameId: 'thirteen', started: false, full: false });
        if (event === 'room:join')
          ack({ ok: false, error: { code: 'room-full', message: 'full' } });
      },
    );
    renderRoomPage();
    await act(async () => {});
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Sam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
    await act(async () => {});
    expect(screen.queryByRole('button', { name: 'Join room' })).not.toBeInTheDocument();
    expect(screen.getByText(/watchers can join the queue/i)).toBeInTheDocument();
  });
});

describe('RoomPage reconnect confirmation and pending actions (#319)', () => {
  const seat = { seatToken: 'tok-123', code: 'ABCD', name: 'Alice' };

  const c24Room = (started = true, version = 1) => ({
    code: 'ABCD',
    gameId: 'challenge24',
    host: 'p1',
    started,
    version,
    players: [
      { id: 'p1', name: 'Alice', connected: true, isBot: false },
      { id: 'p2', name: 'Bob', connected: true, isBot: false },
    ],
  });

  const c24View = (overrides: Record<string, unknown> = {}) => ({
    players: ['p1', 'p2'],
    round: 0,
    rounds: 10,
    hand: [1, 2, 3, 4],
    wins: { p1: 0, p2: 0 },
    pool: 2,
    over: false,
    ...overrides,
  });

  const thirteenRoom = (started = true, version = 1) => ({
    code: 'ABCD',
    gameId: 'thirteen',
    host: 'p1',
    started,
    version,
    players: [
      { id: 'p1', name: 'Alice', connected: true, isBot: false },
      { id: 'p2', name: 'Bob', connected: true, isBot: false },
      { id: 'p3', name: 'Cara', connected: true, isBot: false },
      { id: 'p4', name: 'Dan', connected: true, isBot: false },
    ],
  });

  const thirteenView = (overrides: Record<string, unknown> = {}) => ({
    players: ['p1', 'p2', 'p3', 'p4'],
    hand: ['3S', '4S', '5D'],
    handCounts: { p1: 3, p2: 3, p3: 3, p4: 3 },
    currentTurn: 'p1',
    trickLeader: 'p1',
    lastPlay: null,
    passed: [],
    finishedOrder: [],
    knockedOut: [],
    hasPlayed: { p1: true, p2: true, p3: true, p4: true },
    isFirstPlayOfGame: false,
    instantWins: {},
    rankings: null,
    transfers: [],
    history: [],
    pile: [],
    earlierPlays: [],
    pointDeltas: null,
    payments: [],
    over: false,
    ...overrides,
  });

  function buildC24Expression() {
    fireEvent.click(screen.getByTestId('number-tile-0'));
    fireEvent.click(screen.getByRole('button', { name: 'Multiply' }));
    fireEvent.click(screen.getByTestId('number-tile-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Multiply' }));
    fireEvent.click(screen.getByTestId('number-tile-2'));
    fireEvent.click(screen.getByRole('button', { name: 'Multiply' }));
    fireEvent.click(screen.getByTestId('number-tile-3'));
  }

  async function mountConfirmedC24(
    onEmit?: (event: string, payload: unknown, ack?: (res: unknown) => void) => void,
  ) {
    saveSeat(seat);
    mockSocket.connected = true;
    let firstReconnect = true;
    mockSocket.emit.mockImplementation((event: string, payload: unknown, ack?: unknown) => {
      const ackFn = typeof ack === 'function' ? (ack as (res: unknown) => void) : undefined;
      if (event === 'room:reconnect' && firstReconnect && ackFn) {
        firstReconnect = false;
        ackFn({ ok: true, code: 'ABCD', playerId: 'p1' });
        return;
      }
      onEmit?.(event, payload, ackFn);
    });
    renderRoomPage();
    await act(async () => {});
    act(() => {
      mockSocket.trigger('room:state', c24Room(true, 1));
      mockSocket.trigger('game:view', { version: 1, view: c24View() });
    });
  }

  async function mountConfirmedThirteen(
    initialView = thirteenView(),
    onEmit?: (event: string, payload: unknown, ack?: (res: unknown) => void) => void,
  ) {
    saveSeat(seat);
    mockSocket.connected = true;
    let firstReconnect = true;
    mockSocket.emit.mockImplementation((event: string, payload: unknown, ack?: unknown) => {
      const ackFn = typeof ack === 'function' ? (ack as (res: unknown) => void) : undefined;
      if (event === 'room:reconnect' && firstReconnect && ackFn) {
        firstReconnect = false;
        ackFn({ ok: true, code: 'ABCD', playerId: 'p1' });
        return;
      }
      onEmit?.(event, payload, ackFn);
    });
    renderRoomPage();
    await act(async () => {});
    act(() => {
      mockSocket.trigger('room:state', thirteenRoom(true, 1));
      mockSocket.trigger('game:view', { version: 1, view: initialView });
    });
  }

  it('does not emit game:action while offline or waiting for seat ack, and disables Submit and Enter', async () => {
    let reconnectAck: ((res: unknown) => void) | undefined;
    await mountConfirmedC24((event, _payload, ack) => {
      if (event === 'room:reconnect') reconnectAck = ack;
    });
    buildC24Expression();
    expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled();

    mockSocket.emit.mockClear();
    mockSocket.connected = false;
    act(() => mockSocket.trigger('disconnect'));

    expect(screen.getByText(/last confirmed table/i)).toBeInTheDocument();
    expect(
      screen.getByText(/last confirmed table/i).closest('[role="status"]'),
    ).not.toHaveTextContent(/held|reserved/i);
    expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled();

    fireEvent.keyDown(window, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(mockSocket.emit.mock.calls.filter(([e]) => e === 'game:action')).toHaveLength(0);

    // Gap after socket connects but before room:reconnect ack arrives
    mockSocket.connected = true;
    await act(async () => {
      mockSocket.trigger('connect');
    });
    expect(screen.getByText('Reconnecting...')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled();
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(mockSocket.emit.mock.calls.filter(([e]) => e === 'game:action')).toHaveLength(0);

    await act(async () => {
      reconnectAck?.({ ok: true, code: 'ABCD', playerId: 'p1' });
    });
    expect(screen.getByText('Back in your seat')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled();
  });

  it('handles disconnect in flight -> unknown -> same version -> retry allowed', async () => {
    let reconnectAck: ((res: unknown) => void) | undefined;
    let actionCount = 0;
    await mountConfirmedC24((event, _payload, ack) => {
      if (event === 'game:action') {
        actionCount += 1;
        // Leave ack uncalled (dropped by disconnect).
      }
      if (event === 'room:reconnect') reconnectAck = ack;
    });

    buildC24Expression();
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(actionCount).toBe(1);
    expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled();

    // Disconnect while action is in flight
    mockSocket.connected = false;
    act(() => mockSocket.trigger('disconnect'));
    expect(screen.getByText(/checking whether your last move went through/i)).toBeInTheDocument();

    // Reconnect returns same version (1) before ack
    mockSocket.connected = true;
    await act(async () => {
      mockSocket.trigger('connect');
    });
    act(() => {
      mockSocket.trigger('room:state', c24Room(true, 1));
      mockSocket.trigger('game:view', { version: 1, view: c24View() });
    });
    await act(async () => {
      reconnectAck?.({ ok: true, code: 'ABCD', playerId: 'p1' });
    });

    expect(
      screen.getAllByText('Your move did not go through. You can try again.').length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled();
    expect(actionCount).toBe(1); // Never resent automatically
  });

  it('reports accepted only when version advanced and view proves it, otherwise neutral', async () => {
    let reconnectAck: ((res: unknown) => void) | undefined;
    await mountConfirmedThirteen(thirteenView(), (event, _payload, ack) => {
      if (event === 'room:reconnect') reconnectAck = ack;
    });

    // Play 3S
    fireEvent.click(screen.getByRole('button', { name: '3 of spades' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play Single' }));

    mockSocket.connected = false;
    act(() => mockSocket.trigger('disconnect'));
    mockSocket.connected = true;
    await act(async () => {
      mockSocket.trigger('connect');
    });

    // Version advanced (2) and 3S is gone from hand -> proved accepted
    act(() => {
      mockSocket.trigger('room:state', thirteenRoom(true, 2));
      mockSocket.trigger('game:view', {
        version: 2,
        view: thirteenView({
          hand: ['4S', '5D'],
          handCounts: { p1: 2, p2: 3, p3: 3, p4: 3 },
          currentTurn: 'p2',
          lastPlay: { player: 'p1', cards: ['3S'], comboKind: 'single', length: 1 },
        }),
      });
    });
    await act(async () => {
      reconnectAck?.({ ok: true, code: 'ABCD', playerId: 'p1' });
    });
    expect(screen.getByText('Your move went through.')).toBeInTheDocument();

    // Now test version advanced without proof (e.g. 4S still in hand)
    cleanup();
    reconnectAck = undefined;
    await mountConfirmedThirteen(thirteenView({ hand: ['4S', '5D'] }), (event, _payload, ack) => {
      if (event === 'room:reconnect') reconnectAck = ack;
    });
    fireEvent.click(screen.getByRole('button', { name: '4 of spades' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play Single' }));

    mockSocket.connected = false;
    act(() => mockSocket.trigger('disconnect'));
    mockSocket.connected = true;
    await act(async () => {
      mockSocket.trigger('connect');
    });

    act(() => {
      mockSocket.trigger('room:state', thirteenRoom(true, 2));
      mockSocket.trigger('game:view', {
        version: 2,
        view: thirteenView({
          hand: ['4S', '5D'],
          handCounts: { p1: 2, p2: 2, p3: 3, p4: 3 },
          currentTurn: 'p1',
        }),
      });
    });
    await act(async () => {
      reconnectAck?.({ ok: true, code: 'ABCD', playerId: 'p1' });
    });
    expect(
      screen.getAllByText('The table has moved on - check it before trying again.').length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('triggers a resync when a game:action times out while still connected', async () => {
    let reconnectCalls = 0;
    let reconnectAck: ((res: unknown) => void) | undefined;
    await mountConfirmedC24((event, _payload, ack) => {
      if (event === 'room:reconnect') {
        reconnectCalls += 1;
        reconnectAck = ack;
      }
      // Leave game:action ack uncalled to trigger timeout.
    });

    buildC24Expression();
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(reconnectCalls).toBe(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000);
    });

    expect(reconnectCalls).toBe(1);
    expect(screen.getByText(/checking your move/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled();

    // Resync returns version 2 with my win count increased -> proved accepted
    act(() => {
      mockSocket.trigger('room:state', c24Room(true, 2));
      mockSocket.trigger('game:view', {
        version: 2,
        view: c24View({ round: 1, hand: [2, 3, 4, 6], wins: { p1: 1, p2: 0 } }),
      });
    });
    await act(async () => {
      reconnectAck?.({ ok: true, code: 'ABCD', playerId: 'p1' });
    });

    expect(screen.getByText('Your move went through.')).toBeInTheDocument();
  });

  it('emits only once on rapid double submit (click or Enter)', async () => {
    let actionCalls = 0;
    let actionAck: ((res: unknown) => void) | undefined;
    await mountConfirmedC24((event, _payload, ack) => {
      if (event === 'game:action') {
        actionCalls += 1;
        actionAck = ack;
      }
    });

    buildC24Expression();
    const submitBtn = screen.getByRole('button', { name: 'Submit' });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);
    fireEvent.keyDown(window, { key: 'Enter' });

    expect(actionCalls).toBe(1);
    await act(async () => {
      actionAck?.({ ok: true, version: 2 });
    });
  });

  it('keeps a staged Thirteen pre-move across reconnect when game:view arrives before seat ack', async () => {
    let reconnectAck: ((res: unknown) => void) | undefined;
    const actionEvents: unknown[] = [];
    await mountConfirmedThirteen(
      thirteenView({
        hand: ['3S', '4S', '5D'],
        currentTurn: 'p2',
        trickLeader: 'p2',
        lastPlay: { player: 'p2', cards: ['3C'], comboKind: 'single', length: 1 },
      }),
      (event, payload, ack) => {
        if (event === 'room:reconnect') reconnectAck = ack;
        if (event === 'game:action') actionEvents.push(payload);
      },
    );

    // Stage 4S as a follow pre-move at version 1
    fireEvent.click(screen.getByRole('button', { name: '4 of spades' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stage pre-move' }));
    expect(screen.getByTestId('staging-tray')).toBeInTheDocument();

    // Disconnect and reconnect
    mockSocket.connected = false;
    act(() => mockSocket.trigger('disconnect'));
    mockSocket.connected = true;
    await act(async () => {
      mockSocket.trigger('connect');
    });

    // Server sends game:view (version 2, now my turn!) BEFORE the room:reconnect ack
    act(() => {
      mockSocket.trigger('room:state', thirteenRoom(true, 2));
      mockSocket.trigger('game:view', {
        version: 2,
        view: thirteenView({
          hand: ['3S', '4S', '5D'],
          currentTurn: 'p1',
          trickLeader: 'p2',
          lastPlay: { player: 'p2', cards: ['3C'], comboKind: 'single', length: 1 },
        }),
      });
    });

    // While unconfirmed, pre-move must NOT submit or cancel
    expect(actionEvents).toHaveLength(0);
    expect(screen.queryByTestId('pre-move-notice')).not.toHaveTextContent(/cancelled/i);

    // Once seat ack arrives, pre-move submits cleanly with version 2
    await act(async () => {
      reconnectAck?.({ ok: true, code: 'ABCD', playerId: 'p1' });
    });
    expect(actionEvents).toHaveLength(1);
    expect(actionEvents[0]).toEqual({
      action: { type: 'play', cards: ['4S'] },
      expectedVersion: 2,
    });
  });

  it('explains that the game ended while away and the seat is kept when resync returns started=false', async () => {
    let reconnectAck: ((res: unknown) => void) | undefined;
    await mountConfirmedC24((event, _payload, ack) => {
      if (event === 'room:reconnect') reconnectAck = ack;
    });

    mockSocket.connected = false;
    act(() => mockSocket.trigger('disconnect'));
    mockSocket.connected = true;
    await act(async () => {
      mockSocket.trigger('connect');
    });

    // Resync returns lobby (started: false) before ack
    act(() => {
      mockSocket.trigger('room:state', c24Room(false, 0));
    });
    await act(async () => {
      reconnectAck?.({ ok: true, code: 'ABCD', playerId: 'p1' });
    });

    expect(screen.getByTestId('lobby-room-code')).toHaveTextContent('ABCD');
    expect(
      screen.getByText('The game ended while you were away. You still have your seat.'),
    ).toBeInTheDocument();
  });

  it('settles a not-in-room action ack as an explicit rejection and runs attemptReconnect', async () => {
    let reconnectCalls = 0;
    let reconnectAck: ((res: unknown) => void) | undefined;
    await mountConfirmedC24((event, _payload, ack) => {
      if (event === 'game:action' && ack) {
        ack({ ok: false, error: { code: 'not-in-room', message: 'Not in room' } });
      }
      if (event === 'room:reconnect') {
        reconnectCalls += 1;
        reconnectAck = ack;
      }
    });

    buildC24Expression();
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await act(async () => {});

    expect(reconnectCalls).toBe(1);
    expect(screen.queryByText(/refresh the page/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('answer-error')).toHaveTextContent(
      'Your move was not accepted. Wait until you are back in your seat, then try again.',
    );

    act(() => {
      mockSocket.trigger('room:state', c24Room(true, 1));
      mockSocket.trigger('game:view', { version: 1, view: c24View() });
    });
    await act(async () => {
      reconnectAck?.({ ok: true, code: 'ABCD', playerId: 'p1' });
    });
    expect(
      screen.queryByText('Your move did not go through. You can try again.'),
    ).not.toBeInTheDocument();
  });

  it('says return to the seat is no longer possible on invalid-token', async () => {
    await mountConfirmedC24((event, _payload, ack) => {
      if (event === 'room:reconnect' && ack) {
        ack({ ok: false, error: { code: 'invalid-token', message: 'Invalid seat token' } });
      }
    });

    mockSocket.connected = false;
    act(() => mockSocket.trigger('disconnect'));
    mockSocket.connected = true;
    await act(async () => {
      mockSocket.trigger('connect');
    });

    expect(screen.getByTestId('notice')).toHaveTextContent(/no longer return to your seat/i);
  });

  it('shows game-ended-while-away toast when room:state(started=false) and reconnect ack arrive in the same act', async () => {
    let reconnectAck: ((res: unknown) => void) | undefined;
    await mountConfirmedC24((event, _payload, ack) => {
      if (event === 'room:reconnect') reconnectAck = ack;
    });

    mockSocket.connected = false;
    act(() => mockSocket.trigger('disconnect'));
    mockSocket.connected = true;
    await act(async () => {
      mockSocket.trigger('connect');
    });

    // Deliver room:state(started=false) and the ack in one act so roomStateRef has not re-rendered yet.
    await act(async () => {
      mockSocket.trigger('room:state', c24Room(false, 0));
      reconnectAck?.({ ok: true, code: 'ABCD', playerId: 'p1' });
    });

    expect(screen.getByTestId('lobby-room-code')).toHaveTextContent('ABCD');
    expect(
      screen.getByText('The game ended while you were away. You still have your seat.'),
    ).toBeInTheDocument();
  });

  it('shows game-ended-while-away toast for a spectator when room:state(started=false) and watch ack arrive in the same act', async () => {
    window.sessionStorage.setItem('party-games:watch:ABCD', '1');
    mockSocket.connected = true;
    let watchAck: ((res: unknown) => void) | undefined;
    let firstWatch = true;
    mockSocket.emit.mockImplementation((event: string, _payload: unknown, ack?: unknown) => {
      const ackFn = typeof ack === 'function' ? (ack as (res: unknown) => void) : undefined;
      if (event === 'room:watch' && ackFn) {
        if (firstWatch) {
          firstWatch = false;
          ackFn({ ok: true, code: 'ABCD' });
        } else {
          watchAck = ackFn;
        }
      }
    });
    renderRoomPage();
    await act(async () => {});
    act(() => {
      mockSocket.trigger('room:state', c24Room(true, 1));
      mockSocket.trigger('game:view', { version: 1, view: c24View() });
    });

    mockSocket.connected = false;
    act(() => mockSocket.trigger('disconnect'));
    mockSocket.connected = true;
    await act(async () => {
      mockSocket.trigger('connect');
    });

    await act(async () => {
      mockSocket.trigger('room:state', c24Room(false, 0));
      watchAck?.({ ok: true, code: 'ABCD' });
    });

    expect(screen.getByText('The game ended while you were away.')).toBeInTheDocument();
    window.sessionStorage.clear();
  });

  it('reconnects with the in-memory seat token when storage is cleared and redirects on invalid-token', async () => {
    let reconnectAck: ((res: unknown) => void) | undefined;
    await mountConfirmedC24((event, _payload, ack) => {
      if (event === 'room:reconnect') reconnectAck = ack;
    });

    buildC24Expression();
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    // Timeout while connected enters unknown state and shows the checking banner.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000);
    });
    expect(screen.getByText('Checking your move...')).toBeInTheDocument();

    // Clear storage before the next reconnect attempt runs.
    reconnectAck = undefined;
    mockSocket.emit.mockClear();
    window.localStorage.clear();
    await act(async () => {
      mockSocket.trigger('connect');
    });

    expect(mockSocket.emit).toHaveBeenCalledWith(
      'room:reconnect',
      { seatToken: 'tok-123' },
      expect.any(Function),
    );
    expect(mockSocket.emit.mock.calls.filter(([e]) => e === 'room:leave')).toHaveLength(0);
    expect(screen.queryByText('Hub page')).not.toBeInTheDocument();
    expect(screen.getByText('Checking your move...')).toBeInTheDocument();

    // Settle only after the reconnect ack arrives.
    act(() => {
      mockSocket.trigger('room:state', c24Room(true, 1));
      mockSocket.trigger('game:view', { version: 1, view: c24View() });
    });
    await act(async () => {
      reconnectAck?.({ ok: true, code: 'ABCD', playerId: 'p1' });
    });
    expect(screen.queryByText('Checking your move...')).not.toBeInTheDocument();
    expect(screen.queryByText('Hub page')).not.toBeInTheDocument();
    expect(
      screen.getAllByText('Your move did not go through. You can try again.').length,
    ).toBeGreaterThanOrEqual(1);

    // An invalid-token ack then clears the in-memory token and redirects home with the lost-seat notice.
    reconnectAck = undefined;
    mockSocket.emit.mockClear();
    mockSocket.connected = false;
    act(() => mockSocket.trigger('disconnect'));
    mockSocket.connected = true;
    await act(async () => {
      mockSocket.trigger('connect');
    });
    await act(async () => {
      reconnectAck?.({
        ok: false,
        error: { code: 'invalid-token', message: 'Invalid seat token' },
      });
    });

    expect(mockSocket.emit.mock.calls.filter(([e]) => e === 'room:leave')).toHaveLength(0);
    expect(screen.getByText('Hub page')).toBeInTheDocument();
    expect(screen.getByTestId('notice')).toHaveTextContent(/no longer return to your seat/i);
  });

  it('does not toast "Your move went through." when a not-in-room ack is followed by a success-looking resync view', async () => {
    let reconnectAck: ((res: unknown) => void) | undefined;
    await mountConfirmedC24((event, _payload, ack) => {
      if (event === 'game:action' && ack) {
        ack({ ok: false, error: { code: 'not-in-room', message: 'Not in room' } });
      }
      if (event === 'room:reconnect') {
        reconnectAck = ack;
      }
    });

    buildC24Expression();
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await act(async () => {});

    act(() => {
      mockSocket.trigger('room:state', c24Room(true, 2));
      mockSocket.trigger('game:view', {
        version: 2,
        view: c24View({ round: 1, hand: [2, 3, 4, 6], wins: { p1: 1, p2: 0 } }),
      });
    });
    await act(async () => {
      reconnectAck?.({ ok: true, code: 'ABCD', playerId: 'p1' });
    });

    expect(screen.queryByText('Your move went through.')).not.toBeInTheDocument();
  });

  it('reports table moved on when a Challenge 24 resync has a new hand even at the same version', async () => {
    let reconnectAck: ((res: unknown) => void) | undefined;
    await mountConfirmedC24((event, _p, ack) => {
      if (event === 'room:reconnect') reconnectAck = ack;
    });

    buildC24Expression();
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    mockSocket.connected = false;
    act(() => mockSocket.trigger('disconnect'));
    mockSocket.connected = true;
    await act(async () => {
      mockSocket.trigger('connect');
    });

    // Same version (1), but hand now differs from the base view (new game).
    act(() => {
      mockSocket.trigger('room:state', c24Room(true, 1));
      mockSocket.trigger('game:view', {
        version: 1,
        view: c24View({ hand: [5, 6, 7, 8] }),
      });
    });
    await act(async () => {
      reconnectAck?.({ ok: true, code: 'ABCD', playerId: 'p1' });
    });

    expect(
      screen.getAllByText('The table has moved on - check it before trying again.').length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('reports table moved on when a Thirteen resync has a new deal even at the same version', async () => {
    let reconnectAck: ((res: unknown) => void) | undefined;
    await mountConfirmedThirteen(thirteenView({ hand: ['3S', '4S', '5D'] }), (event, _p, ack) => {
      if (event === 'room:reconnect') reconnectAck = ack;
    });

    fireEvent.click(screen.getByRole('button', { name: '3 of spades' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play Single' }));

    mockSocket.connected = false;
    act(() => mockSocket.trigger('disconnect'));
    mockSocket.connected = true;
    await act(async () => {
      mockSocket.trigger('connect');
    });

    // Same version (1), but hand now contains a new card (9H) that was not in base hand.
    act(() => {
      mockSocket.trigger('room:state', thirteenRoom(true, 1));
      mockSocket.trigger('game:view', {
        version: 1,
        view: thirteenView({ hand: ['4S', '9H'] }),
      });
    });
    await act(async () => {
      reconnectAck?.({ ok: true, code: 'ABCD', playerId: 'p1' });
    });

    expect(
      screen.getAllByText('The table has moved on - check it before trying again.').length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('disables Play again while seat is unconfirmed', async () => {
    let reconnectAck: ((res: unknown) => void) | undefined;
    await mountConfirmedC24((event, _p, ack) => {
      if (event === 'room:reconnect') reconnectAck = ack;
    });

    act(() => {
      mockSocket.trigger('game:view', {
        version: 2,
        view: c24View({ over: true, wins: { p1: 1, p2: 0 } }),
      });
    });
    expect(screen.getByRole('button', { name: 'Play again' })).toBeEnabled();

    mockSocket.connected = false;
    act(() => mockSocket.trigger('disconnect'));
    expect(screen.getByRole('button', { name: 'Play again' })).toBeDisabled();

    mockSocket.connected = true;
    await act(async () => {
      mockSocket.trigger('connect');
    });
    await act(async () => {
      reconnectAck?.({ ok: true, code: 'ABCD', playerId: 'p1' });
    });
    expect(screen.getByRole('button', { name: 'Play again' })).toBeEnabled();
  });

  it('disables Quit to lobby, Skip the wait, step-down, and queue buttons while unconfirmed', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await mountConfirmedC24();
    act(() => {
      mockSocket.trigger('room:state', { ...c24Room(true, 1), spectators: ['Cara'] });
    });
    expect(screen.getByRole('button', { name: 'Quit to lobby' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Give up seat after this game' })).toBeEnabled();

    mockSocket.emit.mockClear();
    mockSocket.connected = false;
    act(() => mockSocket.trigger('disconnect'));
    expect(screen.getByRole('button', { name: 'Quit to lobby' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Give up seat after this game' })).toBeDisabled();

    // Also verify queue button for spectator while disconnected
    cleanup();
    window.sessionStorage.setItem('party-games:watch:ABCD', '1');
    mockSocket.connected = true;
    mockSocket.emit.mockImplementation((event: string, _p: unknown, ack?: unknown) => {
      if (event === 'room:watch' && typeof ack === 'function')
        (ack as (res: unknown) => void)({ ok: true, code: 'ABCD' });
    });
    renderRoomPage();
    await act(async () => {});
    act(() => mockSocket.trigger('room:state', c24Room(true, 1)));
    expect(screen.getByRole('button', { name: 'Join queue' })).toBeEnabled();

    mockSocket.connected = false;
    act(() => mockSocket.trigger('disconnect'));
    expect(screen.getByRole('button', { name: 'Join queue' })).toBeDisabled();
    window.sessionStorage.clear();
    confirmSpy.mockRestore();
  });

  it('tracks keep updates for Thirteen pre-moves while unconfirmed and submits once confirmed', async () => {
    let reconnectAck: ((res: unknown) => void) | undefined;
    const actionEvents: unknown[] = [];
    await mountConfirmedThirteen(
      thirteenView({
        hand: ['3S', '4S', '5D'],
        currentTurn: 'p2',
        trickLeader: 'p2',
        lastPlay: { player: 'p2', cards: ['3C'], comboKind: 'single', length: 1 },
      }),
      (event, payload, ack) => {
        if (event === 'room:reconnect') reconnectAck = ack;
        if (event === 'game:action') actionEvents.push(payload);
      },
    );

    // Stage 4S at version 1
    fireEvent.click(screen.getByRole('button', { name: '4 of spades' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stage pre-move' }));

    mockSocket.connected = false;
    act(() => mockSocket.trigger('disconnect'));
    mockSocket.connected = true;
    await act(async () => {
      mockSocket.trigger('connect');
    });

    // Version 2: still p2's turn -> keep (seenVersion must advance to 2!)
    act(() => {
      mockSocket.trigger('room:state', thirteenRoom(true, 2));
      mockSocket.trigger('game:view', {
        version: 2,
        view: thirteenView({
          hand: ['3S', '4S', '5D'],
          currentTurn: 'p3',
          trickLeader: 'p2',
          lastPlay: { player: 'p2', cards: ['3C'], comboKind: 'single', length: 1 },
        }),
      });
    });

    // Version 3: now p1's turn -> held back while unconfirmed
    act(() => {
      mockSocket.trigger('room:state', thirteenRoom(true, 3));
      mockSocket.trigger('game:view', {
        version: 3,
        view: thirteenView({
          hand: ['3S', '4S', '5D'],
          currentTurn: 'p1',
          trickLeader: 'p2',
          lastPlay: { player: 'p2', cards: ['3C'], comboKind: 'single', length: 1 },
        }),
      });
    });
    expect(actionEvents).toHaveLength(0);

    // Confirm seat -> submits cleanly at version 3 instead of cancelling for a missed update
    await act(async () => {
      reconnectAck?.({ ok: true, code: 'ABCD', playerId: 'p1' });
    });
    expect(actionEvents).toEqual([{ action: { type: 'play', cards: ['4S'] }, expectedVersion: 3 }]);
  });

  it('drops pending reconnect, confirms spectator, and clears reconnect error on room:steppedDown', async () => {
    let staleReconnectAck: ((res: unknown) => void) | undefined;
    await mountConfirmedC24((event, _p, ack) => {
      if (event === 'room:reconnect') staleReconnectAck = ack;
    });

    mockSocket.connected = false;
    act(() => mockSocket.trigger('disconnect'));
    mockSocket.connected = true;
    await act(async () => {
      mockSocket.trigger('connect');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000);
    });
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();

    // Start another reconnect attempt, then step down before it finishes
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    });
    act(() => {
      mockSocket.trigger('room:steppedDown', { code: 'ABCD', playerId: 'p1', name: 'Alice' });
    });

    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.queryByText('Reconnecting...')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join queue' })).toBeEnabled();

    // Late invalid-token from the dropped reconnect must NOT kick the spectator home
    await act(async () => {
      staleReconnectAck?.({ ok: false, error: { code: 'invalid-token', message: 'Expired' } });
    });
    expect(screen.queryByText('Hub page')).not.toBeInTheDocument();
    expect(screen.getByText('Spectating')).toBeInTheDocument();
    window.sessionStorage.clear();
  });
});
