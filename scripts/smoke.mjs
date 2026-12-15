/* global setTimeout, clearTimeout, URL */
// Smoke test of a running stack (default: the PC Docker stack on :8080). Usage: pnpm smoke [url]
import { createRequire } from 'node:module';

const require = createRequire(new URL('../apps/server/package.json', import.meta.url));
const { io } = require('socket.io-client');
const url = process.argv[2] ?? 'http://127.0.0.1:8080';
const sockets = [];
const out = {};

const fail = (why) => {
  console.log(JSON.stringify(out));
  console.log(`SMOKE FAILED: ${why}`);
  process.exit(1);
};
const guard = setTimeout(
  () => fail('timed out (is the stack up? docker compose up -d --build)'),
  30000,
);

const connect = () =>
  new Promise((resolve) => {
    const s = io(url, {
      reconnection: false,
      extraHeaders: { Origin: 'http://localhost:8080' },
      timeout: 5000,
    });
    sockets.push(s);
    s.once('connect_error', (e) => fail(`cannot connect to ${url}: ${e.message}`));
    s.once('connect', () => resolve(s));
  });
const ask = (s, event, payload) => new Promise((resolve) => s.emit(event, payload, resolve));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Cancel any running game and leave, so the rooms do not linger as half-played games. */
const cleanUp = async (...players) => {
  for (const s of players) {
    await ask(s, 'room:cancel', {});
    await ask(s, 'room:leave', {});
  }
};

const [a, b] = [await connect(), await connect()];

// A private 13 room with a turn timer, two bots, a guest who needs the password.
const made = await ask(a, 'room:create', {
  gameId: 'thirteen',
  name: 'Ann',
  private: true,
  turnSeconds: 30,
});
out.created = {
  ok: made.ok,
  hasPassword: typeof made.password === 'string' && made.password !== '',
};
out.noPassword = (await ask(b, 'room:join', { code: made.code, name: 'Ben' })).error?.code;
out.joined = (
  await ask(b, 'room:join', { code: made.code, name: 'Ben', password: made.password })
).ok;
for (let i = 0; i < 2; i++) await ask(a, 'room:addBot', {});
const states = [];
a.on('room:state', (s) => states.push(s));
out.started = (await ask(a, 'room:start', {})).ok;
await wait(500);
out.turnMs = states.at(-1)?.turnMs;
out.cancel = (await ask(b, 'room:cancel', {})).ok;
await wait(300);
out.backToLobby = states.at(-1)?.started === false;
await cleanUp(a, b);

// Challenge 24 shows the pool.
const c24 = await ask(a, 'room:create', { gameId: 'challenge24', name: 'Ann' });
await ask(b, 'room:join', { code: c24.code, name: 'Ben' });
let view;
a.on('game:view', (v) => (view = v));
await ask(a, 'room:start', {});
await wait(300);
out.pool = view?.view?.pool;
await cleanUp(a, b);

clearTimeout(guard);
for (const s of sockets) s.close();
const ok =
  out.created.ok &&
  out.created.hasPassword &&
  out.noPassword === 'wrong-password' &&
  out.joined &&
  out.started &&
  out.turnMs === 30000 &&
  out.cancel &&
  out.backToLobby &&
  out.pool === 2;
console.log(JSON.stringify(out));
console.log(ok ? 'SMOKE OK' : 'SMOKE FAILED: see the result above');
process.exit(ok ? 0 : 1);
