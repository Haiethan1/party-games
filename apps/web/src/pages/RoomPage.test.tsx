// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSession } from '../lib/auth.js';
import { loadSeat, saveSeat } from '../lib/storage.js';
import { RoomPage } from './RoomPage.js';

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

function renderRoomPage() {
  return render(
    <MemoryRouter initialEntries={['/r/ABCD']}>
      <Routes>
        <Route path="/r/:code" element={<RoomPage />} />
        <Route path="/" element={<div>Hub page</div>} />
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

describe('RoomPage join prompt name field', () => {
  it('stays editable in open mode even with a leftover session', async () => {
    vi.useRealTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ required: false }))),
    );
    saveSession({
      token: 't',
      member: { id: 'm1', name: 'Alice', groupId: 'g1', groupName: 'G' },
    });
    mockSocket.connected = true;
    renderRoomPage();

    const field = await screen.findByLabelText('Your name');
    await waitFor(() => expect(field).not.toHaveAttribute('readonly'));
    vi.unstubAllGlobals();
  });
});

describe('RoomPage mid-game reconnect handling', () => {
  const seat = { seatToken: 'tok-123', code: 'ABCD', name: 'Alice' };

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
          over: false,
        },
      });
    });

    expect(screen.getByTestId('round-indicator')).toHaveTextContent('Round 1 / 10');
  }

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

    expect(loadSeat()).toEqual(seat);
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
    expect(loadSeat()).toEqual(seat);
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
    expect(loadSeat()).toEqual(seat);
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
    expect(loadSeat()).toEqual(seat);
    expect(screen.getByRole('alert')).toHaveTextContent(/too many requests/i);

    shouldSucceed = true;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    });

    expect(midGameCalls).toBe(5);
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('clears session and returns to hub on invalid-token', async () => {
    await enterMidGame((_payload, ack) => {
      ack({ ok: false, error: { code: 'invalid-token', message: 'Invalid seat token' } });
    });

    await act(async () => {
      mockSocket.trigger('connect');
    });

    expect(loadSeat()).toBeNull();
    expect(screen.getByText('Hub page')).toBeInTheDocument();
  });
});

describe('RoomPage lobby invite link', () => {
  async function enterLobby(required: boolean, inviteStatus = 200) {
    vi.useRealTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).endsWith('/api/auth/config')
          ? new Response(JSON.stringify({ required }))
          : new Response(JSON.stringify({ invite: 'inv-1' }), { status: inviteStatus }),
      ),
    );
    const writeText = vi.fn(async () => {});
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    saveSession({ token: 't', member: { id: 'm1', name: 'Ann', groupId: 'g1', groupName: 'G' } });
    saveSeat({ seatToken: 's', code: 'ABCD', name: 'Ann' });
    mockSocket.connected = true;
    mockSocket.emit.mockImplementation((event: string, _payload: unknown, ack?: unknown) => {
      if (event === 'room:reconnect' && typeof ack === 'function') {
        (ack as (res: unknown) => void)({ ok: true, code: 'ABCD', playerId: 'p1' });
      }
    });
    renderRoomPage();
    await act(async () => {});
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
    return writeText;
  }

  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [true, `${window.location.origin}/join/inv-1?room=ABCD`],
    [false, `${window.location.origin}/r/ABCD`],
  ])('copies the right link when login required is %s', async (required, expected) => {
    const writeText = await enterLobby(required);
    const button = await screen.findByRole('button', { name: 'Copy invite link' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expected));
  });

  it('offers a retry, not the plain room link, when no invite could be made', async () => {
    await enterLobby(true, 429);
    expect(await screen.findByRole('button', { name: 'Retry invite link' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Copy invite link' })).not.toBeInTheDocument();
  });
});
