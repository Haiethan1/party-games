import type { Socket } from 'socket.io-client';
import type { AckResult } from './socket.js';

type AutomaticKind = 'error' | 'action' | 'premove';
type Report = { kind: AutomaticKind; text: string; version: string };
export const appVersion =
  (import.meta.url.split(/[?#]/)[0]?.split('/').pop() ?? 'unknown').replace(/[^\w.+-]/g, '') ||
  'unknown';
let socket: Socket | undefined;
/** Send times per kind, so one noisy kind cannot silence the others for long. */
const recent: Record<AutomaticKind, number[]> = { error: [], action: [], premove: [] };
const queue: Report[] = [];
const sentOn = new WeakMap<Report, string | undefined>();

export function setReportSocket(value: Socket | undefined): void {
  socket = value;
}
export function clearReportSocket(value: Socket): void {
  if (socket === value) socket = undefined;
}
/** A report stays queued until the server answers: a dead link loses emits without a word. */
function send(item: Report): void {
  try {
    if (!socket?.connected) return;
    if (sentOn.has(item) && sentOn.get(item) === socket.id) return;
    sentOn.set(item, socket.id);
    socket.emit('client:report', item, (ack: AckResult) => {
      sentOn.delete(item);
      const at = queue.indexOf(item);
      if (at >= 0 && (ack?.ok || ack?.error?.code !== 'not-in-room')) queue.splice(at, 1);
    });
  } catch {
    sentOn.delete(item);
    /* Still queued for the next flush. */
  }
}
export function report(kind: AutomaticKind, text: string): void {
  try {
    const now = Date.now();
    const times = (recent[kind] = recent[kind].filter((at) => now - at < 60_000));
    if (times.length >= 10) return;
    const safe = text.replace(/[^\w .:,;()/-]/g, ' ').slice(0, 500);
    if (!safe.trim()) return;
    times.push(now);
    const item = { kind, text: safe, version: appVersion };
    if (queue.length >= 10) queue.shift();
    queue.push(item);
    send(item);
  } catch {
    /* Reporting must never interrupt the app. */
  }
}
export function flushReports(): void {
  for (const item of [...queue]) send(item);
}
export function sendNote(text: string): Promise<AckResult> {
  return new Promise((resolve) => {
    if (!socket?.connected)
      return resolve({ ok: false, error: { code: 'not-in-room', message: 'Not connected.' } });
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve({
          ok: false,
          error: { code: 'timeout', message: 'Request timed out. Check your connection.' },
        });
      }
    }, 8000);
    try {
      socket.emit(
        'client:report',
        { kind: 'note', text, version: appVersion },
        (ack: AckResult) => {
          if (!settled) {
            settled = true;
            window.clearTimeout(timer);
            resolve(ack);
          }
        },
      );
    } catch {
      window.clearTimeout(timer);
      settled = true;
      resolve({ ok: false, error: { code: 'internal', message: 'Unable to send report.' } });
    }
  });
}
function errorContext(value: unknown, filename?: string, line?: number, column?: number): string {
  const error = value instanceof Error ? value : undefined;
  const name = error && /^[A-Za-z_]\w*$/.test(error.name) ? error.name : 'Error';
  // Chrome repeats the message at the top of the stack; Safari and Firefox do not.
  const framesText = (error?.stack ?? '').replace(error?.message ?? '', '');
  const frames = [...framesText.matchAll(/(?:^|[/\\\s(])([\w.-]+\.js:\d+:\d+)/gm)].map(
    (match) => match[1],
  );
  const base = filename?.split(/[?#]/)[0]?.split('/').pop();
  if (base && /^[\w.-]+\.js$/.test(base) && line && column) {
    const position = `${base}:${line}:${column}`;
    if (!frames.includes(position)) frames.unshift(position);
  }
  return [name, ...frames.slice(0, 3)].join(' ');
}
export function installErrorReporting(): void {
  window.addEventListener('error', (event) =>
    report('error', errorContext(event.error, event.filename, event.lineno, event.colno)),
  );
  window.addEventListener('unhandledrejection', (event) =>
    report('error', errorContext(event.reason)),
  );
}
