// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { saveSeat } from '../lib/storage.js';
import { HubPage } from './HubPage.js';

const emit = vi.hoisted(() => vi.fn());
vi.mock('../lib/RoomSocketContext.js', () => ({
  useRoomSocket: () => ({ socket: { emit }, connected: true, everConnected: true }),
}));

const renderHubPage = () =>
  render(
    <MemoryRouter>
      <HubPage />
    </MemoryRouter>,
  );

beforeEach(() => window.localStorage.clear());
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

it('links back to the room you have a seat in', () => {
  saveSeat({ seatToken: 't', code: 'ABCD', name: 'Alice' });
  renderHubPage();
  const link = screen.getByRole('link', { name: 'Back to room ABCD' });
  expect(link.getAttribute('href')).toBe('/r/ABCD');
});

it('links back to every stored room newest first and defaults name to newest seat', () => {
  saveSeat({ seatToken: 't1', code: 'ABCD', name: 'Alice' });
  saveSeat({ seatToken: 't2', code: 'WXYZ', name: 'Bob' });
  renderHubPage();
  const links = screen.getAllByRole('link', { name: /^Back to room / });
  expect(links.map((el) => el.getAttribute('href'))).toEqual(['/r/WXYZ', '/r/ABCD']);
  expect(screen.getByLabelText('Your name')).toHaveValue('Bob');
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
    expect(emit.mock.calls.slice(1).map((call) => call[1])).toEqual([
      { difficulty: 'normal' },
      { difficulty: 'normal' },
      { difficulty: 'normal' },
      {},
    ]);
    expect(localStorage.getItem('party-games-thirteen-beginner-hints')).toBe(preference ?? 'true');
  },
);

it('sends the selected practice bot difficulty for every bot', async () => {
  emit.mockReset();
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
  const select = screen.getByLabelText('Bot difficulty');
  expect(select).toHaveValue('normal');
  fireEvent.change(select, { target: { value: 'hard' } });
  fireEvent.click(screen.getByRole('button', { name: 'Practice with bots' }));
  await screen.findByText('Room reached');
  expect(emit.mock.calls.slice(1, 4).map((call) => call[1])).toEqual([
    { difficulty: 'hard' },
    { difficulty: 'hard' },
    { difficulty: 'hard' },
  ]);
});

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
