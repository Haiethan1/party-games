import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server as HttpServer,
  type ServerResponse,
} from 'node:http';
import {
  DEFAULT_IDLE_MS,
  InMemoryLedgerRepo,
  RoomError,
  RoomManager,
  TokenBucket,
  type AuthService,
  type GameLog,
  type LedgerRepo,
  type Member,
  type SeatIdentity,
  type SubmitResult,
  type PluginRegistry,
  type TerminalSettlement,
} from '@party-games/platform';
import { Server as SocketIOServer, type ServerOptions, type Socket } from 'socket.io';
import { handleAuthRoute, memberFromRequest, sendJson } from './authRoutes.js';
import { createLogger, type Logger } from './log.js';
import { defaultRegistry } from './registry.js';
import { createNoopTelemetry, type ServerTelemetry } from './telemetry.js';

const MAX_HTTP_BUFFER_SIZE = 16 * 1024;
const SWEEP_INTERVAL_MS = 60_000;
const DEFAULT_BOT_DELAY_MS = 900;

export const ROOM_RATE_LIMIT_CAPACITY = 5;
export const ROOM_RATE_LIMIT_REFILL_PER_SEC = 1;
const IP_RATE_LIMIT_CAPACITY = 30;
const IP_RATE_LIMIT_REFILL_PER_SEC = 0.5;
// Password guesses per username: a burst of 10, then one a minute.
const LOGIN_RATE_LIMIT_CAPACITY = 10;
const LOGIN_RATE_LIMIT_REFILL_PER_SEC = 1 / 60;
const MAX_LOGIN_BUCKETS = 10_000;

export interface CreateServerOptions {
  port?: number | undefined;
  registry?: PluginRegistry | undefined;
  now?: (() => number) | undefined;
  idleMs?: number | undefined;
  sweepIntervalMs?: number | undefined;
  maxRooms?: number | undefined;
  botDelayMs?: number | undefined;
  /** Read client IP from X-Real-IP (only safe behind a proxy that overwrites it, like deploy/nginx.conf). */
  trustProxy?: boolean | undefined;
  telemetry?: ServerTelemetry | undefined;
  logger?: Logger | undefined;
  ledger?: LedgerRepo | undefined;
  /** When set, every socket and ledger request needs an invite-login session. */
  auth?: AuthService | undefined;
  /** When set, games in progress are logged and come back after a restart. */
  gameLog?: GameLog | undefined;
}

export interface ServerInstance {
  io: SocketIOServer;
  httpServer: HttpServer;
  manager: RoomManager;
  ledger: LedgerRepo;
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

function stripGuestPrefix(accountId: string): string {
  return accountId.startsWith('guest:') ? accountId.slice('guest:'.length) : accountId;
}

const memberOf = (socket: Socket): Member | undefined =>
  socket.data['member'] as Member | undefined;
const identityOf = (m: Member | undefined): SeatIdentity | undefined =>
  m ? { accountId: m.id, groupId: m.groupId } : undefined;

/** Ledger deltas by account: member ids when logged in, else open-mode 'guest:<name>' accounts. */
function buildAccountDeltas(settlement: TerminalSettlement): Record<string, number> {
  const nameById = new Map(settlement.players.map((p) => [p.id, p.name]));
  const accountDeltas: Record<string, number> = {};
  for (const [playerId, delta] of Object.entries(settlement.deltas)) {
    const displayName = nameById.get(playerId) ?? playerId;
    const accountId = settlement.accounts[playerId] ?? `guest:${displayName.trim().toLowerCase()}`;
    accountDeltas[accountId] = (accountDeltas[accountId] ?? 0) + delta;
  }
  return accountDeltas;
}

/** Creates and starts the Socket.IO room server. */
export async function createServer(opts: CreateServerOptions = {}): Promise<ServerInstance> {
  const port = opts.port ?? 0;
  const registry = opts.registry ?? defaultRegistry;
  const now = opts.now ?? (() => Date.now());
  const sweepIntervalMs = opts.sweepIntervalMs ?? SWEEP_INTERVAL_MS;
  const botDelayMs = opts.botDelayMs ?? DEFAULT_BOT_DELAY_MS;
  if (!Number.isFinite(botDelayMs) || botDelayMs < 0) {
    throw new RangeError(`botDelayMs must be a non-negative finite number, got ${botDelayMs}`);
  }
  const telemetry = opts.telemetry ?? createNoopTelemetry();
  const logger = opts.logger ?? createLogger();
  const ledger = opts.ledger ?? new InMemoryLedgerRepo();
  const auth = opts.auth;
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
  });
  const trustProxy = opts.trustProxy ?? process.env['TRUST_PROXY'] === '1';
  const ipBuckets = new Map<string, TokenBucket>();
  // Per-IP limit on room lifecycle events: sockets share it, so reconnecting does not reset it.
  const consumeIpKey = (
    headers: IncomingMessage['headers'],
    address: string | undefined,
  ): boolean => {
    const real = headers['x-real-ip'];
    const ip = (trustProxy && typeof real === 'string' ? real : address) || 'unknown';
    let b = ipBuckets.get(ip);
    if (!b) {
      b = new TokenBucket({
        capacity: IP_RATE_LIMIT_CAPACITY,
        refillPerSec: IP_RATE_LIMIT_REFILL_PER_SEC,
        now,
      });
      ipBuckets.set(ip, b);
    }
    return b.consume();
  };
  const consumeIp = (socket: Socket): boolean =>
    consumeIpKey(socket.handshake.headers, socket.handshake.address);
  const loginBuckets = new Map<string, TokenBucket>();
  const consumeLogin = (name: string): boolean => {
    const key = name.trim().toLowerCase().slice(0, 64);
    let b = loginBuckets.get(key);
    if (!b) {
      b = new TokenBucket({
        capacity: LOGIN_RATE_LIMIT_CAPACITY,
        refillPerSec: LOGIN_RATE_LIMIT_REFILL_PER_SEC,
        now,
      });
      loginBuckets.set(key, b);
    }
    return b.consume();
  };
  telemetry.observeActiveRooms(() => manager.activeRoomCount);
  const syncConnectedPlayers = (): void => {
    telemetry.setConnectedPlayers(manager.connectedPlayerCount);
  };
  syncConnectedPlayers();

  const finishing = new Set<Promise<void>>();
  let closed = false;
  const recordSettlementSafely = async (settlement: TerminalSettlement): Promise<boolean> => {
    try {
      await ledger.recordSettlement({
        settlementId: settlement.settlementId,
        groupId: settlement.groupId ?? 'default',
        gameId: settlement.gameId,
        roomCode: settlement.roomCode,
        deltas: buildAccountDeltas(settlement),
        at: new Date(settlement.at),
      });
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error('ledger.settlement_failed', {
        settlementId: settlement.settlementId,
        deltas: buildAccountDeltas(settlement),
        error: message,
      });
      return false;
    }
  };

  /** Logs a move just applied; callers wait before telling anyone about it. */
  const logMove = async (code: string, playerId: string, action: unknown, res: SubmitResult) => {
    if (!gameLog) return;
    const { roomId } = manager.gameSetup(code);
    await persist(roomId, code, () =>
      gameLog.append(roomId, res.version, { playerId, action, at: res.at }),
    );
  };

  /**
   * Settles a finished game, then drops its log. A failed ledger write keeps the log for a retry.
   * Everything read from the room happens before the first await, so a leave cannot race it.
   */
  const finishIfTerminal = (code: string, logged: Promise<void>): Promise<void> => {
    const done = settleAndForget(code, logged);
    finishing.add(done);
    return done.finally(() => finishing.delete(done));
  };
  const settleAndForget = async (code: string, logged: Promise<void>): Promise<void> => {
    if (!manager.roomGameId(code)) return;
    const settlement = manager.settleIfTerminal(code);
    if (!settlement) return;
    const roomId = gameLog ? manager.gameSetup(code).roomId : '';
    const rated = !manager.hasBots(code);
    await logged;
    // Games with bots are unrated: bot points must never enter the ledger.
    if (rated) {
      if (!(await recordSettlementSafely(settlement))) {
        loggedRooms.delete(roomId); // keep the log past a sweep, so a restart can record it
        return;
      }
    }
    if (gameLog) await persist(roomId, code, () => forget(roomId));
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
    if (url.pathname.startsWith('/api/')) {
      // Cross-origin API calls (VITE_SERVER_URL setups) only for ALLOWED_ORIGINS; same-origin needs none.
      const origin = req.headers.origin;
      if (typeof origin === 'string' && allowedOrigins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }
    }
    if (req.method === 'GET' && url.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('ok');
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/auth/config') {
      sendJson(res, 200, { required: auth !== undefined });
      return;
    }
    if (auth && url.pathname.startsWith('/api/auth/')) {
      const allowIp = (): boolean => consumeIpKey(req.headers, req.socket.remoteAddress);
      // Sockets authenticate only at connect, so a logout has to close the open ones.
      const socketsOfMember = (memberId: string): Socket[] =>
        [...io.sockets.sockets.values()].filter((s) => memberOf(s)?.id === memberId);
      const kickSockets = (memberId: string): void => {
        for (const socket of socketsOfMember(memberId)) socket.disconnect(true);
      };
      const dropSockets = (memberId: string): void => {
        for (const socket of socketsOfMember(memberId)) {
          bindings.delete(socket.id);
          socket.disconnect(true);
        }
        for (const code of manager.removeMember(memberId)) {
          if (manager.roomGameId(code)) emitRoomUpdate(code);
          else clearBotTimer(code);
        }
        syncConnectedPlayers();
      };
      const handled = await handleAuthRoute(
        req,
        res,
        url.pathname,
        auth,
        allowIp,
        dropSockets,
        kickSockets,
        consumeLogin,
      );
      if (handled) return;
    }
    if (req.method === 'GET' && url.pathname === '/api/leaderboard') {
      // With auth, the group comes from the session; open mode (dev/tests) reads ?group=.
      let groupId = url.searchParams.get('group')?.trim() || 'default';
      let names = new Map<string, string>();
      if (auth) {
        const member = await memberFromRequest(auth, req);
        if (!member) {
          sendJson(res, 401, { error: { code: 'unauthorized', message: 'Not logged in' } });
          return;
        }
        groupId = member.groupId;
        names = await auth.namesFor(groupId);
      }
      try {
        const rows = await ledger.balances(groupId);
        sendJson(
          res,
          200,
          rows.map((row) => ({
            // Names can repeat, so clients tell rows apart by member id.
            ...(names.has(row.accountId) ? { id: row.accountId } : {}),
            name: names.get(row.accountId) ?? stripGuestPrefix(row.accountId),
            points: row.points,
          })),
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logger.error('ledger.leaderboard_failed', { groupId, error: message });
        sendJson(res, 500, { error: 'Internal Server Error' });
      }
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

  if (auth) {
    io.use((socket, next) => {
      const handshakeAuth = socket.handshake.auth as { token?: unknown } | undefined;
      auth
        .authenticate(handshakeAuth?.token)
        .then((member) => {
          if (!member) return next(new Error('unauthorized'));
          socket.data['member'] = member;
          next();
        })
        .catch(() => next(new Error('unauthorized')));
    });
  }

  const bindings = new Map<string, SocketBinding>();
  const botTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const clearBotTimer = (code: string): void => {
    const existing = botTimers.get(code);
    if (existing !== undefined) {
      clearTimeout(existing);
      botTimers.delete(code);
    }
  };

  const emitRoomUpdate = (code: string): void => {
    const info = manager.lobbyInfo(code);
    const roomChannel = `room:${code}`;
    const socketIds = io.sockets.adapter.rooms.get(roomChannel);
    if (!socketIds) {
      return;
    }
    for (const socketId of socketIds) {
      const target = io.sockets.sockets.get(socketId);
      const binding = bindings.get(socketId);
      if (!target || !binding || binding.code !== code) {
        continue;
      }
      target.emit('room:state', info);
      if (info.started) {
        const viewPayload = manager.viewFor(code, binding.playerId);
        target.emit('game:view', viewPayload);
      }
    }
  };

  const scheduleBotTurnIfNeeded = (code: string): void => {
    if (closed || botTimers.has(code)) {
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
        const finished = finishIfTerminal(code, logged).catch((err: unknown) => {
          logger.error('ledger.settle_failed', { code, error: String(err) });
        });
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
        await finished;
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

  const unbindSeat = (code: string, playerId: string): void => {
    for (const socketId of socketsOfSeat(code, playerId)) {
      bindings.delete(socketId);
      const other = io.sockets.sockets.get(socketId);
      void other?.leave(`room:${code}`);
      other?.emit('room:left', { code });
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
        const member = memberOf(socket);
        const res = manager.createRoom(
          body['gameId'],
          member?.name ?? body['name'],
          body['config'],
          identityOf(member),
        );
        detachSocket(socket, true);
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
        const member = memberOf(socket);
        const res = manager.join(normalizedCode, member?.name ?? body['name'], identityOf(member));
        const prev = bindings.get(socket.id);
        if (prev?.code !== normalizedCode || prev.playerId !== res.playerId) {
          detachSocket(socket, true);
        }
        bindings.set(socket.id, { code: normalizedCode, playerId: res.playerId });
        void socket.join(`room:${normalizedCode}`);
        emitRoomUpdate(normalizedCode);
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
        const res = manager.reconnect(body['seatToken'], memberOf(socket)?.id);
        const prev = bindings.get(socket.id);
        const isSameSeat = prev?.code === res.code && prev?.playerId === res.playerId;
        if (!isSameSeat) {
          detachSocket(socket, true);
        }
        bindings.set(socket.id, { code: res.code, playerId: res.playerId });
        void socket.join(`room:${res.code}`);
        emitRoomUpdate(res.code);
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

    socket.on('room:leave', (payload: unknown, ack?: unknown) => {
      try {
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
        else clearBotTimer(code);
        syncConnectedPlayers();
        logger.info('room.left', { code, playerId });
        sendAck(ack, { ok: true });
      } catch (err) {
        const errorAck = toErrorAck(err);
        logger.warn('room.error', { event: 'room:leave', reason: errorAck.error.code });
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

    socket.on('room:start', async (payload: unknown, ack?: unknown) => {
      const actualAck = typeof payload === 'function' && ack === undefined ? payload : ack;
      try {
        if (payload !== undefined && typeof payload !== 'function') {
          assertPlainObject(payload);
        }
        const binding = bindings.get(socket.id);
        if (!binding) {
          throw new RoomError('not-in-room', 'Socket is not in a room');
        }
        manager.start(binding.code, binding.playerId);
        if (gameLog) {
          const setup = manager.gameSetup(binding.code);
          loggedRooms.set(setup.roomId, setup.code);
          await persist(setup.roomId, setup.code, () => gameLog.start(setup));
          await logQueue; // also any move made while the setup was being written
        }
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
        const finished = finishIfTerminal(code, logged).catch((err: unknown) => {
          logger.error('ledger.settle_failed', { code, error: String(err) });
        });
        // Write-ahead: nobody hears of the move until it is logged. A slow ledger write still
        // must not stall the game-over screen, so that is only awaited after the reply.
        await logged;
        try {
          emitRoomUpdate(code);
          scheduleBotTurnIfNeeded(code);
        } catch (err) {
          logger.error('game.post_submit_failed', { code, error: String(err) });
        }
        sendAck(ack, { ok: true, version: submitOutcome.version });
        await finished;
      })();
    });

    socket.on('disconnect', () => {
      detachSocket(socket, true);
    });
  });

  const sweepTimer = setInterval(() => {
    ipBuckets.clear(); // shortcut: full reset each minute bounds memory, upgrade if abuse needs sliding windows
    // shortcut: a flood of made-up names clears every limit; per-IP limits still hold then
    if (loginBuckets.size > MAX_LOGIN_BUCKETS) loginBuckets.clear();
    for (const roomId of unremoved) void forget(roomId);
    const alive = [...loggedRooms].filter(([, code]) => manager.roomGameId(code));
    const swept = manager.sweepIdle();
    for (const [roomId, code] of alive) {
      if (!manager.roomGameId(code)) void persist(roomId, code, () => forget(roomId));
    }
    if (swept > 0) {
      for (const code of botTimers.keys()) {
        if (!manager.roomGameId(code)) {
          clearBotTimer(code);
        }
      }
      syncConnectedPlayers();
      logger.info('rooms.swept', { count: swept });
    }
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
        // A code clash leaves the older log to age out; anything else cannot ever be replayed.
        if (!manager.roomGameId(code)) await forget(roomId);
        continue;
      }
      loggedRooms.set(roomId, code);
      scheduleBotTurnIfNeeded(code);
      await finishIfTerminal(code, Promise.resolve());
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
    for (const timer of botTimers.values()) {
      clearTimeout(timer);
    }
    botTimers.clear();
    await new Promise<void>((resolve) => {
      void io.close(() => {
        resolve();
      });
    });
    await Promise.allSettled([...finishing]);
    await logQueue;
  };

  return { io, httpServer, manager, ledger, close };
}
