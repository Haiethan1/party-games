import { flushReports, report } from './report.js';
import { io, type Socket } from 'socket.io-client';

export interface AckError {
  ok: false;
  error: {
    code: string;
    message: string;
  };
}

export type AckResult<T extends Record<string, unknown> = Record<string, never>> =
  ({ ok: true } & T) | AckError;

export function getServerUrl(): string | undefined {
  const configured = import.meta.env.VITE_SERVER_URL;
  if (typeof configured === 'string') {
    const trimmed = configured.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return import.meta.env.DEV ? 'http://localhost:3001' : undefined;
}

/** Create a Socket.IO client configured for automatic reconnection. */
export function createGameSocket(url = getServerUrl()): Socket {
  const opts = {
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 500,
    reconnectionDelayMax: 3000,
  };
  return url !== undefined ? io(url, opts) : io(opts);
}

/** Emit a Socket.IO event with an acknowledgment timeout fallback. */
export function emitAck<T extends Record<string, unknown>>(
  socket: Socket,
  event: string,
  payload: unknown,
  timeoutMs = 8000,
): Promise<AckResult<T>> {
  return new Promise<AckResult<T>>((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        if (event !== 'client:report') report('action', `${event} timeout`);
        resolve({
          ok: false,
          error: { code: 'timeout', message: 'Request timed out. Check your connection.' },
        });
      }
    }, timeoutMs);

    socket.emit(event, payload, (response: AckResult<T>) => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        if (!response.ok && event !== 'client:report')
          report('action', `${event} ${response.error.code}`);
        if (response.ok && ['room:create', 'room:join', 'room:reconnect'].includes(event))
          flushReports();
        resolve(response);
      }
    });
  });
}

/** Map server error codes to clear player-friendly messages. */
export function formatServerError(error: { code: string; message: string }): string {
  switch (error.code) {
    case 'rate-limited':
      return 'Too many requests — pause a moment and try again.';
    case 'wrong-password':
      return 'This room is private. Ask the host for the invite link.';
    case 'stale':
      return 'Round updated just before your answer arrived.';
    case 'not-found':
      return 'Room not found. Double-check the 4-letter code.';
    case 'already-started':
      return 'This room has already started.';
    case 'duplicate-name':
      return 'That name is already taken in this room.';
    case 'room-full':
      return 'This room is full.';
    case 'removed':
      return 'You were removed from this room.';
    // A move in a swept room lands here; refreshing leads to the closed-room notice.
    case 'not-in-room':
      return 'You are no longer connected to this room. Refresh the page to rejoin.';
    // These messages are written for players. Anything else may be raw server text.
    case 'invalid':
    case 'over':
    case 'not-started':
    case 'not-host':
    case 'not-enough-players':
    case 'invalid-name':
    case 'invalid-config':
    case 'server-full':
    case 'too-many-rooms':
    case 'timeout':
      return error.message;
    default:
      return 'Something went wrong. Please try again.';
  }
}
