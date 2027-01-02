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
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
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
const UNAVAILABLE_ERROR_CODES = new Set(['wrong-password', 'not-found', 'removed']);

function toPeekError(error: {
  code: string;
  message: string;
}): { code: string; message: string } | null {
  if (!UNAVAILABLE_ERROR_CODES.has(error.code)) return null;
  return {
    code: error.code,
    message:
      error.code === 'not-found'
        ? 'This room does not exist, or it has closed or expired (idle rooms are removed). Check the 4-letter code and try again.'
        : formatServerError(error),
  };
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
  const { hash } = useLocation();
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
    playing: boolean;
    full: boolean;
    seats: number;
    maxSeats: number;
    watchable: boolean;
  } | null>(null);
  const [peekError, setPeekError] = useState<{ code: string; message: string } | null>(null);
  const [answeredPeekKey, setAnsweredPeekKey] = useState<string | null>(null);
  const [peekSeq, setPeekSeq] = useState(0);
  const [forcedFull, setForcedFull] = useState(false);
  const lastPeekKeyRef = useRef('');
  const peekKey = `${roomCode}#${hash}`;
  const roomCodeRef = useRef(roomCode);
  roomCodeRef.current = roomCode;
  const peekKeyRef = useRef(peekKey);
  peekKeyRef.current = peekKey;
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [reconnectError, setReconnectError] = useState<string | null>(null);
  const [reconnectingSeat, setReconnectingSeat] = useState(false);
  const [reconnectRetryCount, setReconnectRetryCount] = useState(0);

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

  const prevViewRef = useRef<GameView | null>(null);
  const sawLobbyRef = useRef(false);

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
        } else if (
          ['rate-limited', 'timeout'].includes(ack.error.code) &&
          retryIndex < MAX_RECONNECT_RETRIES
        ) {
          // Passing trouble: stay a spectator and ask again.
          const message = formatServerError(ack.error);
          if (roomStateRef.current) setReconnectError(message);
          else setJoinError(message);
          retryLater();
        } else {
          setWatching(roomCode, false);
          setSpectating(false);
          setReconnectError(null);
          setReconnectRetryCount(0);
          setRoomState(null);
          setGameView(null);
          setNeedsJoinPrompt(true);
          setJoinError(formatServerError(ack.error));
        }
        return;
      }
      const stored = loadSeat(roomCode);
      if (!stored) {
        setResolvingSeat(false);
        setNeedsJoinPrompt(true);
        return;
      }

      setReconnectingSeat(true);
      const ack = await emitAck<{ code: string; playerId: string }>(socket, 'room:reconnect', {
        seatToken: stored.seatToken,
      });

      if (seq !== reconnectSeqRef.current) {
        return;
      }

      setReconnectingSeat(false);
      setResolvingSeat(false);

      if (ack.ok) {
        if (lastHandMotion.current) socket.emit('hand:motion', lastHandMotion.current);
        setPlayerId(ack.playerId);
        setNeedsJoinPrompt(false);
        setJoinError(null);
        setReconnectError(null);
        setReconnectRetryCount(0);
        return;
      }

      if (ack.error.code === 'invalid-token') {
        const flagged = roomStateRef.current?.players.find(
          (p) => p.id === playerIdRef.current && p.steppingDown,
        );
        if (flagged) {
          const name = flagged.name;
          const password = roomStateRef.current?.password;
          if (password && !window.location.hash)
            window.history.replaceState(null, '', `#${password}`);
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
        clearSeat(roomCode);
        setPlayerId(null);
        setRoomState(null);
        setGameView(null);
        setJoinError(null);
        setReconnectError(null);
        setReconnectRetryCount(0);
        // Kicked while offline and swept room both end up here; the wording must fit either.
        void navigateRef.current('/', {
          replace: true,
          state: { notice: 'That room has closed, or you are no longer in it.' },
        });
        return;
      }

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
    [clearReconnectRetryTimer, roomCode, socket],
  );

  // Listen to room:state and game:view updates for this room.
  useEffect(() => {
    clearReconnectRetryTimer();
    reconnectSeqRef.current += 1;
    prevViewRef.current = null;
    sawLobbyRef.current = false;
    setAnnouncement('');
    setQueueId(null);
    setQueueError(null);
    setStandDownError(null);
    setRoomState(null);
    setGameView(null);
    setHandMotions({});
    lastHandMotion.current = null;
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
        sawLobbyRef.current = true;
        setGameView(null);
        setHandMotions({});
        lastHandMotion.current = null;
        prevViewRef.current = null;
        setAnnouncement('');
        lastWinnerToastRef.current = null;
        setBumpedPlayerId(null);
        setPlayAgainError(null);
      } else {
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
      }
      void attemptReconnect(0);
    };

    const onDisconnect = () => {
      setQueueId(null);
      clearReconnectRetryTimer();
      reconnectSeqRef.current += 1;
      setReconnectingSeat(false);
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
      saveSeat(seat);
      ack();
      playerIdRef.current = seat.playerId;
      spectatingRef.current = false;
      setPlayerId(seat.playerId);
      setSpectating(false);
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
      const password = roomStateRef.current?.password;
      if (password && !window.location.hash) window.history.replaceState(null, '', `#${password}`);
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
    const peekKey = `${roomCode}#${hash}`;
    if (lastPeekKeyRef.current !== peekKey) {
      lastPeekKeyRef.current = peekKey;
      setPeek(null);
      setForcedFull(false);
    }
    setPeekError(null);
    void emitAck<{
      gameId: string;
      started: boolean;
      playing: boolean;
      full: boolean;
      seats: number;
      maxSeats: number;
      watchable: boolean;
    }>(socket, 'room:peek', {
      code: roomCode,
      // replaceState (stepping down) changes the address bar without telling the router.
      password: hash.slice(1) || window.location.hash.slice(1),
      clientId: getClientId(),
    }).then((ack) => {
      if (!current) return;
      setAnsweredPeekKey(peekKey);
      if (ack.ok) {
        // The fresh answer replaces what a room-full reply implied.
        setForcedFull(false);
        setPeek({
          code: roomCode,
          gameId: ack.gameId,
          started: ack.started,
          playing: ack.playing,
          full: ack.full,
          seats: ack.seats,
          maxSeats: ack.maxSeats,
          watchable: ack.watchable,
        });
      } else {
        const unavailable = toPeekError(ack.error);
        if (unavailable) setPeekError(unavailable);
      }
    });
    return () => {
      current = false;
    };
  }, [needsJoinPrompt, roomCode, hash, peekSeq, socket, roomState, playerId, spectating]);

  const peekPending = answeredPeekKey !== peekKey;
  const activePeek = peek?.code === roomCode ? peek : null;
  const peekIsFull = Boolean(activePeek?.full || forcedFull);
  const peekIsWatchable = activePeek ? activePeek.watchable : true;

  const validateJoinName = (): string | null => {
    const trimmed = joinName.trim();
    if (trimmed.length < 1 || trimmed.length > MAX_NAME_LENGTH) {
      setJoinError(`Enter a name (1-${MAX_NAME_LENGTH} characters).`);
      return null;
    }
    return trimmed;
  };

  const emitQueueJoin = async (name: string) => {
    setQueueError(null);
    setQueuePending(true);
    try {
      const ack = await emitAck<{ id: string }>(socket, 'queue:join', {
        name,
        ...(avatar ? { avatar } : {}),
      });
      if (!ack.ok) {
        if (spectatingRef.current) setQueueError(formatServerError(ack.error));
        return;
      }
      if (spectatingRef.current) setQueueId(ack.id);
    } finally {
      setQueuePending(false);
    }
  };

  const handleJoinWaitlist = async () => {
    const trimmed = validateJoinName();
    if (!trimmed) return;
    if (!(await handleWatch())) return;
    await emitQueueJoin(trimmed);
  };

  const pendingJoinRef = useRef<number | null>(null);
  const joinReqSeqRef = useRef(0);
  /** The room whose `room:watch` reply is still on its way. */
  const pendingWatchRef = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (pendingJoinRef.current !== null) {
        pendingJoinRef.current = null;
        setJoining(false);
      }
      if (pendingWatchRef.current === null) return;
      // Sent now, not on the reply: it must reach the server before any later create or join.
      pendingWatchRef.current = null;
      setJoining(false);
      socket.emit('room:leave', { watchOnly: true }, () => {});
    },
    [roomCode, socket],
  );

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (peekIsFull) {
      if (peekIsWatchable) await handleJoinWaitlist();
      return;
    }
    const trimmed = validateJoinName();
    if (!trimmed) return;
    const requestRoomCode = roomCode;
    const requestInviteKey = peekKey;
    const reqId = ++joinReqSeqRef.current;
    pendingJoinRef.current = reqId;
    setJoinError(null);
    setJoining(true);
    const ack = await emitAck<{ code: string; playerId: string; seatToken: string }>(
      socket,
      'room:join',
      // A private room's password rides in the link's #fragment, which never reaches a server log.
      {
        code: requestRoomCode,
        name: trimmed,
        ...(avatar ? { avatar } : {}),
        password: window.location.hash.slice(1),
        clientId: getClientId(),
      },
    );
    if (pendingJoinRef.current === reqId) {
      pendingJoinRef.current = null;
      setJoining(false);
    }

    if (!ack.ok) {
      if (peekKeyRef.current !== requestInviteKey) return;
      const unavailable = toPeekError(ack.error);
      if (unavailable) {
        setPeek(null);
        setForcedFull(false);
        setPeekError(unavailable);
        return;
      }
      if (ack.error.code === 'room-full') {
        setForcedFull(true);
        setPeekSeq((n) => n + 1);
      }
      setJoinError(formatServerError(ack.error));
      return;
    }

    saveSeat({
      seatToken: ack.seatToken,
      code: ack.code,
      name: trimmed,
      ...(avatar ? { avatar } : {}),
    });
    if (roomCodeRef.current !== requestRoomCode) return;
    setSpectating(false);
    setPlayerId(ack.playerId);
    setNeedsJoinPrompt(false);
  };

  const handleWatch = async (): Promise<boolean> => {
    const requestRoomCode = roomCode;
    const requestInviteKey = peekKey;
    setJoinError(null);
    setJoining(true);
    const name = joinName.trim();
    pendingWatchRef.current = requestRoomCode;
    const ack = await emitAck<{ code: string }>(socket, 'room:watch', {
      code: requestRoomCode,
      password: window.location.hash.slice(1),
      clientId: getClientId(),
      ...(name ? { name } : {}),
    });
    // Left while the reply was on its way.
    if (pendingWatchRef.current !== requestRoomCode) return false;
    pendingWatchRef.current = null;
    setJoining(false);
    if (!ack.ok) {
      if (peekKeyRef.current !== requestInviteKey) return false;
      const unavailable = toPeekError(ack.error);
      if (unavailable) {
        setPeek(null);
        setForcedFull(false);
        setPeekError(unavailable);
        return false;
      }
      // The last watching place may have just gone; ask again.
      if (ack.error.code === 'room-full') setPeekSeq((n) => n + 1);
      setJoinError(formatServerError(ack.error));
      return false;
    }
    setWatching(requestRoomCode, true, name, avatar);
    spectatingRef.current = true;
    setSpectating(true);
    setNeedsJoinPrompt(false);
    return true;
  };

  const handleQueue = async () => {
    if (!queueId) {
      await emitQueueJoin(joinName.trim());
      return;
    }
    setQueueError(null);
    setQueuePending(true);
    try {
      const ack = await emitAck<Record<string, never>>(socket, 'queue:leave', {});
      if (!ack.ok) {
        setQueueError(formatServerError(ack.error));
        return;
      }
      setQueueId(null);
    } finally {
      setQueuePending(false);
    }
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

  const handleAddBot = async () => {
    setBotError(null);
    setBotBusy(true);
    const ack = await emitAck<{ bot: LobbyPlayerInfo }>(socket, 'room:addBot', {});
    setBotBusy(false);
    if (!ack.ok) {
      setBotError(formatServerError(ack.error));
    }
  };

  const handleRemoveBot = async (botPlayerId: string) => {
    setBotError(null);
    setBotBusy(true);
    const ack = await emitAck<Record<string, never>>(socket, 'room:removeBot', { botPlayerId });
    setBotBusy(false);
    if (!ack.ok) {
      setBotError(formatServerError(ack.error));
    }
  };

  const handleKick = async (targetId: string) => {
    setBotError(null);
    setBotBusy(true);
    const ack = await emitAck<Record<string, never>>(socket, 'room:kick', { playerId: targetId });
    setBotBusy(false);
    if (!ack.ok) {
      setBotError(formatServerError(ack.error));
    }
  };

  const handleShuffleSeats = async () => {
    setSeatError(null);
    setSeatBusy(true);
    const ack = await emitAck<Record<string, never>>(socket, 'room:shuffleSeats', {});
    setSeatBusy(false);
    if (!ack.ok) {
      setSeatError(formatServerError(ack.error));
    }
  };

  const handleMoveSeat = async (targetPlayerId: string, offset: -1 | 1) => {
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
    setSettingsError(null);
    setSettingsBusy(true);
    const ack = await emitAck<Record<string, never>>(socket, 'room:settings', settings);
    setSettingsBusy(false);
    if (!ack.ok) {
      setSettingsError(formatServerError(ack.error));
    }
  };

  const handlePlayAgain = async () => {
    setPlayAgainError(null);
    setPlayingAgain(true);
    const ack = await emitAck<Record<string, never>>(socket, 'room:playAgain', {});
    setPlayingAgain(false);
    if (!ack.ok) {
      setPlayAgainError(formatServerError(ack.error));
    }
  };

  const submitGameAction = async (
    action: GameAction,
    expectedVersion: number,
  ): Promise<{ ok: boolean; errorMessage?: string }> => {
    const ack = await emitAck<{ version: number }>(socket, 'game:action', {
      action,
      expectedVersion,
    });
    if (!ack.ok) {
      const msg = formatServerError(ack.error);
      if (ack.error.code === 'rate-limited' || ack.error.code === 'stale') {
        pushToast({ title: msg, variant: 'info' });
      }
      return { ok: false, errorMessage: msg };
    }
    return { ok: true };
  };

  const handleCancelGame = (skipping: boolean) => {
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
        disabled={standDownPending}
        onClick={() =>
          void (async () => {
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
        <Button variant="ghost" size="sm" onClick={() => handleCancelGame(gone.length > 0)}>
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
    if (!spectating) clearSeat(roomCode);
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

  const showDisconnectBanner =
    everConnected && !connected && (playerId !== null || roomState !== null);
  const showReconnectRetryBanner =
    !showDisconnectBanner && reconnectError !== null && (playerId !== null || roomState !== null);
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
        <ConnectionBanner visible={showDisconnectBanner} />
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
              <Button disabled={queuePending} onClick={() => void handleQueue()}>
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
            {peekPending ? (
              <div className="flex items-center justify-center gap-3 py-6">
                <SpinnerIcon size={20} className="text-(--pg-primary-icon)" />
                <span className="text-sm font-medium text-(--pg-text-muted)">Looking up room…</span>
              </div>
            ) : peekError ? (
              <div>
                <h1 className="font-display text-2xl sm:text-3xl font-bold text-(--pg-text)">
                  {peekError.code === 'wrong-password'
                    ? 'Private room'
                    : peekError.code === 'removed'
                      ? 'Removed from room'
                      : 'Room unavailable'}
                </h1>
                <p role="alert" className="mt-1 text-sm font-medium text-(--pg-danger-text)">
                  {peekError.message}
                </p>
              </div>
            ) : (
              <>
                <div>
                  {activePeek ? (
                    <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-(--pg-text-muted)">
                      {getGame(activePeek.gameId) ? (
                        <Badge variant="default">{getGame(activePeek.gameId)?.label}</Badge>
                      ) : null}
                      {!forcedFull ? (
                        <>
                          <span className="tabular-nums">
                            {activePeek.seats} of {activePeek.maxSeats} seats taken
                          </span>
                          <span aria-hidden="true">·</span>
                        </>
                      ) : null}
                      <span>
                        {activePeek.playing
                          ? 'Game underway'
                          : activePeek.started
                            ? 'Game finished'
                            : 'Not playing yet'}
                      </span>
                    </div>
                  ) : null}
                  <h1 className="font-display text-2xl sm:text-3xl font-bold text-(--pg-text)">
                    Join Room
                  </h1>
                  <p className="mt-1 text-sm text-(--pg-text-muted)">
                    {peekIsFull && !peekIsWatchable
                      ? 'This room is full and no one else can watch right now.'
                      : peekIsFull
                        ? activePeek?.full && activePeek.seats < activePeek.maxSeats
                          ? 'This room is full: the waitlist has claimed the open seats. Join it, or watch.'
                          : 'This room is full. Join the waitlist for a seat, or watch.'
                        : activePeek?.playing
                          ? 'The game has started. Join room to join the next game.'
                          : activePeek?.started
                            ? 'The last game has finished. Join room to join the next game.'
                            : activePeek
                              ? 'The room is ready to join.'
                              : `Enter your name to grab a seat in room ${roomCode}.`}
                    {peekIsWatchable
                      ? ' For watching, a name is optional and visible to players.'
                      : null}
                  </p>
                </div>
                {!(peekIsFull && !peekIsWatchable) ? (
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
                    <Button type="submit" variant="primary" size="lg" fullWidth loading={joining}>
                      {peekIsFull ? 'Join waitlist' : 'Join room'}
                    </Button>
                    {peekIsWatchable ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="lg"
                        fullWidth
                        disabled={joining}
                        onClick={() => void handleWatch()}
                      >
                        Watch
                      </Button>
                    ) : null}
                  </form>
                ) : null}
              </>
            )}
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
