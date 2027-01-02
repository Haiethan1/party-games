import type { BotDifficulty } from '@party-games/platform';
import type { Avatar } from '@party-games/platform/avatars';
import { AvatarPicker } from '../components/AvatarPicker.js';
import { BotDifficultySelect } from '../components/BotDifficultySelect.js';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button, Panel, TextField } from '@party-games/ui-kit';
import { AppHeader } from '../components/AppHeader.js';
import { CodeInput } from '../components/CodeInput.js';
import { defaultGame, games, getGame } from '../games/registry.js';
import type { Values } from '../games/types.js';
import { useRoomSocket } from '../lib/RoomSocketContext.js';
import { emitAck, formatServerError } from '../lib/socket.js';
import { getClientId, loadSeats, saveSeat } from '../lib/storage.js';
import { enableBeginnerHintsIfUnset } from '../thirteen/hints.js';

const MAX_NAME_LENGTH = 24;

/** Landing hub for picking a game, creating a room, or joining with a 4-letter code. */
export function HubPage() {
  const navigate = useNavigate();
  const { socket } = useRoomSocket();
  const location = useLocation();
  // Why the room page sent the player here. Kept locally so a refresh or Back does not repeat it.
  const [notice] = useState(() => (location.state as { notice?: string } | null)?.notice);
  useEffect(() => {
    if (notice) void navigate('.', { replace: true, state: null });
  }, [notice, navigate]);

  const [selectedGame, setSelectedGame] = useState(defaultGame.id);
  const [name, setName] = useState<string>(() => loadSeats()[0]?.name ?? '');
  const [avatar, setAvatar] = useState<Avatar | undefined>(() => loadSeats()[0]?.avatar);
  const [nameError, setNameError] = useState<string | undefined>(undefined);
  const [code, setCode] = useState<string>('');
  // Read once per visit: a dead seat is cleared by the room page, which sends the player back here.
  const [seats] = useState(() => loadSeats());
  const [codeError, setCodeError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [errorAction, setErrorAction] = useState<'join' | 'create'>('join');
  const [creating, setCreating] = useState(false);
  const [practicing, setPracticing] = useState(false);
  const [botDifficulty, setBotDifficulty] = useState<BotDifficulty>('normal');
  const [isPrivate, setIsPrivate] = useState(false);
  const [optionsByGame, setOptionsByGame] = useState<Record<string, Values>>(() =>
    Object.fromEntries(games.map((game) => [game.id, game.hub.initialOptions])),
  );
  const [joining, setJoining] = useState(false);

  const selected = getGame(selectedGame) ?? defaultGame;
  const Options = selected.hub.Options;
  const options = optionsByGame[selected.id] ?? selected.hub.initialOptions;

  const validateName = (): string | null => {
    const trimmed = name.trim();
    if (trimmed.length < 1 || trimmed.length > MAX_NAME_LENGTH) {
      setNameError(`Enter a name (1-${MAX_NAME_LENGTH} characters).`);
      return null;
    }
    setNameError(undefined);
    return trimmed;
  };

  const handleCreateRoom = async (practice = false) => {
    setErrorAction('create');
    setFormError(null);
    setCodeError(undefined);
    const trimmedName = validateName();
    if (!trimmedName) {
      return;
    }
    const result = selected.hub.createPayload(practice ? selected.hub.initialOptions : options);
    if (result.error) {
      setFormError(result.error);
      return;
    }
    if (practice) setPracticing(true);
    else setCreating(true);
    const ack = await emitAck<{ code: string; playerId: string; seatToken: string }>(
      socket,
      'room:create',
      {
        gameId: selectedGame,
        name: trimmedName,
        ...(avatar ? { avatar } : {}),
        private: isPrivate,
        clientId: getClientId(),
        ...result.payload,
      },
    );
    if (!ack.ok) {
      setFormError(formatServerError(ack.error));
      setCreating(false);
      setPracticing(false);
      return;
    }

    saveSeat({
      seatToken: ack.seatToken,
      code: ack.code,
      name: trimmedName,
      ...(avatar ? { avatar } : {}),
    });
    if (practice) {
      enableBeginnerHintsIfUnset();
      let added = true;
      for (let i = 1; i < selected.minPlayers; i++) {
        const bot = await emitAck(socket, 'room:addBot', { difficulty: botDifficulty });
        if (!bot.ok) {
          added = false;
          break;
        }
      }
      if (added) await emitAck(socket, 'room:start', {});
    }
    setCreating(false);
    setPracticing(false);
    void navigate(`/r/${ack.code}`);
  };

  const handleJoinRoom = async (e: FormEvent) => {
    e.preventDefault();
    setErrorAction('join');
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
      {
        code: cleanCode,
        name: trimmedName,
        clientId: getClientId(),
        ...(avatar ? { avatar } : {}),
      },
    );
    setJoining(false);

    if (!ack.ok) {
      if (ack.error.code === 'room-full') {
        void navigate(`/r/${cleanCode}`);
        return;
      }
      setFormError(formatServerError(ack.error));
      return;
    }

    saveSeat({
      seatToken: ack.seatToken,
      code: ack.code,
      name: trimmedName,
      ...(avatar ? { avatar } : {}),
    });
    void navigate(`/r/${ack.code}`);
  };

  const busy = creating || practicing || joining;

  return (
    <main className="mx-auto flex w-full max-w-2xl lg:max-w-5xl flex-col gap-5 px-3.5 py-5 sm:px-6 sm:py-6 lg:py-5">
      {/* Header */}
      <AppHeader subtitle="Pick a table, share a 4-letter room code, and play together from any phone or laptop." />

      {notice ? (
        <p
          role="status"
          className="rounded-[14px] border border-(--pg-primary)/45 bg-(--pg-primary)/15 px-3.5 py-2.5 text-sm font-medium text-(--pg-text)"
        >
          {notice}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] lg:items-start">
        <Panel variant="elevated" className="flex min-w-0 flex-col gap-4">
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

          <AvatarPicker value={avatar} onChange={setAvatar} />

          {/* Join with Code */}
          <form
            aria-label="Join friends"
            onSubmit={(e) => void handleJoinRoom(e)}
            className="flex min-w-0 flex-col gap-3 border-t border-(--pg-border) pt-4"
          >
            <h2 className="font-display text-lg font-semibold text-(--pg-text)">Join friends</h2>
            {seats.map((seat) => (
              <Link
                key={seat.code}
                to={`/r/${seat.code}`}
                className="inline-flex min-h-[46px] items-center justify-center rounded-[14px] border border-(--pg-primary) bg-(--pg-primary)/15 px-4 py-2.5 text-base font-semibold text-(--pg-text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring)"
              >
                Back to room {seat.code}
              </Link>
            ))}

            {formError && errorAction === 'join' ? (
              <p
                role="alert"
                className="rounded-[14px] border border-(--pg-danger)/45 bg-(--pg-danger)/15 px-3.5 py-2.5 text-sm font-medium text-(--pg-danger-text)"
              >
                {formError}
              </p>
            ) : null}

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
        </Panel>

        <Panel className="min-w-0">
          <section aria-labelledby="host-heading" className="flex flex-col gap-2">
            <h2 id="host-heading" className="font-display text-lg font-semibold text-(--pg-text)">
              Host a game
            </h2>
            <div
              role="group"
              aria-label="Choose a game"
              className="grid grid-cols-1 gap-3 sm:grid-cols-2"
            >
              {games.map((game) => (
                <button
                  key={game.id}
                  type="button"
                  data-testid={`game-card-${game.id}`}
                  aria-pressed={selectedGame === game.id}
                  onClick={() => setSelectedGame(game.id)}
                  className={[
                    'flex flex-col justify-between gap-2 rounded-[18px] border p-4 text-left transition-colors duration-150 cursor-pointer',
                    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring)',
                    selectedGame === game.id
                      ? 'border-(--pg-primary) bg-(--pg-surface-1)'
                      : 'border-(--pg-border) bg-(--pg-inset) hover:border-(--pg-primary)/60',
                  ].join(' ')}
                >
                  <div className="w-full">
                    <h3 className="font-display text-xl font-bold text-(--pg-text)">
                      {game.label}
                    </h3>
                    <p className="mt-0.5 text-xs font-medium text-(--pg-primary-text)">
                      {game.hub.tagline}
                    </p>
                  </div>
                  <p className="text-sm leading-relaxed text-(--pg-text-muted)">
                    {game.hub.description}
                  </p>
                </button>
              ))}
            </div>

            <p className="text-xs text-(--pg-text-muted)">
              Host {selected.label} and invite your friends.
            </p>
            {Options ? (
              <Options
                values={options}
                set={(key, value) =>
                  setOptionsByGame((current) => ({
                    ...current,
                    [selected.id]: {
                      ...(current[selected.id] ?? selected.hub.initialOptions),
                      [key]: value,
                    },
                  }))
                }
                busy={busy}
              />
            ) : null}
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-(--pg-text-secondary)">
              <input
                type="checkbox"
                className="h-5 w-5 shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-(--pg-focus-ring)"
                disabled={busy}
                checked={isPrivate}
                onChange={(e) => setIsPrivate(e.target.checked)}
              />
              Private room (join by invite link only)
            </label>
            {formError && errorAction === 'create' ? (
              <p
                role="alert"
                className="rounded-[14px] border border-(--pg-danger)/45 bg-(--pg-danger)/15 px-3.5 py-2.5 text-sm font-medium text-(--pg-danger-text)"
              >
                {formError}
              </p>
            ) : null}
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
            {selected.supportsBots ? (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <BotDifficultySelect
                  value={botDifficulty}
                  onChange={setBotDifficulty}
                  disabled={busy}
                  className="shrink-0"
                />
                <Button
                  variant="secondary"
                  size="lg"
                  fullWidth
                  loading={practicing}
                  disabled={busy}
                  onClick={() => void handleCreateRoom(true)}
                >
                  Practice with bots
                </Button>
              </div>
            ) : null}
          </section>
        </Panel>
      </div>
    </main>
  );
}
