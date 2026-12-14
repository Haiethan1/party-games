// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSession, saveSession } from '../lib/auth.js';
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
        <Route path="/r/:code" element={<div>Room page</div>} />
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

    const usernameField = screen.getByLabelText('Username');
    const passwordField = screen.getByLabelText('Password');
    expect(usernameField).toHaveAttribute('autocomplete', 'username');
    expect(passwordField).toHaveAttribute('type', 'password');
    expect(passwordField).toHaveAttribute('autocomplete', 'new-password');

    fireEvent.change(usernameField, { target: { value: 'Alice' } });
    fireEvent.change(passwordField, { target: { value: ' secret12 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join group' }));

    await waitFor(() => {
      expect(screen.getByText('Hub home')).toBeInTheDocument();
    });

    expect(fetchMock).toHaveBeenCalledWith('/api/auth/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invite: 'inv-123', name: 'Alice', password: ' secret12 ' }),
    });
    expect(loadSession()).toEqual(session);
    expect(refreshSocketAuthMock).toHaveBeenCalledTimes(1);
  });

  const session = {
    token: 'tok-99',
    member: { id: 'm1', name: 'Alice', groupId: 'g1', groupName: 'Friday Crew' },
  };

  it('goes to the shared room after redeeming a room link', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(session));
    renderJoinPage('/join/inv-123?room=abcd');

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'Alice' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join group' }));

    expect(await screen.findByText('Room page')).toBeInTheDocument();
  });

  it('skips the form for someone already logged in who opens a room link', async () => {
    saveSession(session);
    fetchMock.mockResolvedValueOnce(jsonResponse({ member: session.member }));
    renderJoinPage('/join/inv-123?room=ABCD');

    expect(await screen.findByText('Room page')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('ignores a room value that is not a 4-letter code', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(session));
    renderJoinPage('/join/inv-123?room=../x');

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'Alice' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join group' }));

    expect(await screen.findByText('Hub home')).toBeInTheDocument();
  });

  it('validates 1-24 character name and 8-128 character password before submitting', () => {
    renderJoinPage();

    fireEvent.click(screen.getByRole('button', { name: 'Join group' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/1-24 characters/i);
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'Alice' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'short' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join group' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/8-128 characters/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid-invite', 401, /invalid or has expired/i],
    ['invalid-name', 400, /1-24 characters/i],
    ['name-taken', 409, /That username is taken\. Pick another\./i],
    ['weak-password', 400, /Server msg/i],
    ['rate-limited', 429, /too many attempts/i],
  ])('shows friendly error message for %s', async (code, status, expected) => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { code, message: 'Server msg' } }, status),
    );

    renderJoinPage();
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'Bob' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: '        ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join group' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(expected);
    });
  });

  it('swaps to LoginForm via "I already have an account" and navigates to ?room after login', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(session));
    renderJoinPage('/join/inv-123?room=abcd');

    fireEvent.click(screen.getByRole('button', { name: 'I already have an account' }));

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'Alice' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));

    expect(await screen.findByText('Room page')).toBeInTheDocument();
    expect(loadSession()).toEqual(session);
    expect(refreshSocketAuthMock).toHaveBeenCalledTimes(1);
  });
});
