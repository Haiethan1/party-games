import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Badge, Button, Panel, TextField } from '@party-games/ui-kit';
import { AppHeader } from '../components/AppHeader.js';
import { LoginForm } from '../components/LoginForm.js';
import {
  AuthApiError,
  fetchMe,
  formatAuthError,
  loadSession,
  redeemInvite,
  saveSession,
} from '../lib/auth.js';
import { useRoomSocket } from '../lib/RoomSocketContext.js';

const MIN_NAME_LENGTH = 1;
const MAX_NAME_LENGTH = 24;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

/** Invite redemption page for joining a friend group with a display name. */
export function JoinPage() {
  const { invite } = useParams<{ invite: string }>();
  const navigate = useNavigate();
  const { refreshSocketAuth } = useRoomSocket();

  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | undefined>(undefined);
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showLogin, setShowLogin] = useState(false);

  const inviteToken = (invite ?? '').trim();
  // A room link carries ?room=CODE. It comes from the URL, so only a plain code becomes a path.
  const roomParam = useSearchParams()[0].get('room') ?? '';
  const room = /^[a-z]{4}$/i.test(roomParam) ? roomParam.toUpperCase() : null;
  const destination = room ? `/r/${room}` : '/';

  // Someone already logged in goes straight to the room instead of making a second account.
  useEffect(() => {
    const stored = loadSession();
    if (!room || !stored) return;
    let active = true;
    fetchMe(stored.token)
      .then((member) => {
        if (active && member) void navigate(`/r/${room}`, { replace: true });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [room, navigate]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!inviteToken) {
      setFormError(formatAuthError('invalid-invite'));
      return;
    }

    const trimmed = name.trim();
    if (trimmed.length < MIN_NAME_LENGTH || trimmed.length > MAX_NAME_LENGTH) {
      setNameError(`Enter a name (${MIN_NAME_LENGTH}-${MAX_NAME_LENGTH} characters).`);
      return;
    }
    setNameError(undefined);

    if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
      setPasswordError(
        `Password must be ${MIN_PASSWORD_LENGTH}-${MAX_PASSWORD_LENGTH} characters.`,
      );
      return;
    }
    setPasswordError(undefined);

    setSubmitting(true);
    try {
      const session = await redeemInvite(inviteToken, trimmed, password);
      saveSession(session);
      refreshSocketAuth();
      void navigate(destination, { replace: true });
    } catch (err) {
      if (err instanceof AuthApiError) {
        const message = formatAuthError(err.code, err.message);
        if (err.code === 'invalid-name' || err.code === 'name-taken') {
          setNameError(message);
        } else if (err.code === 'weak-password') {
          setPasswordError(message);
        } else {
          setFormError(message);
        }
      } else {
        setFormError('Could not join group. Check your connection and try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleLoginSuccess = () => {
    refreshSocketAuth();
    void navigate(destination, { replace: true });
  };

  return (
    <main className="mx-auto flex w-full max-w-lg flex-col gap-5 px-3.5 py-6 sm:px-6 sm:py-10">
      <AppHeader />

      <Panel variant="elevated" className="flex flex-col gap-4 pg-animate-fade-in">
        <div className="flex items-center justify-between gap-2">
          <Badge variant="primary">Group Invite</Badge>
        </div>

        <div>
          <h2 className="font-display text-2xl font-bold text-[#eef0ff]">
            {showLogin ? 'Log in' : 'Join group'}
          </h2>
          <p className="mt-1 text-sm text-[#9aa3c7]">
            {showLogin
              ? 'Log in with your existing account to hop into games.'
              : 'You were invited to a friend group. Pick a username and password to hop into games and track points together.'}
          </p>
        </div>

        {showLogin ? (
          <>
            <LoginForm onSuccess={handleLoginSuccess} />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              fullWidth
              onClick={() => setShowLogin(false)}
            >
              Create a new account instead
            </Button>
          </>
        ) : (
          <>
            <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4">
              <TextField
                label="Username"
                placeholder="e.g. Alex"
                maxLength={MAX_NAME_LENGTH}
                autoComplete="username"
                value={name}
                error={nameError}
                disabled={submitting}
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

              <TextField
                label="Password"
                type="password"
                autoComplete="new-password"
                maxLength={MAX_PASSWORD_LENGTH}
                value={password}
                error={passwordError}
                disabled={submitting}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (passwordError) {
                    setPasswordError(undefined);
                  }
                  if (formError) {
                    setFormError(null);
                  }
                }}
              />

              {formError ? (
                <p
                  role="alert"
                  className="rounded-[14px] border border-[#ff6b81]/45 bg-[#ff6b81]/15 px-3.5 py-2.5 text-sm font-medium text-[#ff9ead]"
                >
                  {formError}
                </p>
              ) : null}

              <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
                Join group
              </Button>
            </form>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              fullWidth
              onClick={() => setShowLogin(true)}
            >
              I already have an account
            </Button>
          </>
        )}
      </Panel>
    </main>
  );
}
