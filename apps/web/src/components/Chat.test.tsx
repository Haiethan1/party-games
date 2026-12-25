// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Socket } from 'socket.io-client';
import { afterEach, expect, it, vi } from 'vitest';
import { ChatBubble, ChatButton, ChatProvider } from './Chat.js';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it('renders messages literally and persists chat mute', () => {
  let receive: (message: { playerId: string; text: string }) => void = () => {};
  const socket = {
    on: vi.fn((_event, handler) => {
      receive = handler;
    }),
    off: vi.fn(),
  } as unknown as Socket;
  const room = {
    code: 'ABCD',
    gameId: 'thirteen',
    host: 'p1',
    started: false,
    version: 0,
    players: [{ id: 'p1', name: 'Alice', connected: true, isBot: false }],
  };
  const renderChat = () =>
    render(
      <ChatProvider socket={socket} room={room} enabled>
        <ChatButton />
        <div className="relative">
          <ChatBubble playerId="p1" />
        </div>
      </ChatProvider>,
    );
  const first = renderChat();
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  act(() => {
    receive({ playerId: 'p1', text: '<img src=x onerror=1>' });
    receive({ playerId: 'p1', text: 'https://example.com' });
  });
  expect(screen.getByText('<img src=x onerror=1>')).toBeInTheDocument();
  expect(screen.getAllByText('https://example.com')).toHaveLength(2);
  expect(first.container.querySelector('img, a')).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Mute chat' }));
  expect(screen.queryByText('https://example.com')).not.toBeInTheDocument();
  first.unmount();
  renderChat();
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  expect(screen.getByRole('checkbox', { name: 'Mute chat' })).toBeChecked();
});

it('keeps chat usable when storage is blocked', () => {
  const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  const socket = { on: vi.fn(), off: vi.fn() } as unknown as Socket;
  render(
    <ChatProvider socket={socket} room={null} enabled>
      <ChatButton />
    </ChatProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Mute chat' }));
  expect(screen.getByRole('checkbox', { name: 'Mute chat' })).toBeChecked();
  get.mockRestore();
  set.mockRestore();
});

it('shows unread messages from other players only while closed and unmuted', () => {
  let receive: (message: { playerId: string; text: string }) => void = () => {};
  const socket = {
    on: vi.fn((_event, handler) => {
      receive = handler;
    }),
    off: vi.fn(),
  } as unknown as Socket;
  render(
    <ChatProvider socket={socket} room={null} enabled playerId="p1">
      <ChatButton />
    </ChatProvider>,
  );
  const button = screen.getByRole('button', { name: /Open chat/ });
  act(() => receive({ playerId: 'p1', text: 'Mine' }));
  expect(screen.queryByTestId('chat-unread')).not.toBeInTheDocument();
  act(() => receive({ playerId: 'p2', text: 'Hello' }));
  expect(screen.getByTestId('chat-unread')).toBeInTheDocument();
  fireEvent.click(button);
  expect(screen.queryByTestId('chat-unread')).not.toBeInTheDocument();
  act(() => receive({ playerId: 'p2', text: 'Open' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Mute chat' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close chat' }));
  act(() => receive({ playerId: 'p2', text: 'Muted' }));
  expect(screen.queryByTestId('chat-unread')).not.toBeInTheDocument();
});

it('preserves drafts when sending presets and when a pending text send is edited', async () => {
  const callbacks: Array<(response: { ok: true }) => void> = [];
  const socket = {
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn((_event, _payload, callback) => callbacks.push(callback)),
  } as unknown as Socket;
  render(
    <ChatProvider socket={socket} room={null} enabled playerId="p1">
      <ChatButton />
    </ChatProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Chat message' }), {
    target: { value: 'Draft' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send 👍' }));
  await act(async () => callbacks.shift()?.({ ok: true }));
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  const input = screen.getByRole('textbox', { name: 'Chat message' });
  expect(input).toHaveValue('Draft');
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  fireEvent.change(input, { target: { value: 'Updated draft' } });
  await act(async () => callbacks.shift()?.({ ok: true }));
  expect(input).toHaveValue('Updated draft');
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await act(async () => callbacks.shift()?.({ ok: true }));
  expect(input).toHaveValue('');
});

it('announces incoming messages and moves focus when opening and closing', () => {
  let receive: (message: { playerId: string; text: string }) => void = () => {};
  const socket = {
    on: vi.fn((_event, handler) => {
      receive = handler;
    }),
    off: vi.fn(),
  } as unknown as Socket;
  const room = {
    code: 'ABCD',
    gameId: 'thirteen',
    host: 'p1',
    started: false,
    version: 0,
    players: [{ id: 'p2', name: 'Alice', connected: true, isBot: false }],
  };
  render(
    <ChatProvider socket={socket} room={room} enabled playerId="p1">
      <ChatButton />
    </ChatProvider>,
  );
  const button = screen.getByRole('button', { name: 'Open chat' });
  const live = screen.getByText('', { selector: '[aria-live="polite"]' });
  act(() => receive({ playerId: 'p2', text: 'Hello' }));
  expect(live).toHaveTextContent('Alice: Hello');
  fireEvent.click(button);
  expect(screen.getByRole('region', { name: 'Room chat' })).toHaveFocus();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(button).toHaveFocus();
  fireEvent.click(button);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Mute chat' }));
  expect(live).toBeEmptyDOMElement();
  fireEvent.click(screen.getByRole('button', { name: 'Close chat' }));
  expect(button).toHaveFocus();
});
