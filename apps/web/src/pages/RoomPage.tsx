import type { Avatar } from '@party-games/platform/avatars';
import { AvatarPicker } from '../components/AvatarPicker.js';
import { ChatProvider } from '../components/Chat.js';
import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { LobbyInfo, LobbyPlayerInfo } from '@party-games/platform';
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
import { AppHeader } from '../components/AppHeader.js';
import { LobbyView } from '../components/LobbyView.js';
import { useRoomSocket } from '../lib/RoomSocketContext.js';
import { emitAck, formatServerError } from '../lib/socket.js';
import {
  clearSeat,
  getClientId,
  getWatchName,
  getWatchAvatar,
  isWatching,
  loadSeat,
  loadSeats,
  saveSeat,
  setWatching,
} from '../lib/storage.js';
import { useWakeLock } from '../lib/useWakeLock.js';
import { getGame, getGameForView } from '../games/registry.js';
import type { GameAction, GameView, GameViewPayload } from '../games/types.js';
import type { Cue } from '../games/types.js';
import type { HandMotion } from '@party-games/thirteen';
import { playCues } from '../lib/sound.js';

const MAX_NAME_LENGTH = 24;
const CONNECT_TIMEOUT_MS = 8000;
const CONNECT_ERROR_MESSAGE = 'Could not connect to server. Check your connection and try again.';
const MAX_RECONNECT_RETRIES = 3;
const RECONNECT_RETRY_BASE_MS = 1000;

interface InFlightAction {
  action: GameAction;
  expectedVersion: number;
  baseView: GameView | null;
  playerId: string | null;
  status: 'pending' | 'unknown';
  resolve: (result: { ok: boolean; errorMessage?: string }) => void;
  settled: boolean;
}

function SpectatorRoster({ names }: { names?: string[] | undefined }) {
  if (!names?.length) return null;
  return (
    <details className="relative self-end whitespace-nowrap text-sm text-(--pg-text)">
      <summary className="cursor-pointer rounded px-2 py-1 focus-visible:outline-2 focus-visible:outline-(--pg-focus-ring)">
        {names.length} {names.length === 1 ? 'spectator' : 'spectators'}
      </summary>
      <ul
        aria-label="Spectators"
        className="absolute right-0 z-30 min-w-40 max-w-64 rounded border border-(--pg-border) bg-(--pg-surface-1) p-2 whitespace-normal shadow-lg"
      >
        {names.map((name, index) => (
          <li className="break-words" key={index}>
            {name}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Room route handling seat reconnect, join-by-link prompt, lobby, gameplay, and game-over. */
export function RoomPage() {
  const { code: rawCode } = useParams<{ code: string }>();
  const navigate = useNavigate();
  const roomCode = (rawCode ?? '').trim().toUpperCase();
  const { socket, connected, everConnected } = useRoomSocket();
  const { toasts, pushToast, dismissToast } = useToasts();

  const [announcement, setAnnouncement] = useState('');
  const [spectating, setSpectating] = useState(false);
  const [queueId, setQueueId] = useState<string | null>(null);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [queuePending, setQueuePending] = useState(false);
  const [standDownError, setStandDownError] = useState<string | null>(null);
  const [standDownPending, setStandDownPending] = useState(false);
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [roomState, setRoomState] = useState<LobbyInfo | null>(null);
  const [gameView, setGameView] = useState<GameViewPayload | null>(null);
  const [handMotions, setHandMotions] = useState<Record<string, HandMotion & { seq: number }>>({});
  const lastHandMotion = useRef<Pick<HandMotion, 'count' | 'raised'> | null>(null);
  const motionSeq = useRef(0);
  const [bumpedPlayerId, setBumpedPlayerId] = useState<string | null>(null);

  const [resolvingSeat, setResolvingSeat] = useState(true);
  const [needsJoinPrompt, setNeedsJoinPrompt] = useState(false);
  const [avatar, setAvatar] = useState<Avatar | undefined>(() =>
    isWatching(roomCode) ? getWatchAvatar(roomCode) : loadSeats()[0]?.avatar,
  );
  const [joinName, setJoinName] = useState<string>(() => loadSeats()[0]?.name ?? '');
  const [connectError, setConnectError] = useState<string | null>(null);
  const [peek, setPeek] = useState<{
    code: string;
    gameId: string;
    started: boolean;
    full: boolean;
  } | null>(null);
  const [peekError, setPeekError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [reconnectError, setReconnectError] = useState<string | null>(null);
  const [reconnectingSeat, setReconnectingSeat] = useState(false);
  const [reconnectRetryCount, setReconnectRetryCount] = useState(0);
  const [seatConfirmed, setSeatConfirmed] = useState(false);
  const [hasDisconnected, setHasDisconnected] = useState(false);
  const [actionUnknown, setActionUnknown] = useState(false);

  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [botBusy, setBotBusy] = useState(false);
  const [botError, setBotError] = useState<string | null>(null);
  const [seatBusy, setSeatBusy] = useState(false);
  const [seatError, setSeatError] = useState<string | null>(null);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [playingAgain, setPlayingAgain] = useState(false);
  const [playAgainError, setPlayAgainError] = useState<string | null>(null);

  const roomStateRef = useRef<LobbyInfo | null>(null);
  roomStateRef.current = roomState;

  const playerIdRef = useRef<string | null>(null);
  playerIdRef.current = playerId;
  const spectatingRef = useRef(spectating);
  spectatingRef.current = spectating;
  const [effectsOverlay, setEffectsOverlay] = useState<{ id: number; cues: Cue[] }>({
    id: 0,
    cues: [],
  });

  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  const resolvingSeatRef = useRef(resolvingSeat);
  resolvingSeatRef.current = resolvingSeat;

  const seatConfirmedRef = useRef(false);
  const hasDisconnectedRef = useRef(false);
  const disconnectedFromGameRef = useRef(false);
  const gameEndedWhileAwayRef = useRef(false);
  const gameViewRef = useRef<GameViewPayload | null>(null);
  const inFlightRef = useRef<InFlightAction | null>(null);
  const seatTokenRef = useRef<string | null>(null);

  const prevViewRef = useRef<GameView | null>(null);
  const sawLobbyRef = useRef(false);

  const setConfirmed = useCallback((value: boolean) => {
    seatConfirmedRef.current = value;
    setSeatConfirmed(value);
  }, []);

  const settleInFlight = useCallback((result: { ok: boolean; errorMessage?: string }) => {
    const current = inFlightRef.current;
    if (!current || current.settled) return;
    current.settled = true;
    inFlightRef.current = null;
    setActionUnknown(false);
    current.resolve(result);
  }, []);

  const reconcileInFlight = useCallback(() => {
    const current = inFlightRef.current;
    if (!current || current.settled || current.status !== 'unknown') return;
    const latest = gameViewRef.current;
    if (!latest) return;
    const game = getGameForView(latest.view);
    const sameGameBase = current.baseView !== null && game.room.isView(current.baseView);
    const movedOn =
      sameGameBase &&
      (Boolean(game.room.tableMovedOn?.(current.baseView, latest.view)) ||
        latest.version < current.expectedVersion ||
        (latest.version === current.expectedVersion &&
          JSON.stringify(latest.view) !== JSON.stringify(current.baseView)));
    if (latest.version !== current.expectedVersion || movedOn) {
      const proved =
        sameGameBase &&
        !movedOn &&
        game.room.confirmAction(current.baseView, latest.view, current.action, current.playerId);
      if (proved) {
        pushToast({ title: 'Your move went through.', variant: 'success' });
        settleInFlight({ ok: true });
      } else {
        const msg = 'The table has moved on - check it before trying again.';
        pushToast({ title: msg, variant: 'info' });
        settleInFlight({ ok: false, errorMessage: msg });
      }
      return;
    }
    const msg = 'Your move did not go through. You can try again.';
    pushToast({ title: msg, variant: 'info' });
    settleInFlight({ ok: false, errorMessage: msg });
  }, [pushToast, settleInFlight]);

  const leaveLostSeat = useCallback(() => {
    seatTokenRef.current = null;
    clearSeat(roomCode);
    hasDisconnectedRef.current = false;
    setHasDisconnected(false);
    setPlayerId(null);
    setRoomState(null);
    setGameView(null);
    gameViewRef.current = null;
    setJoinError(null);
    setReconnectError(null);
    setReconnectRetryCount(0);
    // Kicked while offline, lost local seat, and swept room all end up here; the wording must fit any.
    void navigateRef.current('/', {
      replace: true,
      state: {
        notice:
          'You can no longer return to your seat — the room has closed, or you are no longer in it.',
      },
    });
  }, [roomCode]);

  const bumpTimerRef = useRef<number | null>(null);
  const connectTimerRef = useRef<number | null>(null);
  const reconnectRetryTimerRef = useRef<number | null>(null);
  const reconnectSeqRef = useRef(0);
  const lastWinnerToastRef = useRef<string | null>(null);

  const clearConnectTimer = useCallback(() => {
    if (connectTimerRef.current !== null) {
      window.clearTimeout(connectTimerRef.current);
      connectTimerRef.current = null;
    }
  }, []);

  const clearReconnectRetryTimer = useCallback(() => {
    if (reconnectRetryTimerRef.current !== null) {
      window.clearTimeout(reconnectRetryTimerRef.current);
      reconnectRetryTimerRef.current = null;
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

  const attemptReconnect = useCallback(
    async (retryIndex = 0) => {
      clearReconnectRetryTimer();
      const seq = ++reconnectSeqRef.current;

      if (!roomCode) {
        setResolvingSeat(false);
        setNeedsJoinPrompt(true);
        return;
      }

      const retryLater = () => {
        setReconnectRetryCount(retryIndex);
        const delayMs = RECONNECT_RETRY_BASE_MS * 2 ** retryIndex;
        reconnectRetryTimerRef.current = window.setTimeout(() => {
          reconnectRetryTimerRef.current = null;
          if (seq !== reconnectSeqRef.current) {
            return;
          }
          void attemptReconnect(retryIndex + 1);
        }, delayMs);
      };

      if (isWatching(roomCode)) {
        setReconnectingSeat(true);
        const ack = await emitAck<{ code: string }>(socket, 'room:watch', {
          code: roomCode,
          password: window.location.hash.slice(1),
          clientId: getClientId(),
          ...(getWatchName(roomCode) ? { name: getWatchName(roomCode) } : {}),
        });
        if (seq !== reconnectSeqRef.current) return;
        setReconnectingSeat(false);
        setResolvingSeat(false);
        if (ack.ok) {
          setSpectating(true);
          setNeedsJoinPrompt(false);
          setJoinError(null);
          setReconnectError(null);
          setReconnectRetryCount(0);
          hasDisconnectedRef.current = false;
          setHasDisconnected(false);
          setConfirmed(true);
          if (gameEndedWhileAwayRef.current) {
            gameEndedWhileAwayRef.current = false;
            disconnectedFromGameRef.current = false;
            pushToast({ title: 'The game ended while you were away.', variant: 'info' });
          } else {
            disconnectedFromGameRef.current = false;
          }
        } else if (
          ['rate-limited', 'timeout'].includes(ack.error.code) &&
          retryIndex < MAX_RECONNECT_RETRIES
        ) {
          setConfirmed(false);
          // Passing trouble: stay a spectator and ask again.
          const message = formatServerError(ack.error);
          if (roomStateRef.current) setReconnectError(message);
          else setJoinError(message);
          retryLater();
        } else {
          setConfirmed(false);
          setWatching(roomCode, false);
          setSpectating(false);
          setReconnectError(null);
          setReconnectRetryCount(0);
          setRoomState(null);
          setGameView(null);
          gameViewRef.current = null;
          setNeedsJoinPrompt(true);
          setJoinError(formatServerError(ack.error));
        }
        return;
      }
      const seatToken = loadSeat(roomCode)?.seatToken ?? seatTokenRef.current;
      if (!seatToken) {
        settleInFlight({ ok: false, errorMessage: 'You are no longer seated in this room.' });
        if (playerIdRef.current !== null || roomStateRef.current !== null) {
          setConfirmed(false);
          leaveLostSeat();
          return;
        }
        setResolvingSeat(false);
        setNeedsJoinPrompt(true);
        return;
      }
      seatTokenRef.current = seatToken;

      setReconnectingSeat(true);
      const ack = await emitAck<{ code: string; playerId: string }>(socket, 'room:reconnect', {
        seatToken,
      });

      if (seq !== reconnectSeqRef.current) {
        return;
      }

      setReconnectingSeat(false);
      setResolvingSeat(false);

      if (ack.ok) {
        if (lastHandMotion.current) socket.emit('hand:motion', lastHandMotion.current);
        const wasDisconnected = hasDisconnectedRef.current;
        hasDisconnectedRef.current = false;
        setHasDisconnected(false);
        setConfirmed(true);
        setPlayerId(ack.playerId);
        setNeedsJoinPrompt(false);
        setJoinError(null);
        setReconnectError(null);
        setReconnectRetryCount(0);
        if (gameEndedWhileAwayRef.current) {
          gameEndedWhileAwayRef.current = false;
          disconnectedFromGameRef.current = false;
          settleInFlight({ ok: false, errorMessage: 'The game ended while you were away.' });
          pushToast({
            title: 'The game ended while you were away. You still have your seat.',
            variant: 'info',
          });
        } else {
          disconnectedFromGameRef.current = false;
          if (wasDisconnected) {
            pushToast({ title: 'Back in your seat', variant: 'success' });
          }
          reconcileInFlight();
        }
        return;
      }

      if (ack.error.code === 'invalid-token') {
        setConfirmed(false);
        settleInFlight({ ok: false, errorMessage: 'You can no longer return to your seat.' });
        const flagged = roomStateRef.current?.players.find(
          (p) => p.id === playerIdRef.current && p.steppingDown,
        );
        if (flagged) {
          const name = flagged.name;
          const password = roomStateRef.current?.password;
          if (password && !window.location.hash)
            window.history.replaceState(null, '', `#${password}`);
          seatTokenRef.current = null;
          clearSeat(roomCode);
          setWatching(roomCode, true, name, flagged.avatar);
          setAvatar(flagged.avatar);
          playerIdRef.current = null;
          spectatingRef.current = true;
          setPlayerId(null);
          setSpectating(true);
          setJoinName(name);
          void attemptReconnect(0);
          return;
        }
        leaveLostSeat();
        return;
      }

      setConfirmed(false);
      const errorMessage = formatServerError(ack.error);
      if (roomStateRef.current !== null || playerIdRef.current !== null) {
        setReconnectError(errorMessage);
      } else {
        setJoinError(errorMessage);
      }

      if (retryIndex < MAX_RECONNECT_RETRIES) {
        retryLater();
      } else {
        setReconnectRetryCount(MAX_RECONNECT_RETRIES);
      }
    },
    [
      clearReconnectRetryTimer,
      leaveLostSeat,
      pushToast,
      reconcileInFlight,
      roomCode,
      setConfirmed,
      settleInFlight,
      socket,
    ],
  );

  // Listen to room:state and game:view updates for this room.
  useEffect(() => {
    clearReconnectRetryTimer();
    reconnectSeqRef.current += 1;
    prevViewRef.current = null;
    sawLobbyRef.current = false;
    gameViewRef.current = null;
    hasDisconnectedRef.current = false;
    disconnectedFromGameRef.current = false;
    gameEndedWhileAwayRef.current = false;
    setConfirmed(false);
    setHasDisconnected(false);
    settleInFlight({ ok: false, errorMessage: 'Action cancelled.' });
    setAnnouncement('');
    setQueueId(null);
    setQueueError(null);
    setStandDownError(null);
    roomStateRef.current = null;
    setRoomState(null);
    setGameView(null);
    setHandMotions({});
    lastHandMotion.current = null;
    seatTokenRef.current = null;
    playerIdRef.current = null;
    setPlayerId(null);
    setSpectating(false);
    resolvingSeatRef.current = true;
    setResolvingSeat(true);
    setNeedsJoinPrompt(false);
    setConnectError(null);
    setJoinError(null);
    setReconnectError(null);
    setReconnectingSeat(false);
    setReconnectRetryCount(0);
    setStartError(null);
    setBotError(null);
    setSeatError(null);
    setSettingsError(null);
    setPlayAgainError(null);

    const onRoomState = (info: LobbyInfo) => {
      if (info.code !== roomCode) {
        return;
      }
      setStandDownError(null);
      if (!info.started) {
        if (
          !seatConfirmedRef.current &&
          (disconnectedFromGameRef.current || (prevViewRef.current && !prevViewRef.current.over))
        ) {
          gameEndedWhileAwayRef.current = true;
        }
        settleInFlight({ ok: false, errorMessage: 'The game ended.' });
        sawLobbyRef.current = true;
        setGameView(null);
        gameViewRef.current = null;
        setHandMotions({});
        lastHandMotion.current = null;
        prevViewRef.current = null;
        setAnnouncement('');
        lastWinnerToastRef.current = null;
        setBumpedPlayerId(null);
        setPlayAgainError(null);
      } else {
        gameEndedWhileAwayRef.current = false;
        setSeatError(null);
        setSettingsError(null);
      }
      setQueueId((id) => (id && !info.queue?.some((entry) => entry.id === id) ? null : id));
      setRoomState(info);
    };

    const onGameView = (payload: GameViewPayload) => {
      const game = getGameForView(payload.view);
      const previous = prevViewRef.current;
      if (previous?.over && !payload.view.over) {
        setHandMotions({});
        lastHandMotion.current = null;
      }
      const names = new Map((roomStateRef.current?.players ?? []).map((p) => [p.id, p.name]));
      const effects = game.room.update(
        previous && game.room.isView(previous) ? previous : null,
        payload.view,
        names,
        spectatingRef.current ? null : playerIdRef.current,
        sawLobbyRef.current,
      );
      sawLobbyRef.current = false;
      if (effects.announcement !== undefined) setAnnouncement(effects.announcement);
      if (effects.cues?.length) {
        playCues(effects.cues);
        setEffectsOverlay((previous) => ({ id: previous.id + 1, cues: effects.cues ?? [] }));
      }
      for (const toast of effects.toasts ?? []) pushToast(toast);
      if (effects.winner) {
        if (lastWinnerToastRef.current) dismissToast(lastWinnerToastRef.current);
        if (effects.winner.toast) lastWinnerToastRef.current = pushToast(effects.winner.toast);
        setBumpedPlayerId(effects.winner.playerId);
        if (bumpTimerRef.current !== null) window.clearTimeout(bumpTimerRef.current);
        bumpTimerRef.current = window.setTimeout(() => setBumpedPlayerId(null), 600);
      }
      prevViewRef.current = payload.view;
      gameViewRef.current = payload;
      setGameView(payload);
    };

    const onHandMotion = ({
      playerId: id,
      count,
      raised,
      move,
    }: HandMotion & { playerId: string }) => {
      const seq = ++motionSeq.current;
      setHandMotions((previous) => ({
        ...previous,
        [id]: { count, raised, ...(move ? { move } : {}), seq },
      }));
      if (move)
        window.setTimeout(
          () =>
            setHandMotions((previous) => {
              const current = previous[id];
              if (!current || current.seq !== seq) return previous;
              return { ...previous, [id]: { count: current.count, raised: current.raised, seq } };
            }),
          500,
        );
    };

    const onConnect = () => {
      clearConnectTimer();
      setConnectError(null);
      setReconnectError(null);
      if (!roomStateRef.current && !playerIdRef.current) {
        resolvingSeatRef.current = true;
        setResolvingSeat(true);
      } else {
        setConfirmed(false);
      }
      void attemptReconnect(0);
    };

    const onDisconnect = () => {
      setQueueId(null);
      clearReconnectRetryTimer();
      reconnectSeqRef.current += 1;
      setReconnectingSeat(false);
      if (roomStateRef.current !== null || playerIdRef.current !== null) {
        hasDisconnectedRef.current = true;
        setHasDisconnected(true);
        if (roomStateRef.current?.started && prevViewRef.current && !prevViewRef.current.over) {
          disconnectedFromGameRef.current = true;
        }
      }
      setConfirmed(false);
      const inFlight = inFlightRef.current;
      if (inFlight && !inFlight.settled && inFlight.status === 'pending') {
        inFlight.status = 'unknown';
        setActionUnknown(true);
      }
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

    // The host kicked this player, or they left from another tab.
    const onRoomLeft = (info: { code: string; reason?: string }) => {
      if (info.code !== roomCode) return;
      settleInFlight({ ok: false, errorMessage: 'You left the room.' });
      seatTokenRef.current = null;
      clearSeat(roomCode);
      setWatching(roomCode, false);
      void navigateRef.current('/', {
        replace: true,
        state:
          info.reason === 'kicked'
            ? { notice: 'You were removed by the host.' }
            : info.reason === 'closed'
              ? { notice: 'That room has closed.' }
              : null,
      });
    };

    const onSeated = (
      seat: {
        code: string;
        playerId: string;
        seatToken: string;
        name: string;
        avatar?: Avatar;
      },
      ack: () => void,
    ) => {
      if (seat.code !== roomCode) return;
      setWatching(roomCode, false);
      seatTokenRef.current = seat.seatToken;
      saveSeat(seat);
      ack();
      playerIdRef.current = seat.playerId;
      spectatingRef.current = false;
      setPlayerId(seat.playerId);
      setSpectating(false);
      setConfirmed(true);
      hasDisconnectedRef.current = false;
      setHasDisconnected(false);
      setQueueId(null);
      setQueueError(null);
      setStandDownError(null);
    };
    const onSteppedDown = (seat: {
      code: string;
      playerId: string;
      name: string;
      avatar?: Avatar;
    }) => {
      if (seat.code !== roomCode) return;
      clearReconnectRetryTimer();
      reconnectSeqRef.current += 1;
      setReconnectingSeat(false);
      setReconnectError(null);
      setReconnectRetryCount(0);
      hasDisconnectedRef.current = false;
      setHasDisconnected(false);
      setConfirmed(true);
      settleInFlight({ ok: false, errorMessage: 'You stepped down from your seat.' });
      const password = roomStateRef.current?.password;
      if (password && !window.location.hash) window.history.replaceState(null, '', `#${password}`);
      seatTokenRef.current = null;
      clearSeat(roomCode);
      setWatching(roomCode, true, seat.name, seat.avatar);
      playerIdRef.current = null;
      spectatingRef.current = true;
      setPlayerId(null);
      setSpectating(true);
      setJoinName(seat.name);
      setAvatar(seat.avatar);
      setStandDownError(null);
    };
    socket.on('room:steppedDown', onSteppedDown);
    socket.on('room:seated', onSeated);
    socket.on('room:left', onRoomLeft);
    socket.on('room:state', onRoomState);
    socket.on('game:view', onGameView);
    socket.on('hand:motion', onHandMotion);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);

    if (socket.connected) {
      clearConnectTimer();
      void attemptReconnect(0);
    } else {
      scheduleConnectTimeout();
    }

    return () => {
      settleInFlight({ ok: false, errorMessage: 'Action cancelled.' });
      if (spectatingRef.current) socket.emit('queue:leave', {});
      clearConnectTimer();
      clearReconnectRetryTimer();
      reconnectSeqRef.current += 1;
      socket.off('room:seated', onSeated);
      socket.off('room:steppedDown', onSteppedDown);
      socket.off('room:left', onRoomLeft);
      socket.off('room:state', onRoomState);
      socket.off('game:view', onGameView);
      socket.off('hand:motion', onHandMotion);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      if (bumpTimerRef.current !== null) {
        window.clearTimeout(bumpTimerRef.current);
      }
    };
  }, [
    attemptReconnect,
    clearConnectTimer,
    clearReconnectRetryTimer,
    dismissToast,
    pushToast,
    roomCode,
    scheduleConnectTimeout,
    setConfirmed,
    settleInFlight,
    socket,
  ]);

  const handleRetryConnect = () => {
    setConnectError(null);
    setJoinError(null);
    resolvingSeatRef.current = true;
    setResolvingSeat(true);
    if (socket.connected) {
      clearConnectTimer();
      void attemptReconnect(0);
      return;
    }
    scheduleConnectTimeout();
    socket.connect();
  };

  const handleRetryReconnect = () => {
    setReconnectRetryCount(0);
    if (socket.connected) {
      void attemptReconnect(0);
      return;
    }
    socket.connect();
  };

  useEffect(() => {
    if (!needsJoinPrompt || roomState !== null || playerId !== null || spectating) return;
    let current = true;
    setPeek(null);
    setPeekError(null);
    void emitAck<{ gameId: string; started: boolean; full: boolean }>(socket, 'room:peek', {
      code: roomCode,
      password: window.location.hash.slice(1),
      clientId: getClientId(),
    }).then((ack) => {
      if (!current) return;
      if (ack.ok)
        setPeek((current) => ({
          code: roomCode,
          gameId: ack.gameId,
          started: ack.started,
          full: ack.full || (current?.code === roomCode && current.full),
        }));
      else if (['wrong-password', 'not-found', 'removed'].includes(ack.error.code)) {
        setPeekError(formatServerError(ack.error));
      }
    });
    return () => {
      current = false;
    };
  }, [needsJoinPrompt, roomCode, socket, roomState, playerId, spectating]);

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (peek?.code === roomCode && peek.full) {
      await handleWatch();
      return;
    }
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
      // A private room's password rides in the link's #fragment, which never reaches a server log.
      {
        code: roomCode,
        name: trimmed,
        ...(avatar ? { avatar } : {}),
        password: window.location.hash.slice(1),
        clientId: getClientId(),
      },
    );
    setJoining(false);

    if (!ack.ok) {
      if (ack.error.code === 'room-full') {
        setPeek((current) => ({
          code: roomCode,
          gameId: current?.gameId ?? '',
          started: current?.started ?? false,
          full: true,
        }));
      }
      setJoinError(formatServerError(ack.error));
      return;
    }

    setSpectating(false);
    seatTokenRef.current = ack.seatToken;
    saveSeat({
      seatToken: ack.seatToken,
      code: ack.code,
      name: trimmed,
      ...(avatar ? { avatar } : {}),
    });
    setPlayerId(ack.playerId);
    setConfirmed(true);
    setNeedsJoinPrompt(false);
  };

  const handleWatch = async () => {
    setJoinError(null);
    setJoining(true);
    const name = joinName.trim();
    const ack = await emitAck<{ code: string }>(socket, 'room:watch', {
      code: roomCode,
      password: window.location.hash.slice(1),
      clientId: getClientId(),
      ...(name ? { name } : {}),
    });
    setJoining(false);
    if (!ack.ok) {
      setJoinError(formatServerError(ack.error));
      return;
    }
    setWatching(roomCode, true, name, avatar);
    setSpectating(true);
    setConfirmed(true);
    setNeedsJoinPrompt(false);
  };

  const handleQueue = async () => {
    if (!seatConfirmedRef.current) return;
    setQueueError(null);
    setQueuePending(true);
    try {
      const ack = queueId
        ? await emitAck<Record<string, never>>(socket, 'queue:leave', {})
        : await emitAck<{ id: string }>(socket, 'queue:join', {
            name: joinName.trim(),
            ...(avatar ? { avatar } : {}),
          });
      if (!ack.ok) {
        setQueueError(formatServerError(ack.error));
        return;
      }
      if ('id' in ack && spectatingRef.current) setQueueId(ack.id as string);
      else setQueueId(null);
    } finally {
      setQueuePending(false);
    }
  };

  const handleStartGame = async () => {
    if (!seatConfirmedRef.current) return;
    setStartError(null);
    setStarting(true);
    const ack = await emitAck<Record<string, never>>(socket, 'room:start', {});
    setStarting(false);
    if (!ack.ok) {
      setStartError(formatServerError(ack.error));
    }
  };

  const handleAddBot = async () => {
    if (!seatConfirmedRef.current) return;
    setBotError(null);
    setBotBusy(true);
    const ack = await emitAck<{ bot: LobbyPlayerInfo }>(socket, 'room:addBot', {});
    setBotBusy(false);
    if (!ack.ok) {
      setBotError(formatServerError(ack.error));
    }
  };

  const handleRemoveBot = async (botPlayerId: string) => {
    if (!seatConfirmedRef.current) return;
    setBotError(null);
    setBotBusy(true);
    const ack = await emitAck<Record<string, never>>(socket, 'room:removeBot', { botPlayerId });
    setBotBusy(false);
    if (!ack.ok) {
      setBotError(formatServerError(ack.error));
    }
  };

  const handleKick = async (targetId: string) => {
    if (!seatConfirmedRef.current) return;
    setBotError(null);
    setBotBusy(true);
    const ack = await emitAck<Record<string, never>>(socket, 'room:kick', { playerId: targetId });
    setBotBusy(false);
    if (!ack.ok) {
      setBotError(formatServerError(ack.error));
    }
  };

  const handleShuffleSeats = async () => {
    if (!seatConfirmedRef.current) return;
    setSeatError(null);
    setSeatBusy(true);
    const ack = await emitAck<Record<string, never>>(socket, 'room:shuffleSeats', {});
    setSeatBusy(false);
    if (!ack.ok) {
      setSeatError(formatServerError(ack.error));
    }
  };

  const handleMoveSeat = async (targetPlayerId: string, offset: -1 | 1) => {
    if (!seatConfirmedRef.current) return;
    setSeatError(null);
    setSeatBusy(true);
    const ack = await emitAck<Record<string, never>>(socket, 'room:moveSeat', {
      playerId: targetPlayerId,
      offset,
    });
    setSeatBusy(false);
    if (!ack.ok) {
      setSeatError(formatServerError(ack.error));
    }
  };

  const handleUpdateSettings = async (settings: {
    config?: Record<string, unknown>;
    turnSeconds?: number;
  }) => {
    if (!seatConfirmedRef.current) return;
    setSettingsError(null);
    setSettingsBusy(true);
    const ack = await emitAck<Record<string, never>>(socket, 'room:settings', settings);
    setSettingsBusy(false);
    if (!ack.ok) {
      setSettingsError(formatServerError(ack.error));
    }
  };

  const handlePlayAgain = async () => {
    if (!seatConfirmedRef.current) return;
    setPlayAgainError(null);
    setPlayingAgain(true);
    const ack = await emitAck<Record<string, never>>(socket, 'room:playAgain', {});
    setPlayingAgain(false);
    if (!ack.ok) {
      setPlayAgainError(formatServerError(ack.error));
    }
  };

  const submitGameAction = (
    action: GameAction,
    expectedVersion: number,
  ): Promise<{ ok: boolean; errorMessage?: string }> => {
    if (!seatConfirmedRef.current) {
      return Promise.resolve({
        ok: false,
        errorMessage: 'Reconnecting — wait until you are back in your seat.',
      });
    }
    if (inFlightRef.current && !inFlightRef.current.settled) {
      return Promise.resolve({
        ok: false,
        errorMessage: 'Wait for your previous move to finish.',
      });
    }

    let resolveEntry!: (result: { ok: boolean; errorMessage?: string }) => void;
    const promise = new Promise<{ ok: boolean; errorMessage?: string }>((resolve) => {
      resolveEntry = resolve;
    });
    const entry: InFlightAction = {
      action,
      expectedVersion,
      baseView: gameViewRef.current?.view ?? null,
      playerId: playerIdRef.current,
      status: 'pending',
      resolve: resolveEntry,
      settled: false,
    };
    inFlightRef.current = entry;

    void emitAck<{ version: number }>(socket, 'game:action', {
      action,
      expectedVersion,
    }).then((ack) => {
      if (inFlightRef.current !== entry || entry.settled || entry.status !== 'pending') {
        return;
      }
      if (ack.ok) {
        settleInFlight({ ok: true });
        return;
      }
      if (ack.error.code === 'timeout') {
        entry.status = 'unknown';
        setActionUnknown(true);
        setConfirmed(false);
        if (socket.connected) {
          void attemptReconnect(0);
        }
        return;
      }
      const msg = formatServerError(ack.error);
      if (ack.error.code === 'not-in-room') {
        settleInFlight({
          ok: false,
          errorMessage:
            'Your move was not accepted. Wait until you are back in your seat, then try again.',
        });
        setConfirmed(false);
        if (socket.connected) {
          void attemptReconnect(0);
        }
        return;
      }
      if (ack.error.code === 'rate-limited' || ack.error.code === 'stale') {
        pushToast({ title: msg, variant: 'info' });
      }
      settleInFlight({ ok: false, errorMessage: msg });
    });

    return promise;
  };

  const handleCancelGame = (skipping: boolean) => {
    if (!seatConfirmedRef.current) return;
    if (!skipping && !window.confirm('Cancel the game for everyone and go back to the lobby?'))
      return;
    void emitAck(socket, 'room:cancel', {}).then((ack) => {
      if (!ack.ok) pushToast({ title: formatServerError(ack.error), variant: 'info' });
    });
  };

  const renderStandDown = (room: LobbyInfo, compact = false) => {
    if (spectating || isWaiting || !(room.queue?.length || room.spectators?.length || steppingDown))
      return null;
    const label = steppingDown
      ? 'Keep my seat'
      : room.started
        ? 'Give up seat after this game'
        : 'Give up my seat';
    return (
      <Button
        size="sm"
        variant={compact ? 'ghost' : 'primary'}
        aria-label={
          compact ? (steppingDown ? 'Keep seat' : 'Step down after this game') : undefined
        }
        disabled={standDownPending || !seatConfirmed}
        onClick={() =>
          void (async () => {
            if (!seatConfirmedRef.current) return;
            setStandDownPending(true);
            setStandDownError(null);
            try {
              const ack = await emitAck<Record<string, never>>(socket, 'room:standDown', {
                down: !steppingDown,
              });
              if (!ack.ok) setStandDownError(formatServerError(ack.error));
            } finally {
              setStandDownPending(false);
            }
          })()
        }
      >
        {compact ? (steppingDown ? 'Keep seat' : 'Step down') : label}
      </Button>
    );
  };

  /** Quit, or skip the wait for a player who dropped: either way the game is cancelled with no points. */
  const renderCancelBar = (room: LobbyInfo, compact = false) => {
    const gone = room.players.filter((p) => !p.isBot && !p.connected).map((p) => p.name);
    return (
      <div
        className={`flex flex-wrap items-center justify-end gap-2 text-sm ${compact ? (room.spectators?.length ? 'ml-auto' : '') : 'p-2'}`}
      >
        {gone.length > 0 ? (
          <span role="status">
            {gone.join(', ')} disconnected. The game is cancelled if they do not come back.
          </span>
        ) : null}
        {compact ? renderStandDown(room, true) : null}
        <Button
          variant="ghost"
          size="sm"
          disabled={!seatConfirmed}
          onClick={() => handleCancelGame(gone.length > 0)}
        >
          {gone.length > 0 ? 'Skip the wait' : 'Quit to lobby'}
        </Button>
        {compact && room.spectators?.length ? <SpectatorRoster names={room.spectators} /> : null}
      </div>
    );
  };

  const withCancelBar = (room: LobbyInfo, screen: ReactNode) => (
    <>
      {renderCancelBar(room)}
      {screen}
    </>
  );

  const handleLeave = () => {
    clearReconnectRetryTimer();
    reconnectSeqRef.current += 1;
    // A spectator holds no seat; one saved here belongs to another tab.
    if (!spectating) {
      seatTokenRef.current = null;
      clearSeat(roomCode);
    }
    setWatching(roomCode, false);
    socket.emit('room:leave', {}, () => {});
    void navigate('/');
  };

  const renderStartedGame = (room: LobbyInfo, selfId: string, payload: GameViewPayload) => {
    const game = getGameForView(payload.view);
    const Screen = payload.view.over ? game.room.GameOver : game.room.Screen;
    const screen = (
      <Screen
        room={room}
        spectating={spectating}
        playerId={selfId}
        view={payload.view}
        version={payload.version}
        handMotions={handMotions}
        onHandMotion={(motion) => {
          lastHandMotion.current = { count: motion.count, raised: motion.raised };
          socket.emit('hand:motion', motion);
        }}
        bumpedPlayerId={bumpedPlayerId}
        seatConfirmed={seatConfirmed}
        onAction={submitGameAction}
        onPlayAgain={() => void handlePlayAgain()}
        playingAgain={playingAgain}
        playAgainError={playAgainError}
        onBackToHub={handleLeave}
      />
    );
    return payload.view.over || spectating || isThirteenActive
      ? screen
      : withCancelBar(room, screen);
  };

  const inRoomOrSeen = playerId !== null || roomState !== null;
  const isOffline = (everConnected && !connected) || (hasDisconnected && !socket.connected);
  const showDisconnectBanner =
    inRoomOrSeen &&
    ((everConnected && !connected) ||
      (hasDisconnected && !seatConfirmed && reconnectError === null));
  const showReconnectRetryBanner = !showDisconnectBanner && reconnectError !== null && inRoomOrSeen;
  const showActionCheckingBanner =
    inRoomOrSeen && !showDisconnectBanner && !showReconnectRetryBanner && actionUnknown;
  const disconnectDescription = isOffline
    ? actionUnknown
      ? 'Showing the last confirmed table. Checking whether your last move went through once reconnected.'
      : 'Showing the last confirmed table. Actions are paused until you reconnect.'
    : actionUnknown
      ? 'Confirming your seat and checking whether your last move went through. Showing the last confirmed table.'
      : spectating
        ? 'Rejoining the room. Showing the last confirmed table.'
        : 'Confirming your seat. Showing the last confirmed table.';
  const autoRetriesExhausted = reconnectRetryCount >= MAX_RECONNECT_RETRIES;
  const isWaiting = Boolean(roomState?.waiting?.some((p) => p.id === playerId));
  const steppingDown = Boolean(roomState?.players.find((p) => p.id === playerId)?.steppingDown);
  const isWideActive = Boolean(
    !isWaiting &&
    roomState?.started &&
    gameView &&
    getGameForView(gameView.view).room.wide &&
    !gameView.view.over,
  );
  useWakeLock(Boolean(!isWaiting && roomState?.started && gameView && !gameView.view.over));

  const isGameOver = Boolean(!isWaiting && roomState?.started && gameView?.view.over);
  const inRoom = roomState !== null && (playerId !== null || spectating);
  const isLobby = inRoom && !spectating && !isWaiting && !roomState.started;
  const isThirteenActive = inRoom && isWideActive && roomState.gameId === 'thirteen';

  return (
    <ChatProvider
      socket={socket}
      room={roomState}
      playerId={playerId}
      enabled={inRoom && !spectating && playerId !== null}
    >
      <main
        className={[
          'mx-auto flex w-full flex-col',
          isThirteenActive
            ? 'gap-1.5 px-3 py-1.5 sm:px-6 sm:py-2'
            : 'gap-3.5 px-3 py-4 sm:px-6 sm:py-6',
          isWideActive
            ? isThirteenActive
              ? 'max-w-5xl xl:max-w-[96rem]'
              : 'max-w-5xl'
            : isLobby || isGameOver
              ? 'max-w-xl lg:max-w-5xl'
              : 'max-w-xl',
        ].join(' ')}
      >
        <ToastViewport toasts={toasts} onDismiss={dismissToast} />
        <div className="sr-only" aria-live="polite" aria-atomic="true" data-testid="game-announcer">
          {announcement}
        </div>
        <div
          key={effectsOverlay.id}
          aria-hidden="true"
          className="pg-effects-overlay pointer-events-none fixed inset-0 z-50 overflow-hidden"
        >
          {effectsOverlay.cues.map((cue) => (
            <span key={cue} className={`pg-effect pg-effect-${cue}`}>
              {cue === 'chop'
                ? '🪓'
                : cue === 'deal'
                  ? '🎴🎴🎴'
                  : cue === 'win'
                    ? '✦ 🎉 ✦'
                    : cue === 'turn'
                      ? '✦'
                      : cue === 'play'
                        ? '✧'
                        : '💨'}
            </span>
          ))}
        </div>
        <ConnectionBanner visible={showDisconnectBanner} description={disconnectDescription} />
        <ConnectionBanner
          visible={showActionCheckingBanner}
          message="Checking your move..."
          description="The server took too long to reply. Confirming the latest table state before allowing a retry."
        />
        <ConnectionBanner
          visible={showReconnectRetryBanner}
          variant="danger"
          message={reconnectError ?? ''}
          description={
            reconnectingSeat
              ? 'Rejoining room...'
              : autoRetriesExhausted
                ? 'Automatic retries paused. Tap Retry to rejoin.'
                : `Retrying automatically (${reconnectRetryCount + 1}/${MAX_RECONNECT_RETRIES})...`
          }
          onRetry={handleRetryReconnect}
          retryLabel="Retry"
          retrying={reconnectingSeat}
        />
        {isThirteenActive && !spectating ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <AppHeader compact gameUtilitiesMenu="left" />
            {renderCancelBar(roomState, true)}
          </div>
        ) : (
          <AppHeader compact gameUtilitiesMenu={isThirteenActive ? 'right' : undefined} />
        )}
        {inRoom && !(isThirteenActive && !spectating) ? (
          <SpectatorRoster names={roomState.spectators} />
        ) : null}

        {inRoom && spectating ? (
          <Panel className="flex flex-col gap-2">
            <span>{queueId ? 'Waiting for a seat' : 'Want a seat?'}</span>
            <div className="flex flex-wrap items-end gap-2">
              {!queueId ? (
                <TextField
                  label="Queue name"
                  maxLength={MAX_NAME_LENGTH}
                  value={joinName}
                  onChange={(e) => setJoinName(e.target.value)}
                />
              ) : null}
              <Button disabled={queuePending || !seatConfirmed} onClick={() => void handleQueue()}>
                {queueId ? 'Leave queue' : 'Join queue'}
              </Button>
            </div>
            {!queueId ? <AvatarPicker value={avatar} onChange={setAvatar} /> : null}
            {queueError ? <p role="alert">{queueError}</p> : null}
            {roomState.queue?.length ? (
              <ol aria-label="Waiting queue" className="list-decimal pl-5">
                {roomState.queue.map((entry) => (
                  <li key={entry.id} className="[overflow-wrap:anywhere]">
                    {entry.avatar ? <span aria-hidden="true">{entry.avatar} </span> : null}
                    {entry.name}
                  </li>
                ))}
              </ol>
            ) : null}
          </Panel>
        ) : inRoom && roomState.queue?.length ? (
          <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
            <span>Waiting for a seat:</span>
            <ol aria-label="Waiting queue" className="flex flex-wrap gap-x-2">
              {roomState.queue.map((entry, index) => (
                <li key={entry.id} className="[overflow-wrap:anywhere]">
                  {index + 1}.{' '}
                  {entry.avatar ? <span aria-hidden="true">{entry.avatar} </span> : null}
                  {entry.name}
                </li>
              ))}
            </ol>
          </div>
        ) : null}
        {inRoom &&
        !(isThirteenActive && !spectating) &&
        !spectating &&
        !isWaiting &&
        (roomState.queue?.length || roomState.spectators?.length || steppingDown) ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {steppingDown ? <span>Giving up your seat after this game.</span> : null}
            {renderStandDown(roomState)}
            {standDownError ? <p role="alert">{standDownError}</p> : null}
          </div>
        ) : isThirteenActive && !spectating && standDownError ? (
          <p role="alert">{standDownError}</p>
        ) : null}
        {resolvingSeat && !inRoom ? (
          <Panel variant="elevated" className="flex items-center justify-center gap-3 py-10">
            <SpinnerIcon size={22} className="text-(--pg-primary-icon)" />
            <span className="text-sm font-medium text-(--pg-text-muted)">
              Connecting to room {roomCode}...
            </span>
          </Panel>
        ) : needsJoinPrompt && !inRoom ? (
          <Panel variant="elevated" className="flex flex-col gap-4 pg-animate-fade-in">
            <div className="flex items-center justify-between gap-2">
              <span className="font-display font-semibold text-(--pg-text) tabular-nums">
                Room {roomCode}
              </span>
              <Button variant="ghost" size="sm" onClick={() => void navigate('/')}>
                Back to Hub
              </Button>
            </div>
            <div>
              {peek?.code === roomCode && getGame(peek.gameId) ? (
                <Badge variant="default">{getGame(peek.gameId)?.label}</Badge>
              ) : null}
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-(--pg-text)">
                Join Room
              </h1>
              <p className="mt-1 text-sm text-(--pg-text-muted)">
                {peek?.code === roomCode && peek.full
                  ? 'This room is full. Watchers can join the queue for a seat.'
                  : peek?.code === roomCode && peek.started
                    ? 'The game has started. Join room to join the next game.'
                    : peek?.code === roomCode
                      ? 'The room is ready to join.'
                      : `Enter your name to grab a seat in room ${roomCode}.`}{' '}
                For watching, a name is optional and visible to players.
              </p>
            </div>
            {peekError ? (
              <p role="alert" className="text-sm font-medium text-(--pg-danger-text)">
                {peekError}
              </p>
            ) : null}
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
              <AvatarPicker value={avatar} onChange={setAvatar} />
              {!(peek?.code === roomCode && peek.full) ? (
                <Button type="submit" variant="primary" size="lg" fullWidth loading={joining}>
                  Join room
                </Button>
              ) : null}
              <Button
                type={peek?.code === roomCode && peek.full ? 'submit' : 'button'}
                variant={peek?.code === roomCode && peek.full ? 'primary' : 'secondary'}
                size="lg"
                fullWidth
                disabled={joining}
                onClick={
                  peek?.code === roomCode && peek.full ? undefined : () => void handleWatch()
                }
              >
                Watch
              </Button>
            </form>
          </Panel>
        ) : roomState && inRoom ? (
          spectating ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <Badge variant="default">Spectating</Badge>
                <Button variant="ghost" size="sm" onClick={handleLeave}>
                  Leave
                </Button>
              </div>
              {!roomState.started ? (
                <Panel className="flex flex-col gap-3">
                  <h1 className="font-display text-xl font-bold text-(--pg-text)">
                    Waiting for the next game
                  </h1>
                  <ul aria-label="Players" className="divide-y divide-(--pg-border) text-sm">
                    {roomState.players.map((p) => (
                      <li key={p.id} className="py-1.5 font-sans [overflow-wrap:anywhere]">
                        {p.avatar ? <span aria-hidden="true">{p.avatar} </span> : null}
                        {p.name}
                      </li>
                    ))}
                  </ul>
                </Panel>
              ) : gameView ? (
                renderStartedGame(roomState, '', gameView)
              ) : (
                <Panel className="flex items-center justify-center gap-3 py-10">
                  <SpinnerIcon size={22} className="text-(--pg-primary-icon)" />
                  <span className="text-sm font-medium text-(--pg-text-muted)">
                    Loading match...
                  </span>
                </Panel>
              )}
            </>
          ) : !roomState.started ? (
            <LobbyView
              room={roomState}
              playerId={playerId!}
              onStart={() => void handleStartGame()}
              starting={starting}
              startError={startError}
              onAddBot={() => void handleAddBot()}
              onRemoveBot={(id) => void handleRemoveBot(id)}
              onKick={(id) => void handleKick(id)}
              botBusy={botBusy}
              botError={botError}
              onShuffleSeats={() => void handleShuffleSeats()}
              onMoveSeat={(id, offset) => void handleMoveSeat(id, offset)}
              seatBusy={seatBusy}
              seatError={seatError}
              onUpdateSettings={(settings) => void handleUpdateSettings(settings)}
              settingsBusy={settingsBusy}
              settingsError={settingsError}
              actionsDisabled={!seatConfirmed}
              onCopied={() => pushToast({ title: 'Invite link copied!', variant: 'info' })}
              onLeave={handleLeave}
            />
          ) : isWaiting ? (
            <Panel variant="elevated" className="flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2">
                <Badge variant="default" className="tabular-nums">
                  Room {roomCode}
                </Badge>
                <Button variant="ghost" size="sm" onClick={handleLeave}>
                  Leave
                </Button>
              </div>
              <div className="flex flex-col gap-1">
                <h1 className="font-display text-2xl font-bold text-(--pg-text)">
                  Waiting for the next game
                </h1>
                <p className="text-sm text-(--pg-text-muted)">You have a seat in the next game.</p>
              </div>
              <p className="border-t border-(--pg-border) pt-3 font-sans text-sm text-(--pg-text) [overflow-wrap:anywhere]">
                Waiting:{' '}
                {roomState.waiting?.map((p, i) => (
                  <Fragment key={p.id}>
                    {i ? ', ' : ''}
                    {p.avatar ? <span aria-hidden="true">{p.avatar} </span> : null}
                    {p.name}
                  </Fragment>
                ))}
              </p>
            </Panel>
          ) : gameView ? (
            renderStartedGame(roomState, playerId!, gameView)
          ) : (
            <Panel variant="elevated" className="flex items-center justify-center gap-3 py-10">
              <SpinnerIcon size={22} className="text-(--pg-primary-icon)" />
              <span className="text-sm font-medium text-(--pg-text-muted)">Loading match...</span>
            </Panel>
          )
        ) : (
          <Panel variant="elevated" className="flex flex-col items-center gap-4 py-8 text-center">
            <div role="alert" className="flex flex-col gap-1.5">
              <h1 className="font-display text-xl font-bold text-(--pg-text)">Unable to connect</h1>
              <p className="text-sm text-(--pg-danger-text-strong)">
                {connectError ?? joinError ?? 'Could not connect to room.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Button variant="primary" onClick={handleRetryConnect}>
                Try again
              </Button>
              <Link
                to="/"
                className="inline-flex min-h-[46px] items-center justify-center rounded-[14px] border border-(--pg-overlay)/15 bg-(--pg-surface-2) px-4 py-2.5 text-base font-semibold text-(--pg-text) shadow-sm transition-all duration-150 ease-out hover:bg-(--pg-surface-3) hover:border-(--pg-overlay)/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring)"
              >
                Back to hub
              </Link>
            </div>
          </Panel>
        )}
      </main>
    </ChatProvider>
  );
}
