// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { saveSeat } from '../lib/storage.js';
import { HubPage } from './HubPage.js';

vi.mock('../lib/RoomSocketContext.js', () => ({
  useRoomSocket: () => ({ socket: { emit: vi.fn() }, connected: true, everConnected: true }),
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

it('links back to the room you have a seat in', () => {
  saveSeat({ seatToken: 't', code: 'ABCD', name: 'Alice' });
  renderHubPage();
  const link = screen.getByRole('link', { name: 'Back to room ABCD' });
  expect(link.getAttribute('href')).toBe('/r/ABCD');
});
