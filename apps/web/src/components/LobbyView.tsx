import { useState } from 'react';
import type { LobbyInfo } from '@party-games/platform';
import {
  Badge,
  Button,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  Panel,
  PlayerChip,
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
  botBusy?: boolean;
  botError?: string | null;
  /** Link to share: undefined means the plain room URL, null means not ready yet. */
  inviteUrl?: string | null | undefined;
  /** Set when making the link failed. */
  onRetryInvite?: (() => void) | undefined;
  onCopied: () => void;
  onLeave: () => void;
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
  botBusy = false,
  botError = null,
  inviteUrl,
  onRetryInvite,
  onCopied,
  onLeave,
}: LobbyViewProps) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const shareUrl = inviteUrl !== undefined ? inviteUrl : `${window.location.origin}/r/${room.code}`;
  const { label, minPlayers, maxPlayers, supportsBots } = getLobbyLimits(room.gameId);
  const isHost = room.host === playerId;
  const canStart = room.players.length >= minPlayers;
  const isFull = room.players.length >= maxPlayers;

  const handleCopyInvite = async () => {
    if (shareUrl === null) {
      onRetryInvite?.();
      return;
    }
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
              Share the room code so friends can hop in.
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
            onClick={() => void handleCopyInvite()}
            disabled={shareUrl === null && !onRetryInvite}
            className="shrink-0"
          >
            {copied ? <CheckIcon size={18} className="text-[#35c48b]" /> : <CopyIcon size={18} />}
            <span>
              {onRetryInvite ? 'Retry invite link' : copied ? 'Copied link' : 'Copy invite link'}
            </span>
          </Button>
        </div>

        {copyFailed && shareUrl !== null ? (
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
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold text-[#eef0ff]">Players</h2>
          <div className="flex items-center gap-2">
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

        <div className="flex flex-wrap gap-2.5" data-testid="lobby-players">
          {room.players.map((player) => (
            <div key={player.id} className="inline-flex items-center gap-1">
              <PlayerChip
                name={player.name}
                isHost={player.id === room.host}
                isBot={player.isBot}
                connected={player.connected}
                isSelf={player.id === playerId}
              />
              {isHost && player.isBot && onRemoveBot ? (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove ${player.name}`}
                  title={`Remove ${player.name}`}
                  disabled={botBusy}
                  onClick={() => onRemoveBot(player.id)}
                  className="min-w-[44px] px-2"
                >
                  <CloseIcon size={16} />
                </Button>
              ) : null}
            </div>
          ))}
        </div>

        {!canStart ? (
          <p className="text-sm text-[#9aa3c7]">
            {minPlayers === maxPlayers
              ? `Need ${minPlayers} players to start a match.`
              : `Need at least ${minPlayers} players to start a match.`}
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

      {startError ? (
        <p
          role="alert"
          className="rounded-[14px] border border-[#ff6b81]/45 bg-[#ff6b81]/15 px-4 py-3 text-sm font-medium text-[#ff9ead]"
        >
          {startError}
        </p>
      ) : null}

      {isHost ? (
        <Button
          variant="primary"
          size="lg"
          fullWidth
          disabled={!canStart}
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
