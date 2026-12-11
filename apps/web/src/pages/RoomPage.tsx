import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { Challenge24View } from '@party-games/challenge24';
import type { LobbyInfo } from '@party-games/platform';
import {
  Badge,
  Button,
  ConnectionBanner,
  Panel,
  SpinnerIcon,
  TextField,
  ToastViewport,
  useToasts,
} from '@party-games/ui-kit';
import { Challenge24Screen } from '../components/Challenge24Screen.js';
import { GameOverScreen } from '../components/GameOverScreen.js';
import { LobbyView } from '../components/LobbyView.js';
import { useRoomSocket } from '../lib/RoomSocketContext.js';
import { emitAck, formatServerError } from '../lib/socket.js';
import { clearSeat, loadSeat, saveSeat } from '../lib/storage.js';

interface GameViewPayload {
  version: number;
  view: Challenge24View;
}

const MAX_NAME_LENGTH = 20;
const CONNECT_TIMEOUT_MS = 8000;
const CONNECT_ERROR_MESSAGE = 'Could not connect to server. Check your connection and try again.';

/** Room route handling seat reconnect, join-by-link prompt, lobby, gameplay, and game-over. */
export function RoomPage() {
  const { code: rawCode } = useParams<{ code: string }>();
  const navigate = useNavigate();
  const roomCode = (rawCode ?? '').trim().toUpperCase();
  const { socket, connected, everConnected } = useRoomSocket();
  const { toasts, pushToast, dismissToast } = useToasts();

  const [playerId, setPlayerId] = useState<string | null>(null);
  const [roomState, setRoomState] = useState<LobbyInfo | null>(null);
  const [gameView, setGameView] = useState<GameViewPayload | null>(null);
  const [bumpedPlayerId, setBumpedPlayerId] = useState<string | null>(null);

  const [resolvingSeat, setResolvingSeat] = useState(true);
  const [needsJoinPrompt, setNeedsJoinPrompt] = useState(false);
  const [joinName, setJoinName] = useState<string>(() => loadSeat()?.name ?? '');
  const [connectError, setConnectError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const roomStateRef = useRef<LobbyInfo | null>(null);
  roomStateRef.current = roomState;

  const resolvingSeatRef = useRef(resolvingSeat);
  resolvingSeatRef.current = resolvingSeat;

  const prevViewRef = useRef<{
    round: number;
    wins: Record<string, number>;
    over: boolean;
  } | null>(null);

  const bumpTimerRef = useRef<number | null>(null);
  const connectTimerRef = useRef<number | null>(null);
  const lastWinnerToastRef = useRef<string | null>(null);

  const clearConnectTimer = useCallback(() => {
    if (connectTimerRef.current !== null) {
      window.clearTimeout(connectTimerRef.current);
      connectTimerRef.current = null;
    }
  }, []);

  const scheduleConnectTimeout = useCallback(() => {
    clearConnectTimer();
    connectTimerRef.current = window.setTimeout(() => {
      connectTimerRef.current = null;
      if (!roomStateRef.current && resolvingSeatRef.current) {
        setConnectError(CONNECT_ERROR_MESSAGE);
        resolvingSeatRef.current = false;
        setResolvingSeat(false);
      }
    }, CONNECT_TIMEOUT_MS);
  }, [clearConnectTimer]);

  const attemptReconnect = useCallback(async () => {
    if (!roomCode) {
      setResolvingSeat(false);
      setNeedsJoinPrompt(true);
      return;
    }

    const stored = loadSeat();
    if (!stored || stored.code.toUpperCase() !== roomCode) {
      setResolvingSeat(false);
      setNeedsJoinPrompt(true);
      return;
    }

    const ack = await emitAck<{ code: string; playerId: string }>(socket, 'room:reconnect', {
      seatToken: stored.seatToken,
    });
    setResolvingSeat(false);

    if (ack.ok) {
      setPlayerId(ack.playerId);
      setNeedsJoinPrompt(false);
      setJoinError(null);
      return;
    }

    if (ack.error.code === 'invalid-token') {
      clearSeat();
      setPlayerId(null);
      setRoomState(null);
      setGameView(null);
      setNeedsJoinPrompt(true);
      return;
    }

    setJoinError(formatServerError(ack.error));
  }, [roomCode, socket]);

  // Listen to room:state and game:view updates for this room.
  useEffect(() => {
    prevViewRef.current = null;
    setRoomState(null);
    setGameView(null);
    setPlayerId(null);
    resolvingSeatRef.current = true;
    setResolvingSeat(true);
    setNeedsJoinPrompt(false);
    setConnectError(null);
    setJoinError(null);
    setStartError(null);

    const onRoomState = (info: LobbyInfo) => {
      if (info.code !== roomCode) {
        return;
      }
      setRoomState(info);
    };

    const onGameView = (payload: GameViewPayload) => {
      const prev = prevViewRef.current;
      if (prev) {
        for (const [pId, score] of Object.entries(payload.view.wins)) {
          const oldScore = prev.wins[pId] ?? 0;
          if (score > oldScore) {
            const winnerName =
              roomStateRef.current?.players.find((p) => p.id === pId)?.name ?? 'Someone';
            if (lastWinnerToastRef.current) {
              dismissToast(lastWinnerToastRef.current);
            }
            if (!payload.view.over) {
              lastWinnerToastRef.current = pushToast({
                title: `${winnerName} got it!`,
                variant: 'success',
              });
            }
            setBumpedPlayerId(pId);
            if (bumpTimerRef.current !== null) {
              window.clearTimeout(bumpTimerRef.current);
            }
            bumpTimerRef.current = window.setTimeout(() => {
              setBumpedPlayerId(null);
            }, 600);
            break;
          }
        }
      }
      prevViewRef.current = {
        round: payload.view.round,
        wins: { ...payload.view.wins },
        over: payload.view.over,
      };
      setGameView(payload);
    };

    const onConnect = () => {
      clearConnectTimer();
      setConnectError(null);
      resolvingSeatRef.current = true;
      setResolvingSeat(true);
      void attemptReconnect();
    };

    const onConnectError = () => {
      if (roomStateRef.current || !resolvingSeatRef.current) {
        return;
      }
      clearConnectTimer();
      setConnectError(CONNECT_ERROR_MESSAGE);
      resolvingSeatRef.current = false;
      setResolvingSeat(false);
    };

    socket.on('room:state', onRoomState);
    socket.on('game:view', onGameView);
    socket.on('connect', onConnect);
    socket.on('connect_error', onConnectError);

    if (socket.connected) {
      clearConnectTimer();
      void attemptReconnect();
    } else {
      scheduleConnectTimeout();
    }

    return () => {
      clearConnectTimer();
      socket.off('room:state', onRoomState);
      socket.off('game:view', onGameView);
      socket.off('connect', onConnect);
      socket.off('connect_error', onConnectError);
      if (bumpTimerRef.current !== null) {
        window.clearTimeout(bumpTimerRef.current);
      }
    };
  }, [
    attemptReconnect,
    clearConnectTimer,
    dismissToast,
    pushToast,
    roomCode,
    scheduleConnectTimeout,
    socket,
  ]);

  const handleRetryConnect = () => {
    setConnectError(null);
    setJoinError(null);
    resolvingSeatRef.current = true;
    setResolvingSeat(true);
    if (socket.connected) {
      clearConnectTimer();
      void attemptReconnect();
      return;
    }
    scheduleConnectTimeout();
    socket.connect();
  };

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = joinName.trim();
    if (trimmed.length < 1 || trimmed.length > MAX_NAME_LENGTH) {
      setJoinError(`Enter a name (1-${MAX_NAME_LENGTH} characters).`);
      return;
    }
    setJoinError(null);
    setJoining(true);
    const ack = await emitAck<{ code: string; playerId: string; seatToken: string }>(
      socket,
      'room:join',
      { code: roomCode, name: trimmed },
    );
    setJoining(false);

    if (!ack.ok) {
      setJoinError(formatServerError(ack.error));
      return;
    }

    saveSeat({ seatToken: ack.seatToken, code: ack.code, name: trimmed });
    setPlayerId(ack.playerId);
    setNeedsJoinPrompt(false);
  };

  const handleStartGame = async () => {
    setStartError(null);
    setStarting(true);
    const ack = await emitAck<Record<string, never>>(socket, 'room:start', {});
    setStarting(false);
    if (!ack.ok) {
      setStartError(formatServerError(ack.error));
    }
  };

  const handleSubmitAnswer = async (
    expression: string,
    expectedVersion: number,
  ): Promise<{ ok: boolean; errorMessage?: string }> => {
    const ack = await emitAck<{ version: number }>(socket, 'game:action', {
      action: { type: 'answer', expression },
      expectedVersion,
    });
    if (!ack.ok) {
      if (ack.error.code === 'rate-limited' || ack.error.code === 'stale') {
        const msg = formatServerError(ack.error);
        pushToast({ title: msg, variant: 'info' });
        return { ok: false, errorMessage: msg };
      }
      return { ok: false, errorMessage: ack.error.message };
    }
    return { ok: true };
  };

  const handleLeave = () => {
    clearSeat();
    void navigate('/');
  };

  const showDisconnectBanner =
    everConnected && !connected && (playerId !== null || roomState !== null);

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-3.5 px-3 py-4 sm:px-6 sm:py-6">
      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
      <ConnectionBanner visible={showDisconnectBanner} />

      {resolvingSeat && !roomState ? (
        <Panel variant="elevated" className="flex items-center justify-center gap-3 py-10">
          <SpinnerIcon size={22} className="text-[#7c5cff]" />
          <span className="text-sm font-medium text-[#9aa3c7]">
            Connecting to room {roomCode}...
          </span>
        </Panel>
      ) : needsJoinPrompt && !roomState ? (
        <Panel variant="elevated" className="flex flex-col gap-4 pg-animate-fade-in">
          <div className="flex items-center justify-between gap-2">
            <Badge variant="primary">Room {roomCode}</Badge>
            <Button variant="ghost" size="sm" onClick={() => void navigate('/')}>
              Back to Hub
            </Button>
          </div>
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#eef0ff]">
              Join Challenge 24
            </h1>
            <p className="mt-1 text-sm text-[#9aa3c7]">
              Enter your name to grab a seat in room {roomCode}.
            </p>
          </div>
          <form onSubmit={(e) => void handleJoinSubmit(e)} className="flex flex-col gap-3">
            <TextField
              label="Your name"
              placeholder="e.g. Sam"
              maxLength={MAX_NAME_LENGTH}
              value={joinName}
              error={joinError ?? undefined}
              disabled={joining}
              onChange={(e) => {
                setJoinName(e.target.value);
                if (joinError) {
                  setJoinError(null);
                }
              }}
            />
            <Button type="submit" variant="primary" size="lg" fullWidth loading={joining}>
              Join room
            </Button>
          </form>
        </Panel>
      ) : roomState && playerId ? (
        !roomState.started ? (
          <LobbyView
            room={roomState}
            playerId={playerId}
            onStart={() => void handleStartGame()}
            starting={starting}
            startError={startError}
            onCopied={() => pushToast({ title: 'Invite link copied!', variant: 'info' })}
            onLeave={handleLeave}
          />
        ) : gameView && gameView.view.over ? (
          <GameOverScreen
            room={roomState}
            playerId={playerId}
            view={gameView.view}
            onBackToHub={handleLeave}
          />
        ) : gameView ? (
          <Challenge24Screen
            room={roomState}
            playerId={playerId}
            view={gameView.view}
            version={gameView.version}
            bumpedPlayerId={bumpedPlayerId}
            onSubmitAnswer={handleSubmitAnswer}
          />
        ) : (
          <Panel variant="elevated" className="flex items-center justify-center gap-3 py-10">
            <SpinnerIcon size={22} className="text-[#7c5cff]" />
            <span className="text-sm font-medium text-[#9aa3c7]">Loading match...</span>
          </Panel>
        )
      ) : (
        <Panel variant="elevated" className="flex flex-col items-center gap-4 py-8 text-center">
          <div role="alert" className="flex flex-col gap-1.5">
            <h1 className="font-display text-xl font-bold text-[#eef0ff]">Unable to connect</h1>
            <p className="text-sm text-[#ff8fa0]">
              {connectError ?? joinError ?? 'Could not connect to room.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Button variant="primary" onClick={handleRetryConnect}>
              Try again
            </Button>
            <Link
              to="/"
              className="inline-flex min-h-[46px] items-center justify-center rounded-[14px] border border-white/15 bg-[#242a45] px-4 py-2.5 text-base font-semibold text-[#eef0ff] shadow-sm transition-all duration-150 ease-out hover:bg-[#2d3556] hover:border-white/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffcf4a]"
            >
              Back to hub
            </Link>
          </div>
        </Panel>
      )}
    </main>
  );
}
