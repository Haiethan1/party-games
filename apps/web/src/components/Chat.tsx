import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { MessageCircleIcon } from '@party-games/ui-kit';
import { ReportProblem } from './ReportProblem.js';
import type { Socket } from 'socket.io-client';
import type { LobbyInfo } from '@party-games/platform';
import { emitAck, formatServerError } from '../lib/socket.js';

type Message = { playerId: string; text: string; id: number; expired: boolean };
const ChatContext = createContext<{
  messages: Message[];
  openChat: () => void;
  unread: number;
  preview: { name: string; text: string } | null;
  buttonRef: RefObject<HTMLButtonElement | null>;
} | null>(null);
export const ChatDockContext = createContext<(node: HTMLDivElement | null) => void>(() => {});
export const ChatAvailableContext = createContext(false);
const muteKey = 'party-games-chat-muted';

export function ChatProvider({
  socket,
  room,
  playerId,
  enabled,
  children,
}: {
  socket: Socket;
  room: LobbyInfo | null;
  playerId?: string | null;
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
  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  const [host] = useState(() => document.createElement('div'));
  const inlineRef = useRef<HTMLDivElement>(null);
  const moveHost = useCallback(
    (target: HTMLDivElement | null) => {
      if (!target || host.parentElement === target) return;
      const focused = document.activeElement;
      const restore = focused instanceof HTMLElement && host.contains(focused) ? focused : null;
      const scroller = host.querySelector<HTMLOListElement>('ol');
      const scrollTop = scroller?.scrollTop;
      target.appendChild(host);
      restore?.focus({ preventScroll: true });
      if (scroller && scrollTop !== undefined) scroller.scrollTop = scrollTop;
    },
    [host],
  );
  const registerDock = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node) moveHost(inlineRef.current);
      setDock(node);
    },
    [moveHost],
  );
  useLayoutEffect(() => {
    moveHost(open && dock ? dock : inlineRef.current);
  }, [dock, open, moveHost]);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [unread, setUnread] = useState(0);
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState<{
    playerId: string;
    text: string;
    id: number;
  } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const session = useRef(0);
  const sending = useRef<number | null>(null);
  const roomSession = useRef(0);
  const identity = useRef({ socket, code: room?.code, enabled });
  if (
    identity.current.socket !== socket ||
    identity.current.code !== room?.code ||
    identity.current.enabled !== enabled
  ) {
    identity.current = { socket, code: room?.code, enabled };
    session.current++;
    roomSession.current++;
  }
  const current = useRef({ open, muted, playerId });
  current.current = { open, muted, playerId };
  useEffect(() => {
    setMessages([]);
    setOpen(false);
    setUnread(0);
    setPreviewId(null);
    setAnnouncement(null);
    setText('');
    setError('');
    if (!enabled) return;
    let nextId = 0;
    const timers = new Set<number>();
    const receive = (message: { playerId: string; text: string }) => {
      const id = ++nextId;
      if (!current.current.muted && message.playerId !== current.current.playerId) {
        setAnnouncement({ ...message, id });
        if (!current.current.open) {
          setUnread((count) => count + 1);
          setPreviewId(id);
        }
      }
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
      session.current++;
      socket.off('chat:message', receive);
      timers.forEach(window.clearTimeout);
    };
  }, [socket, room?.code, enabled]);
  useEffect(() => {
    if (open) panelRef.current?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [open, messages.at(-1)?.id]);
  const closeChat = () => {
    session.current++;
    setOpen(false);
    buttonRef.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => {
      // Escape belongs to an open modal dialog, not to the chat behind it.
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
        event.stopPropagation();
        closeChat();
      }
    };
    window.addEventListener('keydown', close, true);
    return () => window.removeEventListener('keydown', close, true);
  }, [open]);
  const send = async (value: string, preset = false) => {
    const sendRoom = roomSession.current;
    if (!value.trim() || (!preset && sending.current === sendRoom)) return;
    setError('');
    const sendSession = session.current;
    if (!preset) sending.current = sendRoom;
    const ack = await emitAck(socket, 'chat:send', { text: value }).finally(() => {
      if (!preset && sending.current === sendRoom) sending.current = null;
    });
    // Sent text is cleared even if the panel was closed meanwhile, so it is not sent twice.
    if (roomSession.current !== sendRoom) return;
    if (ack.ok && !preset) setText((currentText) => (currentText === value ? '' : currentText));
    if (session.current !== sendSession) return;
    if (!ack.ok) setError(formatServerError(ack.error));
  };
  const names = [...(room?.players ?? []), ...(room?.waiting ?? [])];
  const previewMessage =
    !open && !muted && messages.find((message) => message.id === previewId && !message.expired);
  const panel = open ? (
    <section
      aria-label="Room chat"
      ref={panelRef}
      tabIndex={-1}
      className={
        dock
          ? 'flex max-h-[40vh] w-full overflow-y-auto flex-col gap-2 rounded-xl border border-(--pg-overlay)/20 bg-(--pg-surface-1) p-3 text-(--pg-text)'
          : 'fixed top-14 right-2 z-50 flex w-[min(22rem,calc(100vw-1rem))] max-h-[60vh] overflow-y-auto flex-col gap-2 rounded-xl border border-(--pg-overlay)/20 bg-(--pg-surface-1) p-3 text-(--pg-text) shadow-xl'
      }
    >
      <div className="flex items-center justify-between gap-2">
        <strong>Room chat</strong>
        <label className="flex min-h-[44px] items-center gap-1 focus-within:outline-2 focus-within:outline-(--pg-focus-ring)">
          <input
            type="checkbox"
            className="focus-visible:outline-2 focus-visible:outline-(--pg-focus-ring)"
            checked={muted}
            onChange={(e) => {
              setMuted(e.target.checked);
              if (e.target.checked) {
                setUnread(0);
                setPreviewId(null);
                setAnnouncement(null);
              }
              try {
                localStorage.setItem(muteKey, String(e.target.checked));
              } catch {
                /* Storage may be unavailable. */
              }
            }}
          />{' '}
          Mute chat
        </label>
        <button
          type="button"
          aria-label="Close chat"
          onClick={closeChat}
          className="min-h-[44px] min-w-[44px] focus-visible:outline-2 focus-visible:outline-(--pg-focus-ring)"
        >
          Close
        </button>
      </div>
      <ol
        ref={listRef}
        aria-label="Recent messages"
        className="min-h-0 max-h-32 overflow-y-auto break-words"
      >
        {!muted &&
          messages.map((message) => (
            <li key={message.id}>
              <strong>{names.find((p) => p.id === message.playerId)?.name ?? 'Player'}: </strong>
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
            className="min-h-[44px] min-w-[44px] rounded bg-(--pg-overlay)/10 px-2 py-1 focus-visible:outline-2 focus-visible:outline-(--pg-focus-ring)"
          >
            {preset}
          </button>
        ))}
        <ReportProblem />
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
          value={text}
          onChange={(e) => setText([...e.target.value].slice(0, 100).join(''))}
          className="min-h-[44px] min-w-0 flex-1 rounded bg-(--pg-overlay)/10 px-2 text-base focus-visible:outline-2 focus-visible:outline-(--pg-focus-ring)"
        />
        <button
          type="submit"
          className="min-h-[44px] min-w-[44px] px-3 focus-visible:outline-2 focus-visible:outline-(--pg-focus-ring)"
        >
          Send
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
    </section>
  ) : null;
  return (
    <ChatDockContext.Provider value={registerDock}>
      <ChatAvailableContext.Provider value={enabled}>
        <ChatContext.Provider
          value={
            enabled
              ? {
                  messages: muted ? [] : messages,
                  unread,
                  preview: previewMessage
                    ? {
                        name: names.find((p) => p.id === previewMessage.playerId)?.name ?? 'Player',
                        text: previewMessage.text,
                      }
                    : null,
                  buttonRef,
                  openChat: () => {
                    session.current++;
                    setError('');
                    setUnread(0);
                    setPreviewId(null);
                    setOpen(true);
                  },
                }
              : null
          }
        >
          {children}
          <div className="sr-only" aria-live="polite" aria-atomic="true">
            {!muted && announcement && (
              <span
                key={announcement.id}
              >{`${names.find((p) => p.id === announcement.playerId)?.name ?? 'Player'}: ${announcement.text}`}</span>
            )}
          </div>
          <div ref={inlineRef} />
          {enabled && createPortal(panel, host)}
        </ChatContext.Provider>
      </ChatAvailableContext.Provider>
    </ChatDockContext.Provider>
  );
}

export function ChatButton() {
  const chat = useContext(ChatContext);
  if (!chat) return null;
  return (
    <button
      type="button"
      aria-label={
        chat.unread
          ? `Open chat, ${chat.unread > 9 ? '9+' : chat.unread} unread ${chat.unread === 1 ? 'message' : 'messages'}`
          : 'Open chat'
      }
      ref={chat.buttonRef}
      onClick={chat.openChat}
      className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-(--pg-text) hover:bg-(--pg-overlay)/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring)"
    >
      <MessageCircleIcon size={18} />
      {chat.preview && (
        <span
          data-testid="chat-preview"
          aria-hidden="true"
          ref={(element) => {
            if (!element) return;
            const rect = element.getBoundingClientRect();
            // Keep the unread badge when the preview would cover controls or the table.
            const overlaps = Array.from(
              document.querySelectorAll(
                'a, button, select, summary, input, [data-testid="card-table"], [data-testid="thirteen-turn-timer"], [data-testid="thirteen-turn-indicator"], [data-testid="game24-turn-timer"], [data-testid="round-indicator"]',
              ),
            ).some((target) => {
              if (chat.buttonRef.current?.contains(target) || target.checkVisibility?.() === false)
                return false;
              const other = target.getBoundingClientRect();
              return (
                rect.width > 0 &&
                rect.height > 0 &&
                other.width > 0 &&
                other.height > 0 &&
                rect.left < other.right &&
                rect.right > other.left &&
                rect.top < other.bottom &&
                rect.bottom > other.top
              );
            });
            element.style.visibility = overlaps ? 'hidden' : 'visible';
          }}
          className="absolute top-full right-0 mt-1 z-40 w-max max-w-26 sm:max-w-48 truncate rounded border border-(--pg-accent-text) bg-(--pg-surface-1) px-2 py-1 text-xs text-(--pg-text) shadow"
        >
          <span>{chat.preview.name}: </span>
          <span>{chat.preview.text}</span>
        </span>
      )}
      {chat.unread > 0 && (
        <span
          data-testid="chat-unread"
          aria-hidden="true"
          className="absolute right-0 top-0 flex min-h-5 min-w-5 items-center justify-center rounded-full bg-(--pg-accent) px-1 text-xs font-bold text-(--pg-on-accent)"
        >
          {chat.unread > 9 ? '9+' : chat.unread}
        </span>
      )}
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
      className="pointer-events-none absolute bottom-0 left-1/2 z-30 line-clamp-3 w-max max-w-28 -translate-x-1/2 whitespace-normal break-words rounded bg-(--pg-accent) px-1 text-center text-xs text-(--pg-on-accent)"
    >
      {message.text}
    </span>
  ) : null;
}
