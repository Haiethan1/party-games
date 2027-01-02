import { ChatBubble } from './Chat.js';
import { BotDifficultySelect, formatBotDifficulty } from './BotDifficultySelect.js';
import { useEffect, useState } from 'react';
import { defaultGame, getGame } from '../games/registry.js';
import type { BotDifficulty, LobbyInfo } from '@party-games/platform';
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
  onAddBot?: (difficulty: BotDifficulty) => void;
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

function formatPoints(score: number): string {
  return `${score} ${Math.abs(score) === 1 ? 'point' : 'points'}`;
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
  const [botDifficulty, setBotDifficulty] = useState<BotDifficulty>('normal');
  const game = getGame(room.gameId) ?? defaultGame;
  const settings = game.lobby;
  const SettingsFields = settings.Fields;
  const currentTurnSeconds = room.turnMs ? Math.round(room.turnMs / 1000) : undefined;
  const [values, setValues] = useState(() => settings.initial(room.config, currentTurnSeconds));

  const settingsKey = `${room.gameId}:${JSON.stringify(room.config ?? null)}:${room.turnMs ?? ''}`;
  useEffect(() => {
    const nextTurnSec = room.turnMs ? Math.round(room.turnMs / 1000) : undefined;
    setValues(settings.initial(room.config, nextTurnSec));
  }, [settingsKey]);

  const inputError = settings.inputError(values);
  const unsaved = settings.unsaved(values, room.config, currentTurnSeconds);

  const handleSaveSettings = () => {
    if (!onUpdateSettings || inputError) return;
    onUpdateSettings(settings.savePayload(values));
  };
  const isPrivate = Boolean(room.password);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const shareUrl = `${window.location.origin}/r/${room.code}${room.password ? `#${room.password}` : ''}`;
  const { label, minPlayers, maxPlayers, supportsBots } = game;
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
    <div className="flex flex-col gap-4 pg-animate-fade-in lg:grid lg:grid-cols-2 lg:items-start">
      <div className="flex flex-col gap-4">
        <Panel variant="elevated" className="flex flex-col gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <Badge variant="primary">{label}</Badge>
              <h1 className="mt-2 font-display text-2xl sm:text-3xl font-bold tracking-tight text-(--pg-text)">
                Game Lobby
              </h1>
              <p className="mt-1 text-sm text-(--pg-text-muted)">
                {isPrivate
                  ? 'Private room — friends can join by invite link only.'
                  : 'Share the room code so friends can hop in.'}
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={onLeave}>
              Leave
            </Button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-[16px] border border-(--pg-overlay)/12 bg-(--pg-inset)/85 p-4">
            <div>
              <span className="text-xs font-medium uppercase tracking-wider text-(--pg-text-muted)">
                Room code
              </span>
              <p
                data-testid="lobby-room-code"
                className="mt-0.5 font-display text-3xl sm:text-4xl font-bold tracking-[0.22em] text-(--pg-accent-text)"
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
                <CheckIcon size={18} className="text-(--pg-success-icon)" />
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
            <h2 className="font-display text-lg font-semibold text-(--pg-text)">Players</h2>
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
                <div className="flex flex-wrap items-center gap-2">
                  <BotDifficultySelect
                    value={botDifficulty}
                    onChange={setBotDifficulty}
                    disabled={isFull || botBusy}
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={isFull || botBusy}
                    onClick={() => onAddBot(botDifficulty)}
                    className="min-h-[44px]"
                  >
                    Add bot
                  </Button>
                </div>
              ) : null}
              <Badge variant={canStart ? 'success' : 'default'}>
                {room.players.length} / {maxPlayers}
              </Badge>
            </div>
          </div>

          <p className="text-sm text-(--pg-text-muted)">
            Points carry over when you play again in this lobby. They reset in a new lobby, or if
            you leave and rejoin.
          </p>
          <ol className="flex flex-col gap-2" data-testid="lobby-players">
            {room.players.map((player, index) => (
              <li
                key={player.id}
                className="flex items-center justify-between gap-2 rounded-[14px] border border-(--pg-overlay)/10 bg-(--pg-inset)/80 px-2.5 py-1.5"
              >
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <div className="relative min-w-0">
                    <ChatBubble playerId={player.id} />
                    <PlayerChip
                      name={player.name}
                      avatar={player.avatar}
                      isHost={player.id === room.host}
                      isBot={player.isBot}
                      connected={player.connected}
                      isSelf={player.id === playerId}
                      className="min-w-0 border-transparent bg-transparent px-0 py-1"
                    />
                  </div>
                  {player.isBot ? (
                    <Badge variant="default">{formatBotDifficulty(player.difficulty)}</Badge>
                  ) : null}
                  {player.score !== undefined ? (
                    <span className="shrink-0 text-xs font-semibold tabular-nums text-(--pg-accent-text)">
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
            <p className="text-sm text-(--pg-text-muted)">
              {minPlayers === maxPlayers
                ? `Need ${minPlayers} players to start a match.`
                : `Need at least ${minPlayers} players to start a match.`}
            </p>
          ) : null}

          {seatError ? (
            <p
              role="alert"
              className="rounded-[14px] border border-(--pg-danger)/45 bg-(--pg-danger)/15 px-4 py-3 text-sm font-medium text-(--pg-danger-text)"
            >
              {seatError}
            </p>
          ) : null}

          {botError ? (
            <p
              role="alert"
              className="rounded-[14px] border border-(--pg-danger)/45 bg-(--pg-danger)/15 px-4 py-3 text-sm font-medium text-(--pg-danger-text)"
            >
              {botError}
            </p>
          ) : null}
        </Panel>
      </div>
      <div className="flex flex-col gap-4 lg:sticky lg:top-4">
        <Panel className="flex flex-col gap-3">
          <h2 className="font-display text-lg font-semibold text-(--pg-text)">Settings</h2>
          {isHost && onUpdateSettings ? (
            <div className="flex flex-col gap-3">
              <SettingsFields
                values={values}
                set={(key, value) => setValues((current) => ({ ...current, [key]: value }))}
                busy={settingsBusy}
              />
              {(inputError ?? settingsError) ? (
                <p
                  role="alert"
                  className="rounded-[14px] border border-(--pg-danger)/45 bg-(--pg-danger)/15 px-4 py-3 text-sm font-medium text-(--pg-danger-text)"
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
            <p className="text-sm text-(--pg-text-muted)">
              {settings.summary(room.config, currentTurnSeconds)}
            </p>
          )}
        </Panel>

        {startError ? (
          <p
            role="alert"
            className="rounded-[14px] border border-(--pg-danger)/45 bg-(--pg-danger)/15 px-4 py-3 text-sm font-medium text-(--pg-danger-text)"
          >
            {startError}
          </p>
        ) : null}

        {isHost && onUpdateSettings && unsaved ? (
          <p className="text-sm text-(--pg-text-secondary)">
            Unsaved changes. Save settings before starting.
          </p>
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
          <Panel variant="inset" className="text-center text-sm text-(--pg-text-muted)">
            Waiting for the host to start the game...
          </Panel>
        )}
      </div>
    </div>
  );
}
