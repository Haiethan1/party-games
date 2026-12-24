import { useEffect, useState } from 'react';
import type { LobbyInfo } from '@party-games/platform';
import {
  Badge,
  Button,
  CheckIcon,
  ChevronRightIcon,
  CloseIcon,
  CopyIcon,
  Panel,
  PlayerChip,
  ShareIcon,
  TextField,
} from '@party-games/ui-kit';

export interface LobbyViewProps {
  room: LobbyInfo;
  playerId: string;
  onStart: () => void;
  starting: boolean;
  startError: string | null;
  onAddBot?: () => void;
  onRemoveBot?: (botPlayerId: string) => void;
  onKick?: (playerId: string) => void;
  botBusy?: boolean;
  botError?: string | null;
  onShuffleSeats?: () => void;
  onMoveSeat?: (playerId: string, offset: -1 | 1) => void;
  seatBusy?: boolean;
  seatError?: string | null;
  onUpdateSettings?: (settings: { config?: Record<string, unknown>; turnSeconds?: number }) => void;
  settingsBusy?: boolean;
  settingsError?: string | null;
  onCopied: () => void;
  onLeave: () => void;
}

const C24_DEFAULT_ROUNDS = 10;
const C24_DEFAULT_MAX_NUMBER = 9;

function readC24Config(config: unknown): { rounds: number; maxNumber: number } {
  const obj =
    config !== null && typeof config === 'object' ? (config as Record<string, unknown>) : {};
  return {
    rounds: typeof obj['rounds'] === 'number' ? obj['rounds'] : C24_DEFAULT_ROUNDS,
    maxNumber: typeof obj['maxNumber'] === 'number' ? obj['maxNumber'] : C24_DEFAULT_MAX_NUMBER,
  };
}

function parseSetting(value: string): number | undefined | null {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function formatPoints(score: number): string {
  return `${score} ${Math.abs(score) === 1 ? 'point' : 'points'}`;
}

function getLobbyLimits(gameId: string): {
  label: string;
  minPlayers: number;
  maxPlayers: number;
  supportsBots: boolean;
} {
  if (gameId === 'thirteen') {
    return { label: '13', minPlayers: 4, maxPlayers: 4, supportsBots: true };
  }
  return { label: 'Challenge 24', minPlayers: 2, maxPlayers: 8, supportsBots: false };
}

/** Pre-game waiting room showing invite code, player roster, and host start controls. */
export function LobbyView({
  room,
  playerId,
  onStart,
  starting,
  startError,
  onAddBot,
  onRemoveBot,
  onKick,
  botBusy = false,
  botError = null,
  onShuffleSeats,
  onMoveSeat,
  seatBusy = false,
  seatError = null,
  onUpdateSettings,
  settingsBusy = false,
  settingsError = null,
  onCopied,
  onLeave,
}: LobbyViewProps) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const c24 = readC24Config(room.config);
  const currentTurnSeconds = room.turnMs ? Math.round(room.turnMs / 1000) : undefined;
  const [roundsInput, setRoundsInput] = useState(String(c24.rounds));
  const [maxNumberInput, setMaxNumberInput] = useState(String(c24.maxNumber));
  const [turnSecondsInput, setTurnSecondsInput] = useState(
    currentTurnSeconds !== undefined
      ? String(currentTurnSeconds)
      : room.gameId === 'thirteen'
        ? '30'
        : '',
  );
  const [turnTimerEnabled, setTurnTimerEnabled] = useState(currentTurnSeconds !== undefined);

  const settingsKey = `${room.gameId}:${JSON.stringify(room.config ?? null)}:${room.turnMs ?? ''}`;
  useEffect(() => {
    const nextC24 = readC24Config(room.config);
    const nextTurnSec = room.turnMs ? Math.round(room.turnMs / 1000) : undefined;
    setRoundsInput(String(nextC24.rounds));
    setMaxNumberInput(String(nextC24.maxNumber));
    setTurnTimerEnabled(nextTurnSec !== undefined);
    setTurnSecondsInput(
      nextTurnSec !== undefined ? String(nextTurnSec) : room.gameId === 'thirteen' ? '30' : '',
    );
  }, [settingsKey]);

  const rounds = parseSetting(roundsInput);
  const maxNumber = parseSetting(maxNumberInput);
  const turnSeconds = parseSetting(turnSecondsInput);
  const inputError =
    room.gameId === 'thirteen'
      ? turnTimerEnabled && (turnSeconds === null || turnSeconds === undefined)
        ? 'Enter whole numbers for the settings.'
        : null
      : rounds === null || maxNumber === null || turnSeconds === null
        ? 'Enter whole numbers for the settings.'
        : null;
  const unsaved =
    Boolean(inputError) ||
    (room.gameId === 'thirteen'
      ? (turnTimerEnabled ? turnSeconds : undefined) !== currentTurnSeconds
      : (rounds ?? C24_DEFAULT_ROUNDS) !== c24.rounds ||
        (maxNumber ?? C24_DEFAULT_MAX_NUMBER) !== c24.maxNumber ||
        turnSeconds !== currentTurnSeconds);

  const handleSaveSettings = () => {
    if (!onUpdateSettings || inputError) return;
    if (room.gameId === 'thirteen') {
      onUpdateSettings(turnTimerEnabled ? { turnSeconds: turnSeconds as number } : {});
      return;
    }
    const config: Record<string, unknown> = {};
    if (rounds !== undefined && rounds !== null) config['rounds'] = rounds;
    if (maxNumber !== undefined && maxNumber !== null) config['maxNumber'] = maxNumber;
    const payload: { config?: Record<string, unknown>; turnSeconds?: number } = {};
    if (Object.keys(config).length > 0) payload.config = config;
    if (turnSeconds !== undefined && turnSeconds !== null) payload.turnSeconds = turnSeconds;
    onUpdateSettings(payload);
  };
  const isPrivate = Boolean(room.password);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const shareUrl = `${window.location.origin}/r/${room.code}${room.password ? `#${room.password}` : ''}`;
  const { label, minPlayers, maxPlayers, supportsBots } = getLobbyLimits(room.gameId);
  const isHost = room.host === playerId;
  const canStart = room.players.length >= minPlayers;
  const isFull = room.players.length >= maxPlayers;

  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      // Unavailable on plain-http hosts other than localhost: show the link to copy by hand.
      setCopyFailed(true);
      return;
    }
    setCopyFailed(false);
    setCopied(true);
    onCopied();
    window.setTimeout(() => setCopied(false), 2000);
  };

  const handleInvite = async () => {
    if (canShare) {
      try {
        await navigator.share({
          title: `Join ${label} on Party Games`,
          url: shareUrl,
        });
        return;
      } catch (err) {
        const isAbortError =
          typeof err === 'object' && err !== null && 'name' in err && err.name === 'AbortError';
        if (isAbortError) {
          return;
        }
      }
    }
    await copyInvite();
  };

  return (
    <div className="flex flex-col gap-4 pg-animate-fade-in">
      <Panel variant="elevated" className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <Badge variant="primary">{label}</Badge>
            <h1 className="mt-2 font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#eef0ff]">
              Game Lobby
            </h1>
            <p className="mt-1 text-sm text-[#9aa3c7]">
              {isPrivate
                ? 'Private room — friends can join by invite link only.'
                : 'Share the room code so friends can hop in.'}
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={onLeave}>
            Leave
          </Button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-[16px] border border-white/12 bg-[#141726]/85 p-4">
          <div>
            <span className="text-xs font-medium uppercase tracking-wider text-[#9aa3c7]">
              Room code
            </span>
            <p
              data-testid="lobby-room-code"
              className="mt-0.5 font-display text-3xl sm:text-4xl font-bold tracking-[0.22em] text-[#ffcf4a]"
            >
              {room.code}
            </p>
          </div>

          <Button
            variant="secondary"
            size="md"
            onClick={() => void handleInvite()}
            className="shrink-0"
          >
            {copied ? (
              <CheckIcon size={18} className="text-[#35c48b]" />
            ) : canShare ? (
              <ShareIcon size={18} />
            ) : (
              <CopyIcon size={18} />
            )}
            <span>{copied ? 'Copied link' : canShare ? 'Share invite' : 'Copy invite link'}</span>
          </Button>
        </div>

        {copyFailed ? (
          <TextField
            label="Invite link"
            value={shareUrl}
            readOnly
            hint="Could not copy automatically. Select the link and copy it."
            onFocus={(e) => e.currentTarget.select()}
          />
        ) : null}
      </Panel>

      <Panel className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold text-[#eef0ff]">Players</h2>
          <div className="flex flex-wrap items-center gap-2">
            {isHost && onShuffleSeats ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={seatBusy || room.players.length < 2}
                onClick={onShuffleSeats}
              >
                Shuffle seats
              </Button>
            ) : null}
            {isHost && supportsBots && onAddBot ? (
              <Button variant="secondary" size="sm" disabled={isFull || botBusy} onClick={onAddBot}>
                Add bot
              </Button>
            ) : null}
            <Badge variant={canStart ? 'success' : 'default'}>
              {room.players.length} / {maxPlayers}
            </Badge>
          </div>
        </div>

        <ol className="flex flex-col gap-2" data-testid="lobby-players">
          {room.players.map((player, index) => (
            <li
              key={player.id}
              className="flex items-center justify-between gap-2 rounded-[14px] border border-white/10 bg-[#141726]/80 px-2.5 py-1.5"
            >
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <PlayerChip
                  name={player.name}
                  isHost={player.id === room.host}
                  isBot={player.isBot}
                  connected={player.connected}
                  isSelf={player.id === playerId}
                  className="min-w-0 border-transparent bg-transparent px-0 py-1"
                />
                {player.score !== undefined ? (
                  <span className="shrink-0 text-xs font-semibold tabular-nums text-[#ffcf4a]">
                    {formatPoints(player.score)}
                  </span>
                ) : null}
              </div>
              {isHost && (onMoveSeat || (player.isBot ? onRemoveBot : onKick)) ? (
                <div className="flex shrink-0 items-center gap-0.5">
                  {onMoveSeat ? (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Move ${player.name} up`}
                        title={`Move ${player.name} up`}
                        disabled={seatBusy || index === 0}
                        onClick={() => onMoveSeat(player.id, -1)}
                        className="min-w-[40px] sm:min-w-[44px] px-1.5"
                      >
                        <ChevronRightIcon size={16} className="-rotate-90" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Move ${player.name} down`}
                        title={`Move ${player.name} down`}
                        disabled={seatBusy || index === room.players.length - 1}
                        onClick={() => onMoveSeat(player.id, 1)}
                        className="min-w-[40px] sm:min-w-[44px] px-1.5"
                      >
                        <ChevronRightIcon size={16} className="rotate-90" />
                      </Button>
                    </>
                  ) : null}
                  {(player.isBot ? onRemoveBot : player.id !== playerId ? onKick : undefined) ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Remove ${player.name}`}
                      title={`Remove ${player.name}`}
                      disabled={botBusy}
                      onClick={() => (player.isBot ? onRemoveBot : onKick)?.(player.id)}
                      className="min-w-[40px] sm:min-w-[44px] px-1.5"
                    >
                      <CloseIcon size={16} />
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ol>

        {!canStart ? (
          <p className="text-sm text-[#9aa3c7]">
            {minPlayers === maxPlayers
              ? `Need ${minPlayers} players to start a match.`
              : `Need at least ${minPlayers} players to start a match.`}
          </p>
        ) : null}

        {seatError ? (
          <p
            role="alert"
            className="rounded-[14px] border border-[#ff6b81]/45 bg-[#ff6b81]/15 px-4 py-3 text-sm font-medium text-[#ff9ead]"
          >
            {seatError}
          </p>
        ) : null}

        {botError ? (
          <p
            role="alert"
            className="rounded-[14px] border border-[#ff6b81]/45 bg-[#ff6b81]/15 px-4 py-3 text-sm font-medium text-[#ff9ead]"
          >
            {botError}
          </p>
        ) : null}
      </Panel>

      <Panel className="flex flex-col gap-3">
        <h2 className="font-display text-lg font-semibold text-[#eef0ff]">Settings</h2>
        {isHost && onUpdateSettings ? (
          <div className="flex flex-col gap-3">
            {room.gameId === 'challenge24' ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <TextField
                  label="Rounds"
                  type="text"
                  inputMode="numeric"
                  disabled={settingsBusy}
                  value={roundsInput}
                  onChange={(e) => setRoundsInput(e.target.value)}
                />
                <TextField
                  label="Max number"
                  type="text"
                  inputMode="numeric"
                  disabled={settingsBusy}
                  value={maxNumberInput}
                  onChange={(e) => setMaxNumberInput(e.target.value)}
                />
                <TextField
                  label="Turn seconds"
                  type="text"
                  inputMode="numeric"
                  placeholder="Off"
                  disabled={settingsBusy}
                  value={turnSecondsInput}
                  onChange={(e) => setTurnSecondsInput(e.target.value)}
                />
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3 text-sm text-[#cfd4f0]">
                <label className="flex min-h-[44px] cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    className="h-5 w-5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#ffcf4a]"
                    disabled={settingsBusy}
                    checked={turnTimerEnabled}
                    onChange={(e) => setTurnTimerEnabled(e.target.checked)}
                  />
                  Turn timer
                </label>
                {turnTimerEnabled ? (
                  <label className="flex items-center gap-2">
                    <input
                      type="text"
                      aria-label="Seconds per turn"
                      className="min-h-[44px] w-20 rounded border border-white/20 bg-transparent px-2 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#ffcf4a]"
                      disabled={settingsBusy}
                      inputMode="numeric"
                      value={turnSecondsInput}
                      onChange={(e) => setTurnSecondsInput(e.target.value)}
                    />
                    seconds
                  </label>
                ) : null}
              </div>
            )}
            {(inputError ?? settingsError) ? (
              <p
                role="alert"
                className="rounded-[14px] border border-[#ff6b81]/45 bg-[#ff6b81]/15 px-4 py-3 text-sm font-medium text-[#ff9ead]"
              >
                {inputError ?? settingsError}
              </p>
            ) : null}
            <div className="flex justify-end">
              <Button
                variant="secondary"
                size="sm"
                loading={settingsBusy}
                disabled={settingsBusy}
                onClick={handleSaveSettings}
              >
                Save settings
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-sm text-[#9aa3c7]">
            {room.gameId === 'challenge24'
              ? `Rounds: ${c24.rounds} · Max number: ${c24.maxNumber} · Turn timer: ${
                  currentTurnSeconds !== undefined ? `${currentTurnSeconds}s` : 'Off'
                }`
              : `Turn timer: ${currentTurnSeconds !== undefined ? `${currentTurnSeconds}s` : 'Off'}`}
          </p>
        )}
      </Panel>

      {startError ? (
        <p
          role="alert"
          className="rounded-[14px] border border-[#ff6b81]/45 bg-[#ff6b81]/15 px-4 py-3 text-sm font-medium text-[#ff9ead]"
        >
          {startError}
        </p>
      ) : null}

      {isHost && onUpdateSettings && unsaved ? (
        <p className="text-sm text-[#cfd4f0]">Unsaved changes. Save settings before starting.</p>
      ) : null}

      {isHost ? (
        <Button
          variant="primary"
          size="lg"
          fullWidth
          disabled={!canStart || Boolean(onUpdateSettings && unsaved) || settingsBusy}
          loading={starting}
          onClick={onStart}
        >
          Start game
        </Button>
      ) : (
        <Panel variant="inset" className="text-center text-sm text-[#9aa3c7]">
          Waiting for the host to start the game...
        </Panel>
      )}
    </div>
  );
}
