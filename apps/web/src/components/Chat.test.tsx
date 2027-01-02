// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Socket } from 'socket.io-client';
import { afterEach, expect, it, vi } from 'vitest';
import { setReportSocket } from '../lib/report.js';
import { useContext, useState } from 'react';
import { ChatBubble, ChatButton, ChatDockContext, ChatProvider } from './Chat.js';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it.each(['control', 'game24-turn-timer', 'round-indicator'])(
  'hides the preview when it overlaps %s',
  (target) => {
    let receive: (message: { playerId: string; text: string }) => void = () => {};
    const socket = {
      on: vi.fn((_event, handler) => {
        receive = handler;
      }),
      off: vi.fn(),
    } as unknown as Socket;
    let collision = true;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this.getAttribute('data-testid') === 'chat-preview')
        return DOMRect.fromRect({ x: 10, y: 10, width: 50, height: 20 });
      if (
        this.getAttribute('aria-label') === 'Other control' ||
        this.getAttribute('data-testid') === target
      )
        return DOMRect.fromRect({ x: collision ? 20 : 100, y: 10, width: 20, height: 20 });
      return DOMRect.fromRect();
    });
    render(
      <ChatProvider socket={socket} room={null} enabled>
        <ChatButton />
        {target === 'control' ? (
          <button aria-label="Other control">Other</button>
        ) : (
          <span data-testid={target}>Other</span>
        )}
      </ChatProvider>,
    );
    act(() => receive({ playerId: 'p2', text: 'Hello' }));
    expect(screen.getByTestId('chat-preview')).not.toBeVisible();
    expect(screen.getByTestId('chat-unread')).toBeVisible();
    collision = false;
    act(() => receive({ playerId: 'p2', text: 'Hello again' }));
    expect(screen.getByTestId('chat-preview')).toBeVisible();
  },
);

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
    gameNumber: 0,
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

it('keeps focus on presets and sends repeated presets before acknowledgements', async () => {
  const callbacks: Array<(response: { ok: true }) => void> = [];
  const socket = {
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn((_event, _payload, callback) => callbacks.push(callback)),
  } as unknown as Socket;
  render(
    <ChatProvider socket={socket} room={null} enabled>
      <ChatButton />
    </ChatProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  const preset = screen.getByRole('button', { name: 'Send 👍' });
  preset.focus();
  fireEvent.click(preset);
  fireEvent.click(preset);
  expect(socket.emit).toHaveBeenCalledTimes(2);
  await act(async () => callbacks.forEach((callback) => callback({ ok: true })));
  expect(screen.getByRole('region', { name: 'Room chat' })).toBeInTheDocument();
  expect(preset).toHaveFocus();
});

it('shows a preset rate-limit error in the open panel', async () => {
  const socket = {
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn((_event, _payload, callback) =>
      callback({ ok: false, error: { code: 'rate-limited', message: 'limited' } }),
    ),
  } as unknown as Socket;
  render(
    <ChatProvider socket={socket} room={null} enabled>
      <ChatButton />
    </ChatProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send 👍' })));
  expect(screen.getByRole('region', { name: 'Room chat' })).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('Too many requests');
});

it('keeps a typed send error when a pending preset succeeds', async () => {
  const callbacks: Array<
    (response: { ok: true } | { ok: false; error: { code: string; message: string } }) => void
  > = [];
  const socket = {
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn((_event, _payload, callback) => callbacks.push(callback)),
  } as unknown as Socket;
  render(
    <ChatProvider socket={socket} room={null} enabled>
      <ChatButton />
    </ChatProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Chat message' }), {
    target: { value: 'Hello' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send 👍' }));
  expect(callbacks).toHaveLength(2);
  await act(async () =>
    callbacks[0]?.({ ok: false, error: { code: 'rate-limited', message: 'limited' } }),
  );
  expect(screen.getByRole('alert')).toHaveTextContent('Too many requests');
  await act(async () => callbacks[1]?.({ ok: true }));
  expect(screen.getByRole('alert')).toHaveTextContent('Too many requests');
});

it('labels one unread message and opens chat when its preview is clicked', () => {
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
  act(() => receive({ playerId: 'p2', text: 'Hello' }));
  expect(screen.getByRole('button', { name: 'Open chat, 1 unread message' })).toBeInTheDocument();
  const preview = screen.getByTestId('chat-preview');
  expect(preview).not.toHaveClass('pointer-events-none');
  fireEvent.click(preview);
  expect(screen.getByRole('region', { name: 'Room chat' })).toBeInTheDocument();
});

it('counts unread messages and expires the latest preview without clearing the badge', () => {
  vi.useFakeTimers();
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
  const button = screen.getByRole('button', { name: 'Open chat' });
  expect(button.querySelector('svg')).toBeInTheDocument();
  expect(button.textContent).toBe('');
  act(() => receive({ playerId: 'p1', text: 'Mine' }));
  expect(screen.queryByTestId('chat-preview')).not.toBeInTheDocument();
  expect(screen.queryByTestId('chat-unread')).not.toBeInTheDocument();
  act(() => receive({ playerId: 'p2', text: 'Hello' }));
  expect(screen.getByTestId('chat-unread')).toHaveTextContent('1');
  expect(button).toHaveAccessibleName(/Open chat.*1.*unread/i);
  expect(screen.getByTestId('chat-preview')).toHaveTextContent('Player: Hello');
  act(() => {
    for (let i = 0; i < 10; i++) receive({ playerId: 'p2', text: 'Latest' });
  });
  expect(screen.getByTestId('chat-unread')).toHaveTextContent('9+');
  expect(screen.getByTestId('chat-preview')).toHaveTextContent('Player: Latest');
  act(() => vi.advanceTimersByTime(5000));
  expect(screen.queryByTestId('chat-preview')).not.toBeInTheDocument();
  expect(screen.getByTestId('chat-unread')).toHaveTextContent('9+');
  fireEvent.click(button);
  expect(screen.queryByTestId('chat-unread')).not.toBeInTheDocument();
  expect(button.querySelector('svg')).toBeInTheDocument();
  expect(button.textContent).toBe('');
  expect(button).toHaveAccessibleName('Open chat');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Mute chat' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close chat' }));
  act(() => receive({ playerId: 'p2', text: 'Muted' }));
  expect(screen.queryByTestId('chat-unread')).not.toBeInTheDocument();
  expect(screen.queryByTestId('chat-preview')).not.toBeInTheDocument();
  vi.useRealTimers();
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
    gameNumber: 0,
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

it('announces repeated messages and exposes unread status', () => {
  let receive: (message: { playerId: string; text: string }) => void = () => {};
  const socket = {
    on: vi.fn((_event, handler) => {
      receive = handler;
    }),
    off: vi.fn(),
  } as unknown as Socket;
  render(
    <ChatProvider socket={socket} room={null} enabled>
      <ChatButton />
    </ChatProvider>,
  );
  act(() => receive({ playerId: 'p2', text: 'Hi' }));
  expect(screen.getByRole('button', { name: /unread/i })).toBeInTheDocument();
  const first = screen.getByText('Player: Hi');
  act(() => receive({ playerId: 'p2', text: 'Hi' }));
  expect(screen.getByText('Player: Hi')).not.toBe(first);
});

it('does not scroll on expiry and ignores blank sends', () => {
  vi.useFakeTimers();
  let receive: (message: { playerId: string; text: string }) => void = () => {};
  const socket = {
    on: vi.fn((_event, handler) => {
      receive = handler;
    }),
    off: vi.fn(),
    emit: vi.fn(),
  } as unknown as Socket;
  render(
    <ChatProvider socket={socket} room={null} enabled>
      <ChatButton />
    </ChatProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  const list = screen.getByRole('list', { name: 'Recent messages' });
  act(() => receive({ playerId: 'p2', text: 'Hi' }));
  list.scrollTop = 42;
  act(() => vi.advanceTimersByTime(5000));
  expect(list.scrollTop).toBe(42);
  fireEvent.change(screen.getByRole('textbox', { name: 'Chat message' }), {
    target: { value: '   ' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(socket.emit).not.toHaveBeenCalled();
  vi.useRealTimers();
});

it('clears sent text when the panel closes before the reply', async () => {
  let reply: (response: { ok: true }) => void = () => {};
  const socket = {
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn((_event, _payload, cb) => {
      reply = cb;
    }),
  } as unknown as Socket;
  render(
    <ChatProvider socket={socket} room={null} enabled>
      <ChatButton />
    </ChatProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Chat message' }), {
    target: { value: 'Hello' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(socket.emit).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Close chat' }));
  await act(async () => reply({ ok: true }));
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  expect(screen.getByRole('textbox', { name: 'Chat message' })).toHaveValue('');
});

it('ignores stale replies after reopening or leaving', async () => {
  const callbacks: Array<(response: { ok: true }) => void> = [];
  const socket = {
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn((_event, _payload, cb) => callbacks.push(cb)),
  } as unknown as Socket;
  const room = {
    code: 'ABCD',
    gameId: 'thirteen',
    host: 'p1',
    started: false,
    version: 0,
    gameNumber: 0,
    players: [],
  };
  const view = (enabled: boolean) => (
    <ChatProvider socket={socket} room={enabled ? room : null} enabled={enabled}>
      <ChatButton />
    </ChatProvider>
  );
  const rendered = render(view(true));
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send 👍' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close chat' }));
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  const input = screen.getByRole('textbox', { name: 'Chat message' });
  input.focus();
  await act(async () => callbacks.shift()?.({ ok: true }));
  expect(input).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'Send 👍' }));
  rendered.rerender(view(false));
  await act(async () => callbacks.shift()?.({ ok: true }));
  rendered.rerender(view(true));
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  expect(screen.getByRole('region', { name: 'Room chat' })).toHaveFocus();
});

it('isolates pending sends and identical drafts across rooms', async () => {
  const callbacks: Array<(response: { ok: true }) => void> = [];
  const socket = {
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn((_event, _payload, cb) => callbacks.push(cb)),
  } as unknown as Socket;
  const room = {
    code: 'ABCD',
    gameId: 'thirteen',
    host: 'p1',
    started: false,
    version: 0,
    gameNumber: 0,
    players: [],
  };
  const view = (code: string) => (
    <ChatProvider socket={socket} room={{ ...room, code }} enabled>
      <ChatButton />
    </ChatProvider>
  );
  const rendered = render(view('ABCD'));
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Chat message' }), {
    target: { value: 'Same' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  rendered.rerender(view('EFGH'));
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  const input = screen.getByRole('textbox', { name: 'Chat message' });
  fireEvent.change(input, { target: { value: 'Same' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(socket.emit).toHaveBeenCalledTimes(2);
  await act(async () => callbacks[0]?.({ ok: true }));
  expect(input).toHaveValue('Same');
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(socket.emit).toHaveBeenCalledTimes(2);
  await act(async () => callbacks[1]?.({ ok: true }));
  expect(input).toHaveValue('');
});

it('limits drafts to 100 Unicode code points', () => {
  const socket = { on: vi.fn(), off: vi.fn() } as unknown as Socket;
  render(
    <ChatProvider socket={socket} room={null} enabled>
      <ChatButton />
    </ChatProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  const input = screen.getByRole('textbox', { name: 'Chat message' });
  fireEvent.change(input, { target: { value: '😀'.repeat(100) } });
  expect(input).toHaveValue('😀'.repeat(100));
  expect(input).not.toHaveAttribute('maxlength', '100');
  fireEvent.change(input, { target: { value: '😀'.repeat(101) } });
  expect(input).toHaveValue('😀'.repeat(100));
});

it('sends a problem note separately from chat', async () => {
  const emit = vi.fn((_event, _payload, ack) => ack({ ok: true }));
  const socket = { connected: true, on: vi.fn(), off: vi.fn(), emit } as unknown as Socket;
  setReportSocket(socket);
  render(
    <ChatProvider socket={socket} room={null} enabled>
      <ChatButton />
    </ChatProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  fireEvent.click(screen.getByRole('button', { name: 'Report a problem' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Problem note' }), {
    target: { value: 'Something went wrong' },
  });
  await act(async () =>
    fireEvent.submit(screen.getByRole('textbox', { name: 'Problem note' }).closest('form')!),
  );
  expect(emit).toHaveBeenCalledWith(
    'client:report',
    expect.objectContaining({ kind: 'note', text: 'Something went wrong' }),
    expect.any(Function),
  );
  expect(screen.getByRole('status')).toHaveTextContent('Sent.');
  setReportSocket(undefined);
});

it('moves chat into and out of a dock while keeping the draft and Escape focus return', () => {
  const socket = { on: vi.fn(), off: vi.fn() } as unknown as Socket;
  function Dock() {
    const register = useContext(ChatDockContext);
    const [visible, setVisible] = useState(true);
    return (
      <>
        <button onClick={() => setVisible(!visible)}>Toggle dock</button>
        {visible ? <div data-testid="chat-dock" ref={register} /> : null}
      </>
    );
  }
  render(
    <ChatProvider socket={socket} room={null} enabled>
      <ChatButton />
      <Dock />
    </ChatProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  expect(screen.getByTestId('chat-dock')).toContainElement(
    screen.getByRole('region', { name: 'Room chat' }),
  );
  fireEvent.change(screen.getByLabelText('Chat message'), { target: { value: 'Draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'Toggle dock' }));
  expect(screen.getByLabelText('Chat message')).toHaveValue('Draft');
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.getByRole('button', { name: 'Open chat' })).toHaveFocus();
});

it('preserves report state and focus when the dock changes without stealing outside focus', () => {
  const socket = { on: vi.fn(), off: vi.fn() } as unknown as Socket;
  let register: (node: HTMLDivElement | null) => void = () => {};
  function Dock() {
    register = useContext(ChatDockContext);
    return <div data-testid="dock" />;
  }
  render(
    <ChatProvider socket={socket} room={null} enabled>
      <ChatButton />
      <Dock />
    </ChatProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  fireEvent.click(screen.getByRole('button', { name: 'Report a problem' }));
  const note = screen.getByRole('textbox', { name: 'Problem note' });
  fireEvent.change(note, { target: { value: 'Draft report' } });
  note.focus();
  act(() => register(screen.getByTestId('dock') as HTMLDivElement));
  expect(screen.getByRole('textbox', { name: 'Problem note' })).toBe(note);
  expect(note).toHaveValue('Draft report');
  expect(note).toHaveFocus();
  const button = screen.getByRole('button', { name: 'Open chat' });
  button.focus();
  act(() => register(null));
  expect(button).toHaveFocus();
  expect(screen.getByRole('textbox', { name: 'Problem note' })).toBe(note);
});
