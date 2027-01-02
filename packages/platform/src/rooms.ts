import { isAvatar, type Avatar } from './avatars.js';
import { randomBytes as nodeRandomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  rngFor,
  type Ctx,
  type GamePlugin,
  type PlayerId,
  type Rng,
  type ValidationResult,
  SPECTATOR_ID,
} from '@party-games/game-kit';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const ROOM_CODE_LENGTH = 4;
const SEAT_TOKEN_BYTES = 16;
const SEED_BYTES = 16;
const PASSWORD_BYTES = 6;
const MAX_BAD_GUESSES = 10;
const LOCKOUT_MS = 60_000;
const MAX_TRACKED_SOURCES = 200;
const MIN_TURN_MS = 5_000;
const MAX_TURN_MS = 300_000;
export const NUDGE_SENDER_COOLDOWN_MS = 30_000;
export const NUDGE_RECIPIENT_COOLDOWN_MS = 10_000;
export const NUDGE_MAX_PER_TURN = 3;
export const DEFAULT_IDLE_MS = 30 * 60 * 1000;
const DEFAULT_MAX_ROOMS = 500;
// A household behind one address is one visitor, so this leaves room for a few tables.
const DEFAULT_MAX_ROOMS_PER_VISITOR = 10;
const MAX_NAME_LENGTH = 24;
const MAX_CODE_ATTEMPTS = 1024;

export type RoomErrorCode =
  | 'unknown-game'
  | 'not-found'
  | 'already-started'
  | 'invalid-name'
  | 'duplicate-name'
  | 'room-full'
  | 'server-full'
  | 'too-many-rooms'
  | 'invalid-token'
  | 'not-host'
  | 'not-enough-players'
  | 'invalid-config'
  | 'stale'
  | 'invalid'
  | 'not-started'
  | 'over'
  | 'not-in-room'
  | 'invalid-payload'
  | 'rate-limited'
  | 'wrong-password'
  | 'removed';

/** One open room, as handed to an onlooker. A later room under the same code is a different one. */
export interface SpectatedRoom {
  readonly code: string;
}

export class RoomError extends Error {
  readonly code: RoomErrorCode;

  constructor(code: RoomErrorCode, message: string) {
    super(message);
    this.name = 'RoomError';
    this.code = code;
  }
}

export interface GamePluginLike {
  readonly id: string;
  readonly minPlayers: number;
  readonly maxPlayers: number;
  readonly validateConfig?: ((config: unknown) => void) | undefined;
  init(seed: string, config: never, players: PlayerId[]): unknown;
  validate(state: never, action: never, actor: PlayerId | 'system', ctx: Ctx): ValidationResult;
  apply(state: never, action: never, actor: PlayerId | 'system', ctx: Ctx): unknown;
  legalActions(state: never, actor: PlayerId): { type: string }[];
  isTerminal(state: never): boolean;
  viewFor(state: never, player: PlayerId): unknown;
  settle(state: never): Record<PlayerId, number>;
  readonly winnerOf?: ((state: never) => PlayerId | undefined) | undefined;
  readonly turnTimeout?: boolean | undefined;
  readonly firstTurnExtraMs?: number | undefined;
  secretsOf(state: never, player: PlayerId): string[];
  readonly bot?: ((view: never, legalActions: never, rng: Rng) => { type: string }) | undefined;
}

export type PluginRegistry = Record<string, GamePluginLike>;

export interface RoomManagerOptions {
  now?: (() => number) | undefined;
  randomBytes?: ((n: number) => Uint8Array) | undefined;
  idleMs?: number | undefined;
  maxRooms?: number | undefined;
  /** Rooms one `createRoom` source may hold at once. */
  maxRoomsPerVisitor?: number | undefined;
}

export interface LobbyPlayerInfo {
  id: PlayerId;
  name: string;
  avatar?: Avatar | undefined;
  connected: boolean;
  isBot: boolean;
  steppingDown?: true;
  /** Running total in this lobby; absent until a game has finished. */
  score?: number;
}

export interface NextSeat {
  name: string;
  avatar?: Avatar | undefined;
  connected: boolean;
  isBot: boolean;
  /** The current seat's id; absent for someone coming from the queue. */
  id?: PlayerId;
}

export interface LobbyInfo {
  code: string;
  gameId: string;
  host: PlayerId;
  started: boolean;
  version: number;
  /** Per-room game counter (starts at 0, increments on each successful start). Never derives from seed. */
  gameNumber: number;
  /** Private rooms only; everyone inside can pass the invite on. */
  password?: string;
  /** Validated room config, when set (no secrets). */
  config?: unknown;
  /** Per-turn time limit, if the room has one. */
  turnMs?: number;
  /** Time left on the current turn when this was sent. */
  turnLeftMs?: number;
  players: LobbyPlayerInfo[];
  waiting?: LobbyPlayerInfo[];
  queue?: { id: string; name: string; avatar?: Avatar | undefined }[];
  /** Who Play again would seat, in order; only once a game is over. */
  nextSeats?: NextSeat[];
  spectators?: string[];
}

export interface CreateRoomResult {
  code: string;
  playerId: PlayerId;
  seatToken: string;
  /** Set for a private room: needed to join it. */
  password?: string;
}

export interface JoinRoomResult {
  playerId: PlayerId;
  seatToken: string;
}

/** What someone holding the invite may learn before taking a seat or watching. */
export interface RoomPeek {
  gameId: string;
  started: boolean;
  full: boolean;
}

export interface ReconnectResult {
  code: string;
  playerId: PlayerId;
}

export interface SubmitResult {
  version: number;
  /** Server time the rules saw, needed to replay the move. */
  at: number;
}

/** Everything needed to rebuild a started game, apart from its moves. */
export interface GameSetup {
  roomId: string;
  code: string;
  gameId: string;
  config: unknown;
  seed: string | null;
  leader?: PlayerId | undefined;
  hostId: PlayerId;
  password?: string | undefined;
  turnMs?: number | undefined;
  /** Lobby totals from the games before this one. */
  scores?: Record<PlayerId, number> | undefined;
  removedClientIds?: string[] | undefined;
  players: {
    id: PlayerId;
    name: string;
    avatar?: Avatar | undefined;
    seatToken: string | null;
    clientId?: string | undefined;
    isBot: boolean;
  }[];
}

export interface GameMove {
  playerId: PlayerId;
  action: unknown;
  at: number;
}

export interface SavedGame {
  setup: GameSetup;
  moves: GameMove[];
}

export interface ViewResult {
  version: number;
  view: unknown;
}

export interface BotTurn {
  playerId: PlayerId;
  version: number;
  chooseAction: () => { type: string };
}

export interface TerminalSettlement {
  settlementId: string;
  roomCode: string;
  gameId: string;
  at: number;
  deltas: Record<PlayerId, number>;
  players: { id: PlayerId; name: string }[];
}

interface InternalPlayer {
  id: PlayerId;
  name: string;
  avatar?: Avatar | undefined;
  seatToken: string | null;
  clientId?: string | undefined;
  connected: boolean;
  isBot: boolean;
  /** Left a started game on purpose: the seat is dropped when the lobby reopens. */
  left?: boolean;
  // shortcut: pending step-downs are not saved and are cancelled by a server restart.
  steppingDown?: true;
  /** When a human's connection dropped; unset while connected. */
  disconnectedAt?: number;
  lastNudgeSentAt?: number;
  lastNudgeReceivedAt?: number;
}

interface InternalRoom {
  id: string;
  code: string;
  /** Who created the room. Never logged or sent out. */
  // shortcut: not saved, so rooms restored after a restart do not count against anyone
  source?: string | undefined;
  gameId: string;
  plugin: GamePluginLike;
  config: unknown;
  /** Config the current game was dealt with: `config` plus the carried-over leader. */
  gameConfig?: unknown;
  scores?: Record<PlayerId, number> | undefined;
  leader?: PlayerId | undefined;
  hostId: PlayerId;
  password?: string | undefined;
  turnMs?: number | undefined;
  /** When the current turn began (server clock). */
  turnStartedAt: number;
  /** Wrong password guesses and lockouts, by where the guesses came from. */
  guesses: Map<string, { bad: number; lockedUntil: number }>;
  // shortcut: clearing storage or another browser gets around this; there are no accounts
  removedClientIds: Set<string>;
  players: InternalPlayer[];
  // shortcut: waiting seats are lost on a restart during a running game.
  waiting: InternalPlayer[];
  queue: { id: string; name: string; avatar?: Avatar | undefined; clientId?: string | undefined }[];
  admitted: {
    id: string;
    playerId: string;
    seatToken: string;
    name: string;
    avatar?: Avatar | undefined;
  }[];
  steppedDown: {
    playerId: string;
    name: string;
    avatar?: Avatar | undefined;
    clientId?: string | undefined;
  }[];
  nextPlayerSeq: number;
  started: boolean;
  settled: boolean;
  seed: string | null;
  state: unknown;
  version: number;
  gameNumber: number;
  lastActiveAt: number;
  nudgeTurn?: { key: string; count: number } | undefined;
}

function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function normalizeName(raw: string): string {
  if (typeof raw !== 'string') {
    throw new RoomError('invalid-name', 'Player name must be a string');
  }
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_NAME_LENGTH) {
    throw new RoomError(
      'invalid-name',
      `Player name must be 1-${MAX_NAME_LENGTH} characters after trimming`,
    );
  }
  return trimmed;
}

// Keep unused GamePlugin type import verified compatible with GamePluginLike.
type _EnsureAnyPluginCompatible =
  GamePlugin<Record<string, unknown>, { type: string }, unknown, unknown> extends GamePluginLike
    ? true
    : never;
const _typeCheck: _EnsureAnyPluginCompatible = true;
void _typeCheck;

/** Pure in-memory room manager for game lobbies, seats, reconnects, and versioned actions. */
export class RoomManager {
  private readonly registry: PluginRegistry;
  private readonly now: () => number;
  private readonly randomBytes: (n: number) => Uint8Array;
  private readonly idleMs: number;
  private readonly maxRooms: number;
  private readonly maxRoomsPerVisitor: number;
  private readonly rooms = new Map<string, InternalRoom>();
  private readonly seatIndex = new Map<string, { code: string; playerId: PlayerId }>();

  constructor(registry: PluginRegistry, opts: RoomManagerOptions = {}) {
    this.registry = registry;
    this.now = opts.now ?? (() => Date.now());
    this.randomBytes = opts.randomBytes ?? ((n) => nodeRandomBytes(n));
    this.idleMs = opts.idleMs ?? DEFAULT_IDLE_MS;
    if (!Number.isFinite(this.idleMs) || this.idleMs < 0) {
      throw new RangeError(`idleMs must be a non-negative finite number, got ${this.idleMs}`);
    }
    this.maxRooms = opts.maxRooms ?? DEFAULT_MAX_ROOMS;
    if (!Number.isInteger(this.maxRooms) || this.maxRooms < 0) {
      throw new RangeError(`maxRooms must be a non-negative integer, got ${this.maxRooms}`);
    }
    this.maxRoomsPerVisitor = opts.maxRoomsPerVisitor ?? DEFAULT_MAX_ROOMS_PER_VISITOR;
  }

  private generateCode(): string {
    for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
      const bytes = this.randomBytes(ROOM_CODE_LENGTH);
      if (bytes.length < ROOM_CODE_LENGTH) {
        throw new Error(`randomBytes(${ROOM_CODE_LENGTH}) returned ${bytes.length} bytes`);
      }
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
        const byte = bytes[i] ?? 0;
        code += ROOM_CODE_ALPHABET[byte % ROOM_CODE_ALPHABET.length];
      }
      if (!this.rooms.has(code)) {
        return code;
      }
    }
    throw new Error('Failed to generate a unique room code');
  }

  private generateHexToken(byteCount: number): string {
    const bytes = this.randomBytes(byteCount);
    if (bytes.length < byteCount) {
      throw new Error(`randomBytes(${byteCount}) returned ${bytes.length} bytes`);
    }
    return toHex(bytes.subarray(0, byteCount));
  }

  private getRoom(code: string): InternalRoom {
    const normalized = normalizeCode(code);
    const room = this.rooms.get(normalized);
    if (!room) {
      throw new RoomError('not-found', `Room '${normalized}' not found`);
    }
    return room;
  }

  /** Seats held for the next game; the queue counts too, except while admitting from it. */
  private isFull(room: InternalRoom, admission = false): boolean {
    const held = room.players.filter((p) => !p.left).length + room.waiting.length;
    return held + (admission ? 0 : room.queue.length) >= room.plugin.maxPlayers;
  }

  private addPlayerToRoom(
    room: InternalRoom,
    name: string,
    clientId?: string,
    admission = false,
    avatar?: unknown,
  ): InternalPlayer {
    if (avatar !== undefined && !isAvatar(avatar))
      throw new RoomError('invalid-payload', 'Invalid avatar');
    const trimmed = normalizeName(name);
    const occupied = [...room.players.filter((x) => !x.left), ...room.waiting];
    if (
      [...occupied, ...(admission ? [] : room.queue)].some(
        (p) => p.name.toLowerCase() === trimmed.toLowerCase(),
      )
    ) {
      throw new RoomError('duplicate-name', `Name '${trimmed}' is already taken in this room`);
    }
    if (this.isFull(room, admission)) {
      throw new RoomError('room-full', `Room '${room.code}' is full`);
    }

    const playerId: PlayerId = `p${room.nextPlayerSeq}`;
    room.nextPlayerSeq += 1;
    const seatToken = this.generateHexToken(SEAT_TOKEN_BYTES);
    const player: InternalPlayer = {
      id: playerId,
      name: trimmed,
      ...(avatar !== undefined ? { avatar: avatar as Avatar } : {}),
      seatToken,
      ...(clientId !== undefined ? { clientId } : {}),
      connected: true,
      isBot: false,
    };
    if (room.started) room.waiting.push(player);
    else {
      room.players.push(player);
      delete room.leader;
    }
    this.seatIndex.set(seatToken, { code: room.code, playerId });
    return player;
  }

  private assertHostLobbyRequester(
    room: InternalRoom,
    requesterId: PlayerId,
    action: string,
  ): void {
    const requester = room.players.find((p) => p.id === requesterId);
    if (!requester) {
      throw new RoomError('not-in-room', `Player '${requesterId}' is not in room '${room.code}'`);
    }
    if (room.hostId !== requesterId) {
      throw new RoomError('not-host', `Only the host can ${action}`);
    }
    if (room.started) {
      throw new RoomError('already-started', `Room '${room.code}' has already started`);
    }
  }

  private validateRoomSettings(
    gameId: string,
    plugin: GamePluginLike,
    config: unknown,
    turnMs: number | undefined,
  ): void {
    if (config !== undefined) {
      if (!isPlainObject(config)) {
        throw new RoomError('invalid-config', 'Room config must be a plain object');
      }
      if (!plugin.validateConfig) {
        throw new RoomError('invalid-config', `'${gameId}' does not accept config`);
      }
      try {
        plugin.validateConfig(config);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new RoomError('invalid-config', message);
      }
    }

    if (turnMs !== undefined) {
      if (!plugin.turnTimeout) {
        throw new RoomError('invalid-config', `'${gameId}' has no turn timer`);
      }
      if (!Number.isInteger(turnMs) || turnMs < MIN_TURN_MS || turnMs > MAX_TURN_MS) {
        throw new RoomError(
          'invalid-config',
          `Turn time must be ${MIN_TURN_MS / 1000}-${MAX_TURN_MS / 1000} seconds`,
        );
      }
    }
  }

  createRoom(
    gameId: string,
    hostName: string,
    config?: unknown,
    isPrivate = false,
    turnMs?: number,
    clientId?: string,
    source?: string,
    avatar?: unknown,
  ): CreateRoomResult {
    if (typeof gameId !== 'string' || !Object.hasOwn(this.registry, gameId)) {
      throw new RoomError('unknown-game', `Unknown game '${String(gameId)}'`);
    }
    const plugin = this.registry[gameId];
    if (!plugin) {
      throw new RoomError('unknown-game', `Unknown game '${gameId}'`);
    }

    this.validateRoomSettings(gameId, plugin, config, turnMs);
    // Validate hostName before allocating a room code.
    const trimmedHostName = normalizeName(hostName);
    if (this.rooms.size >= this.maxRooms) {
      throw new RoomError('server-full', `Maximum number of rooms (${this.maxRooms}) reached`);
    }
    if (
      source !== undefined &&
      [...this.rooms.values()].filter((r) => r.source === source).length >= this.maxRoomsPerVisitor
    ) {
      throw new RoomError('too-many-rooms', 'You have too many rooms open. Try again later.');
    }
    const code = this.generateCode();
    const room: InternalRoom = {
      id: randomUUID(),
      code,
      source,
      gameId,
      plugin,
      config,
      hostId: 'p1',
      password: isPrivate ? this.generateHexToken(PASSWORD_BYTES) : undefined,
      turnMs,
      turnStartedAt: 0,
      guesses: new Map(),
      removedClientIds: new Set(),
      players: [],
      waiting: [],
      queue: [],
      admitted: [],
      steppedDown: [],
      nextPlayerSeq: 1,
      started: false,
      settled: false,
      seed: null,
      state: null,
      version: 0,
      gameNumber: 0,
      lastActiveAt: this.now(),
    };
    const host = this.addPlayerToRoom(room, trimmedHostName, clientId, false, avatar);
    room.hostId = host.id;
    this.rooms.set(code, room);
    return {
      code,
      playerId: host.id,
      seatToken: host.seatToken!,
      ...(room.password ? { password: room.password } : {}),
    };
  }

  /**
   * Wrong guesses are counted per room and per source, so an outsider cannot lock friends out.
   * shortcut: the table is cleared when it grows large, which only helps a patient attacker a little.
   */
  private checkPassword(room: InternalRoom, given: unknown, source: string): void {
    const now = this.now();
    const tally = room.guesses.get(source) ?? { bad: 0, lockedUntil: 0 };
    if (now < tally.lockedUntil) {
      throw new RoomError('rate-limited', 'Too many wrong passwords, try again in a minute');
    }
    const want = Buffer.from(room.password!);
    const got = typeof given === 'string' ? Buffer.from(given) : Buffer.alloc(0);
    if (got.length === want.length && timingSafeEqual(got, want)) return;
    // A missing password is a friend who typed the code, not a guess.
    if (got.length > 0) {
      if (room.guesses.size > MAX_TRACKED_SOURCES) room.guesses.clear();
      tally.bad += 1;
      if (tally.bad >= MAX_BAD_GUESSES) {
        tally.bad = 0;
        tally.lockedUntil = now + LOCKOUT_MS;
      }
      room.guesses.set(source, tally);
    }
    throw new RoomError('wrong-password', 'This room needs the password from its invite link');
  }

  join(
    code: string,
    name: string,
    password?: string,
    source = 'local',
    clientId?: string,
    avatar?: unknown,
  ): JoinRoomResult {
    const room = this.getRoom(code);
    if (room.password) this.checkPassword(room, password, source);
    if (clientId !== undefined && room.removedClientIds.has(clientId)) {
      throw new RoomError('removed', 'You were removed from this room');
    }
    const player = this.addPlayerToRoom(room, name, clientId, false, avatar);
    if (!room.started && !room.players.some((p) => p.id === room.hostId)) {
      room.hostId = player.id;
    }
    room.lastActiveAt = this.now();
    this.reopenForStrandedWaiter(room.code);
    return { playerId: player.id, seatToken: player.seatToken! };
  }

  /** Look on without a seat: the same password and removal checks as joining. */
  watch(code: string, password?: string, source = 'local', clientId?: string): SpectatedRoom {
    const room = this.getRoom(code);
    if (room.password) this.checkPassword(room, password, source);
    if (clientId !== undefined && room.removedClientIds.has(clientId)) {
      throw new RoomError('removed', 'You were removed from this room');
    }
    return room;
  }

  /** Read-only, behind the same checks as watching. */
  peek(code: string, password?: string, source = 'local', clientId?: string): RoomPeek {
    this.watch(code, password, source, clientId);
    const room = this.getRoom(code);
    return { gameId: room.gameId, started: room.started, full: this.isFull(room) };
  }

  enqueue(watched: SpectatedRoom, name: string, clientId?: string, avatar?: unknown): string {
    if (avatar !== undefined && !isAvatar(avatar))
      throw new RoomError('invalid-payload', 'Invalid avatar');
    const room = this.rooms.get(watched.code);
    if (!room || room !== watched) throw new RoomError('not-found', 'Room no longer exists');
    if (clientId !== undefined && room.removedClientIds.has(clientId))
      throw new RoomError('removed', 'You were removed from this room');
    const trimmed = normalizeName(name);
    if (
      [...room.players.filter((p) => !p.left), ...room.waiting, ...room.queue].some(
        (p) => p.name.toLowerCase() === trimmed.toLowerCase(),
      )
    )
      throw new RoomError('duplicate-name', `Name '${trimmed}' is already taken in this room`);
    const id = randomUUID();
    room.queue.push({
      id,
      name: trimmed,
      clientId,
      ...(avatar !== undefined ? { avatar: avatar as Avatar } : {}),
    });
    this.admitQueue(room);
    if (!room.started && !room.players.some((p) => p.id === room.hostId)) {
      const heir = room.players.find((p) => !p.isBot && p.connected);
      if (heir) room.hostId = heir.id;
    }
    this.reopenForStrandedWaiter(room.code);
    return id;
  }

  dequeue(watched: SpectatedRoom, id: string): void {
    const room = this.rooms.get(watched.code);
    if (room !== watched) return;
    room.queue = room.queue.filter((entry) => entry.id !== id);
  }

  takeAdmitted(code: string): {
    id: string;
    playerId: string;
    seatToken: string;
    name: string;
    avatar?: Avatar | undefined;
  }[] {
    const room = this.getRoom(code);
    return room.admitted.splice(0);
  }

  takeSteppedDown(code: string): {
    playerId: string;
    name: string;
    avatar?: Avatar | undefined;
    clientId?: string | undefined;
  }[] {
    return this.getRoom(code).steppedDown.splice(0);
  }

  private hasHumanAfterStepDown(room: InternalRoom): boolean {
    return (
      room.players.some((p) => !p.isBot && !p.left && !p.steppingDown) ||
      room.waiting.some((p) => !p.left) ||
      room.queue.some((p) => p.clientId === undefined || !room.removedClientIds.has(p.clientId))
    );
  }

  private removeSteppingDown(room: InternalRoom): void {
    if (!this.hasHumanAfterStepDown(room)) {
      for (const p of room.players) delete p.steppingDown;
      return;
    }
    for (const p of room.players.filter((p) => p.steppingDown && !p.left)) {
      if (p.seatToken) this.seatIndex.delete(p.seatToken);
      room.steppedDown.push({
        playerId: p.id,
        name: p.name,
        clientId: p.clientId,
        ...(p.avatar ? { avatar: p.avatar } : {}),
      });
      delete room.leader;
    }
    room.players = room.players.filter((p) => !p.steppingDown || p.left);
  }

  setSteppingDown(code: string, playerId: PlayerId, wanted: boolean): void {
    const room = this.getRoom(code);
    const player = room.players.find((p) => p.id === playerId && !p.isBot && !p.left);
    if (!player) throw new RoomError('not-in-room', 'Only seated players can give up their seat');
    if (wanted) player.steppingDown = true;
    else delete player.steppingDown;
    if (!room.started && wanted) {
      if (!this.hasHumanAfterStepDown(room)) {
        delete player.steppingDown;
        throw new RoomError('invalid', 'At least one human must remain seated');
      }
      this.removeSteppingDown(room);
      this.admitQueue(room);
      if (!room.players.some((p) => p.id === room.hostId)) {
        room.hostId = (room.players.find((p) => !p.isBot && p.connected) ??
          room.players.find((p) => !p.isBot))!.id;
      }
    }
    room.lastActiveAt = this.now();
  }

  hasSeat(watched: SpectatedRoom, playerId: string, seatToken: string): boolean {
    const room = this.rooms.get(watched.code);
    return (
      room === watched &&
      [...room.players, ...room.waiting].some(
        (player) => player.id === playerId && player.seatToken === seatToken && !player.left,
      )
    );
  }

  /** Mirrors reopenLobby without changing the room: step-downs, leavers, waiters, then the queue. */
  private nextSeats(room: InternalRoom): NextSeat[] {
    const stepDowns = this.hasHumanAfterStepDown(room);
    const table = [
      ...room.players.filter((p) => !p.left && !(stepDowns && p.steppingDown)),
      ...room.waiting,
    ].map(({ id, name, avatar, connected, isBot }) => ({
      id,
      name,
      ...(avatar ? { avatar } : {}),
      connected,
      isBot,
    }));
    const queued = room.queue
      .filter((e) => e.clientId === undefined || !room.removedClientIds.has(e.clientId))
      .slice(0, Math.max(0, room.plugin.maxPlayers - table.length))
      .map(({ name, avatar }) => ({
        name,
        ...(avatar ? { avatar } : {}),
        connected: true,
        isBot: false,
      }));
    return [...table, ...queued];
  }

  private admitQueue(room: InternalRoom): void {
    if (room.started) return;
    while (room.queue.length && room.players.length < room.plugin.maxPlayers) {
      const entry = room.queue.shift()!;
      if (entry.clientId !== undefined && room.removedClientIds.has(entry.clientId)) continue;
      const player = this.addPlayerToRoom(room, entry.name, entry.clientId, true, entry.avatar);
      room.admitted.push({
        id: entry.id,
        playerId: player.id,
        seatToken: player.seatToken!,
        name: player.name,
        ...(player.avatar ? { avatar: player.avatar } : {}),
      });
    }
  }

  /** What an onlooker may see now; null once that room has closed. */
  spectate(watched: SpectatedRoom): { info: LobbyInfo; game?: ViewResult } | null {
    const room = this.rooms.get(watched.code);
    if (!room || room !== watched) return null;
    const info = this.lobbyInfo(room.code);
    if (!room.started) return { info };
    const view = room.plugin.viewFor(room.state as never, SPECTATOR_ID);
    return { info, game: { version: room.version, view } };
  }

  /**
   * A player leaving on purpose. In a lobby the seat is freed and host passes to the next human;
   * a started game keeps the seat so the player can come back. Returns false if the room closed.
   */
  leave(code: string, playerId: PlayerId): boolean {
    const room = this.getRoom(code);
    const waitingIndex = room.waiting.findIndex((p) => p.id === playerId);
    if (waitingIndex !== -1) {
      const [gone] = room.waiting.splice(waitingIndex, 1);
      if (gone?.seatToken) this.seatIndex.delete(gone.seatToken);
      room.lastActiveAt = this.now();
      return true;
    }
    if (room.started) {
      const leaver = room.players.find((p) => p.id === playerId);
      if (!leaver)
        throw new RoomError('not-in-room', `Player '${playerId}' is not in room '${room.code}'`);
      leaver.left = true;
      this.setConnected(code, playerId, false);
      if (
        !room.started ||
        !room.plugin.isTerminal(room.state as never) ||
        room.players.some((p) => !p.isBot && p.connected)
      )
        return true;
      for (const p of [...room.players, ...room.waiting])
        if (p.seatToken) this.seatIndex.delete(p.seatToken);
      this.rooms.delete(room.code);
      return false;
    }
    const idx = room.players.findIndex((p) => p.id === playerId);
    const [gone] = idx === -1 ? [] : room.players.splice(idx, 1);
    if (!gone) {
      throw new RoomError('not-in-room', `Player '${playerId}' is not in room '${room.code}'`);
    }
    if (gone.seatToken) this.seatIndex.delete(gone.seatToken);
    delete room.leader;
    room.lastActiveAt = this.now();
    this.admitQueue(room);
    const heir =
      room.players.find((p) => !p.isBot && p.connected) ?? room.players.find((p) => !p.isBot);
    if (!heir) {
      this.rooms.delete(room.code);
      return false;
    }
    if (room.hostId === playerId) room.hostId = heir.id;
    return true;
  }

  addBot(code: string, requesterId: PlayerId): LobbyPlayerInfo {
    const room = this.getRoom(code);
    this.assertHostLobbyRequester(room, requesterId, 'add bots');
    if (!room.plugin.bot) {
      throw new RoomError('invalid', `Game '${room.gameId}' does not support bots`);
    }
    if (room.players.length >= room.plugin.maxPlayers) {
      throw new RoomError('room-full', `Room '${room.code}' is full`);
    }

    const takenNames = new Set(room.players.map((p) => p.name));
    let botNum = 1;
    while (takenNames.has(`Bot ${botNum}`)) {
      botNum += 1;
    }
    const name = `Bot ${botNum}`;
    const playerId: PlayerId = `p${room.nextPlayerSeq}`;
    room.nextPlayerSeq += 1;
    const bot: InternalPlayer = {
      id: playerId,
      name,
      seatToken: null,
      connected: true,
      isBot: true,
    };
    room.players.push(bot);
    delete room.leader;
    room.lastActiveAt = this.now();
    return { id: bot.id, name: bot.name, connected: bot.connected, isBot: true };
  }

  removeBot(code: string, requesterId: PlayerId, botPlayerId: PlayerId): void {
    const room = this.getRoom(code);
    this.assertHostLobbyRequester(room, requesterId, 'remove bots');
    const idx = room.players.findIndex((p) => p.id === botPlayerId);
    if (idx === -1) {
      throw new RoomError('not-in-room', `Player '${botPlayerId}' is not in room '${room.code}'`);
    }
    if (!room.players[idx]?.isBot) {
      throw new RoomError('invalid', 'Cannot remove a human player');
    }
    room.players.splice(idx, 1);
    this.admitQueue(room);
    delete room.leader;
    room.lastActiveAt = this.now();
  }

  /** The host removes a human from the lobby; their seat token stops working. */
  kick(code: string, requesterId: PlayerId, targetId: PlayerId): void {
    const room = this.getRoom(code);
    this.assertHostLobbyRequester(room, requesterId, 'remove players');
    const idx = room.players.findIndex((p) => p.id === targetId);
    const target = room.players[idx];
    if (!target) {
      throw new RoomError('not-in-room', `Player '${targetId}' is not in room '${room.code}'`);
    }
    if (target.isBot || targetId === requesterId) {
      throw new RoomError('invalid', 'Only other human players can be kicked');
    }
    room.players.splice(idx, 1);
    if (target.seatToken) this.seatIndex.delete(target.seatToken);
    if (target.clientId !== undefined) {
      room.removedClientIds.add(target.clientId);
      room.queue = room.queue.filter((entry) => entry.clientId !== target.clientId);
    }
    this.admitQueue(room);
    delete room.leader;
    room.lastActiveAt = this.now();
  }

  /** Any change of who sits where goes back to the game's opening rule. */
  moveSeat(code: string, requesterId: PlayerId, playerId: PlayerId, offset: -1 | 1): void {
    const room = this.getRoom(code);
    this.assertHostLobbyRequester(room, requesterId, 'move seats');
    const from = room.players.findIndex((p) => p.id === playerId);
    const a = room.players[from];
    const b = room.players[from + offset];
    if (!a || !b) throw new RoomError('invalid', 'Cannot move that seat there');
    room.players[from] = b;
    room.players[from + offset] = a;
    delete room.leader;
    room.lastActiveAt = this.now();
  }

  shuffleSeats(code: string, requesterId: PlayerId): void {
    const room = this.getRoom(code);
    this.assertHostLobbyRequester(room, requesterId, 'shuffle seats');
    for (let i = room.players.length - 1; i > 0; i--) {
      // shortcut: one byte mod n is slightly biased, which seating does not care about
      const j = this.randomBytes(1)[0]! % (i + 1);
      [room.players[i], room.players[j]] = [room.players[j]!, room.players[i]!];
    }
    delete room.leader;
    room.lastActiveAt = this.now();
  }

  updateSettings(code: string, requesterId: PlayerId, config?: unknown, turnMs?: number): void {
    const room = this.getRoom(code);
    this.assertHostLobbyRequester(room, requesterId, 'change settings');
    this.validateRoomSettings(room.gameId, room.plugin, config, turnMs);
    room.config = config;
    room.turnMs = turnMs;
    room.lastActiveAt = this.now();
  }

  /** Reopens the lobby after a finished game. The host asks, or anyone if the host is gone. */
  playAgain(code: string, requesterId: PlayerId): void {
    const room = this.getRoom(code);
    if (!room.players.some((p) => p.id === requesterId)) {
      throw new RoomError('not-in-room', `Player '${requesterId}' is not in room '${room.code}'`);
    }
    const host = room.players.find((p) => p.id === room.hostId);
    const hostGone = !host || host.left === true || !host.connected;
    if (room.hostId !== requesterId && !hostGone) {
      throw new RoomError('not-host', 'Only the host can start another game');
    }
    if (!room.started || !room.settled) {
      throw new RoomError('invalid', 'The game is not over');
    }
    if (hostGone) room.hostId = requesterId;
    this.reopenLobby(room);
  }

  /**
   * Ends a game that is still running, with no points: any seated player can call it (quit, or
   * skip the wait for a disconnected player). Returns the cancelled game's id so its log can go.
   */
  cancelGame(code: string, requesterId: PlayerId): string {
    const room = this.getRoom(code);
    if (!room.players.some((p) => p.id === requesterId)) {
      throw new RoomError('not-in-room', `Player '${requesterId}' is not in room '${room.code}'`);
    }
    if (!room.started || room.settled) {
      throw new RoomError('invalid', 'There is no game to cancel');
    }
    const cancelled = room.id;
    this.reopenLobby(room);
    return cancelled;
  }

  /** Cancels games where a human has been gone for `graceMs`; returns what was cancelled. */
  expireDisconnected(graceMs: number): { code: string; roomId: string; closed: boolean }[] {
    const cutoff = this.now() - graceMs;
    const cancelled: { code: string; roomId: string; closed: boolean }[] = [];
    for (const room of this.rooms.values()) {
      if (!room.started || room.settled) continue;
      if (room.players.some((p) => !p.isBot && !p.connected && (p.disconnectedAt ?? 0) <= cutoff)) {
        const roomId = room.id;
        this.reopenLobby(room);
        // Everyone left on purpose: nobody can come back, so the room goes too.
        const closed = !room.players.some((p) => !p.isBot);
        if (closed) {
          for (const p of room.players) if (p.seatToken) this.seatIndex.delete(p.seatToken);
          this.rooms.delete(room.code);
        }
        cancelled.push({ code: room.code, roomId, closed });
      }
    }
    return cancelled;
  }

  /** In lobbies, hands host on once theirs has been gone for `graceMs`; returns the changed codes. */
  passHostFromDisconnected(graceMs: number): string[] {
    const cutoff = this.now() - graceMs;
    const changed: string[] = [];
    for (const room of this.rooms.values()) {
      if (room.started) continue;
      const host = room.players.find((p) => p.id === room.hostId);
      if (!host || host.connected || (host.disconnectedAt ?? 0) > cutoff) continue;
      const heir = room.players.find((p) => !p.isBot && p.connected);
      if (!heir) continue;
      room.hostId = heir.id;
      changed.push(room.code);
    }
    return changed;
  }

  /** Back to a lobby with the same room and totals; players who left lose their seat. */
  private reopenLobby(room: InternalRoom): void {
    this.removeSteppingDown(room);
    for (const p of room.players.filter((q) => q.left)) {
      if (p.seatToken !== null) this.seatIndex.delete(p.seatToken);
      delete room.leader;
    }
    room.players = room.players.filter((p) => !p.left);
    if (room.waiting.length) {
      room.players.push(...room.waiting);
      room.waiting = [];
      delete room.leader;
    }
    room.started = false;
    this.admitQueue(room);
    // A host who left or dropped cannot start the next game: a connected human takes over.
    const host = room.players.find((p) => p.id === room.hostId);
    if (!host?.connected) {
      const heir = room.players.find((p) => !p.isBot && p.connected);
      if (heir) room.hostId = heir.id;
      else if (!host) {
        const anyHuman = room.players.find((p) => !p.isBot);
        if (anyHuman) room.hostId = anyHuman.id;
      }
    }
    // A new id: the old game's log may still be on its way out.
    room.id = randomUUID();
    room.settled = false;
    room.seed = null;
    room.state = null;
    room.version = 0;
    room.lastActiveAt = this.now();
  }

  reopenForStrandedWaiter(code: string): boolean {
    const room = this.getRoom(code);
    if (
      room.started &&
      room.settled &&
      (room.waiting.some((p) => p.connected) ||
        (room.queue.some(
          (p) => p.clientId === undefined || !room.removedClientIds.has(p.clientId),
        ) &&
          room.players.filter((p) => !p.left && !p.steppingDown).length + room.waiting.length <
            room.plugin.maxPlayers)) &&
      !room.players.some((p) => !p.isBot && p.connected)
    ) {
      this.reopenLobby(room);
      return true;
    }
    return false;
  }

  reconnect(seatToken: string): ReconnectResult {
    if (typeof seatToken !== 'string' || seatToken.length === 0) {
      throw new RoomError('invalid-token', 'Invalid seat token');
    }
    const entry = this.seatIndex.get(seatToken);
    if (!entry) {
      throw new RoomError('invalid-token', 'Unknown seat token');
    }
    const room = this.rooms.get(entry.code);
    if (!room) {
      this.seatIndex.delete(seatToken);
      throw new RoomError('invalid-token', 'Room no longer exists');
    }
    const player = [...room.players, ...room.waiting].find((p) => p.id === entry.playerId);
    if (!player) {
      this.seatIndex.delete(seatToken);
      throw new RoomError('invalid-token', 'Player no longer in room');
    }
    if (
      player.left &&
      (room.players.filter((p) => !p.left).length + room.waiting.length >= room.plugin.maxPlayers ||
        [...room.waiting, ...room.queue].some(
          (p) => p.name.toLowerCase() === player.name.toLowerCase(),
        ))
    ) {
      this.seatIndex.delete(seatToken);
      throw new RoomError('invalid-token', 'Seat no longer available');
    }
    player.connected = true;
    delete player.disconnectedAt;
    delete player.left;
    room.lastActiveAt = this.now();
    this.reopenForStrandedWaiter(room.code);
    return { code: room.code, playerId: player.id };
  }

  setConnected(code: string, playerId: PlayerId, connected: boolean): void {
    const room = this.getRoom(code);
    const player = [...room.players, ...room.waiting].find((p) => p.id === playerId);
    if (!player) {
      throw new RoomError('not-in-room', `Player '${playerId}' is not in room '${room.code}'`);
    }
    if (player.connected !== connected) {
      if (connected) delete player.disconnectedAt;
      else player.disconnectedAt = this.now();
    }
    player.connected = connected;
    room.lastActiveAt = this.now();
    this.reopenForStrandedWaiter(room.code);
  }

  start(code: string, playerId: PlayerId): void {
    const room = this.getRoom(code);
    const player = room.players.find((p) => p.id === playerId);
    if (!player) {
      throw new RoomError('not-in-room', `Player '${playerId}' is not in room '${room.code}'`);
    }
    if (room.hostId !== playerId) {
      throw new RoomError('not-host', 'Only the host can start the game');
    }
    if (room.started) {
      throw new RoomError('already-started', `Room '${room.code}' has already started`);
    }
    if (room.players.length < room.plugin.minPlayers) {
      throw new RoomError(
        'not-enough-players',
        `Game '${room.gameId}' requires at least ${room.plugin.minPlayers} players`,
      );
    }

    const seed = this.generateHexToken(SEED_BYTES);
    const playerIds = room.players.map((p) => p.id);
    const config = room.plugin.winnerOf
      ? { ...(room.config as object | undefined), leader: room.leader }
      : room.config;
    let initialState: unknown;
    try {
      initialState = room.plugin.init(seed, config as never, playerIds);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to initialize game';
      throw new RoomError('invalid-config', message);
    }

    room.gameConfig = config;
    room.seed = seed;
    room.state = initialState;
    room.started = true;
    room.version = 0;
    room.gameNumber += 1;
    room.turnStartedAt = this.now();
    // Someone still gone from the lobby gets a fresh grace period for this game.
    for (const p of room.players) if (!p.isBot && !p.connected) p.disconnectedAt = this.now();
    room.lastActiveAt = this.now();
  }

  submit(code: string, playerId: PlayerId, action: unknown, expectedVersion: number): SubmitResult {
    const normalized = normalizeCode(code);
    const room = this.rooms.get(normalized);
    if (!room) {
      throw new RoomError('not-in-room', `Room '${normalized}' not found`);
    }
    const player = room.players.find((p) => p.id === playerId);
    if (!player) {
      throw new RoomError('not-in-room', `Player '${playerId}' is not in room '${room.code}'`);
    }
    if (!room.started || room.seed === null) {
      throw new RoomError('not-started', `Room '${room.code}' has not started`);
    }
    if (room.plugin.isTerminal(room.state as never)) {
      throw new RoomError('over', `Game in room '${room.code}' is already over`);
    }
    if (expectedVersion !== room.version) {
      throw new RoomError(
        'stale',
        `Expected version ${room.version}, got ${String(expectedVersion)}`,
      );
    }

    if (
      action === null ||
      typeof action !== 'object' ||
      typeof (action as { type?: unknown }).type !== 'string'
    ) {
      throw new RoomError('invalid', 'Action must be an object with a string type');
    }
    if ((action as { type: string }).type.startsWith('system/')) {
      throw new RoomError('invalid', 'Players cannot submit system actions');
    }

    const ctx: Ctx = {
      seed: room.seed,
      step: room.version,
      at: this.now(),
    };

    const verdict = room.plugin.validate(room.state as never, action as never, playerId, ctx);
    if (!verdict.ok) {
      throw new RoomError('invalid', verdict.reason);
    }

    room.state = room.plugin.apply(room.state as never, action as never, playerId, ctx);
    room.version += 1;
    room.turnStartedAt = ctx.at;
    room.lastActiveAt = ctx.at;
    return { version: room.version, at: ctx.at };
  }

  /**
   * Ephemeral reminder to the sole active human player.
   * Validates everything before mutating so a rejected nudge consumes no cooldown or cap.
   */
  nudge(
    code: string,
    senderId: PlayerId,
    expectedVersion: number,
    expectedGame: number,
  ): { targetId: PlayerId; version: number; gameNumber: number } {
    const normalized = normalizeCode(code);
    const room = this.rooms.get(normalized);
    if (!room) {
      throw new RoomError('not-in-room', `Room '${normalized}' not found`);
    }
    const sender = room.players.find((p) => p.id === senderId);
    if (!sender) {
      throw new RoomError('not-in-room', `Player '${senderId}' is not in room '${room.code}'`);
    }
    if (!room.started || room.seed === null) {
      throw new RoomError('not-started', `Room '${room.code}' has not started`);
    }
    if (room.plugin.isTerminal(room.state as never)) {
      throw new RoomError('over', `Game in room '${room.code}' is already over`);
    }
    if (expectedGame !== room.gameNumber) {
      throw new RoomError('stale', `Expected game ${room.gameNumber}, got ${String(expectedGame)}`);
    }
    if (expectedVersion !== room.version) {
      throw new RoomError(
        'stale',
        `Expected version ${room.version}, got ${String(expectedVersion)}`,
      );
    }

    const activePlayers = room.players.filter(
      (p) => room.plugin.legalActions(room.state as never, p.id).length > 0,
    );
    if (activePlayers.length !== 1) {
      throw new RoomError('invalid', 'Cannot nudge when there is not a single active player');
    }
    const target = activePlayers[0]!;
    if (target.id === senderId) {
      throw new RoomError('invalid', 'You cannot nudge yourself');
    }
    if (target.isBot) {
      throw new RoomError('invalid', 'You cannot nudge a bot');
    }
    if (!target.connected) {
      throw new RoomError('invalid', 'Cannot nudge a disconnected player');
    }

    const now = this.now();
    if (
      sender.lastNudgeSentAt !== undefined &&
      now - sender.lastNudgeSentAt < NUDGE_SENDER_COOLDOWN_MS
    ) {
      throw new RoomError('rate-limited', 'Please wait before nudging again');
    }
    if (
      target.lastNudgeReceivedAt !== undefined &&
      now - target.lastNudgeReceivedAt < NUDGE_RECIPIENT_COOLDOWN_MS
    ) {
      throw new RoomError('rate-limited', 'This player was just nudged');
    }

    const turnKey = `${room.seed}:${room.version}`;
    const turnCount = room.nudgeTurn?.key === turnKey ? room.nudgeTurn.count : 0;
    if (turnCount >= NUDGE_MAX_PER_TURN) {
      throw new RoomError('rate-limited', 'Maximum nudges reached for this turn');
    }

    sender.lastNudgeSentAt = now;
    target.lastNudgeReceivedAt = now;
    room.nudgeTurn = { key: turnKey, count: turnCount + 1 };
    return { targetId: target.id, version: room.version, gameNumber: room.gameNumber };
  }

  private turnLimit(room: InternalRoom): number {
    return (room.turnMs ?? 0) + (room.version === 0 ? (room.plugin.firstTurnExtraMs ?? 0) : 0);
  }

  /** Who is on the clock, for rooms with a turn timer: the first human with a move to make. */
  turnTimer(code: string): { playerId: PlayerId; version: number; ms: number } | null {
    const room = this.rooms.get(normalizeCode(code));
    if (!room?.turnMs || !room.started || room.seed === null) return null;
    if (room.plugin.isTerminal(room.state as never)) return null;
    const mover = room.players.find(
      (p) => !p.isBot && room.plugin.legalActions(room.state as never, p.id).length > 0,
    );
    return mover ? { playerId: mover.id, version: room.version, ms: this.turnLimit(room) } : null;
  }

  /** The turn ran out: the game's own timeout rule moves for the player. */
  submitTimeout(
    code: string,
    playerId: PlayerId,
    expectedVersion: number,
  ): SubmitResult & { action: { type: 'system/timeout'; player: PlayerId } } {
    const room = this.getRoom(code);
    if (!room.started || room.seed === null || room.plugin.isTerminal(room.state as never)) {
      throw new RoomError('not-started', `Room '${room.code}' has no game in progress`);
    }
    if (expectedVersion !== room.version) {
      throw new RoomError('stale', `Expected version ${room.version}, got ${expectedVersion}`);
    }
    const action = { type: 'system/timeout', player: playerId } as const;
    const ctx: Ctx = { seed: room.seed, step: room.version, at: this.now() };
    const verdict = room.plugin.validate(room.state as never, action as never, 'system', ctx);
    if (!verdict.ok) throw new RoomError('invalid', verdict.reason);
    room.state = room.plugin.apply(room.state as never, action as never, 'system', ctx);
    room.version += 1;
    room.turnStartedAt = ctx.at;
    room.lastActiveAt = ctx.at;
    return { version: room.version, at: ctx.at, action };
  }

  /** The setup of a started game, for the action log. */
  gameSetup(code: string): GameSetup {
    const room = this.getRoom(code);
    if (room.seed === null) {
      throw new RoomError('not-started', `Room '${room.code}' has not started`);
    }
    return {
      roomId: room.id,
      code: room.code,
      gameId: room.gameId,
      config: room.gameConfig,
      scores: room.scores,
      seed: room.seed,
      hostId: room.hostId,
      ...(room.password ? { password: room.password } : {}),
      turnMs: room.turnMs,
      ...(room.removedClientIds.size > 0 ? { removedClientIds: [...room.removedClientIds] } : {}),
      players: room.players.map(({ id, name, avatar, seatToken, clientId, isBot }) => ({
        id,
        name,
        ...(avatar ? { avatar } : {}),
        seatToken,
        ...(clientId !== undefined ? { clientId } : {}),
        isBot,
      })),
    };
  }

  /** Snapshot the lobby, including the lobby that a settled game would reopen into. */
  lobbySnapshot(code: string): GameSetup | null {
    const room = this.rooms.get(normalizeCode(code));
    if (!room || (room.started && !room.settled)) return null;
    const players = room.started
      ? [...room.players.filter((p) => !p.left), ...room.waiting]
      : room.players;
    // Not by who is connected: a shutdown drops everyone, and the lobby passes host on by itself.
    const hostId = players.some((p) => p.id === room.hostId)
      ? room.hostId
      : (players.find((p) => !p.isBot)?.id ?? room.hostId);
    const leader =
      room.started && (room.waiting.length || room.players.some((p) => p.left))
        ? undefined
        : room.leader;
    return {
      roomId: room.id,
      code: room.code,
      gameId: room.gameId,
      config: room.config,
      seed: null,
      scores: room.scores ? { ...room.scores } : undefined,
      leader,
      hostId,
      password: room.password,
      turnMs: room.turnMs,
      removedClientIds: [...room.removedClientIds],
      players: players.map(({ id, name, avatar, seatToken, clientId, isBot }) => ({
        id,
        name,
        ...(avatar ? { avatar } : {}),
        seatToken,
        clientId,
        isBot,
      })),
    };
  }

  /** Rebuilds a logged game by replaying its moves; humans start out disconnected. */
  restore({ setup, moves }: SavedGame): void {
    const plugin = Object.hasOwn(this.registry, setup.gameId)
      ? this.registry[setup.gameId]
      : undefined;
    if (!plugin) {
      throw new RoomError('unknown-game', `Unknown game '${setup.gameId}'`);
    }
    if (this.rooms.has(setup.code)) {
      throw new Error(`Room code '${setup.code}' is already in use`);
    }
    const { seed, config } = setup;
    const ids = setup.players.map((p) => p.id);
    let state: unknown = seed === null ? null : plugin.init(seed, config as never, ids);
    if (seed !== null)
      moves.forEach(({ playerId, action, at }, step) => {
        const ctx: Ctx = { seed, step, at };
        const verdict = plugin.validate(state as never, action as never, playerId, ctx);
        if (!verdict.ok) {
          throw new RoomError('invalid', `Logged move ${step + 1} is no longer legal`);
        }
        state = plugin.apply(state as never, action as never, playerId, ctx);
      });

    let lobbyConfig = config;
    if (
      seed !== null &&
      plugin.winnerOf &&
      config !== null &&
      typeof config === 'object' &&
      !Array.isArray(config)
    ) {
      const rest = { ...(config as Record<string, unknown>) };
      delete rest['leader'];
      lobbyConfig = Object.keys(rest).length ? rest : undefined;
    }

    this.rooms.set(setup.code, {
      id: setup.roomId,
      code: setup.code,
      gameId: setup.gameId,
      plugin,
      config: lobbyConfig,
      gameConfig: config,
      scores: setup.scores,
      leader: setup.leader,
      hostId: setup.hostId,
      password: setup.password,
      turnMs: setup.turnMs,
      turnStartedAt: this.now(),
      guesses: new Map(),
      removedClientIds: new Set(setup.removedClientIds ?? []),
      waiting: [],
      queue: [],
      admitted: [],
      steppedDown: [],
      players: setup.players.map(({ avatar, ...p }) => ({
        ...p,
        ...(isAvatar(avatar) ? { avatar } : {}),
        connected: p.isBot,
        ...(p.isBot ? {} : { disconnectedAt: this.now() }),
      })),
      // Seats may have gaps after people left, so count from the highest id.
      // Scores keep the ids of people who left, so a newcomer must not get one of those.
      nextPlayerSeq:
        Math.max(
          0,
          ...[...ids, ...Object.keys(setup.scores ?? {})].map((id) => Number(id.slice(1))),
        ) + 1,
      started: seed !== null,
      settled: false,
      seed,
      state,
      version: moves.length,
      gameNumber: seed === null ? 0 : 1,
      lastActiveAt: this.now(),
    });
    for (const p of setup.players) {
      if (p.seatToken !== null) {
        this.seatIndex.set(p.seatToken, { code: setup.code, playerId: p.id });
      }
    }
  }

  lobbyInfo(code: string): LobbyInfo {
    const room = this.getRoom(code);
    return {
      code: room.code,
      gameId: room.gameId,
      host: room.hostId,
      started: room.started,
      version: room.version,
      gameNumber: room.gameNumber,
      ...(room.password ? { password: room.password } : {}),
      ...(room.config !== undefined ? { config: room.config } : {}),
      ...(room.turnMs ? { turnMs: room.turnMs } : {}),
      ...(room.turnMs && room.started && !room.plugin.isTerminal(room.state as never)
        ? { turnLeftMs: Math.max(0, room.turnStartedAt + this.turnLimit(room) - this.now()) }
        : {}),
      ...(room.waiting.length
        ? {
            waiting: room.waiting.map((p) => ({
              id: p.id,
              name: p.name,
              ...(p.avatar ? { avatar: p.avatar } : {}),
              connected: p.connected,
              isBot: false,
            })),
          }
        : {}),
      ...(room.queue.length
        ? {
            queue: room.queue.map(({ id, name, avatar }) => ({
              id,
              name,
              ...(avatar ? { avatar } : {}),
            })),
          }
        : {}),
      ...(room.started && room.settled ? { nextSeats: this.nextSeats(room) } : {}),
      players: room.players.map((p) => ({
        id: p.id,
        name: p.name,
        ...(p.avatar ? { avatar: p.avatar } : {}),
        connected: p.connected,
        isBot: p.isBot,
        ...(p.steppingDown ? { steppingDown: true as const } : {}),
        ...(room.scores ? { score: room.scores[p.id] ?? 0 } : {}),
      })),
    };
  }

  hasBots(code: string): boolean {
    const room = this.getRoom(code);
    return room.players.some((p) => p.isBot);
  }

  nextBotTurn(code: string): BotTurn | null {
    const room = this.rooms.get(normalizeCode(code));
    if (!room || !room.started || room.seed === null || !room.plugin.bot) {
      return null;
    }
    if (room.plugin.isTerminal(room.state as never)) {
      return null;
    }
    for (const player of room.players) {
      if (!player.isBot) {
        continue;
      }
      const legalActions = room.plugin.legalActions(room.state as never, player.id);
      if (legalActions.length === 0) {
        continue;
      }
      const view = room.plugin.viewFor(room.state as never, player.id);
      const rng = rngFor(room.seed, room.version);
      const botFn = room.plugin.bot;
      return {
        playerId: player.id,
        version: room.version,
        chooseAction: () => botFn(view as never, legalActions as never, rng),
      };
    }
    return null;
  }

  viewFor(code: string, playerId: PlayerId): ViewResult {
    const room = this.getRoom(code);
    const player = room.players.find((p) => p.id === playerId);
    if (!player) {
      throw new RoomError('not-in-room', `Player '${playerId}' is not in room '${room.code}'`);
    }
    if (!room.started) {
      throw new RoomError('not-started', `Room '${room.code}' has not started`);
    }
    return {
      version: room.version,
      view: room.plugin.viewFor(room.state as never, playerId),
    };
  }

  get activeRoomCount(): number {
    return this.rooms.size;
  }

  get connectedPlayerCount(): number {
    let count = 0;
    for (const room of this.rooms.values()) {
      for (const player of [...room.players, ...room.waiting]) {
        if (player.connected && !player.isBot) {
          count += 1;
        }
      }
    }
    return count;
  }

  roomGameId(code: string): string | undefined {
    return this.rooms.get(normalizeCode(code))?.gameId;
  }

  /** Computes and consumes terminal settlement data once per room; returns null if not terminal or already settled. */
  settleIfTerminal(code: string): TerminalSettlement | null {
    const room = this.getRoom(code);
    if (!room.started || room.settled || !room.plugin.isTerminal(room.state as never)) {
      return null;
    }
    room.settled = true;
    const deltas = room.plugin.settle(room.state as never);
    room.scores = { ...room.scores };
    for (const [id, delta] of Object.entries(deltas)) {
      room.scores[id] = (room.scores[id] ?? 0) + delta;
    }
    room.leader = room.plugin.winnerOf?.(room.state as never);
    return {
      settlementId: `${room.code}:${room.id}`,
      roomCode: room.code,
      gameId: room.gameId,
      at: room.lastActiveAt,
      deltas,
      players: room.players.map((p) => ({ id: p.id, name: p.name })),
    };
  }

  /** Drops rooms idle for `idleMs` with no connected human; returns how many. */
  sweepIdle(): number {
    const cutoff = this.now() - this.idleMs;
    let swept = 0;
    for (const [code, room] of this.rooms) {
      if (
        room.lastActiveAt <= cutoff &&
        ![...room.players, ...room.waiting].some((p) => !p.isBot && p.connected)
      ) {
        for (const player of [...room.players, ...room.waiting]) {
          if (player.seatToken !== null) {
            this.seatIndex.delete(player.seatToken);
          }
        }
        this.rooms.delete(code);
        swept += 1;
      }
    }
    return swept;
  }
}
