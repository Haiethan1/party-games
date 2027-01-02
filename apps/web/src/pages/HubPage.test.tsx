// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadSeats, saveSeat } from '../lib/storage.js';
import { HubPage } from './HubPage.js';

const socketState = vi.hoisted(() => ({ connected: true }));
const emit = vi.hoisted(() => vi.fn());
vi.mock('../lib/RoomSocketContext.js', () => ({
  useRoomSocket: () => ({
    socket: { emit },
    connected: socketState.connected,
    everConnected: true,
  }),
}));

const renderHubPage = () =>
  render(
    <MemoryRouter>
      <HubPage />
    </MemoryRouter>,
  );

beforeEach(() => {
  window.localStorage.clear();
  emit.mockReset();
  socketState.connected = true;
});
afterEach(cleanup);

it('shows the name, create and join controls straight away without Playable filler pills', () => {
  renderHubPage();
  expect(screen.getByLabelText('Your name')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Create room' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Join room' })).toBeInTheDocument();
  expect(screen.queryByText('Playable')).not.toBeInTheDocument();
});

it('shows why you were sent home', () => {
  render(
    <MemoryRouter initialEntries={[{ pathname: '/', state: { notice: 'You were removed.' } }]}>
      <HubPage />
    </MemoryRouter>,
  );
  expect(screen.getByRole('status')).toHaveTextContent('You were removed.');
});

it('links back to the room you have a seat in', async () => {
  emit.mockImplementation((event: string, _payload: unknown, ack: (res: unknown) => void) => {
    if (event === 'room:checkSeats') {
      ack({ ok: true, seats: [{ code: 'ABCD', gameId: 'challenge24' }] });
    }
  });
  saveSeat({ seatToken: 't', code: 'ABCD', name: 'Alice' });
  renderHubPage();
  const link = await screen.findByRole('link', { name: 'Resume Challenge 24 in room ABCD' });
  expect(link.getAttribute('href')).toBe('/r/ABCD');
});

it('links back to every stored room newest first and defaults name to newest seat', async () => {
  emit.mockImplementation((event: string, _payload: unknown, ack: (res: unknown) => void) => {
    if (event === 'room:checkSeats') {
      ack({
        ok: true,
        seats: [
          { code: 'WXYZ', gameId: 'thirteen' },
          { code: 'ABCD', gameId: 'challenge24' },
        ],
      });
    }
  });
  saveSeat({ seatToken: 't1', code: 'ABCD', name: 'Alice' });
  saveSeat({ seatToken: 't2', code: 'WXYZ', name: 'Bob' });
  renderHubPage();
  const links = await screen.findAllByRole('link', { name: /^Resume / });
  expect(links.map((el) => el.getAttribute('href'))).toEqual(['/r/WXYZ', '/r/ABCD']);
  expect(screen.getByLabelText('Your name')).toHaveValue('Bob');
  expect(links[0]).toHaveAttribute('data-primary', 'true');
  expect(links[1]).not.toHaveAttribute('data-primary', 'true');
  expect(links[0]).toHaveAccessibleName('Resume 13 in room WXYZ');
  expect(links[1]).toHaveAccessibleName('Resume Challenge 24 in room ABCD');
});

it('emits nothing and hides the resume panel when there are no saved seats', () => {
  renderHubPage();
  expect(emit).not.toHaveBeenCalled();
  expect(screen.queryByRole('heading', { name: 'Resume a room' })).not.toBeInTheDocument();
  expect(screen.queryByText(/Checking your saved rooms/)).not.toBeInTheDocument();
});

it('shows neutral checking text without Resume links while waiting for room:checkSeats', () => {
  saveSeat({ seatToken: 't1', code: 'ABCD', name: 'Alice' });
  renderHubPage();
  expect(emit).toHaveBeenCalledWith(
    'room:checkSeats',
    { seatTokens: ['t1'] },
    expect.any(Function),
  );
  expect(screen.getByText(/Checking your saved rooms/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Room ABCD' })).toHaveAttribute('href', '/r/ABCD');
  expect(screen.queryByRole('link', { name: /Resume/ })).not.toBeInTheDocument();
});

it('falls back to error links when disconnected and checks again on reconnect', async () => {
  vi.useFakeTimers();
  try {
    socketState.connected = false;
    saveSeat({ seatToken: 't1', code: 'ABCD', name: 'Alice' });
    const { rerender } = renderHubPage();
    expect(emit).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Room ABCD' })).toHaveAttribute('href', '/r/ABCD');

    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.getByText(/Couldn.?t check/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Room ABCD' })).toHaveAttribute('href', '/r/ABCD');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();

    emit.mockImplementation((event: string, _payload: unknown, ack: (res: unknown) => void) => {
      if (event === 'room:checkSeats') {
        ack({ ok: true, seats: [{ code: 'ABCD', gameId: 'thirteen' }] });
      }
    });
    socketState.connected = true;
    rerender(
      <MemoryRouter>
        <HubPage />
      </MemoryRouter>,
    );
    expect(emit).toHaveBeenCalledWith(
      'room:checkSeats',
      { seatTokens: ['t1'] },
      expect.any(Function),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('link', { name: 'Resume 13 in room ABCD' })).toHaveAttribute(
      'href',
      '/r/ABCD',
    );
  } finally {
    vi.useRealTimers();
  }
});

it('falls back to gameId when unknown and promotes the newest valid seat when the newest saved seat is gone', async () => {
  emit.mockImplementation((event: string, _payload: unknown, ack: (res: unknown) => void) => {
    if (event === 'room:checkSeats') {
      ack({
        ok: true,
        seats: [null, { code: 'ABCD', gameId: 'mystery-game' }],
      });
    }
  });
  saveSeat({ seatToken: 't1', code: 'ABCD', name: 'Alice' });
  saveSeat({ seatToken: 't2', code: 'ZZZZ', name: 'Bob' });
  renderHubPage();
  const resumeLink = await screen.findByRole('link', {
    name: 'Resume mystery-game in room ABCD',
  });
  expect(resumeLink).toHaveAttribute('href', '/r/ABCD');
  expect(resumeLink).toHaveAttribute('data-primary', 'true');
  expect(screen.getByText('Room ZZZZ has closed, or you are no longer in it.')).toBeInTheDocument();
});

it('shows closed message for gone seats and Remove clears only that seat from storage', async () => {
  emit.mockImplementation((event: string, _payload: unknown, ack: (res: unknown) => void) => {
    if (event === 'room:checkSeats') {
      ack({
        ok: true,
        seats: [null, { code: 'ABCD', gameId: 'thirteen' }],
      });
    }
  });
  saveSeat({ seatToken: 't1', code: 'ABCD', name: 'Alice' });
  saveSeat({ seatToken: 't2', code: 'ZZZZ', name: 'Bob' });
  renderHubPage();
  expect(
    await screen.findByText('Room ZZZZ has closed, or you are no longer in it.'),
  ).toBeInTheDocument();
  // Never clear a seat automatically.
  expect(loadSeats().map((seat) => seat.code)).toEqual(['ZZZZ', 'ABCD']);
  fireEvent.click(screen.getByRole('button', { name: /Remove.*ZZZZ/ }));
  expect(screen.getByRole('heading', { name: 'Resume a room' })).toHaveFocus();
  expect(loadSeats().map((seat) => seat.code)).toEqual(['ABCD']);
  expect(
    screen.queryByText('Room ZZZZ has closed, or you are no longer in it.'),
  ).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Resume 13 in room ABCD' })).toBeInTheDocument();
});

it('keeps plain links without clearing seats when check fails and retries on Try again', async () => {
  let attempt = 0;
  emit.mockImplementation((event: string, _payload: unknown, ack: (res: unknown) => void) => {
    if (event === 'room:checkSeats') {
      attempt += 1;
      if (attempt === 1) {
        ack({ ok: false, error: { code: 'rate-limited', message: 'Slow down' } });
      } else {
        ack({ ok: true, seats: [{ code: 'ABCD', gameId: 'thirteen' }] });
      }
    }
  });
  saveSeat({ seatToken: 't1', code: 'ABCD', name: 'Alice' });
  renderHubPage();
  expect(await screen.findByText(/Couldn.?t check/)).toBeInTheDocument();
  const plainLink = screen.getByRole('link', { name: /ABCD/ });
  expect(plainLink).toHaveAttribute('href', '/r/ABCD');
  expect(loadSeats().map((seat) => seat.code)).toEqual(['ABCD']);

  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(screen.getByRole('heading', { name: 'Resume a room' })).toHaveFocus();
  expect(await screen.findByRole('link', { name: 'Resume 13 in room ABCD' })).toHaveAttribute(
    'href',
    '/r/ABCD',
  );
  expect(attempt).toBe(2);
});

it('asks the server for a private room when the box is ticked', () => {
  emit.mockClear();
  renderHubPage();
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Alice' } });
  fireEvent.click(screen.getByLabelText(/Private room/));
  fireEvent.click(screen.getByRole('button', { name: 'Create room' }));
  expect(emit).toHaveBeenCalledWith(
    'room:create',
    {
      gameId: 'challenge24',
      name: 'Alice',
      private: true,
      turnSeconds: 120,
      clientId: expect.stringMatching(/^[0-9a-f]{32}$/),
    },
    expect.any(Function),
  );
});

it('always sends default turnSeconds for Challenge 24 even for public rooms', () => {
  emit.mockClear();
  renderHubPage();
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Alice' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create room' }));
  expect(emit).toHaveBeenCalledWith(
    'room:create',
    {
      gameId: 'challenge24',
      name: 'Alice',
      private: false,
      turnSeconds: 120,
      clientId: expect.stringMatching(/^[0-9a-f]{32}$/),
    },
    expect.any(Function),
  );
});

it('offers a turn timer for 13 only, and sends the seconds', () => {
  emit.mockClear();
  renderHubPage();
  expect(screen.queryByLabelText(/Hard mode/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /13/ }));
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Alice' } });
  fireEvent.click(screen.getByLabelText(/Hard mode/));
  fireEvent.change(screen.getByLabelText('Seconds per turn'), { target: { value: '45' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create room' }));
  expect(emit).toHaveBeenCalledWith(
    'room:create',
    {
      gameId: 'thirteen',
      name: 'Alice',
      private: false,
      turnSeconds: 45,
      clientId: expect.stringMatching(/^[0-9a-f]{32}$/),
    },
    expect.any(Function),
  );
});

it('sends clientId when joining a room and shows removed error message', async () => {
  emit.mockImplementation((_event: string, _payload: unknown, ack: (res: unknown) => void) => {
    ack({
      ok: false,
      error: { code: 'removed', message: 'You were removed from this room' },
    });
  });
  renderHubPage();
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Alice' } });
  fireEvent.change(screen.getByLabelText('Room code character 1'), { target: { value: 'ABCD' } });
  fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
  expect(emit).toHaveBeenCalledWith(
    'room:join',
    {
      code: 'ABCD',
      name: 'Alice',
      clientId: expect.stringMatching(/^[0-9a-f]{32}$/),
    },
    expect.any(Function),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('You were removed from this room');
});

it('puts joining friends before hosting and removes availability filler', () => {
  renderHubPage();
  const headings = screen
    .getAllByRole('heading', { level: 2 })
    .map((heading) => heading.textContent);
  expect(headings.indexOf('Join friends')).toBeLessThan(headings.indexOf('Host a game'));
  expect(screen.queryByText('Playable')).not.toBeInTheDocument();
  expect(screen.queryByText('Coming soon')).not.toBeInTheDocument();
});

it('opens the room when joining a full room by code', async () => {
  emit.mockImplementation((_event: string, _payload: unknown, ack: (res: unknown) => void) => {
    ack({ ok: false, error: { code: 'room-full', message: 'full' } });
  });
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<HubPage />} />
        <Route path="/r/:code" element={<p>Room page</p>} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Alice' } });
  fireEvent.change(screen.getByLabelText('Room code character 1'), { target: { value: 'ABCD' } });
  fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
  expect(await screen.findByText('Room page')).toBeInTheDocument();
});

it.each([null, 'false'])(
  'practice creates, adds bots in order and respects preference %s',
  async (preference) => {
    emit.mockReset();
    if (preference !== null)
      localStorage.setItem('party-games-thirteen-beginner-hints', preference);
    emit.mockImplementation((event: string, _payload: unknown, ack: (result: unknown) => void) => {
      ack(
        event === 'room:create'
          ? { ok: true, code: 'ABCD', playerId: 'p1', seatToken: 't' }
          : { ok: true },
      );
    });
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<HubPage />} />
          <Route path="/r/:code" element={<div>Room reached</div>} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTestId('game-card-thirteen'));
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Alice' } });
    fireEvent.click(screen.getByLabelText(/Hard mode/));
    fireEvent.change(screen.getByLabelText('Seconds per turn'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Practice with bots' }));
    await screen.findByText('Room reached');
    expect(emit.mock.calls.map((call) => call[0])).toEqual([
      'room:create',
      'room:addBot',
      'room:addBot',
      'room:addBot',
      'room:start',
    ]);
    expect(emit.mock.calls[0]![1]).not.toHaveProperty('turnSeconds');
    expect(emit.mock.calls.slice(1).map((call) => call[1])).toEqual([{}, {}, {}, {}]);
    expect(localStorage.getItem('party-games-thirteen-beginner-hints')).toBe(preference ?? 'true');
  },
);

it.each(['room:addBot', 'room:start'])(
  'practice enters the lobby after %s fails',
  async (failure) => {
    emit.mockReset();
    emit.mockImplementation((event: string, _payload: unknown, ack: (result: unknown) => void) => {
      ack(
        event === 'room:create'
          ? { ok: true, code: 'ABCD', playerId: 'p1', seatToken: 't' }
          : event === failure
            ? { ok: false, error: { code: 'invalid', message: 'Failed' } }
            : { ok: true },
      );
    });
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<HubPage />} />
          <Route path="/r/:code" element={<div>Room reached</div>} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTestId('game-card-thirteen'));
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Alice' } });
    fireEvent.click(screen.getByRole('button', { name: 'Practice with bots' }));
    await screen.findByText('Room reached');
    await waitFor(() => expect(emit.mock.calls.at(-1)?.[0]).toBe(failure));
  },
);

it('keeps a replacement seat saved by another tab on Remove and rechecks it as a plain link', async () => {
  let pendingAck: ((res: unknown) => void) | undefined;
  let attempt = 0;
  emit.mockImplementation((event: string, _payload: unknown, ack: (res: unknown) => void) => {
    if (event === 'room:checkSeats') {
      attempt += 1;
      if (attempt === 1) {
        ack({ ok: true, seats: [null] });
      } else {
        pendingAck = ack;
      }
    }
  });
  saveSeat({ seatToken: 'old-token', code: 'ZZZZ', name: 'Bob' });
  renderHubPage();
  expect(
    await screen.findByText('Room ZZZZ has closed, or you are no longer in it.'),
  ).toBeInTheDocument();

  // Another tab saves a new seat token for the same room code after the check completed.
  saveSeat({ seatToken: 'new-token', code: 'ZZZZ', name: 'Bob' });
  fireEvent.click(screen.getByRole('button', { name: /Remove.*ZZZZ/ }));

  expect(loadSeats().map((seat) => seat.seatToken)).toEqual(['new-token']);
  expect(attempt).toBe(2);
  expect(emit).toHaveBeenLastCalledWith(
    'room:checkSeats',
    { seatTokens: ['new-token'] },
    expect.any(Function),
  );
  expect(screen.getByRole('link', { name: 'Room ZZZZ' })).toHaveAttribute('href', '/r/ZZZZ');

  act(() => {
    pendingAck?.({ ok: true, seats: [{ code: 'ZZZZ', gameId: 'thirteen' }] });
  });
  expect(await screen.findByRole('link', { name: 'Resume 13 in room ZZZZ' })).toHaveAttribute(
    'href',
    '/r/ZZZZ',
  );
});

it('keeps the Resume link across disconnect and reconnect until the new answer or 4s fallback', async () => {
  vi.useFakeTimers();
  try {
    let secondAck: ((res: unknown) => void) | undefined;
    let attempt = 0;
    emit.mockImplementation((event: string, _payload: unknown, ack: (res: unknown) => void) => {
      if (event === 'room:checkSeats') {
        attempt += 1;
        if (attempt === 1) {
          ack({ ok: true, seats: [{ code: 'ABCD', gameId: 'thirteen' }] });
        } else {
          secondAck = ack;
        }
      }
    });
    saveSeat({ seatToken: 't1', code: 'ABCD', name: 'Alice' });
    const { rerender } = renderHubPage();
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('link', { name: 'Resume 13 in room ABCD' })).toBeInTheDocument();

    // Disconnect: Resume link stays while waiting for the 4s fallback.
    socketState.connected = false;
    rerender(
      <MemoryRouter>
        <HubPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Resume 13 in room ABCD' })).toBeInTheDocument();

    // Reconnect before 4s: Resume link stays while recheck is pending.
    socketState.connected = true;
    rerender(
      <MemoryRouter>
        <HubPage />
      </MemoryRouter>,
    );
    expect(attempt).toBe(2);
    expect(screen.getByRole('link', { name: 'Resume 13 in room ABCD' })).toBeInTheDocument();

    // New answer arrives and updates the link.
    act(() => {
      secondAck?.({ ok: true, seats: [{ code: 'ABCD', gameId: 'challenge24' }] });
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(
      screen.getByRole('link', { name: 'Resume Challenge 24 in room ABCD' }),
    ).toBeInTheDocument();

    // Disconnect for 4s: fallback switches to error links.
    socketState.connected = false;
    rerender(
      <MemoryRouter>
        <HubPage />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('link', { name: 'Resume Challenge 24 in room ABCD' }),
    ).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.getByText(/Couldn.?t check/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Room ABCD' })).toHaveAttribute('href', '/r/ABCD');
  } finally {
    vi.useRealTimers();
  }
});

it('keeps the same role="status" node mounted before and after the check with updated text', async () => {
  let resolveAck: ((res: unknown) => void) | undefined;
  emit.mockImplementation((event: string, _payload: unknown, ack: (res: unknown) => void) => {
    if (event === 'room:checkSeats') {
      resolveAck = ack;
    }
  });
  saveSeat({ seatToken: 't1', code: 'ABCD', name: 'Alice' });
  saveSeat({ seatToken: 't2', code: 'ZZZZ', name: 'Bob' });
  renderHubPage();

  const statusNode = screen.getByRole('status');
  expect(statusNode).toHaveTextContent('Checking your saved rooms…');

  act(() => {
    resolveAck?.({ ok: true, seats: [null, { code: 'ABCD', gameId: 'thirteen' }] });
  });
  await waitFor(() => expect(statusNode).toHaveTextContent('1 room ready to resume.'));
  expect(screen.getAllByRole('status')).toHaveLength(1);
  expect(screen.getByRole('status')).toBe(statusNode);
  expect(statusNode).not.toHaveTextContent('Room ZZZZ has closed');
});

it('keeps focus on a focused fallback link when a delayed ack resolves, or moves to the heading when gone', async () => {
  let resolveAck: ((res: unknown) => void) | undefined;
  emit.mockImplementation((event: string, _payload: unknown, ack: (res: unknown) => void) => {
    if (event === 'room:checkSeats') {
      resolveAck = ack;
    }
  });
  saveSeat({ seatToken: 't1', code: 'ABCD', name: 'Alice' });
  const { unmount } = renderHubPage();

  const fallbackLive = screen.getByRole('link', { name: 'Room ABCD' });
  fallbackLive.focus();
  expect(fallbackLive).toHaveFocus();

  act(() => {
    resolveAck?.({ ok: true, seats: [{ code: 'ABCD', gameId: 'thirteen' }] });
  });
  const resumeLink = await screen.findByRole('link', { name: 'Resume 13 in room ABCD' });
  expect(resumeLink).toHaveFocus();

  unmount();
  window.localStorage.clear();
  resolveAck = undefined;
  saveSeat({ seatToken: 't2', code: 'ZZZZ', name: 'Bob' });
  renderHubPage();

  const fallbackGone = screen.getByRole('link', { name: 'Room ZZZZ' });
  fallbackGone.focus();
  expect(fallbackGone).toHaveFocus();

  act(() => {
    resolveAck?.({ ok: true, seats: [null] });
  });
  await screen.findByText('Room ZZZZ has closed, or you are no longer in it.');
  expect(screen.getByRole('heading', { name: 'Resume a room' })).toHaveFocus();
});

it('moves focus to the Join friends heading when removing the only saved seat', async () => {
  emit.mockImplementation((event: string, _payload: unknown, ack: (res: unknown) => void) => {
    if (event === 'room:checkSeats') {
      ack({ ok: true, seats: [null] });
    }
  });
  saveSeat({ seatToken: 't1', code: 'ZZZZ', name: 'Bob' });
  renderHubPage();
  expect(
    await screen.findByText('Room ZZZZ has closed, or you are no longer in it.'),
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: /Remove.*ZZZZ/ }));
  expect(screen.queryByRole('heading', { name: 'Resume a room' })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Join friends' })).toHaveFocus();
});

it('moves focus to the heading when Try again unmounts on reconnect', () => {
  vi.useFakeTimers();
  try {
    socketState.connected = false;
    saveSeat({ seatToken: 't1', code: 'ABCD', name: 'Alice' });
    const { rerender } = renderHubPage();
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    const retryButton = screen.getByRole('button', { name: 'Try again' });
    retryButton.focus();
    expect(retryButton).toHaveFocus();

    socketState.connected = true;
    rerender(
      <MemoryRouter>
        <HubPage />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Resume a room' })).toHaveFocus();
  } finally {
    vi.useRealTimers();
  }
});
