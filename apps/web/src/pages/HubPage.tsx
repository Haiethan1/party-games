import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge, Button, Panel, SparklesIcon, TextField } from '@party-games/ui-kit';
import { CodeInput } from '../components/CodeInput.js';
import { useRoomSocket } from '../lib/RoomSocketContext.js';
import { emitAck, formatServerError } from '../lib/socket.js';
import { loadSeat, saveSeat } from '../lib/storage.js';

const MAX_NAME_LENGTH = 20;
type SelectableGameId = 'challenge24' | 'thirteen';

/** Landing hub for picking a game, creating a room, or joining with a 4-letter code. */
export function HubPage() {
  const navigate = useNavigate();
  const { socket } = useRoomSocket();

  const [selectedGame, setSelectedGame] = useState<SelectableGameId>('challenge24');
  const [name, setName] = useState<string>(() => loadSeat()?.name ?? '');
  const [nameError, setNameError] = useState<string | undefined>(undefined);
  const [code, setCode] = useState<string>('');
  const [codeError, setCodeError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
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

  const busy = creating || joining;

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-3.5 py-6 sm:px-6 sm:py-10">
      {/* Header */}
      <header className="flex flex-col gap-2 text-center sm:text-left">
        <div className="inline-flex items-center justify-center sm:justify-start gap-2 text-[#ffcf4a]">
          <SparklesIcon size={20} />
          <span className="text-xs font-semibold uppercase tracking-[0.18em]">Cozy Game Night</span>
        </div>
        <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-[#eef0ff]">
          Party Games
        </h1>
        <p className="text-sm sm:text-base text-[#9aa3c7]">
          Pick a table, share a 4-letter room code, and play together from any phone or laptop.
        </p>
      </header>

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

      {/* Player Name */}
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
