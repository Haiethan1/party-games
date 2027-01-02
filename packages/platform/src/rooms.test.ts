import { challenge24, solve, type Challenge24View } from '@party-games/challenge24';
import type { Ctx, GamePlugin } from '@party-games/game-kit';
import { describe, expect, it } from 'vitest';
import { RoomError, RoomManager } from './rooms.js';

const ALLOWED_CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/;

function makeCounterRandomBytes(start = 0): (n: number) => Uint8Array {
  let counter = start;
  return (n: number) => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      out[i] = (counter + i) & 0xff;
    }
    counter += n;
    return out;
  };
}

describe('RoomManager', () => {
  it('keeps avatars through joining, waiting, reconnecting and reopening while enforcing names', () => {
    const manager = new RoomManager({ challenge24: { ...challenge24, maxPlayers: 4 } });
    const host = manager.createRoom(
      'challenge24',
      'Alice',
      undefined,
      false,
      undefined,
      undefined,
      undefined,
      '🐱',
    );
    const guest = manager.join(host.code, 'Bob', undefined, undefined, undefined, '🐶');
    expect(manager.lobbyInfo(host.code).players).toMatchObject([
      { name: 'Alice', avatar: '🐱' },
      { name: 'Bob', avatar: '🐶' },
    ]);
    manager.reconnect(guest.seatToken);
    manager.start(host.code, host.playerId);
    expect(manager.gameSetup(host.code).players).toMatchObject([
      { avatar: '🐱' },
      { avatar: '🐶' },
    ]);
    manager.join(host.code, 'Cara', undefined, undefined, undefined, '🦊');
    expect(manager.lobbyInfo(host.code).waiting).toMatchObject([{ name: 'Cara', avatar: '🦊' }]);
    expect(() => manager.enqueue(manager.watch(host.code), 'cArA')).toThrow(
      expect.objectContaining({ code: 'duplicate-name' }),
    );
    manager.enqueue(manager.watch(host.code), 'Dan', undefined, '🐼');
    expect(() => manager.join(host.code, 'dAN')).toThrow(
      expect.objectContaining({ code: 'duplicate-name' }),
    );
    expect(() => manager.join(host.code, 'aLIce')).toThrow(
      expect.objectContaining({ code: 'duplicate-name' }),
    );
    expect(() =>
      manager.join(host.code, 'Eve', undefined, undefined, undefined, 'invalid'),
    ).toThrow(expect.objectContaining({ code: 'invalid-payload' }));
    manager.cancelGame(host.code, host.playerId);
    expect(manager.lobbyInfo(host.code).players).toMatchObject([
      { avatar: '🐱' },
      { avatar: '🐶' },
      { avatar: '🦊' },
      { avatar: '🐼' },
    ]);
    manager.start(host.code, host.playerId);
    expect(manager.gameSetup(host.code).players).toMatchObject([
      { avatar: '🐱' },
      { avatar: '🐶' },
      { avatar: '🦊' },
      { avatar: '🐼' },
    ]);
  });

  it('carries preset avatars through queue admission, step down, and recovery', () => {
    const manager = new RoomManager({ challenge24: { ...challenge24, maxPlayers: 1 } });
    const host = manager.createRoom(
      'challenge24',
      'Alice',
      undefined,
      false,
      undefined,
      'alice',
      undefined,
      '🐱',
    );
    const watched = manager.watch(host.code);
    manager.enqueue(watched, 'Bob', 'bob', '🐶');
    expect(manager.lobbyInfo(host.code).queue).toMatchObject([{ name: 'Bob', avatar: '🐶' }]);
    manager.setSteppingDown(host.code, host.playerId, true);
    expect(manager.takeSteppedDown(host.code)).toMatchObject([{ name: 'Alice', avatar: '🐱' }]);
    expect(manager.takeAdmitted(host.code)).toMatchObject([{ name: 'Bob', avatar: '🐶' }]);
    expect(() => manager.enqueue(watched, 'bOB', 'alice', '🐱')).toThrow(
      expect.objectContaining({ code: 'duplicate-name' }),
    );
    manager.enqueue(watched, 'Alice', 'alice', '🐱');
    expect(manager.lobbyInfo(host.code).queue).toMatchObject([{ name: 'Alice', avatar: '🐱' }]);
    const setup = manager.lobbySnapshot(host.code)!;
    const restored = new RoomManager({ challenge24 });
    restored.restore({ setup, moves: [] });
    expect(restored.lobbyInfo(host.code).players).toMatchObject([{ name: 'Bob', avatar: '🐶' }]);
    expect(() => manager.enqueue(watched, 'Cat', undefined, 'bad')).toThrow(
      expect.objectContaining({ code: 'invalid-payload' }),
    );
  });
  it('steps a host down in the lobby and admits the queue without changing room identity', () => {
    const manager = new RoomManager({ challenge24: { ...challenge24, maxPlayers: 1 } });
    const host = manager.createRoom('challenge24', 'Alice', undefined, false, undefined, 'alice');
    const watched = manager.watch(host.code);
    manager.enqueue(watched, 'Bob');
    manager.setSteppingDown(host.code, host.playerId, true);
    expect(manager.takeSteppedDown(host.code)).toEqual([
      { playerId: host.playerId, name: 'Alice', clientId: 'alice' },
    ]);
    const [bob] = manager.takeAdmitted(host.code);
    expect(manager.lobbyInfo(host.code).host).toBe(bob?.playerId);
    expect(manager.spectate(watched)).not.toBeNull();
    expect(() => manager.reconnect(host.seatToken)).toThrow(
      expect.objectContaining({ code: 'invalid-token' }),
    );
  });

  it('keeps a flagged seat through reconnect, supports undo, and swaps on cancellation', () => {
    const manager = new RoomManager({ challenge24: { ...challenge24, maxPlayers: 2 } });
    const host = manager.createRoom('challenge24', 'Alice');
    const bob = manager.join(host.code, 'Bob');
    manager.start(host.code, host.playerId);
    manager.enqueue(manager.watch(host.code), 'Cat');
    manager.setSteppingDown(host.code, bob.playerId, true);
    manager.setConnected(host.code, bob.playerId, false);
    manager.reconnect(bob.seatToken);
    expect(
      manager.lobbyInfo(host.code).players.find((p) => p.id === bob.playerId)?.steppingDown,
    ).toBe(true);
    manager.setSteppingDown(host.code, bob.playerId, false);
    expect(
      manager.lobbyInfo(host.code).players.find((p) => p.id === bob.playerId)?.steppingDown,
    ).toBeUndefined();
    manager.setSteppingDown(host.code, bob.playerId, true);
    manager.cancelGame(host.code, host.playerId);
    expect(manager.takeSteppedDown(host.code).map((p) => p.name)).toEqual(['Bob']);
    const [cat] = manager.takeAdmitted(host.code);
    expect(manager.reconnect(cat!.seatToken).playerId).toBe(cat!.playerId);
    expect(() => manager.reconnect(bob.seatToken)).toThrow(
      expect.objectContaining({ code: 'invalid-token' }),
    );
  });

  it('does not remove the last human and rejects bots', () => {
    const manager = new RoomManager({
      challenge24: { ...challenge24, bot: () => ({ type: 'move' }) },
    });
    const host = manager.createRoom('challenge24', 'Alice');
    const bot = manager.addBot(host.code, host.playerId);
    expect(() => manager.setSteppingDown(host.code, bot.id, true)).toThrow(
      expect.objectContaining({ code: 'not-in-room' }),
    );
    expect(() => manager.setSteppingDown(host.code, host.playerId, true)).toThrow(
      expect.objectContaining({ code: 'invalid' }),
    );
    manager.start(host.code, host.playerId);
    manager.setSteppingDown(host.code, host.playerId, true);
    manager.cancelGame(host.code, host.playerId);
    expect(
      manager.lobbyInfo(host.code).players.find((p) => p.id === host.playerId)?.steppingDown,
    ).toBeUndefined();
  });

  it('applies a disconnected player’s request when the game expires', () => {
    let now = 1000;
    const manager = new RoomManager(
      { challenge24: { ...challenge24, maxPlayers: 2 } },
      { now: () => now },
    );
    const host = manager.createRoom('challenge24', 'Alice');
    const bob = manager.join(host.code, 'Bob');
    manager.start(host.code, host.playerId);
    manager.enqueue(manager.watch(host.code), 'Cat');
    manager.setSteppingDown(host.code, bob.playerId, true);
    manager.setConnected(host.code, bob.playerId, false);
    now += 2000;
    expect(manager.expireDisconnected(1000)).toHaveLength(1);
    expect(manager.takeSteppedDown(host.code).map((p) => p.name)).toEqual(['Bob']);
    expect(manager.takeAdmitted(host.code).map((p) => p.name)).toEqual(['Cat']);
  });

  it('rejects waiting seats', () => {
    const manager = new RoomManager({ challenge24: { ...challenge24, maxPlayers: 2 } });
    const host = manager.createRoom('challenge24', 'Alice');
    const bob = manager.join(host.code, 'Bob');
    manager.start(host.code, host.playerId);
    manager.leave(host.code, bob.playerId);
    const waiting = manager.join(host.code, 'Waiter');
    expect(() => manager.setSteppingDown(host.code, waiting.playerId, true)).toThrow(
      expect.objectContaining({ code: 'not-in-room' }),
    );
  });
  it('admits queued spectators in order only when seats open at the boundary', () => {
    const manager = new RoomManager({ challenge24: { ...challenge24, maxPlayers: 3 } });
    const host = manager.createRoom('challenge24', 'Alice');
    const bob = manager.join(host.code, 'Bob');
    const cat = manager.join(host.code, 'Cat');
    manager.start(host.code, host.playerId);
    const watched = manager.watch(host.code);
    manager.enqueue(watched, 'Dan');
    manager.enqueue(watched, 'Eve');
    manager.enqueue(watched, 'Fay');
    manager.leave(host.code, bob.playerId);
    manager.leave(host.code, cat.playerId);
    expect(manager.takeAdmitted(host.code)).toEqual([]);
    manager.cancelGame(host.code, host.playerId);
    expect(manager.takeAdmitted(host.code).map((p) => p.name)).toEqual(['Dan', 'Eve']);
    expect(manager.lobbyInfo(host.code).queue?.map((p) => p.name)).toEqual(['Fay']);
  });

  it('preserves reconnect seats and drops withdrawn queue entries', () => {
    const manager = new RoomManager({ challenge24: { ...challenge24, maxPlayers: 3 } });
    const host = manager.createRoom('challenge24', 'Alice');
    const bob = manager.join(host.code, 'Bob');
    const cat = manager.join(host.code, 'Cat');
    manager.start(host.code, host.playerId);
    const watched = manager.watch(host.code);
    const head = manager.enqueue(watched, 'Dan');
    manager.enqueue(watched, 'Eve');
    expect(() => manager.enqueue(watched, 'bob')).toThrow(
      expect.objectContaining({ code: 'duplicate-name' }),
    );
    expect(() => manager.join(host.code, 'Eve')).toThrow(
      expect.objectContaining({ code: 'duplicate-name' }),
    );
    manager.dequeue(watched, head);
    manager.setConnected(host.code, bob.playerId, false);
    manager.leave(host.code, cat.playerId);
    expect(() => manager.join(host.code, 'Fred')).toThrow(
      expect.objectContaining({ code: 'room-full' }),
    );
    manager.reconnect(cat.seatToken);
    manager.cancelGame(host.code, host.playerId);
    expect(manager.takeAdmitted(host.code)).toEqual([]);
    expect(manager.lobbyInfo(host.code).queue?.map((p) => p.name)).toEqual(['Eve']);
    manager.leave(host.code, cat.playerId);
    expect(manager.takeAdmitted(host.code).map((p) => p.name)).toEqual(['Eve']);
  });

  it('hands the last lobby seat to the queue and makes the newcomer host', () => {
    const manager = new RoomManager({ challenge24: { ...challenge24, maxPlayers: 1 } });
    const host = manager.createRoom('challenge24', 'Alice');
    manager.enqueue(manager.watch(host.code), 'Bob');
    expect(manager.leave(host.code, host.playerId)).toBe(true);
    const admitted = manager.takeAdmitted(host.code);
    expect(manager.lobbyInfo(host.code).host).toBe(admitted[0]?.playerId);
  });

  it('prefers an existing player over a queued newcomer when the lobby host leaves', () => {
    const manager = new RoomManager({ challenge24: { ...challenge24, maxPlayers: 2 } });
    const host = manager.createRoom('challenge24', 'Alice');
    const bob = manager.join(host.code, 'Bob');
    manager.enqueue(manager.watch(host.code), 'Cat');
    manager.leave(host.code, host.playerId);
    expect(manager.takeAdmitted(host.code).map((p) => p.name)).toEqual(['Cat']);
    expect(manager.lobbyInfo(host.code).host).toBe(bob.playerId);
  });

  it('prefers an existing player over a queued newcomer when reopening after the host leaves', () => {
    const manager = new RoomManager({ challenge24: { ...challenge24, maxPlayers: 2 } });
    const host = manager.createRoom('challenge24', 'Alice');
    const bob = manager.join(host.code, 'Bob');
    manager.start(host.code, host.playerId);
    manager.enqueue(manager.watch(host.code), 'Cat');
    manager.leave(host.code, host.playerId);
    manager.cancelGame(host.code, bob.playerId);
    expect(manager.takeAdmitted(host.code).map((p) => p.name)).toEqual(['Cat']);
    expect(manager.lobbyInfo(host.code).host).toBe(bob.playerId);
  });

  it('assigns a newcomer as host when a restored bot-only lobby has no seated host', () => {
    const manager = new RoomManager({ challenge24 });
    manager.restore({
      setup: {
        roomId: 'r',
        code: 'ABCD',
        gameId: 'challenge24',
        config: { rounds: 1 },
        seed: null,
        hostId: 'p1',
        players: [{ id: 'p2', name: 'Bot', seatToken: 'bot', isBot: true }],
      },
      moves: [],
    });

    const newcomer = manager.join('ABCD', 'Alice');
    expect(manager.lobbyInfo('ABCD').host).toBe(newcomer.playerId);
    expect(() => manager.start('ABCD', newcomer.playerId)).not.toThrow();
  });

  it('assigns an admitted spectator as host when a restored bot-only lobby has no seated host', () => {
    const manager = new RoomManager({ challenge24 });
    manager.restore({
      setup: {
        roomId: 'r',
        code: 'ABCD',
        gameId: 'challenge24',
        config: { rounds: 1 },
        seed: null,
        hostId: 'p1',
        players: [{ id: 'p2', name: 'Bot', seatToken: 'bot', isBot: true }],
      },
      moves: [],
    });
    manager.enqueue(manager.watch('ABCD'), 'Alice');
    const admitted = manager.takeAdmitted('ABCD')[0]!;
    expect(manager.lobbyInfo('ABCD').host).toBe(admitted.playerId);
    expect(() => manager.start('ABCD', admitted.playerId)).not.toThrow();
  });

  it('reserves a departed player name for the queue through lobby reopening', () => {
    const manager = new RoomManager({ challenge24 });
    const host = manager.createRoom('challenge24', 'Alice');
    const bob = manager.join(host.code, 'Bob');
    manager.start(host.code, host.playerId);
    manager.leave(host.code, bob.playerId);
    manager.enqueue(manager.watch(host.code), 'bOb');
    expect(() => manager.reconnect(bob.seatToken)).toThrow(
      expect.objectContaining({ code: 'invalid-token' }),
    );
    expect(() => manager.cancelGame(host.code, host.playerId)).not.toThrow();
    expect(manager.takeAdmitted(host.code).map((p) => p.name)).toEqual(['bOb']);
    expect(manager.lobbyInfo(host.code).players.map((p) => p.name)).toEqual(['Alice', 'bOb']);
  });

  it('creates rooms with 4-letter codes (no I/O) and 16-byte hex seat tokens', () => {
    const manager = new RoomManager({ challenge24 });
    const created = manager.createRoom('challenge24', '  Alice  ');

    expect(created.code).toMatch(ALLOWED_CODE_RE);
    expect(created.code).not.toContain('I');
    expect(created.code).not.toContain('O');
    expect(created.seatToken).toMatch(/^[0-9a-f]{32}$/);
    expect(created.playerId).toBe('p1');

    const info = manager.lobbyInfo(created.code);
    expect(info).toEqual({
      code: created.code,
      gameId: 'challenge24',
      host: 'p1',
      started: false,
      version: 0,
      gameNumber: 0,
      players: [{ id: 'p1', name: 'Alice', connected: true, isBot: false }],
    });
  });

  it('caps the rooms one visitor holds until they really close', () => {
    const manager = new RoomManager({ challenge24 }, { maxRoomsPerVisitor: 2 });
    const create = (source?: string) =>
      manager.createRoom('challenge24', 'A', undefined, false, undefined, undefined, source);
    const first = create('x');
    create('x');
    expect(() => create('x')).toThrow(expect.objectContaining({ code: 'too-many-rooms' }));
    create('y');
    create(); // no source, no cap
    // Handing the room to someone else does not free the creator's slot.
    manager.join(first.code, 'B');
    manager.leave(first.code, first.playerId);
    expect(() => create('x')).toThrow(expect.objectContaining({ code: 'too-many-rooms' }));
    // Closing it does.
    manager.leave(first.code, 'p2');
    create('x');
  });

  it('handles code collisions deterministically with injected randomBytes', () => {
    const sequence = [
      new Uint8Array([0, 0, 0, 0]), // AAAA
      new Uint8Array(16).fill(0x11), // host seat token 1
      new Uint8Array([0, 0, 0, 0]), // collides AAAA
      new Uint8Array([1, 2, 3, 4]), // BCDE
      new Uint8Array(16).fill(0x22), // host seat token 2
    ];
    let idx = 0;
    const manager = new RoomManager(
      { challenge24 },
      { randomBytes: () => sequence[idx++] ?? new Uint8Array(16) },
    );

    const r1 = manager.createRoom('challenge24', 'Alice');
    const r2 = manager.createRoom('challenge24', 'Bob');
    expect(r1.code).toBe('AAAA');
    expect(r2.code).toBe('BCDE');
  });

  it('produces identical rooms and games given identical injected randomBytes and clock', () => {
    const makeAndPlay = () => {
      let nowMs = 1_700_000_000_000;
      const manager = new RoomManager(
        { challenge24 },
        { now: () => nowMs, randomBytes: makeCounterRandomBytes(7) },
      );
      const host = manager.createRoom('challenge24', 'Alice', { rounds: 2 });
      const guest = manager.join(host.code, 'Bob');
      nowMs += 500;
      manager.start(host.code, host.playerId);
      return {
        host,
        guest,
        lobby: manager.lobbyInfo(host.code),
        view: manager.viewFor(host.code, host.playerId),
      };
    };

    expect(makeAndPlay()).toEqual(makeAndPlay());
  });

  it('validates createRoom, join, reconnect, and start error cases', () => {
    const manager = new RoomManager({ challenge24 });

    expect(() => manager.createRoom('unknown', 'Alice')).toThrow(RoomError);
    try {
      manager.createRoom('unknown', 'Alice');
    } catch (err) {
      expect((err as RoomError).code).toBe('unknown-game');
    }

    expect(() => manager.createRoom('challenge24', '   ')).toThrow(RoomError);
    expect(() => manager.createRoom('challenge24', 'x'.repeat(25))).toThrow(RoomError);

    const host = manager.createRoom('challenge24', 'Alice', { rounds: 1 });
    expect(() => manager.join('ZZZZ', 'Bob')).toThrow(RoomError);
    expect(() => manager.join(host.code, '   ')).toThrow(RoomError);
    expect(() => manager.join(host.code, ' Alice ')).toThrow(RoomError);

    // Start requires >= minPlayers (2)
    try {
      manager.start(host.code, host.playerId);
      expect.fail('Expected not-enough-players error');
    } catch (err) {
      expect((err as RoomError).code).toBe('not-enough-players');
    }

    const p2 = manager.join(host.code, 'Bob');
    // Only host can start
    try {
      manager.start(host.code, p2.playerId);
      expect.fail('Expected not-host error');
    } catch (err) {
      expect((err as RoomError).code).toBe('not-host');
    }

    // Fill up to maxPlayers (8) then reject 9th
    for (let i = 3; i <= 8; i++) {
      manager.join(host.code, `Player${i}`);
    }
    try {
      manager.join(host.code, 'Player9');
      expect.fail('Expected room-full error');
    } catch (err) {
      expect((err as RoomError).code).toBe('room-full');
    }

    // Reconnect errors
    try {
      manager.reconnect('deadbeef'.repeat(4));
      expect.fail('Expected invalid-token error');
    } catch (err) {
      expect((err as RoomError).code).toBe('invalid-token');
    }

    manager.start(host.code, host.playerId);
    // Double start rejected
    try {
      manager.start(host.code, host.playerId);
      expect.fail('Expected already-started error');
    } catch (err) {
      expect((err as RoomError).code).toBe('already-started');
    }
  });

  it('keeps late joiners waiting until the lobby reopens', () => {
    const manager = new RoomManager({ challenge24 });
    const host = manager.createRoom('challenge24', 'Alice');
    manager.join(host.code, 'Bob');
    manager.start(host.code, host.playerId);
    const late = manager.join(host.code, 'Charlie');
    expect(manager.lobbyInfo(host.code).waiting).toEqual([
      { id: late.playerId, name: 'Charlie', connected: true, isBot: false },
    ]);
    expect(() => manager.viewFor(host.code, late.playerId)).toThrow();
    manager.cancelGame(host.code, host.playerId);
    expect(manager.lobbyInfo(host.code).players.map((p) => p.name)).toEqual([
      'Alice',
      'Bob',
      'Charlie',
    ]);
    manager.start(host.code, host.playerId);
    expect(manager.viewFor(host.code, late.playerId)).toBeDefined();
  });

  it('reuses left seats and invalidates conflicting reconnects', () => {
    const manager = new RoomManager({ challenge24: { ...challenge24, maxPlayers: 2 } });
    const host = manager.createRoom('challenge24', 'Alice');
    const bob = manager.join(host.code, 'Bob');
    manager.start(host.code, host.playerId);
    expect(() => manager.join(host.code, 'Charlie')).toThrow(
      expect.objectContaining({ code: 'room-full' }),
    );
    manager.leave(host.code, bob.playerId);
    const late = manager.join(host.code, 'Bob');
    expect(() => manager.reconnect(bob.seatToken)).toThrow(
      expect.objectContaining({ code: 'invalid-token' }),
    );
    manager.setConnected(host.code, late.playerId, false);
    expect(manager.lobbyInfo(host.code).waiting?.[0]?.connected).toBe(false);
    expect(manager.connectedPlayerCount).toBe(1);
    manager.reconnect(late.seatToken);
    expect(manager.connectedPlayerCount).toBe(2);
    manager.leave(host.code, late.playerId);
    expect(() => manager.reconnect(late.seatToken)).toThrow(
      expect.objectContaining({ code: 'invalid-token' }),
    );
    expect(manager.lobbyInfo(host.code).waiting).toBeUndefined();
  });

  it('checks password and removed clients in started rooms', () => {
    const manager = new RoomManager({ challenge24 });
    const host = manager.createRoom('challenge24', 'Alice', undefined, true);
    const kicked = manager.join(host.code, 'Kicked', host.password, 'local', 'removed-client');
    manager.kick(host.code, host.playerId, kicked.playerId);
    manager.join(host.code, 'Bob', host.password);
    manager.start(host.code, host.playerId);
    expect(() => manager.join(host.code, 'Charlie', 'wrong')).toThrow(
      expect.objectContaining({ code: 'wrong-password' }),
    );
    expect(() =>
      manager.join(host.code, 'Kicked', host.password, 'local', 'removed-client'),
    ).toThrow(expect.objectContaining({ code: 'removed' }));
  });

  it('promotes waiting players on expiry without closing the room', () => {
    let now = 1000;
    const manager = new RoomManager({ challenge24 }, { now: () => now });
    const host = manager.createRoom('challenge24', 'Alice');
    const bob = manager.join(host.code, 'Bob');
    manager.start(host.code, host.playerId);
    manager.leave(host.code, host.playerId);
    manager.leave(host.code, bob.playerId);
    const late = manager.join(host.code, 'Charlie');
    now += 100;
    expect(manager.expireDisconnected(100)[0]?.closed).toBe(false);
    expect(manager.lobbyInfo(host.code)).toMatchObject({ host: late.playerId, started: false });
  });

  it('handles setConnected and reconnect seat restoration', () => {
    const manager = new RoomManager({ challenge24 });
    const host = manager.createRoom('challenge24', 'Alice');
    const guest = manager.join(host.code, 'Bob');

    manager.setConnected(host.code, guest.playerId, false);
    expect(
      manager.lobbyInfo(host.code).players.find((p) => p.id === guest.playerId)?.connected,
    ).toBe(false);

    const reconnected = manager.reconnect(guest.seatToken);
    expect(reconnected).toEqual({ code: host.code, playerId: guest.playerId });
    expect(
      manager.lobbyInfo(host.code).players.find((p) => p.id === guest.playerId)?.connected,
    ).toBe(true);
  });

  it('enforces submit preconditions, stale version, validation, Ctx, and terminal over', () => {
    const observedCtx: Ctx[] = [];
    const spyPlugin: GamePlugin<
      { step: number; over: boolean },
      { type: 'step' },
      { step: number }
    > = {
      id: 'spy',
      minPlayers: 2,
      maxPlayers: 4,
      init: () => ({ step: 0, over: false }),
      validate: (state, action, _actor, ctx) => {
        observedCtx.push(ctx);
        if (state.over) return { ok: false, reason: 'over' };
        return action.type === 'step' ? { ok: true } : { ok: false, reason: 'bad type' };
      },
      apply: (state) => ({ step: state.step + 1, over: true }),
      legalActions: (state) => (state.over ? [] : [{ type: 'step' }]),
      isTerminal: (state) => state.over,
      viewFor: (state) => ({ step: state.step }),
      settle: () => ({ p1: 0, p2: 0 }),
      secretsOf: () => [],
    };

    let nowMs = 5_000;
    const manager = new RoomManager(
      { spy: spyPlugin },
      { now: () => nowMs, randomBytes: makeCounterRandomBytes(1) },
    );

    const host = manager.createRoom('spy', 'Alice');
    const guest = manager.join(host.code, 'Bob');

    // Before start
    try {
      manager.submit(host.code, host.playerId, { type: 'step' }, 0);
      expect.fail('Expected not-started');
    } catch (err) {
      expect((err as RoomError).code).toBe('not-started');
    }

    manager.start(host.code, host.playerId);

    // Not in room
    try {
      manager.submit(host.code, 'outsider', { type: 'step' }, 0);
      expect.fail('Expected not-in-room');
    } catch (err) {
      expect((err as RoomError).code).toBe('not-in-room');
    }

    // Stale version
    try {
      manager.submit(host.code, host.playerId, { type: 'step' }, 1);
      expect.fail('Expected stale');
    } catch (err) {
      expect((err as RoomError).code).toBe('stale');
    }

    // Invalid action
    try {
      manager.submit(host.code, host.playerId, { type: 'nope' }, 0);
      expect.fail('Expected invalid');
    } catch (err) {
      expect((err as RoomError).code).toBe('invalid');
    }

    // System action rejected from players
    try {
      manager.submit(host.code, host.playerId, { type: 'system/timeout' }, 0);
      expect.fail('Expected invalid');
    } catch (err) {
      expect((err as RoomError).code).toBe('invalid');
    }

    // Valid submit passes Ctx with seed, step: 0, at: now()
    nowMs = 9_999;
    const res = manager.submit(host.code, guest.playerId, { type: 'step' }, 0);
    expect(res).toEqual({ version: 1, at: 9999 });
    const lastCtx = observedCtx[observedCtx.length - 1];
    expect(lastCtx?.step).toBe(0);
    expect(lastCtx?.at).toBe(9_999);
    expect(lastCtx?.seed).toMatch(/^[0-9a-f]{32}$/);

    // Game is now over
    try {
      manager.submit(host.code, host.playerId, { type: 'step' }, 1);
      expect.fail('Expected over');
    } catch (err) {
      expect((err as RoomError).code).toBe('over');
    }
  });

  it('plays a full challenge24 game and never leaks the seed in any public return value', () => {
    const manager = new RoomManager({ challenge24 });
    const created = manager.createRoom('challenge24', 'Alice', { rounds: 2 });
    const joined = manager.join(created.code, 'Bob');
    manager.setConnected(created.code, joined.playerId, false);
    const reconnected = manager.reconnect(joined.seatToken);
    manager.start(created.code, created.playerId);

    // Read seed from manager internals purely to verify zero-leak invariant
    const internalRooms = (manager as unknown as { rooms: Map<string, { seed: string | null }> })
      .rooms;
    const seed = internalRooms.get(created.code)?.seed;
    expect(seed).toMatch(/^[0-9a-f]{32}$/);

    const lobbyBefore = manager.lobbyInfo(created.code);
    const view0 = manager.viewFor(created.code, created.playerId);
    const hand0 = (view0.view as Challenge24View).hand;
    const expr0 = solve(hand0);
    expect(expr0).not.toBeNull();

    const submit1 = manager.submit(
      created.code,
      created.playerId,
      { type: 'answer', expression: expr0 as string },
      view0.version,
    );
    expect(submit1).toEqual({ version: 1, at: expect.any(Number) });

    // Stale submit with old version 0 fails
    try {
      manager.submit(
        created.code,
        joined.playerId,
        { type: 'answer', expression: expr0 as string },
        0,
      );
      expect.fail('Expected stale version error');
    } catch (err) {
      expect((err as RoomError).code).toBe('stale');
    }

    const view1 = manager.viewFor(created.code, joined.playerId);
    const hand1 = (view1.view as Challenge24View).hand;
    const expr1 = solve(hand1);
    expect(expr1).not.toBeNull();

    const submit2 = manager.submit(
      created.code,
      joined.playerId,
      { type: 'answer', expression: expr1 as string },
      view1.version,
    );
    expect(submit2).toEqual({ version: 2, at: expect.any(Number) });

    const finalView = manager.viewFor(created.code, created.playerId);
    expect((finalView.view as Challenge24View).over).toBe(true);
    const lobbyAfter = manager.lobbyInfo(created.code);
    const swept = manager.sweepIdle();

    const publicPayloads: unknown[] = [
      created,
      joined,
      reconnected,
      lobbyBefore,
      view0,
      submit1,
      view1,
      submit2,
      finalView,
      lobbyAfter,
      swept,
    ];
    for (const payload of publicPayloads) {
      expect(JSON.stringify(payload)).not.toContain(seed as string);
    }
  });

  it('treats player names case-insensitively when checking duplicates', () => {
    const manager = new RoomManager({ challenge24 });
    const r = manager.createRoom('challenge24', 'Alice');
    expect(() => manager.join(r.code, 'alice')).toThrow(/already taken/);
  });

  it('rejects actions that are not objects with a string type', () => {
    const manager = new RoomManager({ challenge24 });
    const r = manager.createRoom('challenge24', 'Alice');
    manager.join(r.code, 'Bob');
    manager.start(r.code, r.playerId);
    for (const bad of [null, undefined, 'x', 5, {}, { type: 3 }]) {
      expect(() => manager.submit(r.code, r.playerId, bad, 0)).toThrow(/string type/);
    }
  });

  it('keeps a room with a connected human, and counts idle time from the last disconnect', () => {
    let nowMs = 1_000;
    const manager = new RoomManager({ challenge24 }, { now: () => nowMs, idleMs: 10_000 });
    const host = manager.createRoom('challenge24', 'Alice');
    const guest = manager.join(host.code, 'Bob');
    manager.setConnected(host.code, host.playerId, false);

    nowMs = 60_000;
    expect(manager.sweepIdle()).toBe(0);
    expect(manager.lobbyInfo(host.code).code).toBe(host.code);

    manager.setConnected(host.code, guest.playerId, false);
    nowMs = 69_999;
    expect(manager.sweepIdle()).toBe(0);
    nowMs = 70_000;
    expect(manager.sweepIdle()).toBe(1);
    expect(() => manager.reconnect(guest.seatToken)).toThrow(RoomError);
  });

  it('sweeps idle rooms and invalidates their seat tokens', () => {
    let nowMs = 1_000;
    const manager = new RoomManager({ challenge24 }, { now: () => nowMs, idleMs: 10_000 });
    const r1 = manager.createRoom('challenge24', 'Alice');
    manager.setConnected(r1.code, r1.playerId, false);
    nowMs = 6_000;
    const r2 = manager.createRoom('challenge24', 'Bob');
    manager.setConnected(r2.code, r2.playerId, false);

    // At 11_000, r1 (lastActiveAt=1_000) is idle (10_000ms), r2 (lastActiveAt=6_000) is active (5_000ms)
    nowMs = 11_000;
    expect(manager.sweepIdle()).toBe(1);
    expect(() => manager.lobbyInfo(r1.code)).toThrow(RoomError);
    expect(() => manager.reconnect(r1.seatToken)).toThrow(RoomError);
    expect(manager.lobbyInfo(r2.code).code).toBe(r2.code);
  });

  it('caps total rooms at maxRooms (default 500) and throws server-full until swept', () => {
    let nowMs = 1_000;
    const capped = new RoomManager(
      { challenge24 },
      { now: () => nowMs, idleMs: 5_000, maxRooms: 2 },
    );
    for (const name of ['Alice', 'Bob']) {
      const r = capped.createRoom('challenge24', name);
      capped.setConnected(r.code, r.playerId, false);
    }

    try {
      capped.createRoom('challenge24', 'Charlie');
      expect.fail('Expected server-full error');
    } catch (err) {
      expect(err).toBeInstanceOf(RoomError);
      expect((err as RoomError).code).toBe('server-full');
    }

    nowMs = 6_000;
    expect(capped.sweepIdle()).toBe(2);
    expect(capped.createRoom('challenge24', 'Charlie').code).toMatch(ALLOWED_CODE_RE);

    // Default maxRooms is 500
    const defaultManager = new RoomManager({ challenge24 });
    for (let i = 0; i < 500; i++) {
      defaultManager.createRoom('challenge24', `Host${i}`);
    }
    try {
      defaultManager.createRoom('challenge24', 'Overflow');
      expect.fail('Expected default 500 room cap');
    } catch (err) {
      expect(err).toBeInstanceOf(RoomError);
      expect((err as RoomError).code).toBe('server-full');
    }
  });

  it('adds and removes bots (host-only, lobby-only, bot-capable games only) without seat tokens or human count', () => {
    const botPlugin: GamePlugin<
      { turn: number; over: boolean; players: string[] },
      { type: 'move' },
      { turn: number }
    > = {
      id: 'bot-game',
      minPlayers: 4,
      maxPlayers: 4,
      init: (_seed, _config, players) => ({ turn: 0, over: false, players: [...players] }),
      validate: (state, action, actor) =>
        !state.over && action.type === 'move' && state.players[state.turn] === actor
          ? { ok: true }
          : { ok: false, reason: 'invalid' },
      apply: (state) => ({
        ...state,
        turn: state.turn + 1,
        over: state.turn + 1 >= state.players.length,
      }),
      legalActions: (state, actor) =>
        !state.over && state.players[state.turn] === actor ? [{ type: 'move' }] : [],
      isTerminal: (state) => state.over,
      viewFor: (state) => ({ turn: state.turn }),
      settle: (state) => Object.fromEntries(state.players.map((p) => [p, 0])),
      secretsOf: () => [],
      bot: (_view, legal) => legal[0]!,
    };

    let nowMs = 10_000;
    const manager = new RoomManager(
      { challenge24, 'bot-game': botPlugin },
      { now: () => nowMs, idleMs: 5_000 },
    );

    // Challenge 24 does not declare bot support
    const c24 = manager.createRoom('challenge24', 'Alice');
    expect(manager.hasBots(c24.code)).toBe(false);
    try {
      manager.addBot(c24.code, c24.playerId);
      expect.fail('Expected invalid error for game without bot support');
    } catch (err) {
      expect((err as RoomError).code).toBe('invalid');
    }

    // bot-game declares bot support
    const r = manager.createRoom('bot-game', 'Alice');
    const guest = manager.join(r.code, 'Bot 1'); // Human named 'Bot 1' forces next bot to skip to 'Bot 2'
    expect(manager.connectedPlayerCount).toBe(3); // Alice + Alice(c24) + guest

    // Non-host cannot add or remove bots
    try {
      manager.addBot(r.code, guest.playerId);
      expect.fail('Expected not-host error');
    } catch (err) {
      expect((err as RoomError).code).toBe('not-host');
    }

    const botA = manager.addBot(r.code, r.playerId);
    expect(botA).toEqual({ id: 'p3', name: 'Bot 2', connected: true, isBot: true });
    const botB = manager.addBot(r.code, r.playerId);
    expect(botB).toEqual({ id: 'p4', name: 'Bot 3', connected: true, isBot: true });
    expect(manager.hasBots(r.code)).toBe(true);

    // Bots do not count toward connected human count
    expect(manager.connectedPlayerCount).toBe(3);

    // Room is now full (4 / 4)
    try {
      manager.addBot(r.code, r.playerId);
      expect.fail('Expected room-full error');
    } catch (err) {
      expect((err as RoomError).code).toBe('room-full');
    }

    // Cannot remove human via removeBot or non-host remove
    try {
      manager.removeBot(r.code, guest.playerId, botA.id);
      expect.fail('Expected not-host error');
    } catch (err) {
      expect((err as RoomError).code).toBe('not-host');
    }
    try {
      manager.removeBot(r.code, r.playerId, guest.playerId);
      expect.fail('Expected invalid error removing human');
    } catch (err) {
      expect((err as RoomError).code).toBe('invalid');
    }

    // Remove botA and re-add -> reuses 'Bot 2'
    manager.removeBot(r.code, r.playerId, botA.id);
    expect(manager.lobbyInfo(r.code).players).toHaveLength(3);
    const botA2 = manager.addBot(r.code, r.playerId);
    expect(botA2.name).toBe('Bot 2');

    // Bots have no seat tokens (seatIndex only holds the 3 humans)
    const seatIndex = (manager as unknown as { seatIndex: Map<string, unknown> }).seatIndex;
    expect(seatIndex.size).toBe(3);

    // Start game and verify lobby-only enforcement for addBot / removeBot
    manager.start(r.code, r.playerId);
    try {
      manager.addBot(r.code, r.playerId);
      expect.fail('Expected already-started error');
    } catch (err) {
      expect((err as RoomError).code).toBe('already-started');
    }
    try {
      manager.removeBot(r.code, r.playerId, botB.id);
      expect.fail('Expected already-started error');
    } catch (err) {
      expect((err as RoomError).code).toBe('already-started');
    }

    // Bots do not keep room alive past idleMs
    manager.setConnected(c24.code, c24.playerId, false);
    manager.setConnected(r.code, r.playerId, false);
    manager.setConnected(r.code, guest.playerId, false);
    nowMs = 15_000;
    expect(manager.sweepIdle()).toBe(2);
    expect(manager.activeRoomCount).toBe(0);
  });

  it('settleIfTerminal computes plugin.settle once, uses unique room instance ids, and never includes seed', () => {
    let settleCalls = 0;
    const spyPlugin: GamePlugin<{ over: boolean }, { type: 'finish' }, { over: boolean }> = {
      id: 'spy-settle',
      minPlayers: 2,
      maxPlayers: 2,
      init: () => ({ over: false }),
      validate: () => ({ ok: true }),
      apply: () => ({ over: true }),
      legalActions: (state) => (state.over ? [] : [{ type: 'finish' }]),
      isTerminal: (state) => state.over,
      viewFor: (state) => state,
      settle: () => {
        settleCalls += 1;
        return { p1: 1, p2: -1 };
      },
      secretsOf: () => [],
    };

    const fixedCodeBytes = () => new Uint8Array(16).fill(0);
    let nowMs = 1_000;
    const manager = new RoomManager(
      { 'spy-settle': spyPlugin },
      { now: () => nowMs, idleMs: 1_000, randomBytes: fixedCodeBytes },
    );

    const r1 = manager.createRoom('spy-settle', 'Alice');
    manager.join(r1.code, 'Bob');
    expect(manager.settleIfTerminal(r1.code)).toBeNull();

    manager.start(r1.code, r1.playerId);
    expect(manager.settleIfTerminal(r1.code)).toBeNull();

    manager.submit(r1.code, r1.playerId, { type: 'finish' }, 0);
    const s1 = manager.settleIfTerminal(r1.code);
    expect(s1).not.toBeNull();
    expect(s1?.settlementId).toMatch(new RegExp(`^${r1.code}:.+$`));
    expect(s1?.deltas).toEqual({ p1: 1, p2: -1 });
    expect(s1?.players).toEqual([
      { id: 'p1', name: 'Alice' },
      { id: 'p2', name: 'Bob' },
    ]);
    expect(settleCalls).toBe(1);

    // Second call is a no-op
    expect(manager.settleIfTerminal(r1.code)).toBeNull();
    expect(settleCalls).toBe(1);

    // Sweeping and creating a new room with the same code produces a distinct settlementId
    for (const p of manager.lobbyInfo(r1.code).players) manager.setConnected(r1.code, p.id, false);
    nowMs += 2_000;
    expect(manager.sweepIdle()).toBe(1);
    const r2 = manager.createRoom('spy-settle', 'Alice');
    expect(r2.code).toBe(r1.code);
    manager.join(r2.code, 'Bob');
    manager.start(r2.code, r2.playerId);
    manager.submit(r2.code, r2.playerId, { type: 'finish' }, 0);
    const s2 = manager.settleIfTerminal(r2.code);
    expect(s2?.settlementId).not.toBe(s1?.settlementId);
    expect(s2?.settlementId).not.toContain('0000000000000000');

    // A finished room is freed once every human has left it.
    const bob = manager.lobbyInfo(r2.code).players[1]!.id;
    expect(manager.leave(r2.code, r2.playerId)).toBe(true);
    expect(manager.leave(r2.code, bob)).toBe(false);
    expect(manager.roomGameId(r2.code)).toBeUndefined();
    expect(() => manager.reconnect(r2.seatToken)).toThrow(RoomError);
  });
});

describe('RoomManager leaving a lobby', () => {
  it('frees the seat and hands host to the next human', () => {
    const manager = new RoomManager({ challenge24 });
    const a = manager.createRoom('challenge24', 'Ann');
    const b = manager.join(a.code, 'Ben');
    expect(manager.leave(a.code, a.playerId)).toBe(true);
    const info = manager.lobbyInfo(a.code);
    expect(info.host).toBe(b.playerId);
    expect(info.players.map((p) => p.name)).toEqual(['Ben']);
    expect(() => manager.reconnect(a.seatToken)).toThrow(RoomError);
  });

  it('closes the room when no human remains', () => {
    const manager = new RoomManager({ challenge24 });
    const a = manager.createRoom('challenge24', 'Ann');
    expect(manager.leave(a.code, a.playerId)).toBe(false);
    expect(manager.roomGameId(a.code)).toBeUndefined();
  });

  it('keeps the seat of a started game, only marking it disconnected', () => {
    const manager = new RoomManager({ challenge24 });
    const a = manager.createRoom('challenge24', 'Ann');
    manager.join(a.code, 'Ben');
    manager.start(a.code, a.playerId);
    expect(manager.leave(a.code, a.playerId)).toBe(true);
    expect(manager.lobbyInfo(a.code).players[0]).toMatchObject({ name: 'Ann', connected: false });
    expect(manager.reconnect(a.seatToken).playerId).toBe(a.playerId);
  });
});

describe('RoomManager play again', () => {
  it.each([
    { name: 'nobody moves', leave: [], drop: [], down: [], queue: [] },
    { name: 'a leaver frees a seat for the queue', leave: [1], drop: [], down: [], queue: ['Eve'] },
    { name: 'a dropped player keeps the seat', leave: [], drop: [2], down: [], queue: ['Eve'] },
    {
      name: 'a step-down seats the queue in order',
      leave: [],
      drop: [],
      down: [1],
      queue: ['Eve', 'Fay'],
    },
    { name: 'everyone stepping down is ignored', leave: [], drop: [], down: [0, 1, 2], queue: [] },
  ])('announces the next seats before the lobby reopens: $name', ({ leave, drop, down, queue }) => {
    const manager = new RoomManager({
      spy: {
        ...challenge24,
        minPlayers: 3,
        maxPlayers: 3,
        isTerminal: () => true,
        settle: () => ({}),
        winnerOf: () => undefined,
      },
    });
    const host = manager.createRoom('spy', 'Ann', { rounds: 1 });
    const seats = [
      host.playerId,
      ...['Bob', 'Cat'].map((n) => manager.join(host.code, n).playerId),
    ];
    manager.start(host.code, host.playerId);
    expect(manager.lobbyInfo(host.code).nextSeats).toBeUndefined();
    for (const name of queue) manager.enqueue(manager.watch(host.code), name);
    for (const i of down) manager.setSteppingDown(host.code, seats[i]!, true);
    for (const i of leave) manager.leave(host.code, seats[i]!);
    for (const i of drop) manager.setConnected(host.code, seats[i]!, false);
    expect(manager.settleIfTerminal(host.code)).not.toBeNull();

    const next = manager.lobbyInfo(host.code).nextSeats!;
    manager.playAgain(host.code, host.playerId);
    const after = manager.lobbyInfo(host.code);
    expect(after.nextSeats).toBeUndefined();
    expect(next.map((p) => [p.name, p.connected])).toEqual(
      after.players.map((p) => [p.name, p.connected]),
    );
  });

  it('reopens for a queued spectator when the disconnected flagged player leaves a vacancy', () => {
    const manager = new RoomManager({ challenge24: { ...challenge24, maxPlayers: 2 } });
    const host = manager.createRoom('challenge24', 'Ann', { rounds: 1 });
    const bob = manager.join(host.code, 'Bob');
    manager.start(host.code, host.playerId);
    manager.enqueue(manager.watch(host.code), 'Cat');
    manager.setSteppingDown(host.code, bob.playerId, true);
    const { hand } = manager.viewFor(host.code, host.playerId).view as { hand: number[] };
    manager.setConnected(host.code, host.playerId, false);
    manager.setConnected(host.code, bob.playerId, false);
    manager.submit(
      host.code,
      host.playerId,
      { type: 'answer', expression: solve(hand as never) },
      0,
    );
    manager.settleIfTerminal(host.code);
    expect(manager.reopenForStrandedWaiter(host.code)).toBe(true);
    expect(manager.takeSteppedDown(host.code).map((p) => p.name)).toEqual(['Bob']);
    expect(manager.takeAdmitted(host.code).map((p) => p.name)).toEqual(['Cat']);
  });
  it('preserves scoring when a player steps down and resets the replacement total', () => {
    const run = (down: boolean) => {
      const manager = new RoomManager(
        { challenge24: { ...challenge24, maxPlayers: 2 } },
        { randomBytes: makeCounterRandomBytes() },
      );
      const host = manager.createRoom('challenge24', 'Ann', { rounds: 1 });
      const bob = manager.join(host.code, 'Bob');
      manager.start(host.code, host.playerId);
      manager.enqueue(manager.watch(host.code), 'Cat');
      if (down) manager.setSteppingDown(host.code, bob.playerId, true);
      const { hand } = manager.viewFor(host.code, host.playerId).view as { hand: number[] };
      manager.submit(
        host.code,
        host.playerId,
        { type: 'answer', expression: solve(hand as never) },
        0,
      );
      const settlement = manager.settleIfTerminal(host.code);
      manager.playAgain(host.code, host.playerId);
      return { settlement, info: manager.lobbyInfo(host.code) };
    };
    const normal = run(false);
    const swapped = run(true);
    expect(swapped.settlement?.deltas).toEqual(normal.settlement?.deltas);
    expect(swapped.info.players.map((p) => [p.name, p.score])).toEqual([
      ['Ann', 1],
      ['Cat', 0],
    ]);
  });
  function finished() {
    const manager = new RoomManager({ challenge24 });
    const a = manager.createRoom('challenge24', 'Ann', { rounds: 1 });
    const b = manager.join(a.code, 'Ben');
    manager.start(a.code, a.playerId);
    const { hand } = manager.viewFor(a.code, a.playerId).view as { hand: number[] };
    manager.submit(a.code, a.playerId, { type: 'answer', expression: solve(hand as never) }, 0);
    manager.settleIfTerminal(a.code);
    return { manager, code: a.code, a, b };
  }
  const scores = (m: RoomManager, code: string) => m.lobbyInfo(code).players.map((p) => p.score);

  it('reopens a stranded settled game when a queued spectator can be seated', () => {
    const manager = new RoomManager({ challenge24: { ...challenge24, maxPlayers: 2 } });
    const host = manager.createRoom('challenge24', 'Ann', { rounds: 1 });
    const other = manager.join(host.code, 'Ben');
    manager.start(host.code, host.playerId);
    const { hand } = manager.viewFor(host.code, host.playerId).view as { hand: number[] };
    manager.enqueue(manager.watch(host.code), 'Charlie');
    manager.leave(host.code, other.playerId);
    manager.setConnected(host.code, host.playerId, false);
    manager.submit(
      host.code,
      host.playerId,
      { type: 'answer', expression: solve(hand as never) },
      0,
    );
    manager.settleIfTerminal(host.code);
    expect(manager.reopenForStrandedWaiter(host.code)).toBe(true);
    const [admitted] = manager.takeAdmitted(host.code);
    expect(manager.lobbyInfo(host.code)).toMatchObject({
      started: false,
      host: admitted?.playerId,
    });
  });

  it('reopens for a connected waiter after an unattended game settles', () => {
    const manager = new RoomManager({ challenge24 });
    const host = manager.createRoom('challenge24', 'Ann', { rounds: 1 });
    const other = manager.join(host.code, 'Ben');
    manager.start(host.code, host.playerId);
    const { hand } = manager.viewFor(host.code, host.playerId).view as { hand: number[] };
    const waiter = manager.join(host.code, 'Charlie');
    manager.setConnected(host.code, host.playerId, false);
    manager.setConnected(host.code, other.playerId, false);
    manager.submit(
      host.code,
      host.playerId,
      { type: 'answer', expression: solve(hand as never) },
      0,
    );
    expect(manager.settleIfTerminal(host.code)).not.toBeNull();
    expect(manager.gameSetup(host.code).roomId).toBeDefined();
    manager.reopenForStrandedWaiter(host.code);
    expect(manager.lobbyInfo(host.code)).toMatchObject({ started: false, host: waiter.playerId });
    expect(manager.lobbyInfo(host.code).players.map((p) => p.id)).toContain(waiter.playerId);
  });

  it('promotes waiters on play again and when the last seated human disconnects', () => {
    const first = finished();
    const late = first.manager.join(first.code, 'Charlie');
    first.manager.playAgain(first.code, first.a.playerId);
    expect(first.manager.lobbyInfo(first.code).players.map((p) => p.id)).toContain(late.playerId);

    const second = finished();
    const waiter = second.manager.join(second.code, 'Charlie');
    second.manager.setConnected(second.code, second.a.playerId, false);
    second.manager.setConnected(second.code, second.b.playerId, false);
    expect(second.manager.lobbyInfo(second.code)).toMatchObject({
      started: false,
      host: waiter.playerId,
    });
  });

  it('reopens for a waiter when the last seated human leaves or a waiter joins', () => {
    const first = finished();
    const waiter = first.manager.join(first.code, 'Charlie');
    first.manager.leave(first.code, first.a.playerId);
    first.manager.leave(first.code, first.b.playerId);
    expect(first.manager.lobbyInfo(first.code)).toMatchObject({
      started: false,
      host: waiter.playerId,
    });

    const second = finished();
    second.manager.setConnected(second.code, second.a.playerId, false);
    second.manager.setConnected(second.code, second.b.playerId, false);
    const late = second.manager.join(second.code, 'Charlie');
    expect(second.manager.lobbyInfo(second.code)).toMatchObject({
      started: false,
      host: late.playerId,
    });
  });

  it('returns to the lobby, keeps the scores and adds the next game to them', () => {
    const { manager, code, a } = finished();
    const firstId = manager.gameSetup(code).roomId;
    manager.playAgain(code, a.playerId);
    expect(manager.lobbyInfo(code).started).toBe(false);
    expect(scores(manager, code)).toEqual([1, -1]);
    manager.start(code, a.playerId);
    expect(manager.gameSetup(code).roomId).not.toBe(firstId);
    expect(manager.gameSetup(code).scores).toEqual({ p1: 1, p2: -1 });
  });

  it('starts a returning player at zero after leaving the lobby', () => {
    const { manager, code, a, b } = finished();
    manager.playAgain(code, a.playerId);
    expect(manager.lobbyInfo(code).players.find((p) => p.id === b.playerId)?.score).toBe(-1);
    expect(manager.leave(code, b.playerId)).toBe(true);
    const returning = manager.join(code, 'Ben');
    expect(manager.lobbyInfo(code).players.find((p) => p.id === returning.playerId)?.score).toBe(0);
  });

  it('uses settings changed between games for the next setup and timer', () => {
    const { manager, code, a } = finished();
    manager.playAgain(code, a.playerId);
    manager.updateSettings(code, a.playerId, { rounds: 5, maxNumber: 12 }, 45_000);
    manager.start(code, a.playerId);
    expect(manager.gameSetup(code).config).toEqual({ rounds: 5, maxNumber: 12 });
    expect(manager.turnTimer(code)?.ms).toBe(45_000);
  });

  it('restores a second game without exposing its carried leader in lobby config', () => {
    const plugin = { ...challenge24, winnerOf: () => 'p1' };
    const manager = new RoomManager({ challenge24: plugin });
    const a = manager.createRoom('challenge24', 'Ann', { rounds: 1 });
    manager.join(a.code, 'Ben');
    manager.start(a.code, a.playerId);
    const { hand } = manager.viewFor(a.code, a.playerId).view as { hand: number[] };
    manager.submit(a.code, a.playerId, { type: 'answer', expression: solve(hand as never) }, 0);
    manager.settleIfTerminal(a.code);
    manager.playAgain(a.code, a.playerId);
    manager.start(a.code, a.playerId);
    const setup = manager.gameSetup(a.code);
    expect(setup.config).toEqual({ rounds: 1, leader: 'p1' });
    const restored = new RoomManager({ challenge24: plugin });
    restored.restore({ setup, moves: [] });
    expect(restored.lobbyInfo(a.code).config).toEqual({ rounds: 1 });
    expect(restored.gameSetup(a.code).config).toEqual(setup.config);
    expect(restored.viewFor(a.code, a.playerId)).toEqual(manager.viewFor(a.code, a.playerId));
  });

  it('refuses while the game is still running', () => {
    const manager = new RoomManager({ challenge24 });
    const a = manager.createRoom('challenge24', 'Ann');
    manager.join(a.code, 'Ben');
    manager.start(a.code, a.playerId);
    expect(() => manager.playAgain(a.code, a.playerId)).toThrow(RoomError);
  });

  it('lets another player continue when the host left, and frees the seat of who left', () => {
    const { manager, code, a, b } = finished();
    expect(() => manager.playAgain(code, b.playerId)).toThrow(RoomError);
    manager.leave(code, a.playerId);
    manager.playAgain(code, b.playerId);
    const info = manager.lobbyInfo(code);
    expect(info.players.map((p) => p.name)).toEqual(['Ben']);
    expect(info.host).toBe(b.playerId);
    expect(manager.join(code, 'Cat').playerId).toBe('p3');
  });

  it('never gives a newcomer the id, and so the score, of someone who left', () => {
    const manager = new RoomManager({ challenge24 });
    manager.restore({
      setup: {
        roomId: 'r',
        code: 'ABCD',
        gameId: 'challenge24',
        config: { rounds: 1 },
        seed: 's',
        hostId: 'p1',
        scores: { p1: 1, p3: -1 },
        players: ['p1', 'p2'].map((id) => ({ id, name: id, seatToken: id, isBot: false })),
      },
      moves: [],
    });
    manager.reconnect('p1');
    const { hand } = manager.viewFor('ABCD', 'p1').view as { hand: number[] };
    manager.submit('ABCD', 'p1', { type: 'answer', expression: solve(hand as never) }, 0);
    manager.settleIfTerminal('ABCD');
    manager.playAgain('ABCD', 'p1');
    expect(manager.join('ABCD', 'Cat').playerId).toBe('p4');
  });

  it('lets only the host reorder seats, in the lobby', () => {
    const manager = new RoomManager({ challenge24 });
    const a = manager.createRoom('challenge24', 'Ann');
    const b = manager.join(a.code, 'Ben');
    const names = () => manager.lobbyInfo(a.code).players.map((p) => p.name);
    expect(() => manager.moveSeat(a.code, b.playerId, b.playerId, -1)).toThrow(RoomError);
    manager.moveSeat(a.code, a.playerId, b.playerId, -1);
    expect(names()).toEqual(['Ben', 'Ann']);
    manager.shuffleSeats(a.code, a.playerId);
    expect(names().sort()).toEqual(['Ann', 'Ben']);
  });

  describe('passing host on in a lobby', () => {
    const lobby = () => {
      let nowMs = 1_000_000;
      const withBot = { ...challenge24, bot: () => ({ type: 'none' }) };
      const manager = new RoomManager({ challenge24: withBot }, { now: () => nowMs });
      const a = manager.createRoom('challenge24', 'Alice');
      manager.addBot(a.code, a.playerId);
      const b = manager.join(a.code, 'Bob');
      const c = manager.join(a.code, 'Cat');
      const host = () => manager.lobbyInfo(a.code).host;
      return { manager, a, b, c, host, advance: (ms: number) => (nowMs += ms) };
    };

    it('passes host to a connected human once the host has been gone for the grace period', () => {
      const { manager, a, b, c, host, advance } = lobby();
      manager.setConnected(a.code, a.playerId, false);
      manager.setConnected(a.code, b.playerId, false);
      advance(179_999);
      expect(manager.passHostFromDisconnected(180_000)).toEqual([]);
      advance(1);
      expect(manager.passHostFromDisconnected(180_000)).toEqual([a.code]);
      expect(host()).toBe(c.playerId);
      manager.reconnect(a.seatToken);
      expect(host()).toBe(c.playerId);
    });

    it('leaves host alone when they return in time or nobody else is connected', () => {
      const { manager, a, b, c, host, advance } = lobby();
      manager.setConnected(a.code, a.playerId, false);
      advance(179_999);
      manager.reconnect(a.seatToken);
      advance(1);
      expect(manager.passHostFromDisconnected(180_000)).toEqual([]);
      for (const id of [a.playerId, b.playerId, c.playerId])
        manager.setConnected(a.code, id, false);
      advance(180_000);
      expect(manager.passHostFromDisconnected(180_000)).toEqual([]);
      expect(host()).toBe(a.playerId);
    });

    it('does not touch a running game', () => {
      const { manager, a, host, advance } = lobby();
      manager.start(a.code, a.playerId);
      manager.setConnected(a.code, a.playerId, false);
      advance(180_000);
      expect(manager.passHostFromDisconnected(180_000)).toEqual([]);
      expect(host()).toBe(a.playerId);
    });
  });

  describe('cancelling a game in progress', () => {
    const startedRoom = () => {
      let nowMs = 1_000_000;
      const manager = new RoomManager({ challenge24 }, { now: () => nowMs });
      const a = manager.createRoom('challenge24', 'Alice');
      const b = manager.join(a.code, 'Bob');
      manager.start(a.code, a.playerId);
      return { manager, a, b, advance: (ms: number) => (nowMs += ms) };
    };

    it('any seated player can cancel: back to the lobby, no points, game log id returned', () => {
      const { manager, a, b } = startedRoom();
      const before = manager.gameSetup(a.code).roomId;
      expect(manager.cancelGame(a.code, b.playerId)).toBe(before);
      const info = manager.lobbyInfo(a.code);
      expect(info.started).toBe(false);
      expect(info.players.map((p) => p.score)).toEqual([undefined, undefined]);
    });

    it('refuses to cancel a lobby or a finished game', () => {
      const manager = new RoomManager({ challenge24 });
      const a = manager.createRoom('challenge24', 'Alice');
      expect(() => manager.cancelGame(a.code, a.playerId)).toThrow(RoomError);
    });

    it('cancels only after a human has been disconnected for the grace period', () => {
      const { manager, a, b, advance } = startedRoom();
      manager.setConnected(a.code, b.playerId, false);
      advance(179_999);
      expect(manager.expireDisconnected(180_000)).toEqual([]);
      advance(1);
      expect(manager.expireDisconnected(180_000)).toEqual([
        { code: a.code, roomId: expect.any(String), closed: false },
      ]);
      expect(manager.lobbyInfo(a.code).started).toBe(false);
    });

    it('gives a player still gone a fresh grace period when the next game starts', () => {
      const { manager, a, b, advance } = startedRoom();
      manager.setConnected(a.code, b.playerId, false);
      advance(180_000);
      manager.expireDisconnected(180_000);
      manager.start(a.code, a.playerId);
      expect(manager.expireDisconnected(180_000)).toEqual([]);
    });

    it('passes host on when the host left the game and it is cancelled', () => {
      const { manager, a, b } = startedRoom();
      manager.leave(a.code, a.playerId);
      manager.cancelGame(a.code, b.playerId);
      expect(manager.lobbyInfo(a.code).host).toBe(b.playerId);
    });

    it('passes host on when the host dropped and the game times out', () => {
      const { manager, a, b, advance } = startedRoom();
      manager.setConnected(a.code, a.playerId, false);
      advance(180_000);
      manager.reconnect(b.seatToken);
      manager.expireDisconnected(180_000);
      expect(manager.lobbyInfo(a.code).host).toBe(b.playerId);
    });

    it('closes the room when every human has left the game', () => {
      const { manager, a, b, advance } = startedRoom();
      manager.leave(a.code, a.playerId);
      manager.leave(a.code, b.playerId);
      advance(180_000);
      expect(manager.expireDisconnected(180_000)).toEqual([
        { code: a.code, roomId: expect.any(String), closed: true },
      ]);
      expect(manager.roomGameId(a.code)).toBeUndefined();
    });

    it('refuses to cancel a finished game', () => {
      const instant = { ...challenge24, isTerminal: () => true, settle: () => ({}) };
      const manager = new RoomManager({ challenge24: instant });
      const a = manager.createRoom('challenge24', 'Alice');
      manager.join(a.code, 'Bob');
      manager.start(a.code, a.playerId);
      manager.settleIfTerminal(a.code);
      expect(() => manager.cancelGame(a.code, a.playerId)).toThrow(RoomError);
    });

    it('coming back resets the clock', () => {
      const { manager, a, b, advance } = startedRoom();
      manager.setConnected(a.code, b.playerId, false);
      advance(170_000);
      manager.reconnect(b.seatToken);
      manager.setConnected(a.code, b.playerId, false);
      advance(170_000);
      expect(manager.expireDisconnected(180_000)).toEqual([]);
    });
  });

  describe('kicking a player', () => {
    it('lets the host remove a human, whose seat token then stops working', () => {
      const manager = new RoomManager({ challenge24 });
      const a = manager.createRoom('challenge24', 'Alice');
      const b = manager.join(a.code, 'Bob');
      manager.kick(a.code, a.playerId, b.playerId);
      expect(manager.lobbyInfo(a.code).players.map((p) => p.name)).toEqual(['Alice']);
      expect(() => manager.reconnect(b.seatToken)).toThrow(RoomError);
    });

    it('refuses non-hosts, bots, yourself and started games', () => {
      const withBots = { ...challenge24, bot: (_view: unknown, legal: unknown[]) => legal[0] };
      const manager = new RoomManager({ challenge24: withBots as never });
      const a = manager.createRoom('challenge24', 'Alice');
      const b = manager.join(a.code, 'Bob');
      const bot = manager.addBot(a.code, a.playerId);
      expect(() => manager.kick(a.code, b.playerId, a.playerId)).toThrow(RoomError);
      expect(() => manager.kick(a.code, a.playerId, bot.id)).toThrow(RoomError);
      expect(() => manager.kick(a.code, a.playerId, a.playerId)).toThrow(RoomError);
      manager.start(a.code, a.playerId);
      expect(() => manager.kick(a.code, a.playerId, b.playerId)).toThrow(RoomError);
    });

    it('rejects a kicked clientId even under a new name, while allowing other clientIds', () => {
      const manager = new RoomManager({ challenge24 });
      const a = manager.createRoom('challenge24', 'Alice', undefined, false, undefined, 'cid-a');
      const b = manager.join(a.code, 'Bob', undefined, 'local', 'cid-b');
      manager.kick(a.code, a.playerId, b.playerId);

      try {
        manager.join(a.code, 'Bobby', undefined, 'local', 'cid-b');
        expect.fail('Expected removed error');
      } catch (err) {
        expect(err).toBeInstanceOf(RoomError);
        expect((err as RoomError).code).toBe('removed');
        expect((err as RoomError).message).toBe('You were removed from this room');
      }

      expect(() => manager.join(a.code, 'Carol', undefined, 'local', 'cid-c')).not.toThrow();
    });

    it('checks password before rejecting a kicked clientId on private rooms', () => {
      const manager = new RoomManager({ challenge24 });
      const a = manager.createRoom('challenge24', 'Alice', undefined, true, undefined, 'cid-a');
      const b = manager.join(a.code, 'Bob', a.password, 'local', 'cid-b');
      manager.kick(a.code, a.playerId, b.playerId);

      try {
        manager.join(a.code, 'Bob', 'wrong', 'local', 'cid-b');
        expect.fail('Expected wrong-password error');
      } catch (err) {
        expect((err as RoomError).code).toBe('wrong-password');
      }

      try {
        manager.join(a.code, 'Bob', a.password, 'local', 'cid-b');
        expect.fail('Expected removed error');
      } catch (err) {
        expect((err as RoomError).code).toBe('removed');
      }
    });

    it('allows a player who left voluntarily to rejoin with the same clientId', () => {
      const manager = new RoomManager({ challenge24 });
      const a = manager.createRoom('challenge24', 'Alice', undefined, false, undefined, 'cid-a');
      const b = manager.join(a.code, 'Bob', undefined, 'local', 'cid-b');
      manager.leave(a.code, b.playerId);

      expect(() => manager.join(a.code, 'Bob', undefined, 'local', 'cid-b')).not.toThrow();
    });

    it('keeps the ban after the lobby reopens and across restore', () => {
      const manager = new RoomManager({ challenge24 });
      const a = manager.createRoom(
        'challenge24',
        'Alice',
        { rounds: 1 },
        false,
        undefined,
        'cid-a',
      );
      const b = manager.join(a.code, 'Bob', undefined, 'local', 'cid-b');
      const c = manager.join(a.code, 'Carol', undefined, 'local', 'cid-c');
      manager.kick(a.code, a.playerId, b.playerId);
      manager.start(a.code, a.playerId);

      const setup = manager.gameSetup(a.code);
      const { hand } = manager.viewFor(a.code, a.playerId).view as { hand: number[] };
      manager.submit(a.code, a.playerId, { type: 'answer', expression: solve(hand as never) }, 0);
      manager.settleIfTerminal(a.code);
      manager.playAgain(a.code, a.playerId);

      expect(() => manager.join(a.code, 'Bob2', undefined, 'local', 'cid-b')).toThrow(RoomError);

      const restored = new RoomManager({ challenge24 });
      restored.restore({ setup, moves: [] });
      restored.reconnect(a.seatToken);
      restored.reconnect(c.seatToken);
      restored.cancelGame(a.code, a.playerId);

      try {
        restored.join(a.code, 'Bob2', undefined, 'local', 'cid-b');
        expect.fail('Expected removed error after restore');
      } catch (err) {
        expect((err as RoomError).code).toBe('removed');
      }

      // A player restored from GameSetup also keeps their clientId if kicked after reopening.
      restored.kick(a.code, a.playerId, c.playerId);
      try {
        restored.join(a.code, 'Carol2', undefined, 'local', 'cid-c');
        expect.fail('Expected removed error for restored player');
      } catch (err) {
        expect((err as RoomError).code).toBe('removed');
      }
    });
  });

  describe('private rooms', () => {
    it('need the password to join; a public room needs none', () => {
      const manager = new RoomManager({ challenge24 });
      const open = manager.createRoom('challenge24', 'Alice');
      expect(open.password).toBeUndefined();
      expect(() => manager.join(open.code, 'Bob')).not.toThrow();

      const priv = manager.createRoom('challenge24', 'Carol', undefined, true);
      expect(priv.password).toMatch(/^[0-9a-f]{12}$/);
      expect(() => manager.join(priv.code, 'Dan')).toThrow(RoomError);
      expect(() => manager.join(priv.code, 'Dan', 'nope')).toThrow(RoomError);
      expect(() => manager.join(priv.code, 'Dan', priv.password)).not.toThrow();
      expect(manager.lobbyInfo(priv.code).password).toBe(priv.password);
    });

    it('locks out a guesser after 10 wrong passwords, but not friends from elsewhere', () => {
      let nowMs = 1_000_000;
      const manager = new RoomManager({ challenge24 }, { now: () => nowMs });
      const priv = manager.createRoom('challenge24', 'Carol', undefined, true);
      for (let n = 0; n < 10; n++) {
        expect(() => manager.join(priv.code, 'Dan', 'wrong', 'evil')).toThrow(/password/i);
      }
      expect(() => manager.join(priv.code, 'Dan', priv.password, 'evil')).toThrow(/too many/i);
      expect(() => manager.join(priv.code, 'Eve', priv.password, 'friend')).not.toThrow();
      nowMs += 60_001;
      expect(() => manager.join(priv.code, 'Dan', priv.password, 'evil')).not.toThrow();
    });

    it('does not count a missing password as a guess, and survives non-ASCII ones', () => {
      const manager = new RoomManager({ challenge24 });
      const priv = manager.createRoom('challenge24', 'Carol', undefined, true);
      for (let n = 0; n < 20; n++) {
        expect(() => manager.join(priv.code, 'Dan', undefined, 'x')).toThrow(/needs the password/i);
        expect(() => manager.join(priv.code, 'Dan', '', 'x')).toThrow(/needs the password/i);
      }
      expect(() => manager.join(priv.code, 'Dan', 'é'.repeat(12), 'x')).toThrow(
        /needs the password/i,
      );
      expect(() => manager.join(priv.code, 'Dan', priv.password, 'x')).not.toThrow();
    });

    it('stay private after a restart', () => {
      const manager = new RoomManager({ challenge24 });
      const priv = manager.createRoom('challenge24', 'Carol', undefined, true);
      manager.join(priv.code, 'Dan', priv.password);
      manager.start(priv.code, priv.playerId);
      const setup = manager.gameSetup(priv.code);
      expect(setup.password).toBe(priv.password);
      const again = new RoomManager({ challenge24 });
      again.restore({ setup, moves: [] });
      expect(again.lobbyInfo(priv.code).password).toBe(priv.password);
    });
  });

  describe('turn timer', () => {
    type S = { turn: number; over: boolean; players: string[] };
    const timed: GamePlugin<S, { type: 'move' }, { turn: number }> = {
      id: 'timed',
      minPlayers: 2,
      maxPlayers: 4,
      turnTimeout: true,
      init: (_seed, _config, players) => ({ turn: 0, over: false, players: [...players] }),
      validate: (state, action, actor) =>
        action.type === 'system/timeout'
          ? actor === 'system' && !state.over
            ? { ok: true }
            : { ok: false, reason: 'system only' }
          : !state.over && state.players[state.turn] === actor
            ? { ok: true }
            : { ok: false, reason: 'invalid' },
      apply: (state) => ({
        ...state,
        turn: (state.turn + 1) % state.players.length,
        over: state.turn + 1 >= 4,
      }),
      legalActions: (state, actor) =>
        !state.over && state.players[state.turn] === actor ? [{ type: 'move' }] : [],
      isTerminal: (state) => state.over,
      viewFor: (state) => ({ turn: state.turn }),
      settle: (state) => Object.fromEntries(state.players.map((p) => [p, 0])),
      secretsOf: () => [],
    };

    const untimed: GamePlugin<S, { type: 'move' }, { turn: number }> = {
      ...timed,
      id: 'untimed',
      turnTimeout: false,
    };

    const setup = (turnMs?: number) => {
      let nowMs = 1_000_000;
      const manager = new RoomManager({ timed, untimed }, { now: () => nowMs });
      const a = manager.createRoom('timed', 'Alice', undefined, false, turnMs);
      manager.join(a.code, 'Bob');
      manager.start(a.code, a.playerId);
      return { manager, a, advance: (ms: number) => (nowMs += ms) };
    };

    it('reports the time left and who is on the clock; none without a timer', () => {
      const { manager, a, advance } = setup(30_000);
      expect(manager.lobbyInfo(a.code).turnMs).toBe(30_000);
      expect(manager.lobbyInfo(a.code).turnLeftMs).toBe(30_000);
      advance(12_000);
      expect(manager.lobbyInfo(a.code).turnLeftMs).toBe(18_000);
      expect(manager.turnTimer(a.code)).toEqual({ playerId: 'p1', version: 0, ms: 30_000 });
      const plain = setup();
      expect(plain.manager.lobbyInfo(plain.a.code).turnMs).toBeUndefined();
      expect(plain.manager.turnTimer(plain.a.code)).toBeNull();
    });

    it('adds extra time only to the first turn, including after a replay and restore', () => {
      let nowMs = 1_000_000;
      const extra = { ...timed, firstTurnExtraMs: 15_000 };
      const manager = new RoomManager({ timed: extra }, { now: () => nowMs });
      const a = manager.createRoom('timed', 'Alice', undefined, false, 30_000);
      manager.join(a.code, 'Bob');
      manager.join(a.code, 'Carol');
      manager.join(a.code, 'Dan');
      manager.start(a.code, a.playerId);
      const gameSetup = manager.gameSetup(a.code);
      expect(manager.lobbyInfo(a.code).turnMs).toBe(30_000);
      expect(manager.turnTimer(a.code)?.ms).toBe(45_000);
      expect(manager.lobbyInfo(a.code).turnLeftMs).toBe(45_000);
      nowMs += 10_000;
      expect(manager.lobbyInfo(a.code).turnLeftMs).toBe(35_000);
      const move = { type: 'move' } as const;
      const result = manager.submit(a.code, 'p1', move, 0);
      expect(manager.turnTimer(a.code)?.ms).toBe(30_000);
      expect(manager.lobbyInfo(a.code).turnLeftMs).toBe(30_000);

      const restored = new RoomManager({ timed: extra }, { now: () => nowMs });
      restored.restore({
        setup: gameSetup,
        moves: [{ playerId: 'p1', action: move, at: result.at }],
      });
      expect(restored.turnTimer(a.code)?.ms).toBe(30_000);
      expect(restored.lobbyInfo(a.code).turnLeftMs).toBe(30_000);

      manager.submit(a.code, 'p2', move, 1);
      manager.submit(a.code, 'p3', move, 2);
      manager.submit(a.code, 'p4', move, 3);
      manager.settleIfTerminal(a.code);
      manager.playAgain(a.code, a.playerId);
      manager.start(a.code, a.playerId);
      expect(manager.turnTimer(a.code)?.ms).toBe(45_000);
      expect(manager.lobbyInfo(a.code).turnLeftMs).toBe(45_000);
    });

    it('uses the normal duration after a first-turn timeout', () => {
      const extra = { ...timed, firstTurnExtraMs: 15_000 };
      let nowMs = 1_000_000;
      const manager = new RoomManager({ timed: extra }, { now: () => nowMs });
      const a = manager.createRoom('timed', 'Alice', undefined, false, 30_000);
      manager.join(a.code, 'Bob');
      manager.start(a.code, a.playerId);
      expect(manager.turnTimer(a.code)?.ms).toBe(45_000);
      expect(manager.lobbyInfo(a.code).turnLeftMs).toBe(45_000);
      nowMs += 45_000;
      manager.submitTimeout(a.code, 'p1', 0);
      expect(manager.turnTimer(a.code)?.ms).toBe(30_000);
      expect(manager.lobbyInfo(a.code).turnLeftMs).toBe(30_000);
    });

    it('a timeout plays the system action, moves on and restarts the clock', () => {
      const { manager, a, advance } = setup(30_000);
      advance(30_000);
      const res = manager.submitTimeout(a.code, 'p1', 0);
      expect(res.version).toBe(1);
      expect(res.action).toEqual({ type: 'system/timeout', player: 'p1' });
      expect(manager.turnTimer(a.code)).toEqual({ playerId: 'p2', version: 1, ms: 30_000 });
      expect(manager.lobbyInfo(a.code).turnLeftMs).toBe(30_000);
    });

    it('refuses a stale timeout, and a timer on a game without timeouts or a silly length', () => {
      const { manager, a } = setup(30_000);
      manager.submit(a.code, 'p1', { type: 'move' }, 0);
      expect(() => manager.submitTimeout(a.code, 'p1', 0)).toThrow(RoomError);
      expect(() => manager.createRoom('untimed', 'Cy', undefined, false, 30_000)).toThrow(
        RoomError,
      );
      expect(() => manager.createRoom('timed', 'Cy', undefined, false, 5)).toThrow(RoomError);
    });
  });

  describe('updateSettings', () => {
    it('lets the host update and clear config and turnMs in the lobby and exposes config in lobbyInfo', () => {
      let nowMs = 1_000_000;
      const manager = new RoomManager({ challenge24 }, { now: () => nowMs });
      const host = manager.createRoom('challenge24', 'Alice', { rounds: 5 }, false, 60_000);
      expect(manager.lobbyInfo(host.code).config).toEqual({ rounds: 5 });
      expect(manager.lobbyInfo(host.code).turnMs).toBe(60_000);

      nowMs += 5_000;
      manager.updateSettings(host.code, host.playerId, { rounds: 12, maxNumber: 13 }, 45_000);
      expect(manager.lobbyInfo(host.code).config).toEqual({ rounds: 12, maxNumber: 13 });
      expect(manager.lobbyInfo(host.code).turnMs).toBe(45_000);

      // Omitting config and turnMs clears both (same meaning as at creation).
      manager.updateSettings(host.code, host.playerId, undefined, undefined);
      const cleared = manager.lobbyInfo(host.code);
      expect('config' in cleared).toBe(false);
      expect(cleared.turnMs).toBeUndefined();
    });

    it('rejects non-hosts, mid-game changes, invalid config, and invalid turnMs', () => {
      const manager = new RoomManager({ challenge24 });
      const host = manager.createRoom('challenge24', 'Alice', { rounds: 5 }, false, 60_000);
      const guest = manager.join(host.code, 'Bob');

      try {
        manager.updateSettings(host.code, guest.playerId, { rounds: 8 }, 30_000);
        expect.fail('Expected not-host error');
      } catch (err) {
        expect((err as RoomError).code).toBe('not-host');
      }

      try {
        manager.updateSettings(host.code, host.playerId, { rounds: 999 }, 30_000);
        expect.fail('Expected invalid-config error');
      } catch (err) {
        expect((err as RoomError).code).toBe('invalid-config');
      }

      try {
        manager.updateSettings(host.code, host.playerId, { rounds: 8 }, 2_000);
        expect.fail('Expected invalid-config error');
      } catch (err) {
        expect((err as RoomError).code).toBe('invalid-config');
      }

      // Existing settings remain intact after rejected updates.
      expect(manager.lobbyInfo(host.code).config).toEqual({ rounds: 5 });
      expect(manager.lobbyInfo(host.code).turnMs).toBe(60_000);

      manager.start(host.code, host.playerId);
      try {
        manager.updateSettings(host.code, host.playerId, { rounds: 8 }, 30_000);
        expect.fail('Expected already-started error');
      } catch (err) {
        expect((err as RoomError).code).toBe('already-started');
      }
    });

    it('omits config from lobbyInfo when unset', () => {
      const manager = new RoomManager({ challenge24 });
      const host = manager.createRoom('challenge24', 'Alice');
      const info = manager.lobbyInfo(host.code);
      expect('config' in info).toBe(false);
    });
  });
});

describe('spectators', () => {
  const setup = (isPrivate = false) => {
    const manager = new RoomManager({ challenge24 });
    const host = manager.createRoom('challenge24', 'A', undefined, isPrivate, undefined, 'host-id');
    manager.join(host.code, 'B', manager.lobbyInfo(host.code).password, 'local', 'b-id');
    return { manager, host };
  };

  it('shows the public view without taking a seat', () => {
    const { manager, host } = setup();
    manager.start(host.code, host.playerId);
    const room = manager.watch(host.code);

    const seen = manager.spectate(room);

    expect(seen?.info).toEqual(manager.lobbyInfo(host.code));
    expect(seen?.game).toEqual(manager.viewFor(host.code, host.playerId));
    expect(manager.lobbyInfo(host.code).players).toHaveLength(2);
  });

  it('asks for the password and keeps removed players out', () => {
    const { manager, host } = setup(true);
    const { password } = manager.lobbyInfo(host.code);
    expect(() => manager.watch(host.code)).toThrow(
      expect.objectContaining({ code: 'wrong-password' }),
    );
    manager.kick(host.code, host.playerId, 'p2');
    expect(() => manager.watch(host.code, password, 'local', 'b-id')).toThrow(
      expect.objectContaining({ code: 'removed' }),
    );
    expect(manager.watch(host.code, password).code).toBe(host.code);
  });

  it('forgets a closed room, even once its code is used again', () => {
    const manager = new RoomManager({ challenge24 }, { randomBytes: (n) => new Uint8Array(n) });
    const first = manager.createRoom('challenge24', 'A');
    const room = manager.watch(first.code);
    manager.leave(first.code, first.playerId);
    expect(manager.spectate(room)).toBeNull();

    const second = manager.createRoom('challenge24', 'B');
    expect(second.code).toBe(first.code);
    expect(manager.spectate(room)).toBeNull();
  });
});

describe('RoomManager.peek', () => {
  const make = () => new RoomManager({ challenge24: { ...challenge24, maxPlayers: 3 } });

  it('reports the game and whether a seat can still be taken, changing nothing', () => {
    const manager = make();
    const host = manager.createRoom('challenge24', 'Ann');
    manager.join(host.code, 'Ben');
    const before = manager.lobbyInfo(host.code);
    expect(manager.peek(host.code)).toEqual({ gameId: 'challenge24', started: false, full: false });
    expect(manager.lobbyInfo(host.code)).toEqual(before);

    manager.start(host.code, host.playerId);
    expect(manager.peek(host.code)).toEqual({ gameId: 'challenge24', started: true, full: false });
    // A late joiner waiting for the next game takes the last seat.
    manager.join(host.code, 'Cy');
    expect(manager.peek(host.code)).toEqual({ gameId: 'challenge24', started: true, full: true });
  });

  it('tells nothing without the password, or to a removed player', () => {
    const manager = make();
    const host = manager.createRoom('challenge24', 'Ann', undefined, true);
    const { password } = manager.lobbyInfo(host.code);
    const ben = manager.join(host.code, 'Ben', password, 'local', 'b-id');
    for (const given of [undefined, 'nope']) {
      expect(() => manager.peek(host.code, given)).toThrow(
        expect.objectContaining({ code: 'wrong-password' }),
      );
    }
    manager.kick(host.code, host.playerId, ben.playerId);
    expect(() => manager.peek(host.code, password, 'local', 'b-id')).toThrow(
      expect.objectContaining({ code: 'removed' }),
    );
  });
});

describe('nudge', () => {
  interface TurnState {
    players: string[];
    turnIndex: number;
    over: boolean;
  }

  function makeTurnPlugin(
    opts: { multiActive?: boolean; turnTimeout?: boolean } = {},
  ): GamePlugin<TurnState, { type: 'pass' | 'end' }, TurnState, Record<string, unknown>> {
    return {
      id: opts.multiActive ? 'multi' : 'turns',
      minPlayers: 2,
      maxPlayers: 4,
      ...(opts.turnTimeout ? { turnTimeout: true } : {}),
      init: (_seed, _config, players) => ({ players: [...players], turnIndex: 0, over: false }),
      validate: (state, action, actor) => {
        if (state.over) return { ok: false, reason: 'Game is over' };
        if (action.type !== 'pass' && action.type !== 'end') {
          return { ok: false, reason: 'Unknown action' };
        }
        if (!opts.multiActive && state.players[state.turnIndex] !== actor) {
          return { ok: false, reason: 'Not your turn' };
        }
        return { ok: true };
      },
      apply: (state, action) => {
        if (action.type === 'end') return { ...state, over: true };
        return { ...state, turnIndex: (state.turnIndex + 1) % state.players.length };
      },
      legalActions: (state, actor) => {
        if (state.over) return [];
        if (opts.multiActive || state.players[state.turnIndex] === actor) {
          return [{ type: 'pass' }];
        }
        return [];
      },
      isTerminal: (state) => state.over,
      viewFor: (state) => state,
      settle: (state) => Object.fromEntries(state.players.map((p) => [p, 0])),
      secretsOf: () => [],
      bot: () => ({ type: 'pass' }),
    };
  }

  function setup(initialNow = 0, turnMs?: number) {
    let clock = initialNow;
    const manager = new RoomManager(
      {
        turns: makeTurnPlugin({ turnTimeout: turnMs !== undefined }),
        multi: makeTurnPlugin({ multiActive: true }),
      },
      { now: () => clock, randomBytes: makeCounterRandomBytes(1) },
    );
    const p1 = manager.createRoom('turns', 'Alice', undefined, false, turnMs);
    const p2 = manager.join(p1.code, 'Bob');
    const p3 = manager.join(p1.code, 'Cara');
    const p4 = manager.join(p1.code, 'Dan');
    manager.start(p1.code, p1.playerId);
    return {
      manager,
      code: p1.code,
      p1,
      p2,
      p3,
      p4,
      advance: (ms: number) => {
        clock += ms;
      },
      setClock: (ms: number) => {
        clock = ms;
      },
    };
  }

  it('derives the recipient and enforces sender cooldown (including clock=0) without changing version or turnStartedAt', () => {
    const { manager, code, p1, p2, advance } = setup(0, 60_000);
    const beforeInfo = manager.lobbyInfo(code);
    expect(beforeInfo.turnLeftMs).toBe(60_000);
    expect(manager.turnTimer(code)).toEqual({ playerId: p1.playerId, version: 0, ms: 60_000 });
    const res = manager.nudge(code, p2.playerId, 0, beforeInfo.gameNumber);
    expect(res).toEqual({ targetId: p1.playerId, version: 0, gameNumber: 1 });
    expect(manager.lobbyInfo(code).version).toBe(beforeInfo.version);
    expect(manager.lobbyInfo(code).turnLeftMs).toBe(60_000);
    expect(manager.turnTimer(code)).toEqual({ playerId: p1.playerId, version: 0, ms: 60_000 });

    // Advance mid-turn and verify nudge does not reset the turn deadline.
    advance(12_000);
    expect(manager.lobbyInfo(code).turnLeftMs).toBe(48_000);
    expect(() => manager.nudge(code, p2.playerId, 0, 1)).toThrow(
      expect.objectContaining({ code: 'rate-limited' }),
    );
    expect(manager.lobbyInfo(code).turnLeftMs).toBe(48_000);

    // Same sender within 30s is rejected.
    advance(17_999);
    expect(manager.lobbyInfo(code).turnLeftMs).toBe(30_001);
    expect(() => manager.nudge(code, p2.playerId, 0, 1)).toThrow(
      expect.objectContaining({ code: 'rate-limited' }),
    );

    // At 30s, sender can nudge again and deadline stays unchanged.
    advance(1);
    expect(manager.lobbyInfo(code).turnLeftMs).toBe(30_000);
    expect(manager.nudge(code, p2.playerId, 0, 1)).toEqual({
      targetId: p1.playerId,
      version: 0,
      gameNumber: 1,
    });
    expect(manager.lobbyInfo(code).turnLeftMs).toBe(30_000);
    expect(manager.turnTimer(code)).toEqual({ playerId: p1.playerId, version: 0, ms: 60_000 });
  });

  it('enforces recipient cooldown from any sender independently of sender cooldown', () => {
    const { manager, code, p1, p2, p3, advance } = setup(1_000);
    expect(manager.nudge(code, p2.playerId, 0, 1)).toEqual({
      targetId: p1.playerId,
      version: 0,
      gameNumber: 1,
    });

    // Different sender within 10s hits recipient cooldown.
    advance(9_999);
    expect(() => manager.nudge(code, p3.playerId, 0, 1)).toThrow(
      expect.objectContaining({ code: 'rate-limited' }),
    );

    // Rejected nudge did not consume p3's sender cooldown: at 10s p3 succeeds.
    advance(1);
    expect(manager.nudge(code, p3.playerId, 0, 1)).toEqual({
      targetId: p1.playerId,
      version: 0,
      gameNumber: 1,
    });
  });

  it('enforces per-turn cap of 3 and resets on a new turn', () => {
    const { manager, code, p1, p2, p3, p4, advance } = setup(1_000);
    // 3 different senders nudge p1 on turn 0 (spaced by recipient cooldown 10s).
    expect(manager.nudge(code, p2.playerId, 0, 1).targetId).toBe(p1.playerId);
    advance(10_000);
    expect(manager.nudge(code, p3.playerId, 0, 1).targetId).toBe(p1.playerId);
    advance(10_000);
    expect(manager.nudge(code, p4.playerId, 0, 1).targetId).toBe(p1.playerId);

    // 4th nudge on the same turn is rejected even after both cooldowns expire.
    advance(30_000);
    expect(() => manager.nudge(code, p2.playerId, 0, 1)).toThrow(
      expect.objectContaining({ code: 'rate-limited' }),
    );

    // Advancing to a new turn resets the per-turn cap.
    manager.submit(code, p1.playerId, { type: 'pass' }, 0);
    expect(manager.nudge(code, p3.playerId, 1, 1)).toEqual({
      targetId: p2.playerId,
      version: 1,
      gameNumber: 1,
    });
  });

  it('resets per-turn cap in a new game at the same version without nudging at version 1', () => {
    const { manager, code, p1, p2, p3, p4, advance } = setup(1_000);
    expect(manager.nudge(code, p2.playerId, 0, 1).targetId).toBe(p1.playerId);
    advance(10_000);
    expect(manager.nudge(code, p3.playerId, 0, 1).targetId).toBe(p1.playerId);
    advance(10_000);
    expect(manager.nudge(code, p4.playerId, 0, 1).targetId).toBe(p1.playerId);

    advance(30_000);
    expect(() => manager.nudge(code, p2.playerId, 0, 1)).toThrow(
      expect.objectContaining({ code: 'rate-limited' }),
    );

    // Cancel and restart WITHOUT nudging at version 1.
    manager.cancelGame(code, p1.playerId);
    manager.start(code, p1.playerId);
    expect(manager.lobbyInfo(code).gameNumber).toBe(2);
    advance(30_000);
    expect(manager.nudge(code, p2.playerId, 0, 2)).toEqual({
      targetId: p1.playerId,
      version: 0,
      gameNumber: 2,
    });
  });

  it('increments gameNumber per room on start and rejects a nudge from a previous game without consuming limits', () => {
    const manager = new RoomManager(
      { turns: makeTurnPlugin() },
      { now: () => 1_000, randomBytes: makeCounterRandomBytes(1) },
    );
    const p1 = manager.createRoom('turns', 'Alice');
    const p2 = manager.join(p1.code, 'Bob');
    expect(manager.lobbyInfo(p1.code).gameNumber).toBe(0);

    // Failed start does not increment gameNumber.
    manager.leave(p1.code, p2.playerId);
    expect(() => manager.start(p1.code, p1.playerId)).toThrow(
      expect.objectContaining({ code: 'not-enough-players' }),
    );
    expect(manager.lobbyInfo(p1.code).gameNumber).toBe(0);

    const bob = manager.join(p1.code, 'Bob');
    manager.start(p1.code, p1.playerId);
    expect(manager.lobbyInfo(p1.code).gameNumber).toBe(1);

    manager.cancelGame(p1.code, p1.playerId);
    expect(manager.lobbyInfo(p1.code).gameNumber).toBe(1);

    manager.start(p1.code, p1.playerId);
    expect(manager.lobbyInfo(p1.code).gameNumber).toBe(2);

    // Old game number rejected with stale.
    expect(() => manager.nudge(p1.code, bob.playerId, 0, 1)).toThrow(
      expect.objectContaining({ code: 'stale' }),
    );

    // Nothing was consumed: current game number succeeds immediately.
    expect(manager.nudge(p1.code, bob.playerId, 0, 2)).toEqual({
      targetId: p1.playerId,
      version: 0,
      gameNumber: 2,
    });
  });

  it('does not persist nudge timestamps in gameSetup or lobbySnapshot and does not expose them in lobbyInfo', () => {
    const { manager, code, p1, p2 } = setup(1_000);
    manager.nudge(code, p2.playerId, 0, 1);
    const setupData = manager.gameSetup(code);
    for (const p of setupData.players) {
      expect(p).not.toHaveProperty('lastNudgeSentAt');
      expect(p).not.toHaveProperty('lastNudgeReceivedAt');
    }
    for (const p of manager.lobbyInfo(code).players) {
      expect(p).not.toHaveProperty('lastNudgeSentAt');
      expect(p).not.toHaveProperty('lastNudgeReceivedAt');
    }
    manager.cancelGame(code, p1.playerId);
    const snapshot = manager.lobbySnapshot(code);
    for (const p of snapshot!.players) {
      expect(p).not.toHaveProperty('lastNudgeSentAt');
      expect(p).not.toHaveProperty('lastNudgeReceivedAt');
    }
  });

  it('rejects self, bot, disconnected, waiting, spectator, stale, not-started, game-over, and multi-active games without consuming limits', () => {
    let clock = 5_000;
    const manager = new RoomManager(
      { turns: makeTurnPlugin(), multi: makeTurnPlugin({ multiActive: true }) },
      { now: () => clock, randomBytes: makeCounterRandomBytes(1) },
    );

    // Not started
    const host = manager.createRoom('turns', 'Alice');
    const bob = manager.join(host.code, 'Bob');
    const bot = manager.addBot(host.code, host.playerId);
    expect(() => manager.nudge(host.code, bob.playerId, 0, 0)).toThrow(
      expect.objectContaining({ code: 'not-started' }),
    );

    manager.start(host.code, host.playerId);
    const waiter = manager.join(host.code, 'Waiter');

    // Spectator / unknown player
    expect(() => manager.nudge(host.code, 'spectator', 0, 1)).toThrow(
      expect.objectContaining({ code: 'not-in-room' }),
    );
    // Waiting player
    expect(() => manager.nudge(host.code, waiter.playerId, 0, 1)).toThrow(
      expect.objectContaining({ code: 'not-in-room' }),
    );
    // Stale version
    expect(() => manager.nudge(host.code, bob.playerId, 99, 1)).toThrow(
      expect.objectContaining({ code: 'stale' }),
    );
    // Stale game number
    expect(() => manager.nudge(host.code, bob.playerId, 0, 99)).toThrow(
      expect.objectContaining({ code: 'stale' }),
    );
    // Self
    expect(() => manager.nudge(host.code, host.playerId, 0, 1)).toThrow(
      expect.objectContaining({ code: 'invalid' }),
    );
    // Disconnected target
    manager.setConnected(host.code, host.playerId, false);
    expect(() => manager.nudge(host.code, bob.playerId, 0, 1)).toThrow(
      expect.objectContaining({ code: 'invalid' }),
    );
    manager.setConnected(host.code, host.playerId, true);

    // Rejected nudges consumed nothing: bob can still nudge Alice now.
    expect(manager.nudge(host.code, bob.playerId, 0, 1)).toEqual({
      targetId: host.playerId,
      version: 0,
      gameNumber: 1,
    });

    // Advance to bot's turn (p1 -> p2 -> bot)
    manager.submit(host.code, host.playerId, { type: 'pass' }, 0);
    manager.submit(host.code, bob.playerId, { type: 'pass' }, 1);
    clock += 30_000;
    expect(bot.isBot).toBe(true);
    expect(() => manager.nudge(host.code, host.playerId, 2, 1)).toThrow(
      expect.objectContaining({ code: 'invalid' }),
    );

    // Game over
    manager.submit(host.code, bot.id, { type: 'end' }, 2);
    expect(() => manager.nudge(host.code, host.playerId, 3, 1)).toThrow(
      expect.objectContaining({ code: 'over' }),
    );

    // Multi-active game (like Challenge 24)
    const multi = manager.createRoom('multi', 'A');
    const multiBob = manager.join(multi.code, 'B');
    manager.start(multi.code, multi.playerId);
    expect(() => manager.nudge(multi.code, multiBob.playerId, 0, 1)).toThrow(
      expect.objectContaining({ code: 'invalid' }),
    );
  });

  it('rejects a nudge carrying a pre-restart gameNumber after restoring a started or unstarted room', () => {
    const preRestart = new RoomManager(
      { turns: makeTurnPlugin() },
      { now: () => 1_000, randomBytes: makeCounterRandomBytes(1) },
    );
    const p1 = preRestart.createRoom('turns', 'Alice');
    const p2 = preRestart.join(p1.code, 'Bob');
    preRestart.start(p1.code, p1.playerId);
    const preRestartGame = preRestart.lobbyInfo(p1.code).gameNumber;
    expect(preRestartGame).toBe(1);
    const startedSetup = preRestart.gameSetup(p1.code);

    const restored = new RoomManager(
      { turns: makeTurnPlugin() },
      { now: () => 10_000, randomBytes: makeCounterRandomBytes(2) },
    );
    restored.restore({ setup: startedSetup, moves: [] });
    restored.reconnect(p1.seatToken);
    restored.reconnect(p2.seatToken);
    expect(restored.lobbyInfo(p1.code).gameNumber).not.toBe(preRestartGame);
    expect(() => restored.nudge(p1.code, p2.playerId, 0, preRestartGame)).toThrow(
      expect.objectContaining({ code: 'stale' }),
    );
    expect(restored.nudge(p1.code, p2.playerId, 0, restored.lobbyInfo(p1.code).gameNumber)).toEqual(
      {
        targetId: p1.playerId,
        version: 0,
        gameNumber: restored.lobbyInfo(p1.code).gameNumber,
      },
    );

    // Unstarted restored room also starts beyond pre-restart game numbers.
    const unstarted = new RoomManager(
      { turns: makeTurnPlugin() },
      { now: () => 1_000, randomBytes: makeCounterRandomBytes(3) },
    );
    const u1 = unstarted.createRoom('turns', 'Alice');
    const u2 = unstarted.join(u1.code, 'Bob');
    const unstartedSnapshot = unstarted.lobbySnapshot(u1.code)!;

    restored.restore({ setup: unstartedSnapshot, moves: [] });
    restored.reconnect(u1.seatToken);
    restored.reconnect(u2.seatToken);
    restored.start(u1.code, u1.playerId);
    expect(restored.lobbyInfo(u1.code).gameNumber).toBeGreaterThan(preRestartGame);
    expect(() => restored.nudge(u1.code, u2.playerId, 0, preRestartGame)).toThrow(
      expect.objectContaining({ code: 'stale' }),
    );
  });
});
