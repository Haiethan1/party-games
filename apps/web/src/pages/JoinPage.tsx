import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Badge, Button, Panel, SparklesIcon, TextField } from '@party-games/ui-kit';
import { AuthApiError, formatAuthError, redeemInvite, saveSession } from '../lib/auth.js';
import { useRoomSocket } from '../lib/RoomSocketContext.js';

const MIN_NAME_LENGTH = 1;
const MAX_NAME_LENGTH = 24;

/** Invite redemption page for joining a friend group with a display name. */
export function JoinPage() {
  const { invite } = useParams<{ invite: string }>();
  const navigate = useNavigate();
  const { refreshSocketAuth } = useRoomSocket();

  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const inviteToken = (invite ?? '').trim();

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

    setSubmitting(true);
    try {
      const session = await redeemInvite(inviteToken, trimmed);
      saveSession(session);
      refreshSocketAuth();
      void navigate('/', { replace: true });
    } catch (err) {
      if (err instanceof AuthApiError) {
        const message = formatAuthError(err.code, err.message);
        if (err.code === 'name-taken' || err.code === 'invalid-name') {
          setNameError(message);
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

  return (
    <main className="mx-auto flex w-full max-w-lg flex-col gap-5 px-3.5 py-6 sm:px-6 sm:py-10">
      <header className="flex flex-col gap-2 text-center sm:text-left">
        <div className="inline-flex items-center justify-center sm:justify-start gap-2 text-[#ffcf4a]">
          <SparklesIcon size={20} />
          <span className="text-xs font-semibold uppercase tracking-[0.18em]">Cozy Game Night</span>
        </div>
        <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-[#eef0ff]">
          Party Games
        </h1>
      </header>

      <Panel variant="elevated" className="flex flex-col gap-4 pg-animate-fade-in">
        <div className="flex items-center justify-between gap-2">
          <Badge variant="primary">Group Invite</Badge>
        </div>

        <div>
          <h2 className="font-display text-2xl font-bold text-[#eef0ff]">Join group</h2>
          <p className="mt-1 text-sm text-[#9aa3c7]">
            You were invited to a friend group. Pick a name to hop into games and track points
            together.
          </p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4">
          <TextField
            label="Your name"
            placeholder="e.g. Alex"
            maxLength={MAX_NAME_LENGTH}
            autoComplete="nickname"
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
      </Panel>
    </main>
  );
}
