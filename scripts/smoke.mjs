/* global setTimeout */
// Smoke test of a running stack (default: the PC Docker stack on :8080). Usage: pnpm smoke [url]
import { createRequire } from 'node:module';
const require = createRequire('C:/Users/ethan/Coding/party-games/apps/server/package.json');
const { io } = require('socket.io-client');
const url = 'http://127.0.0.1:8080';
const mk = () => io(url, { transports: ['websocket'], reconnection: false });
const ask = (s, e, p) => new Promise((r) => s.emit(e, p, r));
const [a, b] = [mk(), mk()];
await new Promise((r) => a.on('connect', r));
await new Promise((r) => b.on('connect', r));
const out = {};
setTimeout(() => {
  console.log('TIMEOUT', JSON.stringify(out));
  process.exit(1);
}, 20000);
a.on('connect_error', (e) => console.log('conn err', e.message));
const made = await ask(a, 'room:create', {
  gameId: 'thirteen',
  name: 'Ann',
  private: true,
  turnSeconds: 30,
});
out.created = {
  ok: made.ok,
  hasPassword: /^[0-9a-f]{12}$/.test(made.password ?? ''),
};
out.noPassword = (await ask(b, 'room:join', { code: made.code, name: 'Ben' })).error?.code;
out.joined = (
  await ask(b, 'room:join', {
    code: made.code,
    name: 'Ben',
    password: made.password,
  })
).ok;
for (let i = 0; i < 2; i++) await ask(a, 'room:addBot', {});
let states = [];
a.on('room:state', (s) => states.push(s));
out.started = (await ask(a, 'room:start', {})).ok;
await new Promise((r) => setTimeout(r, 500));
const last = states.at(-1);
out.turnMs = last?.turnMs;
out.turnLeftMs = last?.turnLeftMs;
out.started2 = last?.started;
out.cancel = (await ask(b, 'room:cancel', {})).ok;
await new Promise((r) => setTimeout(r, 300));
out.backToLobby = states.at(-1)?.started === false;
const c24 = await ask(a, 'room:create', { gameId: 'challenge24', name: 'Ann' });
await ask(b, 'room:join', { code: c24.code, name: 'Ben' });
let view;
a.on('game:view', (v) => (view = v));
await ask(a, 'room:start', {});
await new Promise((r) => setTimeout(r, 300));
out.pool = view?.view?.pool;
a.close();
b.close();
console.log(JSON.stringify(out));
const ok =
  out.created?.hasPassword &&
  out.noPassword === 'wrong-password' &&
  out.joined &&
  out.started &&
  out.turnMs === 30000 &&
  out.cancel &&
  out.backToLobby &&
  out.pool === 2;
console.log(ok ? 'SMOKE OK' : 'SMOKE FAILED');
process.exit(ok ? 0 : 1);
