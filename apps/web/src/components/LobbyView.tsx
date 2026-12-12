import { useState } from 'react';
import type { LobbyInfo } from '@party-games/platform';
import { Badge, Button, CheckIcon, CopyIcon, Panel, PlayerChip } from '@party-games/ui-kit';

export interface LobbyViewProps {
  room: LobbyInfo;
  playerId: string;
  onStart: () => void;
  starting: boolean;
  startError: string | null;
  onCopied: () => void;
  onLeave: () => void;
}

function getLobbyLimits(gameId: string): { label: string; minPlayers: number; maxPlayers: number } {
  if (gameId === 'thirteen') {
    return { label: '13', minPlayers: 4, maxPlayers: 4 };
  }
  return { label: 'Challenge 24', minPlayers: 2, maxPlayers: 8 };
}

/** Pre-game waiting room showing invite code, player roster, and host start controls. */
export function LobbyView({
  room,
  playerId,
  onStart,
  starting,
  startError,
  onCopied,
  onLeave,
}: LobbyViewProps) {
  const [copied, setCopied] = useState(false);
  const { label, minPlayers, maxPlayers } = getLobbyLimits(room.gameId);
  const isHost = room.host === playerId;
  const canStart = room.players.length >= minPlayers;

  const handleCopyInvite = async () => {
    const inviteUrl = `${window.location.origin}/r/${room.code}`;
    try {
      await navigator.clipboard.writeText(inviteUrl);
    } catch {
      // Clipboard API may be unavailable in non-secure contexts; still show feedback.
    }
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
            className="shrink-0"
          >
            {copied ? <CheckIcon size={18} className="text-[#35c48b]" /> : <CopyIcon size={18} />}
            <span>{copied ? 'Copied link' : 'Copy invite link'}</span>
          </Button>
        </div>
      </Panel>

      <Panel className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold text-[#eef0ff]">Players</h2>
          <Badge variant={canStart ? 'success' : 'default'}>
            {room.players.length} / {maxPlayers}
          </Badge>
        </div>

        <div className="flex flex-wrap gap-2.5" data-testid="lobby-players">
          {room.players.map((player) => (
            <PlayerChip
              key={player.id}
              name={player.name}
              isHost={player.id === room.host}
              connected={player.connected}
              isSelf={player.id === playerId}
            />
          ))}
        </div>

        {!canStart ? (
          <p className="text-sm text-[#9aa3c7]">
            {minPlayers === maxPlayers
              ? `Need ${minPlayers} players to start a match.`
              : `Need at least ${minPlayers} players to start a match.`}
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
