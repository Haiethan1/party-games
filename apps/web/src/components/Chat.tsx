import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Socket } from 'socket.io-client';
import type { LobbyInfo } from '@party-games/platform';
import { emitAck, formatServerError } from '../lib/socket.js';

type Message = { playerId: string; text: string; id: number; expired: boolean };
const ChatContext = createContext<{ messages: Message[]; openChat: () => void } | null>(null);
export const ChatAvailableContext = createContext(false);
const muteKey = 'party-games-chat-muted';

export function ChatProvider({
  socket,
  room,
  enabled,
  children,
}: {
  socket: Socket;
  room: LobbyInfo | null;
  enabled: boolean;
  children: ReactNode;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [muted, setMuted] = useState(() => {
    try {
      return localStorage.getItem(muteKey) === 'true';
    } catch {
      return false;
    }
  });
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    setMessages([]);
    setOpen(false);
    if (!enabled) return;
    let nextId = 0;
    const timers = new Set<number>();
    const receive = (message: { playerId: string; text: string }) => {
      const id = ++nextId;
      setMessages((previous) => [...previous.slice(-19), { ...message, id, expired: false }]);
      const timer = window.setTimeout(() => {
        timers.delete(timer);
        setMessages((previous) =>
          previous.map((item) => (item.id === id ? { ...item, expired: true } : item)),
        );
      }, 5000);
      timers.add(timer);
    };
    socket.on('chat:message', receive);
    return () => {
      socket.off('chat:message', receive);
      timers.forEach(window.clearTimeout);
    };
  }, [socket, room?.code, enabled]);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', close, true);
    return () => window.removeEventListener('keydown', close, true);
  }, [open]);
  const send = async (value: string, preset = false) => {
    const ack = await emitAck(socket, 'chat:send', { text: value });
    if (!ack.ok) setError(formatServerError(ack.error));
    else {
      setText('');
      setError('');
      if (preset) setOpen(false);
    }
  };
  const names = [...(room?.players ?? []), ...(room?.waiting ?? [])];
  return (
    <ChatAvailableContext.Provider value={enabled}>
      <ChatContext.Provider
        value={
          enabled
            ? {
                messages: muted ? [] : messages,
                openChat: () => {
                  setError('');
                  setOpen(true);
                },
              }
            : null
        }
      >
        {children}
        {enabled && (
          <>
            {open && (
              <section
                aria-label="Room chat"
                className="fixed top-14 right-2 z-50 flex w-[min(22rem,calc(100vw-1rem))] max-h-[45vh] overflow-y-auto flex-col gap-2 rounded-xl border border-white/20 bg-[#141726] p-3 text-white shadow-xl"
              >
                <div className="flex justify-between">
                  <strong>Room chat</strong>
                  <button type="button" aria-label="Close chat" onClick={() => setOpen(false)}>
                    Close
                  </button>
                </div>
                <label>
                  <input
                    type="checkbox"
                    checked={muted}
                    onChange={(e) => {
                      setMuted(e.target.checked);
                      try {
                        localStorage.setItem(muteKey, String(e.target.checked));
                      } catch {
                        /* Storage may be unavailable. */
                      }
                    }}
                  />{' '}
                  Mute chat
                </label>
                <ol
                  aria-label="Recent messages"
                  className="min-h-12 max-h-40 overflow-y-auto break-all"
                >
                  {!muted &&
                    messages.map((message) => (
                      <li key={message.id}>
                        <strong>
                          {names.find((p) => p.id === message.playerId)?.name ?? 'Player'}:{' '}
                        </strong>
                        {message.text}
                      </li>
                    ))}
                </ol>
                <div className="flex flex-wrap gap-2">
                  {['👍', '🎉', '😂', 'Nice!', 'Good game!'].map((preset) => (
                    <button
                      type="button"
                      key={preset}
                      aria-label={`Send ${preset}`}
                      onClick={() => void send(preset, true)}
                      className="rounded bg-white/10 px-2 py-1"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send(text);
                  }}
                  className="flex gap-2"
                >
                  <input
                    aria-label="Chat message"
                    maxLength={100}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    className="min-w-0 flex-1 rounded bg-white/10 px-2 text-base"
                  />
                  <button type="submit">Send</button>
                </form>
                {error && <p role="alert">{error}</p>}
              </section>
            )}
          </>
        )}
      </ChatContext.Provider>
    </ChatAvailableContext.Provider>
  );
}

export function ChatButton() {
  const chat = useContext(ChatContext);
  if (!chat) return null;
  return (
    <button
      type="button"
      aria-label="Open chat"
      onClick={chat.openChat}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg focus-visible:outline-2 focus-visible:outline-[#ffcf4a]"
    >
      <span aria-hidden="true">💬</span>
    </button>
  );
}

export function ChatBubble({ playerId }: { playerId: string }) {
  const messages = useContext(ChatContext)?.messages ?? [];
  const message = [...messages]
    .reverse()
    .find((item) => item.playerId === playerId && !item.expired);
  return message ? (
    <span
      data-testid="chat-bubble"
      className="pointer-events-none absolute bottom-0 left-1/2 z-30 line-clamp-3 w-max max-w-28 -translate-x-1/2 whitespace-normal break-words rounded bg-[#352c70] px-1 text-center text-xs text-white"
    >
      {message.text}
    </span>
  ) : null;
}
