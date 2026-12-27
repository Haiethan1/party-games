// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import type { Socket } from 'socket.io-client';
import { emitAck } from './socket.js';
import { flushReports, installErrorReporting, report, setReportSocket } from './report.js';

it('reports only the action code, never the server message, and does not recurse', async () => {
  const emit = vi.fn((event: string, _payload: unknown, ack: (value: unknown) => void) => {
    if (event === 'game:action') ack({ ok: false, error: { code: 'invalid', message: '3C' } });
    else ack({ ok: false, error: { code: 'invalid', message: '3C' } });
  });
  const socket = { connected: true, emit } as unknown as Socket;
  setReportSocket(socket);
  await emitAck(socket, 'game:action', {});
  expect(emit).toHaveBeenCalledTimes(2);
  expect(emit.mock.calls[1]?.[1]).toMatchObject({ kind: 'action', text: 'game:action invalid' });
  expect(JSON.stringify(emit.mock.calls)).not.toContain('3C');
  setReportSocket(undefined);
});

it('queues reports until a successful reconnect and excludes error messages and URLs', async () => {
  const emit = vi.fn((event: string, _payload: unknown, ack: (value: unknown) => void) =>
    ack({ ok: true }),
  );
  const socket = { connected: false, emit } as unknown as Socket;
  setReportSocket(socket);
  report('premove', 'rejected');
  installErrorReporting();
  window.dispatchEvent(
    new ErrorEvent('error', {
      message: '3C secret',
      filename: 'https://example.test/index-abc.js#password',
      lineno: 2,
      colno: 3,
    }),
  );
  expect(emit).not.toHaveBeenCalled();
  (socket as unknown as { connected: boolean }).connected = true;
  await emitAck(socket, 'room:reconnect', {});
  expect(emit).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(emit.mock.calls)).not.toMatch(/3C|password|example\.test/);
  expect(emit.mock.calls[2]?.[1]).toMatchObject({ kind: 'error', text: 'Error index-abc.js:2:3' });
  flushReports();
  setReportSocket(undefined);
});

it('retries reports rejected before joining when a join succeeds', async () => {
  let seated = false;
  const emit = vi.fn((event: string, _payload: unknown, ack: (value: unknown) => void) => {
    if (event === 'room:join') {
      seated = true;
      ack({ ok: true });
    } else ack(seated ? { ok: true } : { ok: false, error: { code: 'not-in-room' } });
  });
  const socket = { connected: true, emit } as unknown as Socket;
  setReportSocket(socket);
  report('premove', 'rejected');
  await emitAck(socket, 'room:join', {});
  expect(emit.mock.calls.filter(([event]) => event === 'client:report')).toHaveLength(2);
  setReportSocket(undefined);
});

it('keeps stack frames with and without the message header, never the message', async () => {
  const emit = vi.fn((_event: string, _payload: unknown, ack: (value: unknown) => void) =>
    ack({ ok: true }),
  );
  setReportSocket({ connected: true, emit } as unknown as Socket);
  installErrorReporting();
  const frame = 'https://example.test/assets/index-abc.js:4:5';
  for (const stack of [`play@${frame}`, `TypeError: card 3C\n    at play (${frame})`]) {
    emit.mockClear();
    const error = Object.assign(new TypeError('card 3C'), { stack });
    window.dispatchEvent(new ErrorEvent('error', { error }));
    expect(emit.mock.calls.at(-1)?.[1]).toMatchObject({ text: 'TypeError index-abc.js:4:5' });
  }
  setReportSocket(undefined);
});

it('does not duplicate the event position when it is already a stack frame', () => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.now() + 180_000);
  const emit = vi.fn((_event: string, _payload: unknown, ack: (value: unknown) => void) =>
    ack({ ok: true }),
  );
  setReportSocket({ connected: true, emit } as unknown as Socket);
  installErrorReporting();
  const error = Object.assign(new Error('private'), {
    stack:
      'Error: private\n at a (https://example.test/a.js:1:2)\n at b (b.js:3:4)\n at c (c.js:5:6)',
  });
  window.dispatchEvent(new ErrorEvent('error', { error, filename: 'a.js', lineno: 1, colno: 2 }));
  expect(emit.mock.calls.at(-1)?.[1]).toMatchObject({ text: 'Error a.js:1:2 b.js:3:4 c.js:5:6' });
  setReportSocket(undefined);
  vi.useRealTimers();
});

it('resends a report that was never answered, then drops it once answered', async () => {
  let answer = false;
  const emit = vi.fn((_event: string, _payload: unknown, ack: (value: unknown) => void) => {
    if (answer) ack({ ok: true });
  });
  const socket = { connected: true, id: 'first', emit };
  setReportSocket(socket as unknown as Socket);
  flushReports();
  vi.useFakeTimers();
  vi.setSystemTime(Date.now() + 120_000);
  report('premove', 'dead-link');
  answer = true;
  socket.id = 'second';
  emit.mockClear();
  flushReports();
  expect(emit).toHaveBeenCalledWith(
    'client:report',
    expect.objectContaining({ text: 'dead-link' }),
    expect.any(Function),
  );
  emit.mockClear();
  flushReports();
  expect(emit).not.toHaveBeenCalled();
  vi.useRealTimers();
  setReportSocket(undefined);
});

it('does not resend a report while waiting for an answer on the same connection', () => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.now() + 120_000);
  let answer: (value: unknown) => void = () => {};
  const emit = vi.fn((_event: string, _payload: unknown, ack: (value: unknown) => void) => {
    answer = ack;
  });
  setReportSocket({ connected: true, id: 'first', emit } as unknown as Socket);
  report('premove', 'slow-answer');
  flushReports();
  flushReports();
  expect(emit).toHaveBeenCalledTimes(1);
  answer({ ok: true });
  flushReports();
  expect(emit).toHaveBeenCalledTimes(1);
  setReportSocket(undefined);
  vi.useRealTimers();
});

it('resends an unanswered report when the same socket reconnects', () => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.now() + 120_000);
  let answer: (value: unknown) => void = () => {};
  const emit = vi.fn((_event: string, _payload: unknown, ack: (value: unknown) => void) => {
    answer = ack;
  });
  const socket = { connected: true, id: 'first', emit };
  setReportSocket(socket as unknown as Socket);
  report('premove', 'reconnected');
  socket.id = 'second';
  flushReports();
  expect(emit).toHaveBeenCalledTimes(2);
  answer({ ok: true });
  flushReports();
  expect(emit).toHaveBeenCalledTimes(2);
  setReportSocket(undefined);
  vi.useRealTimers();
});

it('caps each kind per minute without silencing the others', () => {
  const emit = vi.fn((_event: string, _payload: unknown, ack: (value: unknown) => void) =>
    ack({ ok: true }),
  );
  setReportSocket({ connected: true, emit } as unknown as Socket);
  vi.useFakeTimers();
  vi.setSystemTime(Date.now() + 300_000);
  for (let i = 0; i < 40; i++) report('action', 'game:action stale');
  expect(emit).toHaveBeenCalledTimes(10);
  report('error', 'TypeError');
  expect(emit).toHaveBeenCalledTimes(11);
  vi.advanceTimersByTime(60_000);
  report('action', 'game:action stale');
  expect(emit).toHaveBeenCalledTimes(12);
  vi.useRealTimers();
  setReportSocket(undefined);
});
