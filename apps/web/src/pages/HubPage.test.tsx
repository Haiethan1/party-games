// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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

it('shows the name, create and join controls straight away', () => {
  renderHubPage();
  expect(screen.getByLabelText('Your name')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Create room' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Join room' })).toBeInTheDocument();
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
    { gameId: 'challenge24', name: 'Alice', private: true, turnSeconds: 120 },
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
    { gameId: 'challenge24', name: 'Alice', private: false, turnSeconds: 120 },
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
    { gameId: 'thirteen', name: 'Alice', private: false, turnSeconds: 45 },
    expect.any(Function),
  );
});
