// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSession, saveSession } from './auth.js';
import { RoomSocketProvider } from './RoomSocketContext.js';

type Listener = (...args: unknown[]) => void;

function createMockSocket() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    connected: false,
    auth: {} as Record<string, unknown>,
    connect: vi.fn(),
    disconnect: vi.fn(),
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

vi.mock('./socket.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./socket.js')>();
  return {
    ...actual,
    createGameSocket: () => mockSocket,
  };
});

describe('RoomSocketProvider unauthorized handling', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockSocket = createMockSocket();
  });

  afterEach(() => {
    cleanup();
  });

  it('clears session and redirects to / when connect_error unauthorized occurs on a room route', () => {
    saveSession({
      token: 'bad-tok',
      member: { id: 'm1', name: 'Alice', groupId: 'g1', groupName: 'Friends' },
    });

    render(
      <MemoryRouter initialEntries={['/r/ABCD']}>
        <RoomSocketProvider>
          <Routes>
            <Route path="/" element={<div>Invite needed home</div>} />
            <Route path="/r/:code" element={<div>Room page</div>} />
          </Routes>
        </RoomSocketProvider>
      </MemoryRouter>,
    );

    expect(screen.getByText('Room page')).toBeInTheDocument();

    act(() => {
      mockSocket.trigger('connect_error', new Error('unauthorized'));
    });

    expect(loadSession()).toBeNull();
    expect(mockSocket.disconnect).toHaveBeenCalled();
    expect(screen.getByText('Invite needed home')).toBeInTheDocument();
  });

  it('reconnects with the stored token after the server drops it, so a stale login shows', () => {
    saveSession({
      token: 'old-tok',
      member: { id: 'm1', name: 'Alice', groupId: 'g1', groupName: 'Friends' },
    });
    render(
      <MemoryRouter>
        <RoomSocketProvider>
          <div />
        </RoomSocketProvider>
      </MemoryRouter>,
    );
    mockSocket.connect.mockClear();

    act(() => {
      mockSocket.trigger('disconnect', 'transport close');
    });
    expect(mockSocket.connect).not.toHaveBeenCalled();

    act(() => {
      mockSocket.trigger('disconnect', 'io server disconnect');
    });
    expect(mockSocket.auth).toEqual({ token: 'old-tok' });
    expect(mockSocket.connect).toHaveBeenCalledTimes(1);
  });

  it('keeps user on /join/:invite when connect_error unauthorized fires', () => {
    render(
      <MemoryRouter initialEntries={['/join/inv-1']}>
        <RoomSocketProvider>
          <Routes>
            <Route path="/" element={<div>Invite needed home</div>} />
            <Route path="/join/:invite" element={<div>Join page</div>} />
          </Routes>
        </RoomSocketProvider>
      </MemoryRouter>,
    );

    act(() => {
      mockSocket.trigger('connect_error', new Error('unauthorized'));
    });

    expect(screen.getByText('Join page')).toBeInTheDocument();
  });
});
