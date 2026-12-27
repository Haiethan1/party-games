// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RoomSocketProvider } from './RoomSocketContext.js';

const listeners = new Map<string, (reason: string) => void>();
const mockSocket = {
  connected: false,
  connect: vi.fn(),
  disconnect: vi.fn(),
  on: vi.fn((event: string, fn: (reason: string) => void) => listeners.set(event, fn)),
  off: vi.fn(),
};

vi.mock('./socket.js', () => ({ createGameSocket: () => mockSocket }));

afterEach(cleanup);

it('reconnects after the server drops it, which Socket.IO does not do by itself', () => {
  render(
    <RoomSocketProvider>
      <div />
    </RoomSocketProvider>,
  );
  mockSocket.connect.mockClear();

  act(() => listeners.get('disconnect')!('transport close'));
  expect(mockSocket.connect).not.toHaveBeenCalled();

  act(() => listeners.get('disconnect')!('io server disconnect'));
  expect(mockSocket.connect).toHaveBeenCalledTimes(1);
});
