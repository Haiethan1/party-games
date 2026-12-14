// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSession, saveSession, type AuthSession } from '../lib/auth.js';
import { saveSeat } from '../lib/storage.js';
import { HubPage } from './HubPage.js';

let mockAuthRejected = false;
const refreshSocketAuthMock = vi.fn();
const mockSocket = {
  emit: vi.fn(),
};

vi.mock('../lib/RoomSocketContext.js', () => ({
  useRoomSocket: () => ({
    socket: mockSocket,
    connected: true,
    everConnected: true,
    authRejected: mockAuthRejected,
    refreshSocketAuth: refreshSocketAuthMock,
  }),
}));

const SAMPLE_SESSION: AuthSession = {
  token: 'tok-123',
  member: {
    id: 'm1',
    name: 'Alice',
    groupId: 'g1',
    groupName: 'Friday Crew',
  },
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderHubPage() {
  return render(
    <MemoryRouter>
      <HubPage />
    </MemoryRouter>,
  );
}

describe('HubPage auth modes', () => {
  const fetchMock = vi.fn<typeof fetch>();
  const writeTextMock = vi.fn<(text: string) => Promise<void>>();

  beforeEach(() => {
    window.localStorage.clear();
    mockAuthRejected = false;
    refreshSocketAuthMock.mockReset();
    mockSocket.emit.mockReset();
    fetchMock.mockReset();
    writeTextMock.mockReset();
    writeTextMock.mockResolvedValue(undefined);
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('VITE_SERVER_URL', '');
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    cleanup();
  });

  it('renders unchanged open-mode controls when auth is not required', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ required: false }));

    renderHubPage();

    await waitFor(() => {
      expect(screen.getByLabelText('Your name')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Create room' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join room' })).toBeInTheDocument();
    expect(screen.queryByText(/invite link from a friend/i)).not.toBeInTheDocument();
  });

  it('fails closed instead of showing the open-mode form when the config fetch fails', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('network down'));

    renderHubPage();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    });
    expect(screen.queryByLabelText('Your name')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create room' })).not.toBeInTheDocument();
  });

  it('shows invite-needed card with LoginForm and invite message when auth is required and there is no session', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ required: true }));

    renderHubPage();

    await waitFor(() => {
      expect(screen.getByText('You need an invite link from a friend')).toBeInTheDocument();
    });
    expect(screen.getByLabelText('Username')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Your name')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create room' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Join room' })).not.toBeInTheDocument();
  });

  it('logs in from invite-needed card, refreshes socket auth, and loads hub + leaderboard without reload', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ required: true }))
      .mockResolvedValueOnce(jsonResponse(SAMPLE_SESSION))
      .mockResolvedValueOnce(jsonResponse([{ id: 'm1', name: 'Alice', points: 10 }]));

    renderHubPage();

    await screen.findByLabelText('Username');
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'Alice' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => {
      expect(
        screen.getByText(
          (_, el) => el?.tagName === 'P' && el.textContent === 'Playing as Alice · Friday Crew',
        ),
      ).toBeInTheDocument();
    });
    expect(refreshSocketAuthMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('group-leaderboard')).toHaveTextContent('10 points');
  });

  it('clears stale session when /api/auth/me returns 401', async () => {
    saveSession(SAMPLE_SESSION);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ required: true }))
      .mockResolvedValueOnce(jsonResponse({ error: { code: 'unauthorized' } }, 401));

    renderHubPage();

    await waitFor(() => {
      expect(screen.getByText('You need an invite link from a friend')).toBeInTheDocument();
    });
    expect(loadSession()).toBeNull();
  });

  it('hides name input, shows Playing as, Invite a friend with fallback field, and Leaderboard when logged in', async () => {
    saveSession(SAMPLE_SESSION);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ required: true }))
      .mockResolvedValueOnce(jsonResponse({ member: SAMPLE_SESSION.member }))
      .mockResolvedValueOnce(
        jsonResponse([
          { name: 'Bob', points: 25 },
          { name: 'Alice', points: -25 },
        ]),
      )
      .mockResolvedValueOnce(jsonResponse({ invite: 'inv-new' }));

    renderHubPage();

    await waitFor(() => {
      expect(
        screen.getByText(
          (_, el) => el?.tagName === 'P' && el.textContent === 'Playing as Alice · Friday Crew',
        ),
      ).toBeInTheDocument();
    });
    expect(screen.queryByLabelText('Your name')).not.toBeInTheDocument();

    // Leaderboard preserves server order and uses "points"
    const leaderboardList = screen.getByTestId('group-leaderboard');
    const items = leaderboardList.querySelectorAll('li');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Bob');
    expect(items[0]).toHaveTextContent('25 points');
    expect(items[1]).toHaveTextContent('Alice');
    expect(items[1]).toHaveTextContent('-25 points');

    // Invite a friend calls /api/auth/invites, copies link, and renders visible fallback field
    fireEvent.click(screen.getByRole('button', { name: 'Invite a friend' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Invite link')).toHaveValue(
        `${window.location.origin}/join/inv-new`,
      );
    });
    expect(writeTextMock).toHaveBeenCalledWith(`${window.location.origin}/join/inv-new`);
  });

  it('still shows visible fallback invite link field when clipboard write fails', async () => {
    saveSession(SAMPLE_SESSION);
    writeTextMock.mockRejectedValueOnce(new Error('Clipboard blocked'));
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ required: true }))
      .mockResolvedValueOnce(jsonResponse({ member: SAMPLE_SESSION.member }))
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({ invite: 'inv-fallback' }));

    renderHubPage();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Invite a friend' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Invite a friend' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Invite link')).toHaveValue(
        `${window.location.origin}/join/inv-fallback`,
      );
    });
  });

  it('logs out on the server without confirm, then shows the invite-needed card', async () => {
    saveSession(SAMPLE_SESSION);
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ required: true }))
      .mockResolvedValueOnce(jsonResponse({ member: SAMPLE_SESSION.member }))
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));
    renderHubPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Log out' }));

    await screen.findByText('You need an invite link from a friend');
    expect(confirm).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/auth/logout',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(loadSession()).toBeNull();
  });

  it('keeps the session when the logout request fails', async () => {
    saveSession(SAMPLE_SESSION);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ required: true }))
      .mockResolvedValueOnce(jsonResponse({ member: SAMPLE_SESSION.member }))
      .mockResolvedValueOnce(jsonResponse([]))
      .mockRejectedValueOnce(new TypeError('network down'));
    renderHubPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Log out' }));

    await screen.findByText(/could not log out/i);
    expect(loadSession()).not.toBeNull();
  });

  it('shows the log-in card when the session is over at password change', async () => {
    saveSession(SAMPLE_SESSION);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ required: true }))
      .mockResolvedValueOnce(jsonResponse({ member: SAMPLE_SESSION.member }))
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({ error: { code: 'unauthorized' } }, 401));
    renderHubPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Change password' }));
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'oldpass12' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'newpass34' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save password' }));

    expect(await screen.findByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(loadSession()).toBeNull();
  });

  it('leaves no invite link behind when the server ends the session', async () => {
    saveSession(SAMPLE_SESSION);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ required: true }))
      .mockResolvedValueOnce(jsonResponse({ member: SAMPLE_SESSION.member }))
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({ invite: 'inv-old' }))
      .mockResolvedValueOnce(jsonResponse(SAMPLE_SESSION))
      .mockResolvedValueOnce(jsonResponse([]));
    const view = renderHubPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Invite a friend' }));
    await screen.findByLabelText('Invite link');

    const page = (
      <MemoryRouter>
        <HubPage />
      </MemoryRouter>
    );
    mockAuthRejected = true;
    view.rerender(page);
    await screen.findByRole('button', { name: 'Log in' });
    mockAuthRejected = false;
    view.rerender(page);
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'Alice' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));

    await screen.findByRole('button', { name: 'Invite a friend' });
    expect(screen.queryByLabelText('Invite link')).not.toBeInTheDocument();
  });

  it('allows changing password when logged in', async () => {
    saveSession(SAMPLE_SESSION);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ required: true }))
      .mockResolvedValueOnce(jsonResponse({ member: SAMPLE_SESSION.member }))
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));

    renderHubPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Change password' }));

    const currentField = screen.getByLabelText('Current password');
    const newField = screen.getByLabelText('New password');
    expect(currentField).toHaveAttribute('type', 'password');
    expect(currentField).toHaveAttribute('autocomplete', 'current-password');
    expect(newField).toHaveAttribute('type', 'password');
    expect(newField).toHaveAttribute('autocomplete', 'new-password');

    fireEvent.change(currentField, { target: { value: 'oldpass12' } });
    fireEvent.change(newField, { target: { value: 'newpass34' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save password' }));

    expect(await screen.findByText('Password changed.')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenLastCalledWith('/api/auth/password', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-123',
      },
      body: JSON.stringify({ current: 'oldpass12', next: 'newpass34' }),
    });
  });

  it('highlights only your own leaderboard row when two members share a name', async () => {
    saveSession(SAMPLE_SESSION);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ required: true }))
      .mockResolvedValueOnce(jsonResponse({ member: SAMPLE_SESSION.member }))
      .mockResolvedValueOnce(
        jsonResponse([
          { id: 'm-old', name: 'Alice', points: 5 },
          { id: SAMPLE_SESSION.member.id, name: 'Alice', points: -5 },
        ]),
      );
    renderHubPage();

    const rows = (await screen.findByTestId('group-leaderboard')).querySelectorAll('li');
    expect(rows[0]?.className).not.toContain('border-[#7c5cff]');
    expect(rows[1]?.className).toContain('border-[#7c5cff]');
  });

  it('links back to the room you have a seat in', async () => {
    saveSeat({ seatToken: 't', code: 'ABCD', name: 'Alice' });
    fetchMock.mockResolvedValueOnce(jsonResponse({ required: false }));
    renderHubPage();

    const link = await screen.findByRole('link', { name: 'Back to room ABCD' });
    expect(link.getAttribute('href')).toBe('/r/ABCD');
  });

  it('transitions to invite-needed screen when socket reports authRejected', async () => {
    saveSession(SAMPLE_SESSION);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ required: true }))
      .mockResolvedValueOnce(jsonResponse({ member: SAMPLE_SESSION.member }))
      .mockResolvedValueOnce(jsonResponse([]));

    const { rerender } = render(
      <MemoryRouter>
        <HubPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Invite a friend' })).toBeInTheDocument();
    });

    mockAuthRejected = true;
    rerender(
      <MemoryRouter>
        <HubPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('You need an invite link from a friend')).toBeInTheDocument();
    });
    expect(loadSession()).toBeNull();
  });
});
