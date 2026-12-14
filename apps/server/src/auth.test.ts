import type { AddressInfo } from 'node:net';
import { solve, type Challenge24View } from '@party-games/challenge24';
import { AuthService, InMemoryLedgerRepo } from '@party-games/platform';
import { PGlite } from '@electric-sql/pglite';
import { io as createClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import { migrate } from '../../../packages/platform/src/ledger/migrations.js';
import { createPgliteExecutor } from '../../../packages/platform/src/ledger/pgliteExecutor.js';
import { createServer, type AckError, type ServerInstance } from './server.js';

const url = (s: ServerInstance): string =>
  `http://127.0.0.1:${(s.httpServer.address() as AddressInfo).port}`;
const emit = <T>(s: ClientSocket, ev: string, p: unknown): Promise<T> =>
  new Promise<T>((r) => s.emit(ev, p, (res: T) => r(res)));

async function waitFor(pred: () => boolean, ms = 3000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
}

const PASSWORD = 'correct horse';

describe('invite login on the server', () => {
  const servers: ServerInstance[] = [];
  const sockets: ClientSocket[] = [];
  afterEach(async () => {
    for (const s of sockets.splice(0)) s.close();
    for (const s of servers.splice(0)) await s.close();
  });

  async function boot() {
    const db = createPgliteExecutor(new PGlite());
    await migrate(db);
    const auth = new AuthService(db);
    const ledger = new InMemoryLedgerRepo();
    const srv = await createServer({ port: 0, auth, ledger });
    servers.push(srv);
    return { srv, auth, ledger, base: url(srv) };
  }
  const post = async (url: string, body: unknown, token?: string) =>
    await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token !== undefined ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  const redeem = async (base: string, invite: string, name: string) =>
    await post(`${base}/api/auth/redeem`, { invite, name, password: PASSWORD });
  async function connectAs(base: string, token: string | undefined): Promise<ClientSocket> {
    const socket = createClient(base, {
      transports: ['websocket'],
      reconnection: false,
      ...(token !== undefined ? { auth: { token } } : {}),
    });
    sockets.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', (e) => reject(e));
    });
    return socket;
  }

  it('reports auth required and rejects sockets and ledger reads without a session', async () => {
    const { base } = await boot();
    expect(await (await fetch(`${base}/api/auth/config`)).json()).toEqual({ required: true });
    expect((await fetch(`${base}/api/leaderboard`)).status).toBe(401);
    expect((await fetch(`${base}/api/auth/me`)).status).toBe(401);
    await expect(connectAs(base, undefined)).rejects.toThrow('unauthorized');
    await expect(connectAs(base, 'garbage')).rejects.toThrow('unauthorized');
  });

  it('redeem errors map to statuses and malformed bodies are 400', async () => {
    const { base, auth } = await boot();
    const { invite } = await auth.createGroup('G');
    expect((await redeem(base, 'bad', 'A')).status).toBe(401);
    expect((await redeem(base, invite, '')).status).toBe(400);
    expect((await redeem(base, invite, 'Ann')).status).toBe(200);
    expect((await redeem(base, invite, 'ann')).status).toBe(409);
    const weak = { invite, name: 'Bea', password: 'short' };
    expect((await post(`${base}/api/auth/redeem`, weak)).status).toBe(400);
    const junk = await fetch(`${base}/api/auth/redeem`, { method: 'POST', body: '{not json' });
    expect(junk.status).toBe(400);
  });

  it('logs in by name, limits guesses per account and changes the password', async () => {
    const { base, auth } = await boot();
    const { invite } = await auth.createGroup('G');
    await redeem(base, invite, 'Ann');
    const login = (name: string, password: string) =>
      post(`${base}/api/auth/login`, { name, password });
    const ok = await login('ann', PASSWORD);
    expect(ok.status).toBe(200);
    const { token } = (await ok.json()) as { token: string };
    const change = { current: PASSWORD, next: 'battery staple' };
    expect((await post(`${base}/api/auth/password`, change)).status).toBe(401);
    const malformed = await post(`${base}/api/auth/password`, { current: 1 }, token);
    expect(malformed.status).toBe(400);
    expect((await post(`${base}/api/auth/password`, change, token)).status).toBe(200);
    expect((await login('Ann', PASSWORD)).status).toBe(401);
    expect((await post(`${base}/api/auth/login`, { name: 'Ann' })).status).toBe(400);
    // Ann's burst of 10 is shared by every spelling of the name; three are spent above.
    for (let i = 0; i < 7; i++) expect((await login(' ANN ', 'wrong horse')).status).toBe(401);
    expect((await login('Ann', 'battery staple')).status).toBe(429);
    expect((await login('Someone else', 'wrong horse')).status).toBe(401);
  });

  it('logging in again disconnects the old device but keeps its seat in the room', async () => {
    const { base, auth, srv } = await boot();
    const { invite } = await auth.createGroup('G');
    const { token } = (await (await redeem(base, invite, 'Ann')).json()) as { token: string };
    const old = await connectAs(base, token);
    const created = await emit<{ ok: true; code: string }>(old, 'room:create', {
      gameId: 'challenge24',
      name: 'Ann',
    });
    const dropped = new Promise<string>((resolve) => old.once('disconnect', resolve));
    await post(`${base}/api/auth/login`, { name: 'Ann', password: PASSWORD });
    expect(await dropped).toBe('io server disconnect');
    expect(srv.manager.lobbyInfo(created.code).players).toHaveLength(1);
    await expect(connectAs(base, token)).rejects.toThrow('unauthorized');
  });

  it('members of another group cannot see or join a room; settlement uses member accounts', async () => {
    const { base, auth, ledger } = await boot();
    const g1 = await auth.createGroup('One');
    const g2 = await auth.createGroup('Two');
    const alice = (await (await redeem(base, g1.invite, 'Alice')).json()) as { token: string };
    const bob = (await (await redeem(base, g1.invite, 'Bob')).json()) as { token: string };
    const eve = (await (await redeem(base, g2.invite, 'Eve')).json()) as { token: string };

    const sa = await connectAs(base, alice.token);
    const sb = await connectAs(base, bob.token);
    const se = await connectAs(base, eve.token);
    const views: { version: number; view: Challenge24View }[] = [];
    sa.on('game:view', (v: { version: number; view: Challenge24View }) => views.push(v));

    // Client-sent name is ignored once logged in.
    const created = await emit<{ ok: true; code: string }>(sa, 'room:create', {
      gameId: 'challenge24',
      name: 'Mallory',
      config: { rounds: 1 },
    });
    expect(created.ok).toBe(true);
    const eveJoin = await emit<AckError>(se, 'room:join', { code: created.code, name: 'Eve' });
    expect(eveJoin.ok).toBe(false);
    expect(eveJoin.error.code).toBe('not-found');
    expect((await emit<{ ok: true }>(sb, 'room:join', { code: created.code, name: 'x' })).ok).toBe(
      true,
    );

    expect((await emit<{ ok: true }>(sa, 'room:start', {})).ok).toBe(true);
    await waitFor(() => views.length >= 1);
    const v0 = views[views.length - 1]!;
    await emit(sa, 'game:action', {
      action: { type: 'answer', expression: solve(v0.view.hand) },
      expectedVersion: v0.version,
    });
    await waitFor(() => views.some((v) => v.view.over));

    const me = (await (
      await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${alice.token}` } })
    ).json()) as { member: { id: string; groupId: string } };
    // Ledger is keyed by member id inside the member's own group, never 'default'.
    let rows = await ledger.balances(me.member.groupId);
    for (let i = 0; i < 100 && rows.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 20));
      rows = await ledger.balances(me.member.groupId);
    }
    expect(rows.map((r) => r.points).sort()).toEqual([-1, 1]);
    expect(rows.every((r) => r.accountId.startsWith('m_'))).toBe(true);
    expect(await ledger.balances('default')).toEqual([]);

    const board = await fetch(`${base}/api/leaderboard`, {
      headers: { Authorization: `Bearer ${alice.token}` },
    });
    expect(await board.json()).toEqual([
      { id: me.member.id, name: 'Alice', points: 1 },
      { id: expect.stringMatching(/^m_/), name: 'Bob', points: -1 },
    ]);
    const other = await fetch(`${base}/api/leaderboard`, {
      headers: { Authorization: `Bearer ${eve.token}` },
    });
    expect(await other.json()).toEqual([]);
  });

  it('a seat token only reconnects for the member who owns the seat; 24-char names can play', async () => {
    const { base, auth } = await boot();
    const g = await auth.createGroup('G');
    const longName = 'x'.repeat(24);
    const a = (await (await redeem(base, g.invite, longName)).json()) as { token: string };
    const b = (await (await redeem(base, g.invite, 'Bob')).json()) as { token: string };
    const sa = await connectAs(base, a.token);
    const sb = await connectAs(base, b.token);
    const created = await emit<{ ok: true; seatToken: string }>(sa, 'room:create', {
      gameId: 'challenge24',
      name: 'ignored',
    });
    expect(created.ok).toBe(true);
    const stolen = await emit<AckError>(sb, 'room:reconnect', { seatToken: created.seatToken });
    expect(stolen.ok).toBe(false);
    expect(stolen.error.code).toBe('invalid-token');
    const own = await connectAs(base, a.token);
    expect(
      (await emit<{ ok: true }>(own, 'room:reconnect', { seatToken: created.seatToken })).ok,
    ).toBe(true);
  });

  it('answers /api preflights only for ALLOWED_ORIGINS', async () => {
    const prev = process.env['ALLOWED_ORIGINS'];
    process.env['ALLOWED_ORIGINS'] = 'https://games.example';
    try {
      const { base } = await boot();
      const ok = await fetch(`${base}/api/auth/redeem`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://games.example' },
      });
      expect(ok.status).toBe(204);
      expect(ok.headers.get('access-control-allow-origin')).toBe('https://games.example');
      expect(ok.headers.get('access-control-allow-headers')).toContain('Authorization');
      const bad = await fetch(`${base}/api/auth/config`, {
        headers: { Origin: 'https://evil.example' },
      });
      expect(bad.headers.get('access-control-allow-origin')).toBeNull();
    } finally {
      if (prev === undefined) delete process.env['ALLOWED_ORIGINS'];
      else process.env['ALLOWED_ORIGINS'] = prev;
    }
  });

  it('logout ends the session, drops its sockets and leaves others connected', async () => {
    const { base, auth } = await boot();
    const g = await auth.createGroup('G');
    const a = (await (await redeem(base, g.invite, 'Ann')).json()) as { token: string };
    const b = (await (await redeem(base, g.invite, 'Ben')).json()) as { token: string };
    const sa = await connectAs(base, a.token);
    const sb = await connectAs(base, b.token);
    const headers = { Authorization: `Bearer ${a.token}` };
    const logout = async () => await fetch(`${base}/api/auth/logout`, { method: 'POST', headers });

    expect((await logout()).status).toBe(200);
    await waitFor(() => !sa.connected);
    expect(sb.connected).toBe(true);
    expect((await fetch(`${base}/api/auth/me`, { headers })).status).toBe(401);
    await expect(connectAs(base, a.token)).rejects.toThrow('unauthorized');
    expect((await logout()).status).toBe(401);
  });

  it('a second tab keeps the first one live; leave and logout update the rest of the lobby', async () => {
    const { base, auth } = await boot();
    const g = await auth.createGroup('G');
    const tokenFor = async (name: string) =>
      ((await (await redeem(base, g.invite, name)).json()) as { token: string }).token;
    const [a, b, c] = [await tokenFor('Ann'), await tokenFor('Ben'), await tokenFor('Cat')];
    const seen: { players: { name: string; connected: boolean }[]; host: string }[] = [];
    const sa = await connectAs(base, a);
    sa.on('room:state', (s) => seen.push(s));
    const created = await emit<{ ok: true; code: string; seatToken: string }>(sa, 'room:create', {
      gameId: 'challenge24',
      name: 'x',
    });
    const names = () => seen.at(-1)?.players.map((p) => p.name);

    const tab2 = await connectAs(base, a);
    await emit(tab2, 'room:reconnect', { seatToken: created.seatToken });
    const sb = await connectAs(base, b);
    await emit(sb, 'room:join', { code: created.code, name: 'x' });
    await waitFor(() => names()?.length === 2);
    tab2.close();
    const sc = await connectAs(base, c);
    await emit(sc, 'room:join', { code: created.code, name: 'x' });
    await waitFor(() => names()?.length === 3);
    expect(seen.at(-1)?.players[0]?.connected).toBe(true);

    // Joining the room you are already in must not mark you disconnected.
    await emit(sc, 'room:join', { code: created.code, name: 'x' });
    await new Promise((r) => setTimeout(r, 50));
    expect(seen.at(-1)?.players.map((p) => p.connected)).toEqual([true, true, true]);

    await emit(sc, 'room:leave', {});
    await waitFor(() => names()?.length === 2);

    const bobSeen: { host: string; players: { name: string }[] }[] = [];
    sb.on('room:state', (s) => bobSeen.push(s));
    // Logout from a tab that never joined the room still removes the member from it.
    await fetch(`${base}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${a}` },
    });
    await waitFor(() => bobSeen.at(-1)?.players.length === 1);
    expect(bobSeen.at(-1)?.players[0]?.name).toBe('Ben');
    expect(bobSeen.at(-1)?.host).toBe('p2');
  });

  it('members can mint invites that work', async () => {
    const { base, auth } = await boot();
    const g = await auth.createGroup('G');
    const a = (await (await redeem(base, g.invite, 'Ann')).json()) as { token: string };
    const res = await fetch(`${base}/api/auth/invites`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${a.token}` },
    });
    const { invite } = (await res.json()) as { invite: string };
    expect((await redeem(base, invite, 'Ben')).status).toBe(200);
    expect((await fetch(`${base}/api/auth/invites`, { method: 'POST' })).status).toBe(401);
  });
});
