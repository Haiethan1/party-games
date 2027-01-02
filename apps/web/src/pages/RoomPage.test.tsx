// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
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
      if (typeof ack !== 'function') return;
      if (event === 'room:peek') {
        (ack as (res: unknown) => void)({
          ok: true,
          gameId: 'challenge24',
          started: false,
          playing: false,
          full: false,
          seats: 1,
          maxSeats: 8,
          watchable: true,
        });
        return;
      }
      if (event === 'room:join') {
        (ack as (res: unknown) => void)({
          ok: false,
          error: { code: 'removed', message: 'You were removed from this room' },
        });
      }
    });

    renderRoomPage();
    await act(async () => {});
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
      if (typeof ack !== 'function') return;
      if (event === 'room:peek') {
        (ack as (res: unknown) => void)({
          ok: true,
          gameId: 'challenge24',
          started: false,
          playing: false,
          full: false,
          seats: 1,
          maxSeats: 8,
          watchable: true,
        });
        return;
      }
      if (event !== 'room:watch') return;
      calls += 1;
      (ack as (res: unknown) => void)(calls === 2 ? second : { ok: true, code: 'ABCD' });
    });
    renderRoomPage();
    await act(async () => {});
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
    mockSocket.emit.mockImplementation((event: string, _payload: unknown, ack?: unknown) => {
      if (event === 'room:peek' && typeof ack === 'function') {
        (ack as (res: unknown) => void)({
          ok: true,
          gameId: 'challenge24',
          started: false,
          playing: false,
          full: false,
          seats: 1,
          maxSeats: 8,
          watchable: true,
        });
      }
    });
    renderRoomPage();
    await act(async () => {});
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
  beforeEach(() => window.sessionStorage.clear());

  const basePeek = {
    ok: true as const,
    gameId: 'thirteen',
    started: false,
    playing: false,
    full: false,
    seats: 2,
    maxSeats: 4,
    watchable: true,
  };

  function mockPeek(response: unknown) {
    mockSocket.connected = true;
    mockSocket.emit.mockImplementation(
      (event: string, _payload: unknown, ack?: (value: unknown) => void) => {
        if (event === 'room:peek') ack?.(response);
      },
    );
  }

  it.each([
    [
      { ...basePeek, started: false, playing: false, full: false, watchable: true },
      /ready to join/i,
      'Not playing yet',
      true,
      false,
      true,
    ],
    [
      { ...basePeek, started: true, playing: true, full: false, watchable: true },
      /next game/i,
      'Game underway',
      true,
      false,
      true,
    ],
    [
      { ...basePeek, started: true, playing: false, full: false, watchable: true },
      /last game has finished/i,
      'Game finished',
      true,
      false,
      true,
    ],
    [
      { ...basePeek, started: false, playing: false, full: false, watchable: false },
      /ready to join/i,
      'Not playing yet',
      true,
      false,
      false,
    ],
    [
      {
        ...basePeek,
        started: false,
        playing: false,
        full: true,
        seats: 3,
        maxSeats: 4,
        watchable: true,
      },
      /room is full/i,
      'Not playing yet',
      false,
      true,
      true,
    ],
    [
      {
        ...basePeek,
        started: true,
        playing: true,
        full: true,
        seats: 4,
        maxSeats: 4,
        watchable: false,
      },
      /no one else can watch/i,
      'Game underway',
      false,
      false,
      false,
    ],
  ])(
    'shows the appropriate prompt and actions for %o',
    async (response, copy, playState, canJoin, canWaitlist, canWatch) => {
      mockPeek(response);
      renderRoomPage();
      await act(async () => {});
      expect(screen.getByText('13', { exact: true })).toBeInTheDocument();
      expect(
        screen.getByText(`${response.seats} of ${response.maxSeats} seats taken`),
      ).toBeInTheDocument();
      expect(screen.getByText(playState)).toBeInTheDocument();
      expect(screen.getByText(copy)).toBeInTheDocument();
      expect(Boolean(screen.queryByRole('button', { name: 'Join room' }))).toBe(canJoin);
      expect(Boolean(screen.queryByRole('button', { name: 'Join waitlist' }))).toBe(canWaitlist);
      expect(Boolean(screen.queryByRole('button', { name: 'Watch' }))).toBe(canWatch);
      expect(screen.getByRole('button', { name: 'Back to Hub' })).toBeInTheDocument();
      if (!canJoin && !canWaitlist && !canWatch) {
        expect(screen.queryByLabelText('Your name')).not.toBeInTheDocument();
      }
    },
  );

  it.each([
    ['timeout', /enter your name/i],
    ['rate-limited', /enter your name/i],
  ])('keeps the form usable with no preview on %s', async (code, copy) => {
    mockPeek({ ok: false, error: { code, message: 'Temporary error' } });
    renderRoomPage();
    await act(async () => {});
    expect(screen.getByText(copy)).toBeInTheDocument();
    expect(screen.getByLabelText('Your name')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join room' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Watch' })).toBeInTheDocument();
    expect(screen.queryByText(/seats taken/i)).not.toBeInTheDocument();
  });

  it.each([
    ['not-found', /does not exist|closed|expired/i],
    ['wrong-password', /room is private/i],
    ['removed', /removed from this room/i],
  ])('hides the form, game and seat count when peek fails with %s', async (code, copy) => {
    mockPeek({ ok: false, error: { code, message: 'blocked' } });
    renderRoomPage();
    await act(async () => {});
    expect(screen.getByRole('heading')).toBeInTheDocument();
    expect(screen.getByText(copy)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to Hub' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Your name')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Join room' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Join waitlist' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Watch' })).not.toBeInTheDocument();
    expect(screen.queryByText(/seats taken/i)).not.toBeInTheDocument();
    expect(screen.queryByText('13', { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByText('Challenge 24', { exact: true })).not.toBeInTheDocument();
  });

  it('re-runs peek and clears the old error when the URL hash changes', async () => {
    mockSocket.connected = true;
    const seenPasswords: string[] = [];
    mockSocket.emit.mockImplementation(
      (event: string, payload: { password?: string }, ack?: (value: unknown) => void) => {
        if (event !== 'room:peek') return;
        const pw = payload.password ?? '';
        seenPasswords.push(pw);
        if (pw === 'secret') ack?.(basePeek);
        else ack?.({ ok: false, error: { code: 'wrong-password', message: 'wrong' } });
      },
    );

    function Harness() {
      const navigate = useNavigate();
      return (
        <>
          <button type="button" onClick={() => void navigate('/r/ABCD#secret')}>
            Paste invite
          </button>
          <RoomPage />
        </>
      );
    }

    render(
      <MemoryRouter initialEntries={['/r/ABCD']}>
        <Routes>
          <Route path="/r/:code" element={<Harness />} />
          <Route path="/" element={<HubStub />} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {});
    expect(screen.getByText(/room is private/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Your name')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Paste invite' }));
    await act(async () => {});
    expect(seenPasswords).toEqual(['', 'secret']);
    expect(screen.queryByText(/room is private/i)).not.toBeInTheDocument();
    expect(screen.getByText('13', { exact: true })).toBeInTheDocument();
    expect(screen.getByLabelText('Your name')).toBeInTheDocument();
  });

  it('validates the name before joining the waitlist', async () => {
    mockPeek({ ...basePeek, full: true, seats: 4, maxSeats: 4, watchable: true });
    renderRoomPage();
    await act(async () => {});
    mockSocket.emit.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Join waitlist' }));
    await act(async () => {});
    expect(screen.getByText(/enter a name/i)).toBeInTheDocument();
    expect(mockSocket.emit).not.toHaveBeenCalled();
  });

  it('joins waitlist by watching first then queueing', async () => {
    mockSocket.connected = true;
    const calls: Array<{ event: string; payload: unknown }> = [];
    mockSocket.emit.mockImplementation(
      (event: string, payload: unknown, ack?: (value: unknown) => void) => {
        calls.push({ event, payload });
        if (event === 'room:peek') ack?.({ ...basePeek, full: true, seats: 4, maxSeats: 4 });
        if (event === 'room:watch') ack?.({ ok: true, code: 'ABCD' });
        if (event === 'queue:join') ack?.({ ok: true, id: 'q1' });
      },
    );
    renderRoomPage();
    await act(async () => {});
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Sam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join waitlist' }));
    await act(async () => {});
    act(() => {
      mockSocket.trigger('room:state', {
        code: 'ABCD',
        gameId: 'thirteen',
        host: 'p1',
        started: false,
        version: 1,
        players: [],
        queue: [{ id: 'q1', name: 'Sam' }],
      });
    });
    const afterPeek = calls.filter((c) => c.event !== 'room:peek');
    expect(afterPeek.map((c) => c.event)).toEqual(['room:watch', 'queue:join']);
    expect(afterPeek[0]?.payload).toMatchObject({ code: 'ABCD', name: 'Sam' });
    expect(afterPeek[1]?.payload).toEqual({ name: 'Sam' });
    expect(screen.getByText('Waiting for a seat')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Leave queue' })).toBeInTheDocument();
  });

  it('leaves the visitor spectating with an error if queue:join fails', async () => {
    mockSocket.connected = true;
    mockSocket.emit.mockImplementation(
      (event: string, _payload: unknown, ack?: (value: unknown) => void) => {
        if (event === 'room:peek') ack?.({ ...basePeek, full: true, seats: 4, maxSeats: 4 });
        if (event === 'room:watch') ack?.({ ok: true, code: 'ABCD' });
        if (event === 'queue:join')
          ack?.({ ok: false, error: { code: 'rate-limited', message: 'slow down' } });
      },
    );
    renderRoomPage();
    await act(async () => {});
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Sam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join waitlist' }));
    await act(async () => {});
    act(() => {
      mockSocket.trigger('room:state', {
        code: 'ABCD',
        gameId: 'thirteen',
        host: 'p1',
        started: false,
        version: 1,
        players: [],
      });
    });
    expect(screen.getByText('Spectating')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/too many requests/i);
    expect(screen.getByRole('button', { name: 'Join queue' })).toBeInTheDocument();
  });

  it('does not overwrite a seat granted before the queue:join ack arrives', async () => {
    mockSocket.connected = true;
    let queueAck: ((value: unknown) => void) | undefined;
    mockSocket.emit.mockImplementation(
      (event: string, _payload: unknown, ack?: (value: unknown) => void) => {
        if (event === 'room:peek') ack?.({ ...basePeek, full: true, seats: 4, maxSeats: 4 });
        if (event === 'room:watch') ack?.({ ok: true, code: 'ABCD' });
        if (event === 'queue:join') queueAck = ack;
      },
    );
    renderRoomPage();
    await act(async () => {});
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Sam' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Join waitlist' }));
    });
    expect(queueAck).toBeDefined();
    act(() => {
      mockSocket.trigger(
        'room:seated',
        { code: 'ABCD', playerId: 'p4', seatToken: 'tok-4', name: 'Sam' },
        vi.fn(),
      );
      mockSocket.trigger('room:state', {
        code: 'ABCD',
        gameId: 'thirteen',
        host: 'p1',
        started: false,
        version: 2,
        players: [{ id: 'p4', name: 'Sam', connected: true, isBot: false }],
      });
    });
    await act(async () => {
      queueAck?.({ ok: true, id: 'q1' });
    });
    expect(screen.queryByText('Spectating')).not.toBeInTheDocument();
    expect(screen.queryByText('Waiting for a seat')).not.toBeInTheDocument();
    expect(screen.getByTestId('lobby-players')).toHaveTextContent('Sam');
  });

  it('re-peeks with real counts when a join finds the room full', async () => {
    mockSocket.connected = true;
    let peekCalls = 0;
    mockSocket.emit.mockImplementation(
      (event: string, _payload: unknown, ack?: (value: unknown) => void) => {
        if (event === 'room:peek') {
          peekCalls += 1;
          ack?.(
            peekCalls === 1
              ? { ...basePeek, seats: 3, maxSeats: 4, full: false }
              : { ...basePeek, seats: 4, maxSeats: 4, full: true },
          );
        }
        if (event === 'room:join')
          ack?.({ ok: false, error: { code: 'room-full', message: 'full' } });
      },
    );
    renderRoomPage();
    await act(async () => {});
    expect(screen.getByText('3 of 4 seats taken')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Sam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
    await act(async () => {});
    expect(peekCalls).toBe(2);
    expect(screen.getByText('4 of 4 seats taken')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Join room' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join waitlist' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Watch' })).toBeInTheDocument();
  });

  it('still switches to the full state if the re-peek fails after room-full', async () => {
    mockSocket.connected = true;
    let peekCalls = 0;
    mockSocket.emit.mockImplementation(
      (event: string, _payload: unknown, ack?: (value: unknown) => void) => {
        if (event === 'room:peek') {
          peekCalls += 1;
          ack?.(
            peekCalls === 1
              ? { ...basePeek, seats: 3, maxSeats: 4, full: false }
              : { ok: false, error: { code: 'timeout', message: 'timeout' } },
          );
        }
        if (event === 'room:join')
          ack?.({ ok: false, error: { code: 'room-full', message: 'full' } });
      },
    );
    renderRoomPage();
    await act(async () => {});
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Sam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
    await act(async () => {});
    expect(peekCalls).toBe(2);
    expect(screen.queryByText(/seats taken/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Join room' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join waitlist' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Watch' })).toBeInTheDocument();
  });

  it('looks up with a password the address bar holds but the router has not seen', async () => {
    window.history.replaceState(null, '', '#pw');
    try {
      mockPeek(basePeek);
      renderRoomPage();
      await act(async () => {});
      expect(mockSocket.emit).toHaveBeenCalledWith(
        'room:peek',
        expect.objectContaining({ password: 'pw' }),
        expect.any(Function),
      );
    } finally {
      window.history.replaceState(null, '', window.location.pathname);
    }
  });

  it('queues nothing if the visitor leaves while the waitlist request is pending', async () => {
    let watchAck: ((value: unknown) => void) | undefined;
    mockSocket.connected = true;
    mockSocket.emit.mockImplementation(
      (event: string, _payload: unknown, ack?: (value: unknown) => void) => {
        if (event === 'room:peek') ack?.({ ...basePeek, seats: 4, full: true });
        if (event === 'room:watch') watchAck = ack;
      },
    );
    renderRoomPage();
    await act(async () => {});
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Sam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join waitlist' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to Hub' }));
    const sent = () => mockSocket.emit.mock.calls.map(([event]) => event);
    // Before the reply, so it cannot undo a seat taken after it.
    expect(mockSocket.emit).toHaveBeenCalledWith(
      'room:leave',
      { watchOnly: true },
      expect.any(Function),
    );
    await act(async () => {
      watchAck?.({ ok: true, code: 'ABCD' });
    });
    const events = sent();
    expect(events.filter((event) => event === 'room:leave')).toHaveLength(1);
    expect(events).not.toContain('queue:join');
  });

  it('shows only the lookup message with no form before the first room:peek reply', async () => {
    let peekAck: ((value: unknown) => void) | undefined;
    mockSocket.connected = true;
    mockSocket.emit.mockImplementation(
      (event: string, _payload: unknown, ack?: (value: unknown) => void) => {
        if (event === 'room:peek') peekAck = ack;
      },
    );
    renderRoomPage();
    await act(async () => {});
    expect(screen.getByText('Room ABCD')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to Hub' })).toBeInTheDocument();
    expect(screen.getByText('Looking up room…')).toBeInTheDocument();
    expect(screen.queryByLabelText('Your name')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Join room' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Watch' })).not.toBeInTheDocument();

    await act(async () => {
      peekAck?.(basePeek);
    });
    expect(screen.queryByText('Looking up room…')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Your name')).toBeInTheDocument();
  });

  it.each(['timeout', 'rate-limited'] as const)(
    'shows the lookup message until %s arrives, then falls back to the form',
    async (code) => {
      let peekAck: ((value: unknown) => void) | undefined;
      mockSocket.connected = true;
      mockSocket.emit.mockImplementation(
        (event: string, _payload: unknown, ack?: (value: unknown) => void) => {
          if (event === 'room:peek') peekAck = ack;
        },
      );
      renderRoomPage();
      await act(async () => {});
      expect(screen.getByText('Looking up room…')).toBeInTheDocument();
      expect(screen.queryByLabelText('Your name')).not.toBeInTheDocument();

      await act(async () => {
        peekAck?.({ ok: false, error: { code, message: 'Temporary error' } });
      });
      expect(screen.queryByText('Looking up room…')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Your name')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Join room' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Watch' })).toBeInTheDocument();
    },
  );

  it.each([
    ['not-found', /does not exist|closed|expired/i],
    ['wrong-password', /room is private/i],
    ['removed', /removed from this room/i],
  ] as const)(
    'shows the unavailable screen and clears preview when Join is refused with %s',
    async (code, copy) => {
      let peekCalls = 0;
      mockSocket.connected = true;
      mockSocket.emit.mockImplementation(
        (event: string, _payload: unknown, ack?: (value: unknown) => void) => {
          if (event === 'room:peek') {
            peekCalls += 1;
            ack?.(basePeek);
          }
          if (event === 'room:join') ack?.({ ok: false, error: { code, message: 'blocked' } });
        },
      );
      renderRoomPage();
      await act(async () => {});
      expect(screen.getByText('2 of 4 seats taken')).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Sam' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
      });
      expect(peekCalls).toBe(1);
      expect(screen.getByText(copy)).toBeInTheDocument();
      expect(screen.queryByLabelText('Your name')).not.toBeInTheDocument();
      expect(screen.queryByText(/seats taken/i)).not.toBeInTheDocument();
      expect(screen.queryByText('13', { exact: true })).not.toBeInTheDocument();
    },
  );

  it.each([
    ['not-found', /does not exist|closed|expired/i],
    ['wrong-password', /room is private/i],
    ['removed', /removed from this room/i],
  ] as const)(
    'shows the unavailable screen and clears preview when Watch is refused with %s',
    async (code, copy) => {
      let peekCalls = 0;
      mockSocket.connected = true;
      mockSocket.emit.mockImplementation(
        (event: string, _payload: unknown, ack?: (value: unknown) => void) => {
          if (event === 'room:peek') {
            peekCalls += 1;
            ack?.(basePeek);
          }
          if (event === 'room:watch') ack?.({ ok: false, error: { code, message: 'blocked' } });
        },
      );
      renderRoomPage();
      await act(async () => {});
      expect(screen.getByText('2 of 4 seats taken')).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Watch' }));
      });
      expect(peekCalls).toBe(1);
      expect(screen.getByText(copy)).toBeInTheDocument();
      expect(screen.queryByLabelText('Your name')).not.toBeInTheDocument();
      expect(screen.queryByText(/seats taken/i)).not.toBeInTheDocument();
      expect(screen.queryByText('13', { exact: true })).not.toBeInTheDocument();
    },
  );

  it('ignores a late room-full reply from a previous invite', async () => {
    let joinAck: ((value: unknown) => void) | undefined;
    mockSocket.connected = true;
    mockSocket.emit.mockImplementation(
      (event: string, payload: { code?: string }, ack?: (value: unknown) => void) => {
        if (event === 'room:peek') ack?.(basePeek);
        if (event === 'room:join' && payload.code === 'ABCD') joinAck = ack;
      },
    );

    function Harness() {
      const navigate = useNavigate();
      return (
        <>
          <button type="button" onClick={() => void navigate('/r/WXYZ')}>
            Go WXYZ
          </button>
          <RoomPage />
        </>
      );
    }

    render(
      <MemoryRouter initialEntries={['/r/ABCD']}>
        <Routes>
          <Route path="/r/:code" element={<Harness />} />
          <Route path="/" element={<HubStub />} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {});
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Sam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
    expect(joinAck).toBeDefined();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Go WXYZ' }));
    });
    expect(screen.getByText('Room WXYZ')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join room' })).toBeEnabled();

    await act(async () => {
      joinAck?.({ ok: false, error: { code: 'room-full', message: 'full' } });
    });
    expect(screen.getByText('2 of 4 seats taken')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join room' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Join waitlist' })).not.toBeInTheDocument();
    expect(screen.queryByText(/full/i)).not.toBeInTheDocument();
  });

  it('ignores a late wrong-password reply from a previous invite hash', async () => {
    let joinAck: ((value: unknown) => void) | undefined;
    mockSocket.connected = true;
    mockSocket.emit.mockImplementation(
      (event: string, payload: { password?: string }, ack?: (value: unknown) => void) => {
        if (event === 'room:peek') ack?.(basePeek);
        if (event === 'room:join' && !payload.password) joinAck = ack;
      },
    );

    function Harness() {
      const navigate = useNavigate();
      return (
        <>
          <button type="button" onClick={() => void navigate('/r/ABCD#secret')}>
            Add hash
          </button>
          <RoomPage />
        </>
      );
    }

    render(
      <MemoryRouter initialEntries={['/r/ABCD']}>
        <Routes>
          <Route path="/r/:code" element={<Harness />} />
          <Route path="/" element={<HubStub />} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {});
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Sam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
    expect(joinAck).toBeDefined();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add hash' }));
    });
    await act(async () => {
      joinAck?.({ ok: false, error: { code: 'wrong-password', message: 'wrong' } });
    });
    expect(screen.queryByText(/room is private/i)).not.toBeInTheDocument();
    expect(screen.getByText('2 of 4 seats taken')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join room' })).toBeInTheDocument();
  });
});
