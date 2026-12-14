// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSession, type AuthSession } from '../lib/auth.js';
import { LoginForm } from './LoginForm.js';

const SAMPLE_SESSION: AuthSession = {
  token: 'tok-login',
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

describe('LoginForm', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    window.localStorage.clear();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('VITE_SERVER_URL', '');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    cleanup();
  });

  it('renders Username and Password fields with expected attributes', () => {
    render(<LoginForm onSuccess={vi.fn()} />);

    const username = screen.getByLabelText('Username');
    const password = screen.getByLabelText('Password');

    expect(username).toHaveAttribute('autocomplete', 'username');
    expect(password).toHaveAttribute('type', 'password');
    expect(password).toHaveAttribute('autocomplete', 'current-password');
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
  });

  it('logs in, saves session, and calls onSuccess without trimming password', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(SAMPLE_SESSION));
    const onSuccess = vi.fn();

    render(<LoginForm onSuccess={onSuccess} />);

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: ' Alice ' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: ' secret12 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledWith(SAMPLE_SESSION);
    });

    expect(fetchMock).toHaveBeenCalledWith('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Alice', password: ' secret12 ' }),
    });
    expect(loadSession()).toEqual(SAMPLE_SESSION);
  });

  it('shows friendly error for invalid-login', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { code: 'invalid-login', message: 'Bad' } }, 401),
    );

    render(<LoginForm onSuccess={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'Alice' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrongpass' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong username or password.');
    expect(loadSession()).toBeNull();
  });
});
