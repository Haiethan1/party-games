import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server as HttpServer,
  type ServerResponse,
} from 'node:http';
import { isIPv6, SocketAddress } from 'node:net';
import {
  DEFAULT_IDLE_MS,
  RoomError,
  RoomManager,
  normalizeName,
  TokenBucket,
  type GameLog,
  type SubmitResult,
  type PluginRegistry,
  type SpectatedRoom,
} from '@party-games/platform';
import { parseHandMotion, type HandMotion, type ThirteenView } from '@party-games/thirteen';
import { Server as SocketIOServer, type ServerOptions, type Socket } from 'socket.io';
import { createLogger, type Logger } from './log.js';
import { defaultRegistry } from './registry.js';
import { createNoopTelemetry, type ServerTelemetry } from './telemetry.js';

const MAX_HTTP_BUFFER_SIZE = 16 * 1024;
const MAX_CLIENT_ID_LENGTH = 64;
const SWEEP_INTERVAL_MS = 60_000;
const DEFAULT_DISCONNECT_GRACE_MS = 3 * 60_000;
const DEFAULT_BOT_DELAY_MS = 900;
/** Shapes of the automatic reports; none can carry a card id or a message. */
const AUTOMATIC_REPORTS = {
  error: /^[A-Za-z_]\w{0,60}( [\w.-]{1,80}\.js:\d+:\d+){0,3}$/,
  action: /^[a-z]+:[A-Za-z]{1,30} [a-z-]{1,40}$/,
  premove: /^[a-z-]{1,40}$/,
};

/** Each onlooker costs a message per move. */
const MAX_SPECTATORS_PER_ROOM = 20;
export const ROOM_RATE_LIMIT_CAPACITY = 5;
export const ROOM_RATE_LIMIT_REFILL_PER_SEC = 1;
const IP_RATE_LIMIT_CAPACITY = 30;
const IP_RATE_LIMIT_REFILL_PER_SEC = 0.5;

function parseClientId(raw: unknown): string | undefined {
  return typeof raw === 'string' && raw.length >= 1 && raw.length <= MAX_CLIENT_ID_LENGTH
    ? raw
    : undefined;
}

/** One IPv6 visitor holds a whole /64, so limits count the prefix, not the address. */
function visitorKey(address: string): string {
  if (!isIPv6(address)) return address;
  // Canonical spelling: an IPv4-mapped address comes out dotted however it was written.
  const canonical = new SocketAddress({ address, family: 'ipv6' }).address;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(canonical);
  if (mapped) return mapped[1]!;
  const [head, tail] = canonical.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = Array<string>(8 - left.length - right.length).fill('0');
  const prefix = [...left, ...zeros, ...right].slice(0, 4);
  return `${prefix.map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`;
}

/** Seconds from a client, as the milliseconds the rooms use; the rooms check the range. */
function turnMsFrom(seconds: unknown): number | undefined {
  if (seconds === undefined) return undefined;
  if (typeof seconds !== 'number' || !Number.isInteger(seconds)) {
    throw new RoomError('invalid-payload', 'turnSeconds must be a whole number');
  }
  return Math.round(seconds * 1000);
}

function hasChatControls(text: string): boolean {
  return [...text].some((char) => {
    const code = char.codePointAt(0)!;
    return (
      code < 32 ||
      (code >= 127 && code <= 159) ||
      code === 0x61c ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    );
  });
}

export interface CreateServerOptions {
  port?: number | undefined;
  registry?: PluginRegistry | undefined;
  now?: (() => number) | undefined;
  idleMs?: number | undefined;
  sweepIntervalMs?: number | undefined;
  /** How long a disconnected player has before the game is cancelled or a lobby host replaced. */
  disconnectGraceMs?: number | undefined;
  maxRooms?: number | undefined;
  maxRoomsPerVisitor?: number | undefined;
  ipRateLimitCapacity?: number | undefined;
  botDelayMs?: number | undefined;
  seatAckTimeoutMs?: number | undefined;
  /** Read client IP from X-Real-IP (only safe behind a proxy that overwrites it, like deploy/nginx.conf). */
  trustProxy?: boolean | undefined;
  telemetry?: ServerTelemetry | undefined;
  logger?: Logger | undefined;
  /** When set, open rooms and games in progress are saved and come back after a restart. */
  gameLog?: GameLog | undefined;
}

export interface ServerInstance {
  io: SocketIOServer;
  httpServer: HttpServer;
  manager: RoomManager;
  close(): Promise<void>;
}

interface SocketBinding {
  code: string;
  playerId: string;
}

export type AckError = {
  ok: false;
  error: {
    code: string;
    message: string;
  };
};

export type AckResult<T extends Record<string, unknown> = Record<string, never>> =
  ({ ok: true } & T) | AckError;

function parseAllowedOrigins(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertPlainObject(value: unknown): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new RoomError('invalid-payload', 'Payload must be an object');
  }
  return value;
}

function toErrorAck(err: unknown): AckError {
  if (err instanceof RoomError) {
    return { ok: false, error: { code: err.code, message: err.message } };
  }
  const message = err instanceof Error ? err.message : 'Unexpected server error';
  return { ok: false, error: { code: 'internal', message } };
}

function sendAck(ack: unknown, response: AckResult<Record<string, unknown>>): void {
  if (typeof ack === 'function') {
    (ack as (res: AckResult<Record<string, unknown>>) => void)(response);
  }
}

/** Creates and starts the Socket.IO room server. */
export async function createServer(opts: CreateServerOptions = {}): Promise<ServerInstance> {
  const port = opts.port ?? 0;
  const registry = opts.registry ?? defaultRegistry;
  const now = opts.now ?? (() => Date.now());
  const sweepIntervalMs = opts.sweepIntervalMs ?? SWEEP_INTERVAL_MS;
  const disconnectGraceMs = opts.disconnectGraceMs ?? DEFAULT_DISCONNECT_GRACE_MS;
  const botDelayMs = opts.botDelayMs ?? DEFAULT_BOT_DELAY_MS;
  if (!Number.isFinite(botDelayMs) || botDelayMs < 0) {
    throw new RangeError(`botDelayMs must be a non-negative finite number, got ${botDelayMs}`);
  }
  const telemetry = opts.telemetry ?? createNoopTelemetry();
  const logger = opts.logger ?? createLogger();
  const gameLog = opts.gameLog;
  // Writes run one at a time so moves are stored in the order they were applied.
  let logQueue = Promise.resolve();
  /** roomId -> code of every game with a log, so sweeping a room can delete it. */
  const loggedRooms = new Map<string, string>();
  // A game with a failed write is never replayed: it would come back a move behind.
  const unloggable = new Set<string>();
  const unremoved = new Set<string>();
  const forget = async (roomId: string): Promise<void> => {
    loggedRooms.delete(roomId);
    try {
      await gameLog?.remove(roomId);
      unremoved.delete(roomId);
    } catch (err) {
      unremoved.add(roomId); // retried on the next sweep
      logger.error('gamelog.remove_failed', { error: String(err) });
    }
  };
  const persist = async (
    roomId: string,
    code: string,
    write: () => Promise<void>,
  ): Promise<void> => {
    logQueue = logQueue.then(async () => {
      if (unloggable.has(roomId)) return;
      try {
        await write();
      } catch (err) {
        logger.error('gamelog.write_failed', { code, error: String(err) });
        unloggable.add(roomId);
        await forget(roomId);
      }
    });
    await logQueue;
  };
  const manager = new RoomManager(registry, {
    now,
    ...(opts.idleMs !== undefined ? { idleMs: opts.idleMs } : {}),
    ...(opts.maxRooms !== undefined ? { maxRooms: opts.maxRooms } : {}),
    ...(opts.maxRoomsPerVisitor !== undefined
      ? { maxRoomsPerVisitor: opts.maxRoomsPerVisitor }
      : {}),
  });
  // Capture before enqueueing so writes always reflect the order of room changes.
  const saveRoom = (code: string): void => {
    if (!gameLog) return;
    const snapshot = manager.lobbySnapshot(code);
    if (!snapshot && manager.roomGameId(code)) return;
    logQueue = logQueue.then(async () => {
      if (snapshot) {
        loggedRooms.set(snapshot.roomId, code);
        try {
          await gameLog.start(snapshot);
          unloggable.delete(snapshot.roomId);
          unremoved.delete(snapshot.roomId);
        } catch (err) {
          logger.error('gamelog.write_failed', { code, error: String(err) });
          return;
        }
      }
      for (const [roomId, savedCode] of loggedRooms) {
        if (savedCode === code && roomId !== snapshot?.roomId) await forget(roomId);
      }
    });
  };
  const trustProxy = opts.trustProxy ?? process.env['TRUST_PROXY'] === '1';
  const ipBuckets = new Map<string, TokenBucket>();
  // Per-IP limit on room lifecycle events: sockets share it, so reconnecting does not reset it.
  const clientIp = (headers: IncomingMessage['headers'], address: string | undefined): string => {
    const real = headers['x-real-ip'];
    return visitorKey((trustProxy && typeof real === 'string' ? real : address) || 'unknown');
  };
  const consumeIpKey = (
    headers: IncomingMessage['headers'],
    address: string | undefined,
  ): boolean => {
    const ip = clientIp(headers, address);
    let b = ipBuckets.get(ip);
    if (!b) {
      b = new TokenBucket({
        capacity: opts.ipRateLimitCapacity ?? IP_RATE_LIMIT_CAPACITY,
        refillPerSec: IP_RATE_LIMIT_REFILL_PER_SEC,
        now,
      });
      ipBuckets.set(ip, b);
    }
    return b.consume();
  };
  const consumeIp = (socket: Socket): boolean =>
    consumeIpKey(socket.handshake.headers, socket.handshake.address);
  telemetry.observeActiveRooms(() => manager.activeRoomCount);
  const syncConnectedPlayers = (): void => {
    telemetry.setConnectedPlayers(manager.connectedPlayerCount);
  };
  syncConnectedPlayers();

  let closed = false;
  /** Logs a move just applied; callers wait before telling anyone about it. */
  const logMove = async (code: string, playerId: string, action: unknown, res: SubmitResult) => {
    if (!gameLog) return;
    const { roomId } = manager.gameSetup(code);
    await persist(roomId, code, () =>
      gameLog.append(roomId, res.version, { playerId, action, at: res.at }),
    );
  };

  /** Settles a finished game; its log is then replaced by the room as a lobby. */
  const finishIfTerminal = (code: string): void => {
    try {
      if (!manager.roomGameId(code) || !manager.settleIfTerminal(code)) return;
      if (gameLog) {
        const { roomId } = manager.gameSetup(code);
        logQueue = logQueue.then(async () => {
          if (unloggable.has(roomId)) return;
          try {
            await gameLog.archive(roomId);
          } catch (err) {
            logger.error('gamelog.archive_failed', { code, error: String(err) });
          }
        });
      }
      if (manager.reopenForStrandedWaiter(code)) emitRoomUpdate(code);
      else saveRoom(code);
    } catch (err) {
      logger.error('gamelog.settle_failed', { code, error: String(err) });
    }
  };

  const allowedOrigins = parseAllowedOrigins(process.env['ALLOWED_ORIGINS']);
  const handleHttpRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1');
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }
    if (req.method === 'GET' && url.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('ok');
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  };

  const httpServer = createHttpServer((req, res) => {
    handleHttpRequest(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  const ioOptions: Partial<ServerOptions> = {
    maxHttpBufferSize: MAX_HTTP_BUFFER_SIZE,
    ...(allowedOrigins.length > 0 ? { cors: { origin: allowedOrigins } } : {}),
  };
  const io = new SocketIOServer(httpServer, ioOptions);

  const bindings = new Map<string, SocketBinding>();
  const reportBuckets = new Map<
    string,
    { bucket: TokenBucket; usedAt: number; refillMs: number }
  >();
  const chatBuckets = new Map<string, { bucket: TokenBucket; usedAt: number }>();
  // Kept apart from `bindings`, so every seat action rejects an onlooker as not-in-room.
  const spectators = new Map<
    string,
    { room: SpectatedRoom; key: string; name?: string; clientId?: string | undefined }
  >();
  const spectatorNumbers = new WeakMap<SpectatedRoom, Map<string, number>>();

  const withSpectators = (room: SpectatedRoom, info: ReturnType<typeof manager.lobbyInfo>) => {
    const viewers = new Map<string, string>();
    let numbers = spectatorNumbers.get(room);
    if (!numbers) {
      numbers = new Map();
      spectatorNumbers.set(room, numbers);
    }
    for (const viewer of spectators.values()) {
      if (viewer.room !== room) continue;
      if (!viewer.name && !numbers.has(viewer.key)) numbers.set(viewer.key, numbers.size + 1);
      if (!viewers.has(viewer.key) || viewer.name) {
        viewers.set(viewer.key, viewer.name ?? `Spectator ${numbers.get(viewer.key)}`);
      }
    }
    return viewers.size ? { ...info, spectators: [...viewers.values()] } : info;
  };

  const broadcastSpectators = (room: SpectatedRoom): void => {
    const seen = manager.spectate(room);
    if (seen) io.to(`room:${room.code}`).emit('room:state', withSpectators(room, seen.info));
  };
  const queueEntries = new Map<string, string>();
  const pendingSeats = new Map<string, { reconnected: boolean }>();
  const botTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Last raised slots of each seat, by room code, for those who arrive later. Never logged. */
  const handStates = new Map<string, Map<string, HandMotion>>();

  /** Cards in a seat's hand, or null unless it is playing a running Game 13. */
  const handCount = (code: string, playerId: string): number | null => {
    if (manager.roomGameId(code) !== 'thirteen') return null;
    const info = manager.lobbyInfo(code);
    if (!info.started || !info.players.some((p) => p.id === playerId)) return null;
    const view = manager.viewFor(code, playerId).view as ThirteenView;
    return view.over ? null : view.hand.length;
  };

  const sendHandStates = (socket: Socket, code: string): void => {
    for (const [playerId, state] of handStates.get(code) ?? []) {
      if (handCount(code, playerId) === state.count) {
        socket.emit('hand:motion', { playerId, ...state });
      }
    }
  };

  const turnTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const clearBotTimer = (code: string): void => {
    for (const timers of [botTimers, turnTimers]) {
      const existing = timers.get(code);
      if (existing !== undefined) {
        clearTimeout(existing);
        timers.delete(code);
      }
    }
  };

  /** Returns false if the socket was not watching. */
  const stopWatching = (socket: Socket): boolean => {
    const watched = spectators.get(socket.id);
    if (!watched) return false;
    spectators.delete(socket.id);
    const entry = queueEntries.get(socket.id);
    queueEntries.delete(socket.id);
    if (entry) manager.dequeue(watched.room, entry);
    void socket.leave(`room:${watched.room.code}`);
    if (closed) return true;
    broadcastSpectators(watched.room);
    return true;
  };

  const updateSpectator = (socket: Socket, watched: SpectatedRoom): void => {
    const seen = manager.spectate(watched);
    if (!seen) {
      stopWatching(socket);
      socket.emit('room:left', { code: watched.code, reason: 'closed' });
      return;
    }
    socket.emit('room:state', withSpectators(watched, seen.info));
    if (seen.game) socket.emit('game:view', seen.game);
  };

  /** A closed room sends no more updates, so its onlookers have to be told. */
  const dropClosedSpectators = (): void => {
    for (const [socketId, watched] of spectators) {
      const socket = io.sockets.sockets.get(socketId);
      if (socket && !manager.spectate(watched.room)) updateSpectator(socket, watched.room);
    }
  };

  const emitRoomUpdate = (code: string): void => {
    const roomIdentity = manager.watch(code, manager.lobbyInfo(code).password);
    for (const player of manager.takeSteppedDown(code)) {
      for (const socketId of socketsOfSeat(code, player.playerId)) {
        const target = io.sockets.sockets.get(socketId);
        bindings.delete(socketId);
        if (!target) continue;
        spectators.set(socketId, {
          room: roomIdentity,
          key: player.clientId ?? socketId,
          clientId: player.clientId,
          name: player.name,
        });
        target.emit('room:steppedDown', {
          code,
          playerId: player.playerId,
          name: player.name,
          ...(player.avatar ? { avatar: player.avatar } : {}),
        });
      }
    }
    for (const admitted of manager.takeAdmitted(code)) {
      const socketId = [...queueEntries].find(([, id]) => id === admitted.id)?.[0];
      const target = socketId ? io.sockets.sockets.get(socketId) : undefined;
      if (socketId) {
        queueEntries.delete(socketId);
        spectators.delete(socketId);
      }
      const pending = { reconnected: false };
      pendingSeats.set(admitted.seatToken, pending);
      const release = (): void => {
        try {
          pendingSeats.delete(admitted.seatToken);
          if (
            closed ||
            pending.reconnected ||
            !manager.hasSeat(roomIdentity, admitted.playerId, admitted.seatToken)
          )
            return;
          if (socketsOfSeat(code, admitted.playerId).some((id) => id !== socketId)) return;
          unbindSeat(code, admitted.playerId);
          if (manager.leave(code, admitted.playerId)) emitRoomUpdate(code);
          else {
            saveRoom(code);
            clearBotTimer(code);
            dropClosedSpectators();
          }
          syncConnectedPlayers();
        } catch (err) {
          logger.error('room.seat_release_failed', { code, error: String(err) });
        }
      };
      if (!target || !socketId) {
        queueMicrotask(release);
        continue;
      }
      bindings.set(socketId, { code, playerId: admitted.playerId });
      target.timeout(opts.seatAckTimeoutMs ?? 10_000).emit(
        'room:seated',
        {
          code,
          playerId: admitted.playerId,
          seatToken: admitted.seatToken,
          name: admitted.name,
          ...(admitted.avatar ? { avatar: admitted.avatar } : {}),
        },
        (err: Error | null) => {
          if (err) release();
          else pendingSeats.delete(admitted.seatToken);
        },
      );
    }
    syncConnectedPlayers();
    saveRoom(code);
    const baseInfo = manager.lobbyInfo(code);
    const room = manager.watch(code, baseInfo.password);
    const info = withSpectators(room, baseInfo);
    const roomChannel = `room:${code}`;
    const socketIds = io.sockets.adapter.rooms.get(roomChannel);
    if (!socketIds) {
      return;
    }
    for (const socketId of socketIds) {
      const target = io.sockets.sockets.get(socketId);
      const watched = spectators.get(socketId);
      if (target && watched?.room.code === code) updateSpectator(target, watched.room);
      const binding = bindings.get(socketId);
      if (!target || !binding || binding.code !== code) {
        continue;
      }
      target.emit('room:state', info);
      if (info.started && info.players.some((p) => p.id === binding.playerId)) {
        const viewPayload = manager.viewFor(code, binding.playerId);
        target.emit('game:view', viewPayload);
      }
    }
  };

  /** Rooms with a turn limit: when the clock runs out, the game's own timeout rule moves. */
  const scheduleTurnTimer = (code: string): void => {
    const existing = turnTimers.get(code);
    if (existing !== undefined) {
      clearTimeout(existing);
      turnTimers.delete(code);
    }
    const turn = manager.turnTimer(code);
    if (closed || !turn) return;
    const timer = setTimeout(async () => {
      turnTimers.delete(code);
      try {
        const res = manager.submitTimeout(code, turn.playerId, turn.version);
        const logged = logMove(code, 'system', res.action, res);
        finishIfTerminal(code);
        await logged;
        emitRoomUpdate(code);
        logger.info('game.timeout', { code, playerId: turn.playerId, version: res.version });
        scheduleBotTurnIfNeeded(code);
      } catch (err) {
        logger.warn('game.timeout.error', {
          code,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }, turn.ms);
    turnTimers.set(code, timer);
  };

  const scheduleBotTurnIfNeeded = (code: string): void => {
    if (closed) return;
    scheduleTurnTimer(code);
    if (botTimers.has(code)) {
      return;
    }
    if (!manager.nextBotTurn(code)) {
      return;
    }
    const timer = setTimeout(async () => {
      botTimers.delete(code);
      try {
        const turn = manager.nextBotTurn(code);
        if (!turn) {
          return;
        }
        const action = turn.chooseAction();
        const res = manager.submit(code, turn.playerId, action, turn.version);
        const logged = logMove(code, turn.playerId, action, res);
        finishIfTerminal(code);
        await logged;
        emitRoomUpdate(code);
        logger.info('game.action', {
          code,
          game: manager.roomGameId(code) ?? 'unknown',
          playerId: turn.playerId,
          version: res.version,
          isBot: true,
        });
        scheduleBotTurnIfNeeded(code);
      } catch (err) {
        logger.warn('game.bot.error', {
          code,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }, botDelayMs);
    botTimers.set(code, timer);
  };

  const detachSocket = (socket: Socket, markDisconnected: boolean): void => {
    const prev = bindings.get(socket.id);
    if (!prev) {
      return;
    }
    bindings.delete(socket.id);
    void socket.leave(`room:${prev.code}`);
    // The same seat may be open in another tab, which keeps the player connected.
    if (markDisconnected && socketsOfSeat(prev.code, prev.playerId).length === 0) {
      try {
        manager.setConnected(prev.code, prev.playerId, false);
        emitRoomUpdate(prev.code);
        syncConnectedPlayers();
        logger.info('player.disconnected', { code: prev.code, playerId: prev.playerId });
      } catch {
        // Room may have already been swept.
      }
    }
  };

  /** Every tab of a seat, so leaving or losing one can act on the others. */
  const socketsOfSeat = (code: string, playerId: string): string[] =>
    [...bindings]
      .filter(([, b]) => b.code === code && b.playerId === playerId)
      .map(([socketId]) => socketId);

  const unbindSeat = (code: string, playerId: string, reason?: 'kicked'): void => {
    for (const socketId of socketsOfSeat(code, playerId)) {
      bindings.delete(socketId);
      const other = io.sockets.sockets.get(socketId);
      void other?.leave(`room:${code}`);
      other?.emit('room:left', { code, reason });
    }
  };

  io.on('connection', (socket) => {
    const bucket = new TokenBucket({ capacity: 20, refillPerSec: 10, now });
    const roomBucket = new TokenBucket({
      capacity: ROOM_RATE_LIMIT_CAPACITY,
      refillPerSec: ROOM_RATE_LIMIT_REFILL_PER_SEC,
      now,
    });
    const botBucket = new TokenBucket({
      capacity: ROOM_RATE_LIMIT_CAPACITY,
      refillPerSec: ROOM_RATE_LIMIT_REFILL_PER_SEC,
      now,
    });
    const chatBucket = new TokenBucket({ capacity: 20, refillPerSec: 10, now });
    // Its own, so a host's lobby edits do not use up Start.
    const startBucket = new TokenBucket({
      capacity: ROOM_RATE_LIMIT_CAPACITY,
      refillPerSec: ROOM_RATE_LIMIT_REFILL_PER_SEC,
      now,
    });
    // Its own, per socket only: the client does not retry a leave, so rejecting a real one would
    // strand the seat. Getting into a room is already limited per IP.
    const leaveBucket = new TokenBucket({ capacity: 20, refillPerSec: 10, now });
    // Well above the client's four a second, and apart from moves so neither can starve the other.
    const motionBucket = new TokenBucket({ capacity: 10, refillPerSec: 10, now });
    // Separate small per-socket bucket for nudges (not game actions, not shared per-IP).
    const nudgeBucket = new TokenBucket({ capacity: 5, refillPerSec: 0.5, now });

    socket.on('error', () => {
      // Prevent unhandled socket error events from crashing the process.
    });

    socket.on('room:create', (payload: unknown, ack?: unknown) => {
      try {
        if (!roomBucket.consume() || !consumeIp(socket)) {
          throw new RoomError('rate-limited', 'Rate limit exceeded');
        }
        const body = assertPlainObject(payload);
        if (typeof body['gameId'] !== 'string') {
          throw new RoomError('invalid-payload', 'gameId must be a string');
        }
        if (typeof body['name'] !== 'string') {
          throw new RoomError('invalid-payload', 'name must be a string');
        }
        const res = manager.createRoom(
          body['gameId'],
          body['name'],
          body['config'],
          body['private'] === true,
          turnMsFrom(body['turnSeconds']),
          parseClientId(body['clientId']),
          clientIp(socket.handshake.headers, socket.handshake.address),
          body['avatar'],
        );
        detachSocket(socket, true);
        stopWatching(socket);
        bindings.set(socket.id, { code: res.code, playerId: res.playerId });
        void socket.join(`room:${res.code}`);
        emitRoomUpdate(res.code);
        syncConnectedPlayers();
        logger.info('room.created', {
          code: res.code,
          gameId: body['gameId'],
          playerId: res.playerId,
        });
        sendAck(ack, { ok: true, ...res });
      } catch (err) {
        const errorAck = toErrorAck(err);
        logger.warn('room.error', { event: 'room:create', reason: errorAck.error.code });
        sendAck(ack, errorAck);
      }
    });

    socket.on('room:join', (payload: unknown, ack?: unknown) => {
      try {
        if (!roomBucket.consume() || !consumeIp(socket)) {
          throw new RoomError('rate-limited', 'Rate limit exceeded');
        }
        const body = assertPlainObject(payload);
        if (typeof body['code'] !== 'string') {
          throw new RoomError('invalid-payload', 'code must be a string');
        }
        if (typeof body['name'] !== 'string') {
          throw new RoomError('invalid-payload', 'name must be a string');
        }
        const normalizedCode = body['code'].trim().toUpperCase();
        const res = manager.join(
          normalizedCode,
          body['name'],
          typeof body['password'] === 'string' ? body['password'] : undefined,
          clientIp(socket.handshake.headers, socket.handshake.address),
          parseClientId(body['clientId']),
          body['avatar'],
        );
        const prev = bindings.get(socket.id);
        if (prev?.code !== normalizedCode || prev.playerId !== res.playerId) {
          detachSocket(socket, true);
        }
        stopWatching(socket);
        bindings.set(socket.id, { code: normalizedCode, playerId: res.playerId });
        void socket.join(`room:${normalizedCode}`);
        emitRoomUpdate(normalizedCode);
        sendHandStates(socket, normalizedCode);
        syncConnectedPlayers();
        logger.info('room.joined', { code: normalizedCode, playerId: res.playerId });
        sendAck(ack, { ok: true, code: normalizedCode, ...res });
      } catch (err) {
        const errorAck = toErrorAck(err);
        logger.warn('room.error', { event: 'room:join', reason: errorAck.error.code });
        sendAck(ack, errorAck);
      }
    });

    socket.on('room:reconnect', (payload: unknown, ack?: unknown) => {
      try {
        if (!roomBucket.consume() || !consumeIp(socket)) {
          throw new RoomError('rate-limited', 'Rate limit exceeded');
        }
        const body = assertPlainObject(payload);
        if (typeof body['seatToken'] !== 'string') {
          throw new RoomError('invalid-payload', 'seatToken must be a string');
        }
        const res = manager.reconnect(body['seatToken']);
        const pending = pendingSeats.get(body['seatToken']);
        if (pending) pending.reconnected = true;
        const prev = bindings.get(socket.id);
        const isSameSeat = prev?.code === res.code && prev?.playerId === res.playerId;
        if (!isSameSeat) {
          detachSocket(socket, true);
        }
        stopWatching(socket);
        bindings.set(socket.id, { code: res.code, playerId: res.playerId });
        void socket.join(`room:${res.code}`);
        emitRoomUpdate(res.code);
        sendHandStates(socket, res.code);
        telemetry.recordReconnect();
        syncConnectedPlayers();
        logger.info('room.reconnected', { code: res.code, playerId: res.playerId });
        sendAck(ack, { ok: true, ...res });
      } catch (err) {
        const errorAck = toErrorAck(err);
        logger.warn('room.error', { event: 'room:reconnect', reason: errorAck.error.code });
        sendAck(ack, errorAck);
      }
    });

    socket.on('room:peek', (payload: unknown, ack?: unknown) => {
      try {
        if (!roomBucket.consume() || !consumeIp(socket)) {
          throw new RoomError('rate-limited', 'Rate limit exceeded');
        }
        const body = assertPlainObject(payload);
        if (typeof body['code'] !== 'string') {
          throw new RoomError('invalid-payload', 'code must be a string');
        }
        const seen = manager.peek(
          body['code'].trim().toUpperCase(),
          typeof body['password'] === 'string' ? body['password'] : undefined,
          clientIp(socket.handshake.headers, socket.handshake.address),
          parseClientId(body['clientId']),
        );
        sendAck(ack, { ok: true, ...seen });
      } catch (err) {
        const errorAck = toErrorAck(err);
        logger.warn('room.error', { event: 'room:peek', reason: errorAck.error.code });
        sendAck(ack, errorAck);
      }
    });

    socket.on('room:watch', (payload: unknown, ack?: unknown) => {
      try {
        if (!roomBucket.consume() || !consumeIp(socket)) {
          throw new RoomError('rate-limited', 'Rate limit exceeded');
        }
        const body = assertPlainObject(payload);
        if (typeof body['code'] !== 'string') {
          throw new RoomError('invalid-payload', 'code must be a string');
        }
        const clientId = parseClientId(body['clientId']);
        const watched = manager.watch(
          body['code'].trim().toUpperCase(),
          typeof body['password'] === 'string' ? body['password'] : undefined,
          clientIp(socket.handshake.headers, socket.handshake.address),
          clientId,
        );
        const others = [...spectators].filter(([id, w]) => w.room === watched && id !== socket.id);
        if (others.length >= MAX_SPECTATORS_PER_ROOM) {
          throw new RoomError('room-full', `Room '${watched.code}' has too many spectators`);
        }
        detachSocket(socket, true);
        stopWatching(socket);
        let name: string | undefined;
        try {
          name = normalizeName(body['name'] as string);
        } catch {
          // An absent or invalid watch name is anonymous.
        }
        spectators.set(socket.id, {
          room: watched,
          key: clientId ?? socket.id,
          clientId,
          ...(name ? { name } : {}),
        });
        void socket.join(`room:${watched.code}`);
        updateSpectator(socket, watched);
        broadcastSpectators(watched);
        sendHandStates(socket, watched.code);
        logger.info('room.watched', { code: watched.code });
        sendAck(ack, { ok: true, code: watched.code });
      } catch (err) {
        const errorAck = toErrorAck(err);
        logger.warn('room.error', { event: 'room:watch', reason: errorAck.error.code });
        sendAck(ack, errorAck);
      }
    });

    socket.on('queue:join', (payload: unknown, ack?: unknown) => {
      try {
        if (!roomBucket.consume() || !consumeIp(socket))
          throw new RoomError('rate-limited', 'Rate limit exceeded');
        const viewer = spectators.get(socket.id);
        if (!viewer) throw new RoomError('not-in-room', 'Socket is not watching a room');
        const watched = viewer.room;
        if (queueEntries.has(socket.id)) throw new RoomError('invalid', 'Already in queue');
        const body = assertPlainObject(payload);
        if (typeof body['name'] !== 'string')
          throw new RoomError('invalid-payload', 'name must be a string');
        const id = manager.enqueue(watched, body['name'], viewer.clientId, body['avatar']);
        queueEntries.set(socket.id, id);
        sendAck(ack, { ok: true, id });
        emitRoomUpdate(watched.code);
      } catch (err) {
        sendAck(ack, toErrorAck(err));
      }
    });

    socket.on('queue:leave', (_payload: unknown, ack?: unknown) => {
      try {
        if (!leaveBucket.consume()) throw new RoomError('rate-limited', 'Rate limit exceeded');
        const viewer = spectators.get(socket.id);
        if (!viewer) throw new RoomError('not-in-room', 'Socket is not watching a room');
        const watched = viewer.room;
        const id = queueEntries.get(socket.id);
        if (id) manager.dequeue(watched, id);
        queueEntries.delete(socket.id);
        sendAck(ack, { ok: true });
        if (id) broadcastSpectators(watched);
      } catch (err) {
        sendAck(ack, toErrorAck(err));
      }
    });

    socket.on('room:leave', (payload: unknown, ack?: unknown) => {
      try {
        if (!leaveBucket.consume()) {
          throw new RoomError('rate-limited', 'Rate limit exceeded');
        }
        if (stopWatching(socket)) {
          sendAck(ack, { ok: true });
          return;
        }
        const binding = bindings.get(socket.id);
        if (!binding) {
          throw new RoomError('not-in-room', 'Socket is not in a room');
        }
        const { code, playerId } = binding;
        // Unbind the leaver first so only the other tabs are told to go home.
        bindings.delete(socket.id);
        void socket.leave(`room:${code}`);
        unbindSeat(code, playerId);
        if (manager.leave(code, playerId)) emitRoomUpdate(code);
        else {
          saveRoom(code);
          clearBotTimer(code);
          dropClosedSpectators();
        }
        syncConnectedPlayers();
        logger.info('room.left', { code, playerId });
        sendAck(ack, { ok: true });
      } catch (err) {
        const errorAck = toErrorAck(err);
        logger.warn('room.error', { event: 'room:leave', reason: errorAck.error.code });
        sendAck(ack, errorAck);
      }
    });

    socket.on('room:standDown', (payload: unknown, ack?: unknown) => {
      try {
        if (!botBucket.consume() || !consumeIp(socket))
          throw new RoomError('rate-limited', 'Rate limit exceeded');
        const body = assertPlainObject(payload);
        if (typeof body['down'] !== 'boolean')
          throw new RoomError('invalid-payload', 'down must be a boolean');
        const binding = bindings.get(socket.id);
        if (!binding) throw new RoomError('not-in-room', 'Socket is not in a room');
        manager.setSteppingDown(binding.code, binding.playerId, body['down']);
        emitRoomUpdate(binding.code);
        logger.info('room.stand_down', { code: binding.code, playerId: binding.playerId });
        sendAck(ack, { ok: true });
      } catch (err) {
        const errorAck = toErrorAck(err);
        logger.warn('room.error', { event: 'room:standDown', reason: errorAck.error.code });
        sendAck(ack, errorAck);
      }
    });

    socket.on('room:addBot', (payload: unknown, ack?: unknown) => {
      const actualAck = typeof payload === 'function' && ack === undefined ? payload : ack;
      try {
        if (!botBucket.consume() || !consumeIp(socket)) {
          throw new RoomError('rate-limited', 'Rate limit exceeded');
        }
        if (payload !== undefined && typeof payload !== 'function') {
          assertPlainObject(payload);
        }
        const binding = bindings.get(socket.id);
        if (!binding) {
          throw new RoomError('not-in-room', 'Socket is not in a room');
        }
        const bot = manager.addBot(binding.code, binding.playerId);
        emitRoomUpdate(binding.code);
        logger.info('room.bot_added', {
          code: binding.code,
          playerId: binding.playerId,
          botId: bot.id,
        });
        sendAck(actualAck, { ok: true, bot });
      } catch (err) {
        const errorAck = toErrorAck(err);
        logger.warn('room.error', { event: 'room:addBot', reason: errorAck.error.code });
        sendAck(actualAck, errorAck);
      }
    });

    socket.on('room:removeBot', (payload: unknown, ack?: unknown) => {
      try {
        if (!botBucket.consume() || !consumeIp(socket)) {
          throw new RoomError('rate-limited', 'Rate limit exceeded');
        }
        const body = assertPlainObject(payload);
        const botPlayerId = body['botPlayerId'];
        if (typeof botPlayerId !== 'string' || botPlayerId.trim().length === 0) {
          throw new RoomError('invalid-payload', 'botPlayerId must be a non-empty string');
        }
        const binding = bindings.get(socket.id);
        if (!binding) {
          throw new RoomError('not-in-room', 'Socket is not in a room');
        }
        manager.removeBot(binding.code, binding.playerId, botPlayerId);
        emitRoomUpdate(binding.code);
        logger.info('room.bot_removed', {
          code: binding.code,
          playerId: binding.playerId,
          botId: botPlayerId,
        });
        sendAck(ack, { ok: true });
      } catch (err) {
        const errorAck = toErrorAck(err);
        logger.warn('room.error', { event: 'room:removeBot', reason: errorAck.error.code });
        sendAck(ack, errorAck);
      }
    });

    socket.on('client:report', (payload: unknown, ack?: unknown) => {
      try {
        const binding = bindings.get(socket.id);
        if (!binding) throw new RoomError('not-in-room', 'Socket is not in a room');
        const room = manager.lobbyInfo(binding.code);
        if (
          ![...room.players, ...(room.waiting ?? [])].some(
            (player) => player.id === binding.playerId,
          )
        ) {
          throw new RoomError('not-in-room', 'Socket is not in a room');
        }
        const body = assertPlainObject(payload);
        const { kind, version } = body;
        const rawText = body['text'];
        if (
          (kind !== 'error' && kind !== 'action' && kind !== 'premove' && kind !== 'note') ||
          typeof version !== 'string' ||
          version.length > 60 ||
          !/^[\w.+-]+$/.test(version) ||
          typeof rawText !== 'string' ||
          !rawText.trim() ||
          rawText.length > 500
        ) {
          throw new RoomError('invalid', 'Enter a short report.');
        }
        let text = rawText;
        if (kind === 'note') {
          text = text.replace(/[\n\r\t]/g, ' ');
          if (hasChatControls(text) || /[\u2028\u2029]/.test(text)) {
            throw new RoomError('invalid', 'Enter a report without control characters.');
          }
          text = text.replace(/</g, '‹').replace(/>/g, '›').replace(/@/g, '(at)');
        } else if (!AUTOMATIC_REPORTS[kind].test(text)) {
          throw new RoomError('invalid', 'Invalid report.');
        }
        const key = JSON.stringify([
          clientIp(socket.handshake.headers, socket.handshake.address),
          kind === 'note' ? 'note' : 'automatic',
        ]);
        let entry = reportBuckets.get(key);
        if (!entry) {
          const note = kind === 'note';
          entry = {
            bucket: new TokenBucket({
              capacity: note ? 3 : 20,
              refillPerSec: note ? 1 / 30 : 0.2,
              now,
            }),
            usedAt: now(),
            refillMs: note ? 90_000 : 100_000,
          };
          reportBuckets.set(key, entry);
        }
        entry.usedAt = now();
        if (!entry.bucket.consume()) throw new RoomError('rate-limited', 'Rate limit exceeded');
        logger.info('client.report', {
          code: binding.code,
          game: manager.roomGameId(binding.code) ?? 'unknown',
          playerId: binding.playerId,
          kind,
          appVersion: version,
          report: text,
        });
        sendAck(ack, { ok: true });
      } catch (err) {
        sendAck(ack, toErrorAck(err));
      }
    });

    socket.on('chat:send', (payload: unknown, ack?: unknown) => {
      try {
        // Not the shared per-IP limit: chat would use up join and kick for everyone on one Wi-Fi.
        if (!chatBucket.consume()) {
          throw new RoomError('rate-limited', 'Rate limit exceeded');
        }
        const binding = bindings.get(socket.id);
        if (!binding) throw new RoomError('not-in-room', 'Socket is not in a room');
        const room = manager.lobbyInfo(binding.code);
        const seated = [...room.players, ...(room.waiting ?? [])];
        if (!seated.some((player) => player.id === binding.playerId)) {
          throw new RoomError('not-in-room', 'Socket is not in a room');
        }
        const key = JSON.stringify([binding.code, binding.playerId]);
        let entry = chatBuckets.get(key);
        if (!entry) {
          entry = {
            bucket: new TokenBucket({ capacity: 5, refillPerSec: 0.5, now }),
            usedAt: now(),
          };
          chatBuckets.set(key, entry);
        }
        entry.usedAt = now();
        if (!entry.bucket.consume()) throw new RoomError('rate-limited', 'Rate limit exceeded');
        const text =
          payload && typeof payload === 'object'
            ? (payload as Record<string, unknown>)['text']
            : undefined;
        if (typeof text !== 'string' || hasChatControls(text)) {
          throw new RoomError('invalid', 'Enter a short message without control characters.');
        }
        const trimmed = text.trim();
        if (
          !/[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}\p{Mn}\p{Me}\u2800]/u.test(
            trimmed,
          ) ||
          [...trimmed].length > 100
        ) {
          throw new RoomError('invalid', 'Enter a message of up to 100 characters.');
        }
        for (const [socketId, recipient] of bindings) {
          if (
            recipient.code === binding.code &&
            seated.some((player) => player.id === recipient.playerId)
          ) {
            io.to(socketId).emit('chat:message', { playerId: binding.playerId, text: trimmed });
          }
        }
        sendAck(ack, { ok: true });
      } catch (err) {
        const errorAck = toErrorAck(err);
        logger.warn('room.error', { event: 'chat:send', reason: errorAck.error.code });
        sendAck(ack, errorAck);
      }
    });

    socket.on('room:kick', (payload: unknown, ack?: unknown) => {
      try {
        if (!botBucket.consume() || !consumeIp(socket)) {
          throw new RoomError('rate-limited', 'Rate limit exceeded');
        }
        const target = assertPlainObject(payload)['playerId'];
        if (typeof target !== 'string' || target.trim().length === 0) {
          throw new RoomError('invalid-payload', 'playerId must be a non-empty string');
        }
        const binding = bindings.get(socket.id);
        if (!binding) {
          throw new RoomError('not-in-room', 'Socket is not in a room');
        }
        manager.kick(binding.code, binding.playerId, target);
        unbindSeat(binding.code, target, 'kicked'); // sends every tab of the kicked seat home
        emitRoomUpdate(binding.code);
        syncConnectedPlayers();
        logger.info('room.kicked', { code: binding.code, playerId: binding.playerId, target });
        sendAck(ack, { ok: true });
      } catch (err) {
        const errorAck = toErrorAck(err);
        logger.warn('room.error', { event: 'room:kick', reason: errorAck.error.code });
        sendAck(ack, errorAck);
      }
    });

    /** Lobby changes that only need the room, the caller's seat and a broadcast. */
    const onSeatEvent = (
      event:
        'room:playAgain' | 'room:cancel' | 'room:shuffleSeats' | 'room:moveSeat' | 'room:settings',
      change: (code: string, playerId: string, body: Record<string, unknown>) => void,
    ): void => {
      socket.on(event, (payload: unknown, ack?: unknown) => {
        try {
          if (!botBucket.consume() || !consumeIp(socket)) {
            throw new RoomError('rate-limited', 'Rate limit exceeded');
          }
          const binding = bindings.get(socket.id);
          if (!binding) {
            throw new RoomError('not-in-room', 'Socket is not in a room');
          }
          change(binding.code, binding.playerId, assertPlainObject(payload));
          clearBotTimer(binding.code);
          emitRoomUpdate(binding.code);
          logger.info(event.replace(':', '.'), {
            code: binding.code,
            playerId: binding.playerId,
          });
          sendAck(ack, { ok: true });
        } catch (err) {
          const errorAck = toErrorAck(err);
          logger.warn('room.error', { event, reason: errorAck.error.code });
          sendAck(ack, errorAck);
        }
      });
    };
    onSeatEvent('room:playAgain', (code, playerId) => manager.playAgain(code, playerId));
    onSeatEvent('room:cancel', (code, playerId) => {
      manager.cancelGame(code, playerId);
    });
    onSeatEvent('room:shuffleSeats', (code, playerId) => manager.shuffleSeats(code, playerId));
    onSeatEvent('room:moveSeat', (code, playerId, body) => {
      const { playerId: target, offset } = body;
      if (typeof target !== 'string' || (offset !== 1 && offset !== -1)) {
        throw new RoomError('invalid-payload', 'playerId and an offset of 1 or -1 are required');
      }
      manager.moveSeat(code, playerId, target, offset);
    });

    onSeatEvent('room:settings', (code, playerId, body) => {
      manager.updateSettings(code, playerId, body['config'], turnMsFrom(body['turnSeconds']));
    });

    socket.on('room:start', async (payload: unknown, ack?: unknown) => {
      const actualAck = typeof payload === 'function' && ack === undefined ? payload : ack;
      try {
        // Per socket only: hosting already cost an IP token, which friends behind one address share.
        if (!startBucket.consume()) {
          throw new RoomError('rate-limited', 'Rate limit exceeded');
        }
        if (payload !== undefined && typeof payload !== 'function') {
          assertPlainObject(payload);
        }
        const binding = bindings.get(socket.id);
        if (!binding) {
          throw new RoomError('not-in-room', 'Socket is not in a room');
        }
        manager.start(binding.code, binding.playerId);
        handStates.delete(binding.code);
        if (gameLog) {
          const setup = manager.gameSetup(binding.code);
          loggedRooms.set(setup.roomId, setup.code);
          await persist(setup.roomId, setup.code, () => gameLog.start(setup));
          await logQueue; // also any move made while the setup was being written
        }
        // A deal can end the game outright (instant win), with no move to settle it.
        finishIfTerminal(binding.code);
        emitRoomUpdate(binding.code);
        scheduleBotTurnIfNeeded(binding.code);
        logger.info('room.started', { code: binding.code, playerId: binding.playerId });
        sendAck(actualAck, { ok: true });
      } catch (err) {
        const errorAck = toErrorAck(err);
        logger.warn('room.error', { event: 'room:start', reason: errorAck.error.code });
        sendAck(actualAck, errorAck);
      }
    });

    socket.on('game:action', (payload: unknown, ack?: unknown) => {
      void (async () => {
        const startNs = process.hrtime.bigint();
        let game = 'unknown';
        const submitOutcome = telemetry.withActionSpan(
          (
            span,
          ): { ok: true; code: string; version: number; logged: Promise<void> } | { ok: false } => {
            try {
              if (!bucket.consume()) {
                throw new RoomError('rate-limited', 'Rate limit exceeded');
              }
              const binding = bindings.get(socket.id);
              if (!binding) {
                throw new RoomError('not-in-room', 'Socket is not in a room');
              }
              game = manager.roomGameId(binding.code) ?? 'unknown';
              span.setGame(game);
              span.setAttribute('room.code', binding.code);
              span.setAttribute('player.id', binding.playerId);

              const body = assertPlainObject(payload);
              const expectedVersion = body['expectedVersion'];
              if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion)) {
                throw new RoomError('invalid-payload', 'expectedVersion must be an integer');
              }
              const res = manager.submit(
                binding.code,
                binding.playerId,
                body['action'],
                expectedVersion,
              );
              const logged = logMove(binding.code, binding.playerId, body['action'], res);
              span.recordSuccess(res.version);
              logger.info('game.action', {
                code: binding.code,
                game,
                playerId: binding.playerId,
                version: res.version,
              });
              return { ok: true, code: binding.code, version: res.version, logged };
            } catch (err) {
              const errorAck = toErrorAck(err);
              telemetry.recordRejectedAction(errorAck.error.code);
              span.recordRejection(errorAck.error.code);
              logger.warn('game.action.rejected', {
                game,
                reason: errorAck.error.code,
              });
              sendAck(ack, errorAck);
              return { ok: false };
            } finally {
              const durationSeconds = Number(process.hrtime.bigint() - startNs) / 1e9;
              telemetry.recordActionDuration(durationSeconds, game);
            }
          },
        );

        if (!submitOutcome.ok) {
          return;
        }

        const { code, logged } = submitOutcome;
        finishIfTerminal(code);
        // Write-ahead: nobody hears of the move until it is logged.
        await logged;
        try {
          emitRoomUpdate(code);
          scheduleBotTurnIfNeeded(code);
        } catch (err) {
          logger.error('game.post_submit_failed', { code, error: String(err) });
        }
        sendAck(ack, { ok: true, version: submitOutcome.version });
      })();
    });

    socket.on('game:nudge', (payload: unknown, ack?: unknown) => {
      try {
        if (!nudgeBucket.consume()) {
          throw new RoomError('rate-limited', 'Rate limit exceeded');
        }
        const binding = bindings.get(socket.id);
        if (!binding) {
          throw new RoomError('not-in-room', 'Socket is not in a room');
        }
        const body = assertPlainObject(payload);
        const expectedVersion = body['expectedVersion'];
        if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion)) {
          throw new RoomError('invalid-payload', 'expectedVersion must be an integer');
        }
        const expectedGame = body['expectedGame'];
        if (typeof expectedGame !== 'number' || !Number.isInteger(expectedGame)) {
          throw new RoomError('invalid-payload', 'expectedGame must be an integer');
        }
        const res = manager.nudge(binding.code, binding.playerId, expectedVersion, expectedGame);
        for (const socketId of socketsOfSeat(binding.code, res.targetId)) {
          io.to(socketId).emit('nudge', {
            playerId: binding.playerId,
            version: res.version,
            gameNumber: res.gameNumber,
          });
        }
        sendAck(ack, { ok: true, version: res.version });
      } catch (err) {
        const errorAck = toErrorAck(err);
        if (errorAck.error.code !== 'rate-limited') {
          logger.warn('room.error', { event: 'game:nudge', reason: errorAck.error.code });
        }
        sendAck(ack, errorAck);
      }
    });

    // Cosmetic and short-lived, so it is not game state: no version, no log, silently dropped.
    socket.on('hand:motion', (payload: unknown) => {
      try {
        const binding = bindings.get(socket.id);
        if (!binding || !motionBucket.consume()) return;
        const { code, playerId } = binding;
        const count = handCount(code, playerId);
        const motion = count === null ? null : parseHandMotion(payload, count);
        if (!motion) return;
        const seats = handStates.get(code) ?? new Map<string, HandMotion>();
        handStates.set(code, seats.set(playerId, { count: motion.count, raised: motion.raised }));
        socket.to(`room:${code}`).emit('hand:motion', { playerId, ...motion });
      } catch {
        // The room closed under us.
      }
    });

    socket.on('disconnect', () => {
      stopWatching(socket);
      // Shutting down drops everyone one by one, which must not change the saved rooms.
      if (!closed) detachSocket(socket, true);
    });
  });

  const sweepTimer = setInterval(() => {
    for (const [key, entry] of reportBuckets) {
      if (now() - entry.usedAt >= entry.refillMs) reportBuckets.delete(key);
    }
    for (const [key, entry] of chatBuckets) {
      if (now() - entry.usedAt >= Math.max(10_000, sweepIntervalMs)) chatBuckets.delete(key);
    }
    ipBuckets.clear(); // shortcut: full reset each minute bounds memory, upgrade if abuse needs sliding windows
    for (const roomId of unremoved) {
      logQueue = logQueue.then(async () => {
        if (unremoved.has(roomId)) await forget(roomId); // unless rewritten since
      });
    }
    const alive = [...loggedRooms].filter(([, code]) => manager.roomGameId(code));
    for (const { code, closed } of manager.expireDisconnected(disconnectGraceMs)) {
      clearBotTimer(code);
      if (!closed) emitRoomUpdate(code);
      logger.info('room.cancelled', { code, reason: 'disconnected' });
    }
    for (const code of manager.passHostFromDisconnected(disconnectGraceMs)) {
      emitRoomUpdate(code);
      logger.info('room.host_passed', { code, reason: 'disconnected' });
    }
    const swept = manager.sweepIdle();
    for (const code of handStates.keys()) {
      if (!manager.roomGameId(code)) handStates.delete(code);
    }
    // Also refreshes the age of saved lobbies, so an open room is never dropped as stale on load.
    for (const [, code] of alive) saveRoom(code);
    if (swept > 0) {
      for (const code of [...botTimers.keys(), ...turnTimers.keys()]) {
        if (!manager.roomGameId(code)) {
          clearBotTimer(code);
        }
      }
      syncConnectedPlayers();
      logger.info('rooms.swept', { count: swept });
    }
    dropClosedSpectators();
  }, sweepIntervalMs);
  sweepTimer.unref();

  if (gameLog) {
    const saved = await gameLog.load(opts.idleMs ?? DEFAULT_IDLE_MS);
    for (const game of saved) {
      const { code, roomId } = game.setup;
      try {
        manager.restore(game);
      } catch (err) {
        logger.warn('gamelog.restore_failed', { code, error: String(err) });
        // Cannot be replayed, or an older room under a code now in use: either way it is dead.
        await forget(roomId);
        continue;
      }
      loggedRooms.set(roomId, code);
      scheduleBotTurnIfNeeded(code);
      finishIfTerminal(code);
    }
    logger.info('gamelog.restored', { count: manager.activeRoomCount });
  }

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      httpServer.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      httpServer.off('error', onError);
      resolve();
    };
    httpServer.once('error', onError);
    httpServer.once('listening', onListening);
    httpServer.listen(port);
  });

  const close = async (): Promise<void> => {
    closed = true;
    clearInterval(sweepTimer);
    for (const timer of [...botTimers.values(), ...turnTimers.values()]) {
      clearTimeout(timer);
    }
    botTimers.clear();
    turnTimers.clear();
    // Refreshes each saved lobby's age, so the idle limit counts from the shutdown.
    for (const code of loggedRooms.values()) saveRoom(code);
    await new Promise<void>((resolve) => {
      void io.close(() => {
        resolve();
      });
    });
    await logQueue;
  };

  return { io, httpServer, manager, close };
}
