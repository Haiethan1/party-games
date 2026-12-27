// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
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

it('emits an uncaught render error before the provider disconnects', async () => {
  const { installErrorReporting } = await import('./report.js');
  const emit = vi.fn((_event, _payload, ack) => ack({ ok: true }));
  Object.assign(mockSocket, { connected: true, emit });
  installErrorReporting();
  const silence = (event: ErrorEvent) => event.preventDefault();
  window.addEventListener('error', silence);
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  function Crash({ crash }: { crash: boolean }) {
    if (crash) throw new Error('private 3C');
    return null;
  }
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  flushSync(() =>
    root.render(
      <RoomSocketProvider>
        <Crash crash={false} />
      </RoomSocketProvider>,
    ),
  );
  flushSync(() =>
    root.render(
      <RoomSocketProvider>
        <Crash crash />
      </RoomSocketProvider>,
    ),
  );
  expect(emit).toHaveBeenCalledWith(
    'client:report',
    expect.objectContaining({ kind: 'error' }),
    expect.any(Function),
  );
  expect(JSON.stringify(emit.mock.calls)).not.toContain('3C');
  root.unmount();
  container.remove();
  consoleError.mockRestore();
  window.removeEventListener('error', silence);
  Object.assign(mockSocket, { connected: false });
});
