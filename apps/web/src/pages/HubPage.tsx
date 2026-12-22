import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Badge, Button, Panel, TextField } from '@party-games/ui-kit';
import { AppHeader } from '../components/AppHeader.js';
import { CodeInput } from '../components/CodeInput.js';
import { useRoomSocket } from '../lib/RoomSocketContext.js';
import { emitAck, formatServerError } from '../lib/socket.js';
import { getClientId, loadSeats, saveSeat } from '../lib/storage.js';

const MAX_NAME_LENGTH = 24;
const CHALLENGE24_TURN_SECONDS = 120;
type SelectableGameId = 'challenge24' | 'thirteen';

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

  const [selectedGame, setSelectedGame] = useState<SelectableGameId>('challenge24');
  const [name, setName] = useState<string>(() => loadSeats()[0]?.name ?? '');
  const [nameError, setNameError] = useState<string | undefined>(undefined);
  const [code, setCode] = useState<string>('');
  // Read once per visit: a dead seat is cleared by the room page, which sends the player back here.
  const [seats] = useState(() => loadSeats());
  const [codeError, setCodeError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [isPrivate, setIsPrivate] = useState(false);
  const [hardMode, setHardMode] = useState(false);
  const [turnSeconds, setTurnSeconds] = useState('30');
  const [joining, setJoining] = useState(false);

  const validateName = (): string | null => {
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
    if (selectedGame === 'thirteen' && hardMode && !/^\d+$/.test(turnSeconds)) {
      setFormError('Seconds per turn must be a whole number from 5 to 300.');
      return;
    }
    setCreating(true);
    const ack = await emitAck<{ code: string; playerId: string; seatToken: string }>(
      socket,
      'room:create',
      {
        gameId: selectedGame,
        name: trimmedName,
        private: isPrivate,
        clientId: getClientId(),
        ...(selectedGame === 'challenge24'
          ? { turnSeconds: CHALLENGE24_TURN_SECONDS }
          : hardMode
            ? { turnSeconds: Number(turnSeconds) }
            : {}),
      },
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
      { code: cleanCode, name: trimmedName, clientId: getClientId() },
    );
    setJoining(false);

    if (!ack.ok) {
      setFormError(formatServerError(ack.error));
      return;
    }

    saveSeat({ seatToken: ack.seatToken, code: ack.code, name: trimmedName });
    void navigate(`/r/${ack.code}`);
  };

  const busy = creating || joining;

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-3.5 py-6 sm:px-6 sm:py-10">
      {/* Header */}
      <AppHeader subtitle="Pick a table, share a 4-letter room code, and play together from any phone or laptop." />

      {notice ? (
        <p
          role="status"
          className="rounded-[14px] border border-[#7c5cff]/45 bg-[#7c5cff]/15 px-3.5 py-2.5 text-sm font-medium text-[#eef0ff]"
        >
          {notice}
        </p>
      ) : null}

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
                <p className="mt-1 text-xs font-medium text-[#c5b8ff]">2–8 players · Speed math</p>
              </div>
              <Badge variant="success">Playable</Badge>
            </div>
            <p className="text-sm leading-relaxed text-[#9aa3c7]">
              Combine 4 dealt numbers using +, −, ×, ÷ to make 24. Fastest correct answer wins the
              round.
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

      {/* Player Name + Room Controls */}
      <Panel variant="elevated" className="flex flex-col gap-4">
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

        {seats.map((seat) => (
          <Link
            key={seat.code}
            to={`/r/${seat.code}`}
            className="inline-flex min-h-[46px] items-center justify-center rounded-[14px] border border-[#7c5cff] bg-[#7c5cff]/15 px-4 py-2.5 text-base font-semibold text-[#eef0ff] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffcf4a]"
          >
            Back to room {seat.code}
          </Link>
        ))}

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
            <h2 className="font-display text-lg font-semibold text-[#eef0ff]">Start a new room</h2>
            <p className="text-xs text-[#9aa3c7]">
              Host {selectedGame === 'thirteen' ? '13' : 'Challenge 24'} and invite your friends.
            </p>
            {selectedGame === 'thirteen' ? (
              <div className="flex flex-wrap items-center gap-2 text-sm text-[#cfd4f0]">
                <label className="flex min-h-[44px] cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    className="h-5 w-5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#ffcf4a]"
                    disabled={busy}
                    checked={hardMode}
                    onChange={(e) => setHardMode(e.target.checked)}
                  />
                  Hard mode: turn timer
                </label>
                {hardMode ? (
                  <label className="flex items-center gap-1">
                    <input
                      type="number"
                      min={5}
                      max={300}
                      aria-label="Seconds per turn"
                      className="min-h-[44px] w-20 rounded border border-white/20 bg-transparent px-2 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#ffcf4a]"
                      disabled={busy}
                      inputMode="numeric"
                      value={turnSeconds}
                      onChange={(e) => setTurnSeconds(e.target.value)}
                    />
                    seconds
                  </label>
                ) : null}
              </div>
            ) : null}
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-[#cfd4f0]">
              <input
                type="checkbox"
                className="h-5 w-5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#ffcf4a]"
                disabled={busy}
                checked={isPrivate}
                onChange={(e) => setIsPrivate(e.target.checked)}
              />
              Private room (join by invite link only)
            </label>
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
            <h2 className="font-display text-lg font-semibold text-[#eef0ff]">Join with code</h2>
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
    </main>
  );
}
