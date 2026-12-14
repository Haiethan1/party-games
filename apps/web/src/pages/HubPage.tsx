import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Badge,
  Button,
  CheckIcon,
  CopyIcon,
  Panel,
  SpinnerIcon,
  TextField,
  TrophyIcon,
} from '@party-games/ui-kit';
import { AppHeader } from '../components/AppHeader.js';
import { CodeInput } from '../components/CodeInput.js';
import { LoginForm } from '../components/LoginForm.js';
import {
  AuthApiError,
  changePassword,
  clearSession,
  createInvite,
  fetchAuthConfig,
  fetchLeaderboard,
  fetchMe,
  formatAuthError,
  loadSession,
  logout,
  saveSession,
  type AuthSession,
  type LeaderboardEntry,
} from '../lib/auth.js';
import { useRoomSocket } from '../lib/RoomSocketContext.js';
import { emitAck, formatServerError } from '../lib/socket.js';
import { clearSeat, loadSeat, saveSeat } from '../lib/storage.js';

const MAX_NAME_LENGTH = 24;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
type SelectableGameId = 'challenge24' | 'thirteen';
type AuthStatus = 'loading' | 'open' | 'invite-needed' | 'authenticated' | 'unreachable';

function formatPoints(points: number): string {
  return `${points} ${Math.abs(points) === 1 ? 'point' : 'points'}`;
}

/** Landing hub for picking a game, creating a room, or joining with a 4-letter code. */
export function HubPage() {
  const navigate = useNavigate();
  const { socket, authRejected, refreshSocketAuth } = useRoomSocket();

  const [authStatus, setAuthStatus] = useState<AuthStatus>('loading');
  const [session, setSession] = useState<AuthSession | null>(null);

  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [creatingInvite, setCreatingInvite] = useState(false);

  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);

  const [showChangePassword, setShowChangePassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordChanged, setPasswordChanged] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  const [selectedGame, setSelectedGame] = useState<SelectableGameId>('challenge24');
  const [name, setName] = useState<string>(() => loadSeat()?.name ?? '');
  const [nameError, setNameError] = useState<string | undefined>(undefined);
  const [code, setCode] = useState<string>('');
  // Read once per visit: a dead seat is cleared by the room page, which sends the player back here.
  const [seat] = useState(() => loadSeat());
  const [codeError, setCodeError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);

  const loadLeaderboard = async (token: string, isActive: () => boolean = () => true) => {
    setLeaderboardLoading(true);
    setLeaderboardError(null);
    try {
      const rows = await fetchLeaderboard(token);
      if (!isActive()) {
        return;
      }
      setLeaderboard(rows);
    } catch (err) {
      if (!isActive()) {
        return;
      }
      if (err instanceof AuthApiError && err.status === 401) {
        clearSession();
        setSession(null);
        setAuthStatus('invite-needed');
        return;
      }
      setLeaderboardError('Could not load leaderboard right now.');
    } finally {
      if (isActive()) {
        setLeaderboardLoading(false);
      }
    }
  };

  useEffect(() => {
    let active = true;

    async function initAuth() {
      let required: boolean;
      try {
        const config = await fetchAuthConfig();
        required = config.required;
      } catch {
        // Fail closed: assuming open mode would show a name form the server may reject.
        if (active) {
          setAuthStatus('unreachable');
        }
        return;
      }

      if (!active) {
        return;
      }

      if (!required) {
        setAuthStatus('open');
        return;
      }

      const stored = loadSession();
      if (!stored) {
        setSession(null);
        setAuthStatus('invite-needed');
        return;
      }

      let activeSession = stored;
      try {
        const member = await fetchMe(stored.token);
        if (!active) {
          return;
        }
        if (!member) {
          clearSession();
          setSession(null);
          setAuthStatus('invite-needed');
          return;
        }
        activeSession = { token: stored.token, member };
        saveSession(activeSession);
      } catch {
        if (!active) {
          return;
        }
        // Keep stored session on transient non-401 failure; socket auth will still validate.
      }

      setSession(activeSession);
      setAuthStatus('authenticated');
      await loadLeaderboard(activeSession.token, () => active);
    }

    void initAuth();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (authRejected && authStatus === 'authenticated') {
      clearSession();
      setSession(null);
      setAuthStatus('invite-needed');
    }
  }, [authRejected, authStatus]);

  const validateName = (): string | null => {
    if (authStatus === 'authenticated' && session) {
      return session.member.name;
    }
    const trimmed = name.trim();
    if (trimmed.length < 1 || trimmed.length > MAX_NAME_LENGTH) {
      setNameError(`Enter a name (1-${MAX_NAME_LENGTH} characters).`);
      return null;
    }
    setNameError(undefined);
    return trimmed;
  };

  const handleCreateRoom = async () => {
    setFormError(null);
    setCodeError(undefined);
    const trimmedName = validateName();
    if (!trimmedName) {
      return;
    }
    setCreating(true);
    const ack = await emitAck<{ code: string; playerId: string; seatToken: string }>(
      socket,
      'room:create',
      { gameId: selectedGame, name: trimmedName },
    );
    setCreating(false);

    if (!ack.ok) {
      setFormError(formatServerError(ack.error));
      return;
    }

    saveSeat({ seatToken: ack.seatToken, code: ack.code, name: trimmedName });
    void navigate(`/r/${ack.code}`);
  };

  const handleJoinRoom = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const trimmedName = validateName();
    const cleanCode = code.trim().toUpperCase();
    if (cleanCode.length !== 4) {
      setCodeError('Enter the 4-letter room code.');
    } else {
      setCodeError(undefined);
    }
    if (!trimmedName || cleanCode.length !== 4) {
      return;
    }

    setJoining(true);
    const ack = await emitAck<{ code: string; playerId: string; seatToken: string }>(
      socket,
      'room:join',
      { code: cleanCode, name: trimmedName },
    );
    setJoining(false);

    if (!ack.ok) {
      setFormError(formatServerError(ack.error));
      return;
    }

    saveSeat({ seatToken: ack.seatToken, code: ack.code, name: trimmedName });
    void navigate(`/r/${ack.code}`);
  };

  const handleLoginSuccess = (nextSession: AuthSession) => {
    setSession(nextSession);
    setAuthStatus('authenticated');
    refreshSocketAuth();
    void loadLeaderboard(nextSession.token);
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!session) {
      return;
    }
    setPasswordError(null);
    setPasswordChanged(false);

    if (currentPassword.length === 0) {
      setPasswordError('Enter your current password.');
      return;
    }
    if (newPassword.length < MIN_PASSWORD_LENGTH || newPassword.length > MAX_PASSWORD_LENGTH) {
      setPasswordError(
        `Password must be ${MIN_PASSWORD_LENGTH}-${MAX_PASSWORD_LENGTH} characters.`,
      );
      return;
    }

    setSavingPassword(true);
    try {
      await changePassword(session.token, currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setShowChangePassword(false);
      setPasswordChanged(true);
    } catch (err) {
      if (err instanceof AuthApiError && err.code === 'unauthorized') {
        clearSession();
        setSession(null);
        setShowChangePassword(false);
        setAuthStatus('invite-needed');
      } else if (err instanceof AuthApiError) {
        setPasswordError(formatAuthError(err.code, err.message));
      } else {
        setPasswordError('Could not change password. Check your connection and try again.');
      }
    } finally {
      setSavingPassword(false);
    }
  };

  const handleLogout = async () => {
    if (!session) {
      return;
    }
    setFormError(null);
    try {
      await logout(session.token);
    } catch {
      setFormError('Could not log out. Check your connection and try again.');
      return;
    }
    clearSeat();
    clearSession();
    setSession(null);
    setShowChangePassword(false);
    setCurrentPassword('');
    setNewPassword('');
    setPasswordError(null);
    setPasswordChanged(false);
    // The next login in this tab may be someone else.
    setInviteLink(null);
    setInviteCopied(false);
    setInviteError(null);
    setLeaderboard([]);
    setLeaderboardError(null);
    setAuthStatus('invite-needed');
    refreshSocketAuth();
  };

  const handleCreateInvite = async () => {
    if (!session) {
      return;
    }
    setInviteError(null);
    setInviteCopied(false);
    setCreatingInvite(true);
    try {
      const invite = await createInvite(session.token);
      const link = `${window.location.origin}/join/${invite}`;
      setInviteLink(link);
      try {
        await navigator.clipboard.writeText(link);
        setInviteCopied(true);
      } catch {
        setInviteCopied(false);
      }
    } catch (err) {
      if (err instanceof AuthApiError && err.status === 401) {
        clearSession();
        setSession(null);
        setAuthStatus('invite-needed');
        return;
      }
      if (err instanceof AuthApiError) {
        setInviteError(formatAuthError(err.code, err.message));
      } else {
        setInviteError('Could not create invite link. Try again.');
      }
    } finally {
      setCreatingInvite(false);
    }
  };

  const busy = creating || joining;

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-3.5 py-6 sm:px-6 sm:py-10">
      {/* Header */}
      <AppHeader subtitle="Pick a table, share a 4-letter room code, and play together from any phone or laptop." />

      {authStatus === 'loading' ? (
        <Panel variant="elevated" className="flex items-center justify-center gap-3 py-10">
          <SpinnerIcon size={22} className="text-[#7c5cff]" />
          <span className="text-sm font-medium text-[#9aa3c7]">Checking access...</span>
        </Panel>
      ) : authStatus === 'unreachable' ? (
        <Panel variant="elevated" className="flex flex-col gap-3 pg-animate-fade-in">
          <h2 className="font-display text-2xl font-bold text-[#eef0ff]">Can't reach the server</h2>
          <p role="alert" className="text-sm leading-relaxed text-[#9aa3c7]">
            Check your connection and try again.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex min-h-[46px] items-center justify-center self-start rounded-[14px] border border-white/15 bg-[#242a45] px-4 py-2.5 text-base font-semibold text-[#eef0ff] hover:bg-[#2d3556]"
          >
            Retry
          </button>
        </Panel>
      ) : authStatus === 'invite-needed' ? (
        <Panel variant="elevated" className="flex flex-col gap-3 pg-animate-fade-in">
          <Badge variant="primary" className="self-start">
            Log in
          </Badge>
          <h2 className="font-display text-2xl font-bold text-[#eef0ff]">Home</h2>
          <LoginForm onSuccess={handleLoginSuccess} />
          <p className="text-base font-medium text-[#eef0ff]">
            You need an invite link from a friend
          </p>
          <p className="text-sm leading-relaxed text-[#9aa3c7]">
            To create an account, ask someone in your group to tap Invite a friend and send you
            their link.
          </p>
        </Panel>
      ) : (
        <>
          {/* Game Cards */}
          <section aria-labelledby="games-heading" className="flex flex-col gap-3">
            <h2 id="games-heading" className="font-display text-lg font-semibold text-[#eef0ff]">
              Choose a game
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                data-testid="game-card-challenge24"
                aria-pressed={selectedGame === 'challenge24'}
                onClick={() => setSelectedGame('challenge24')}
                className={[
                  'flex flex-col justify-between gap-3 rounded-[18px] p-4 text-left transition-all duration-150 cursor-pointer',
                  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffcf4a]',
                  selectedGame === 'challenge24'
                    ? 'border-2 border-[#7c5cff]/85 bg-gradient-to-b from-[#262b4a] to-[#1b1f33] shadow-[0_0_0_1px_rgba(124,92,255,0.25),0_14px_30px_rgba(7,9,18,0.45)]'
                    : 'border border-white/15 bg-[#171a2b]/85 hover:border-white/30',
                ].join(' ')}
              >
                <div className="flex w-full items-start justify-between gap-2">
                  <div>
                    <h3 className="font-display text-xl font-bold text-[#eef0ff]">Challenge 24</h3>
                    <p className="mt-1 text-xs font-medium text-[#c5b8ff]">
                      2–8 players · Speed math
                    </p>
                  </div>
                  <Badge variant="success">Playable</Badge>
                </div>
                <p className="text-sm leading-relaxed text-[#9aa3c7]">
                  Combine 4 dealt numbers using +, −, ×, ÷ to make 24. Fastest correct answer wins
                  the round.
                </p>
              </button>

              <button
                type="button"
                data-testid="game-card-thirteen"
                aria-pressed={selectedGame === 'thirteen'}
                onClick={() => setSelectedGame('thirteen')}
                className={[
                  'flex flex-col justify-between gap-3 rounded-[18px] p-4 text-left transition-all duration-150 cursor-pointer',
                  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffcf4a]',
                  selectedGame === 'thirteen'
                    ? 'border-2 border-[#7c5cff]/85 bg-gradient-to-b from-[#262b4a] to-[#1b1f33] shadow-[0_0_0_1px_rgba(124,92,255,0.25),0_14px_30px_rgba(7,9,18,0.45)]'
                    : 'border border-white/15 bg-[#171a2b]/85 hover:border-white/30',
                ].join(' ')}
              >
                <div className="flex w-full items-start justify-between gap-2">
                  <div>
                    <h3 className="font-display text-xl font-bold text-[#eef0ff]">13</h3>
                    <p className="mt-1 text-xs font-medium text-[#c5b8ff]">4 players · Card game</p>
                  </div>
                  <Badge variant="success">Playable</Badge>
                </div>
                <p className="text-sm leading-relaxed text-[#9aa3c7]">
                  Classic shedding card game with combos, breakers, and points pools.
                </p>
              </button>

              <div
                aria-disabled="true"
                className="sm:col-span-2 flex items-center justify-between gap-3 rounded-[18px] border border-white/10 bg-[#171a2b]/70 px-4 py-3 opacity-70"
              >
                <div>
                  <h3 className="font-display text-base font-bold text-[#eef0ff]">More games</h3>
                  <p className="text-xs text-[#9aa3c7]">New table games are on the way.</p>
                </div>
                <Badge variant="default">Coming soon</Badge>
              </div>
            </div>
          </section>

          {/* Player Name or Authenticated Session + Room Controls */}
          <Panel variant="elevated" className="flex flex-col gap-4">
            {authStatus === 'authenticated' && session ? (
              <div className="flex flex-col gap-3 rounded-[14px] border border-white/10 bg-[#141726]/70 px-4 py-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm font-medium text-[#c5b8ff]">
                    Playing as{' '}
                    <span className="font-semibold text-[#eef0ff]">{session.member.name}</span> ·{' '}
                    <span className="font-semibold text-[#eef0ff]">{session.member.groupName}</span>
                  </p>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={creatingInvite}
                    disabled={creatingInvite}
                    onClick={() => void handleCreateInvite()}
                    className="shrink-0"
                  >
                    {inviteCopied ? (
                      <CheckIcon size={16} className="text-[#35c48b]" />
                    ) : (
                      <CopyIcon size={16} />
                    )}
                    <span>{inviteCopied ? 'Copied invite link' : 'Invite a friend'}</span>
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setShowChangePassword((prev) => !prev);
                      setPasswordError(null);
                      setPasswordChanged(false);
                    }}
                  >
                    Change password
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => void handleLogout()}>
                    Log out
                  </Button>
                </div>

                {passwordChanged ? (
                  <p className="text-xs font-medium text-[#35c48b]">Password changed.</p>
                ) : null}

                {showChangePassword ? (
                  <form
                    onSubmit={(e) => void handleChangePassword(e)}
                    className="flex flex-col gap-3 rounded-[12px] border border-white/10 bg-[#171a2b]/80 p-3"
                  >
                    <TextField
                      label="Current password"
                      type="password"
                      autoComplete="current-password"
                      value={currentPassword}
                      disabled={savingPassword}
                      onChange={(e) => {
                        setCurrentPassword(e.target.value);
                        if (passwordError) setPasswordError(null);
                      }}
                    />
                    <TextField
                      label="New password"
                      type="password"
                      autoComplete="new-password"
                      maxLength={MAX_PASSWORD_LENGTH}
                      value={newPassword}
                      disabled={savingPassword}
                      onChange={(e) => {
                        setNewPassword(e.target.value);
                        if (passwordError) setPasswordError(null);
                      }}
                    />
                    {passwordError ? (
                      <p
                        role="alert"
                        className="rounded-[12px] border border-[#ff6b81]/45 bg-[#ff6b81]/15 px-3 py-2 text-xs font-medium text-[#ff9ead]"
                      >
                        {passwordError}
                      </p>
                    ) : null}
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      loading={savingPassword}
                      className="self-start"
                    >
                      Save password
                    </Button>
                  </form>
                ) : null}

                {inviteError ? (
                  <p
                    role="alert"
                    className="rounded-[12px] border border-[#ff6b81]/45 bg-[#ff6b81]/15 px-3 py-2 text-xs font-medium text-[#ff9ead]"
                  >
                    {inviteError}
                  </p>
                ) : null}

                {inviteLink ? (
                  <TextField
                    label="Invite link"
                    value={inviteLink}
                    readOnly
                    hint={
                      inviteCopied
                        ? 'Copied to your clipboard. Share it with a friend to join this group.'
                        : 'Copy and share this link with a friend to join this group.'
                    }
                    onFocus={(e) => e.currentTarget.select()}
                  />
                ) : null}
              </div>
            ) : (
              <TextField
                label="Your name"
                placeholder="e.g. Alex"
                maxLength={MAX_NAME_LENGTH}
                value={name}
                error={nameError}
                disabled={busy}
                onChange={(e) => {
                  setName(e.target.value);
                  if (nameError) {
                    setNameError(undefined);
                  }
                  if (formError) {
                    setFormError(null);
                  }
                }}
              />
            )}

            {seat ? (
              <Link
                to={`/r/${seat.code}`}
                className="inline-flex min-h-[46px] items-center justify-center rounded-[14px] border border-[#7c5cff] bg-[#7c5cff]/15 px-4 py-2.5 text-base font-semibold text-[#eef0ff] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffcf4a]"
              >
                Back to room {seat.code}
              </Link>
            ) : null}

            {formError ? (
              <p
                role="alert"
                className="rounded-[14px] border border-[#ff6b81]/45 bg-[#ff6b81]/15 px-3.5 py-2.5 text-sm font-medium text-[#ff9ead]"
              >
                {formError}
              </p>
            ) : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:items-end">
              {/* Create Room */}
              <div className="flex flex-col gap-2 rounded-[16px] border border-white/10 bg-[#141726]/70 p-4">
                <h2 className="font-display text-lg font-semibold text-[#eef0ff]">
                  Start a new room
                </h2>
                <p className="text-xs text-[#9aa3c7]">
                  Host {selectedGame === 'thirteen' ? '13' : 'Challenge 24'} and invite your
                  friends.
                </p>
                <Button
                  variant="primary"
                  size="lg"
                  fullWidth
                  loading={creating}
                  disabled={busy}
                  onClick={() => void handleCreateRoom()}
                  className="mt-2"
                >
                  Create room
                </Button>
              </div>

              {/* Join with Code */}
              <form
                onSubmit={(e) => void handleJoinRoom(e)}
                className="flex flex-col gap-3 rounded-[16px] border border-white/10 bg-[#141726]/70 p-4"
              >
                <h2 className="font-display text-lg font-semibold text-[#eef0ff]">
                  Join with code
                </h2>
                <CodeInput
                  value={code}
                  error={codeError}
                  disabled={busy}
                  onChange={(next) => {
                    setCode(next);
                    if (codeError) {
                      setCodeError(undefined);
                    }
                    if (formError) {
                      setFormError(null);
                    }
                  }}
                />
                <Button
                  type="submit"
                  variant="secondary"
                  size="lg"
                  fullWidth
                  loading={joining}
                  disabled={busy}
                >
                  Join room
                </Button>
              </form>
            </div>
          </Panel>

          {/* Group Leaderboard when authenticated */}
          {authStatus === 'authenticated' && session ? (
            <section aria-labelledby="leaderboard-heading">
              <Panel className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <TrophyIcon size={18} className="text-[#ffcf4a]" />
                    <h2
                      id="leaderboard-heading"
                      className="font-display text-lg font-semibold text-[#eef0ff]"
                    >
                      Leaderboard
                    </h2>
                  </div>
                  <Badge variant="default">{session.member.groupName}</Badge>
                </div>

                {leaderboardLoading ? (
                  <div className="flex items-center gap-2 py-2 text-sm text-[#9aa3c7]">
                    <SpinnerIcon size={16} className="text-[#7c5cff]" />
                    <span>Loading points...</span>
                  </div>
                ) : leaderboardError ? (
                  <p role="alert" className="text-sm text-[#ff8fa0]">
                    {leaderboardError}
                  </p>
                ) : leaderboard.length === 0 ? (
                  <p className="text-sm text-[#9aa3c7]">
                    No points recorded yet. Finish a game to see group standings.
                  </p>
                ) : (
                  <ol className="flex flex-col gap-2" data-testid="group-leaderboard">
                    {leaderboard.map((entry, idx) => {
                      const isSelf = entry.id === session.member.id;
                      return (
                        <li
                          key={entry.id ?? `${entry.name}-${idx}`}
                          className={[
                            'flex items-center justify-between gap-3 rounded-[12px] border px-3.5 py-2.5 text-sm',
                            isSelf
                              ? 'border-[#7c5cff]/55 bg-[#7c5cff]/12'
                              : 'border-white/10 bg-[#141726]/65',
                          ].join(' ')}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span className="w-5 shrink-0 text-xs font-semibold text-[#9aa3c7]">
                              {idx + 1}.
                            </span>
                            <span className="truncate font-medium text-[#eef0ff]">
                              {entry.name}
                            </span>
                          </div>
                          <span className="shrink-0 font-semibold text-[#ffcf4a]">
                            {formatPoints(entry.points)}
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </Panel>
            </section>
          ) : null}
        </>
      )}
    </main>
  );
}
