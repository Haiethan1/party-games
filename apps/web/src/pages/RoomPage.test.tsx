// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
