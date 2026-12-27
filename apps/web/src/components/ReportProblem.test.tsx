// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Socket } from 'socket.io-client';
import { afterEach, expect, it, vi } from 'vitest';
import { setReportSocket } from '../lib/report.js';
import { ReportProblem } from './ReportProblem.js';

afterEach(() => {
  cleanup();
  setReportSocket(undefined);
});

it('preserves edits made while sending', async () => {
  let respond: (value: { ok: true }) => void = () => {};
  const emit = vi.fn((_event, _payload, ack) => {
    respond = ack;
  });
  setReportSocket({ connected: true, emit } as unknown as Socket);
  render(<ReportProblem />);
  fireEvent.click(screen.getByRole('button', { name: 'Report a problem' }));
  const note = screen.getByRole('textbox', { name: 'Problem note' });
  fireEvent.change(note, { target: { value: 'First' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
  fireEvent.change(note, { target: { value: 'Next' } });
  await act(async () => respond({ ok: true }));
  expect(note).toHaveValue('Next');
  expect(screen.getByRole('status')).toHaveTextContent('Sent.');
});

it('clears the previous status when another note is submitted', async () => {
  let respond: (value: { ok: true }) => void = () => {};
  const emit = vi.fn((_event, _payload, ack) => {
    respond = ack;
  });
  setReportSocket({ connected: true, emit } as unknown as Socket);
  render(<ReportProblem />);
  fireEvent.click(screen.getByRole('button', { name: 'Report a problem' }));
  const note = screen.getByRole('textbox', { name: 'Problem note' });
  fireEvent.change(note, { target: { value: 'First' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
  await act(async () => respond({ ok: true }));
  expect(screen.getByRole('status')).toHaveTextContent('Sent.');
  fireEvent.change(note, { target: { value: 'Next' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
  expect(screen.getByRole('status')).toBeEmptyDOMElement();
  await act(async () => respond({ ok: true }));
  expect(note).toHaveValue('');
});
