export const SESSION_STORAGE_KEY = 'pg.session';

export interface AuthMember {
  id: string;
  name: string;
  groupId: string;
  groupName: string;
}

export interface AuthSession {
  token: string;
  member: AuthMember;
}

export interface AuthConfig {
  required: boolean;
}

export interface LeaderboardEntry {
  /** Member id; absent for points recorded without an account. */
  id?: string;
  name: string;
  points: number;
}

export class AuthApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'AuthApiError';
    this.code = code;
    this.status = status;
  }
}

function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_SERVER_URL;
  if (typeof configured === 'string') {
    const trimmed = configured.trim().replace(/\/+$/, '');
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return '';
}

function apiUrl(path: string): string {
  return `${getApiBaseUrl()}${path}`;
}

function isValidMember(value: unknown): value is AuthMember {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  const m = value as AuthMember;
  return (
    typeof m.id === 'string' &&
    m.id.length > 0 &&
    typeof m.name === 'string' &&
    m.name.length > 0 &&
    typeof m.groupId === 'string' &&
    m.groupId.length > 0 &&
    typeof m.groupName === 'string'
  );
}

/** Read saved auth session from localStorage if valid. */
export function loadSession(): AuthSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object') {
      return null;
    }
    const session = parsed as AuthSession;
    if (
      typeof session.token === 'string' &&
      session.token.length > 0 &&
      isValidMember(session.member)
    ) {
      return session;
    }
    return null;
  } catch {
    return null;
  }
}

/** Persist auth session to localStorage. */
export function saveSession(session: AuthSession): void {
  try {
    window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

/** Clear stored auth session from localStorage. */
export function clearSession(): void {
  try {
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

async function parseErrorResponse(res: Response): Promise<AuthApiError> {
  let code = res.status === 401 ? 'unauthorized' : 'request-failed';
  let message = res.statusText || `Request failed (${res.status})`;
  try {
    const body: unknown = await res.json();
    if (
      body !== null &&
      typeof body === 'object' &&
      'error' in body &&
      body.error !== null &&
      typeof body.error === 'object'
    ) {
      const err = body.error as { code?: unknown; message?: unknown };
      if (typeof err.code === 'string' && err.code.length > 0) {
        code = err.code;
      }
      if (typeof err.message === 'string' && err.message.length > 0) {
        message = err.message;
      }
    }
  } catch {
    // Ignore JSON parse errors on non-JSON error responses.
  }
  return new AuthApiError(code, message, res.status);
}

/** Fetch whether invite-link authentication is required by the server. */
export async function fetchAuthConfig(): Promise<AuthConfig> {
  const res = await fetch(apiUrl('/api/auth/config'));
  if (res.status === 404) {
    return { required: false };
  }
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const data = (await res.json()) as { required: boolean };
  return { required: Boolean(data.required) };
}

/** Redeem an invite token, username, and password to create a member session. */
export async function redeemInvite(
  invite: string,
  name: string,
  password: string,
): Promise<AuthSession> {
  const res = await fetch(apiUrl('/api/auth/redeem'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ invite, name, password }),
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return (await res.json()) as AuthSession;
}

/** Log in with an existing username and password. */
export async function login(name: string, password: string): Promise<AuthSession> {
  const res = await fetch(apiUrl('/api/auth/login'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, password }),
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return (await res.json()) as AuthSession;
}

/** Change the authenticated member's password. */
export async function changePassword(token: string, current: string, next: string): Promise<void> {
  const res = await fetch(apiUrl('/api/auth/password'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ current, next }),
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
}

/** Verify an existing bearer token and fetch the current member profile, or null if 401. */
export async function fetchMe(token: string): Promise<AuthMember | null> {
  const res = await fetch(apiUrl('/api/auth/me'), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    return null;
  }
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const data = (await res.json()) as { member: AuthMember };
  return data.member;
}

/** Create a new invite token for the authenticated member's group. */
export async function createInvite(token: string): Promise<string> {
  const res = await fetch(apiUrl('/api/auth/invites'), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const data = (await res.json()) as { invite: string };
  return data.invite;
}

/** End the session on the server. A 401 means it is already over. */
export async function logout(token: string): Promise<void> {
  const res = await fetch(apiUrl('/api/auth/logout'), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok && res.status !== 401) {
    throw await parseErrorResponse(res);
  }
}

/** Fetch the group leaderboard entries sorted as returned by the server. */
export async function fetchLeaderboard(token: string): Promise<LeaderboardEntry[]> {
  const res = await fetch(apiUrl('/api/leaderboard'), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return (await res.json()) as LeaderboardEntry[];
}

/** Map auth API error codes to player-friendly messages. */
export function formatAuthError(
  code: string,
  fallback = 'Something went wrong. Please try again.',
): string {
  switch (code) {
    case 'invalid-invite':
      return 'This invite link is invalid or has expired. Ask a friend for a new one.';
    case 'invalid-name':
      return 'Enter a valid name (1-24 characters).';
    case 'name-taken':
      return 'That username is taken. Pick another.';
    case 'invalid-login':
      return 'Wrong username or password.';
    case 'weak-password':
      return fallback;
    case 'rate-limited':
      return 'Too many attempts — pause a moment and try again.';
    case 'unauthorized':
      return 'Your session has expired. Log in again.';
    default:
      return fallback;
  }
}
