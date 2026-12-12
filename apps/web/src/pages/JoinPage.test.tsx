// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSession } from '../lib/auth.js';
import { JoinPage } from './JoinPage.js';

const refreshSocketAuthMock = vi.fn();

vi.mock('../lib/RoomSocketContext.js', () => ({
  useRoomSocket: () => ({
    socket: {},
    connected: false,
    everConnected: false,
    authRejected: false,
    refreshSocketAuth: refreshSocketAuthMock,
  }),
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderJoinPage(path = '/join/inv-123') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/join/:invite" element={<JoinPage />} />
        <Route path="/" element={<div>Hub home</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('JoinPage', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    window.localStorage.clear();
    refreshSocketAuthMock.mockReset();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('VITE_SERVER_URL', '');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    cleanup();
  });

  it('redeems invite, saves session, refreshes socket auth, and navigates home', async () => {
    const session = {
      token: 'tok-99',
      member: { id: 'm1', name: 'Alice', groupId: 'g1', groupName: 'Friday Crew' },
    };
    fetchMock.mockResolvedValueOnce(jsonResponse(session));

    renderJoinPage('/join/inv-123');

    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Alice' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join group' }));

    await waitFor(() => {
      expect(screen.getByText('Hub home')).toBeInTheDocument();
    });

    expect(fetchMock).toHaveBeenCalledWith('/api/auth/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invite: 'inv-123', name: 'Alice' }),
    });
    expect(loadSession()).toEqual(session);
    expect(refreshSocketAuthMock).toHaveBeenCalledTimes(1);
  });

  it('validates 1-24 character name before submitting', () => {
    renderJoinPage();

    fireEvent.click(screen.getByRole('button', { name: 'Join group' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/1-24 characters/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid-invite', 401, /invalid or has expired/i],
    ['name-taken', 409, /already taken/i],
    ['invalid-name', 400, /1-24 characters/i],
    ['rate-limited', 429, /too many attempts/i],
  ])('shows friendly error message for %s', async (code, status, expected) => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { code, message: 'Server msg' } }, status),
    );

    renderJoinPage();
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Bob' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join group' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(expected);
    });
  });
});
