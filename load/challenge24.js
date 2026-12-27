/* global __ENV, __VU, __ITER, setTimeout, clearTimeout -- k6 runtime */
import { check } from 'k6';
import { Trend } from 'k6/metrics';
import { WebSocket } from 'k6/experimental/websockets';

const VUS = Number(__ENV.VUS || 20);
const RATE = Number(__ENV.RATE || 5); // games started per second
const DURATION = __ENV.DURATION || '1m';
const ROUNDS = Number(__ENV.ROUNDS || 3);
const TARGET_URL = __ENV.TARGET_URL || 'ws://server:3001/socket.io/?EIO=4&transport=websocket';
const ORIGIN = __ENV.ORIGIN || 'http://localhost:8080';
const ITER_TIMEOUT_MS = Number(__ENV.ITER_TIMEOUT_MS || 15000);

const actionAckDuration = new Trend('action_ack_duration', true);

export const options = {
  // A fixed arrival rate, so a fast server is not flooded by VUs looping flat out.
  scenarios: {
    games: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: VUS,
    },
  },
  thresholds: {
    checks: ['rate>0.99'],
    action_ack_duration: ['p(95)<250'],
  },
};

function gcd(a, b) {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b !== 0) {
    const t = b;
    b = a % b;
    a = t;
  }
  return a;
}

function makeFrac(n, d) {
  if (d === 0) return null;
  if (n === 0) return [0, 1];
  if (d < 0) {
    n = -n;
    d = -d;
  }
  const g = gcd(n, d);
  return [n / g, d / g];
}

function applyOp(a, op, b) {
  if (!a || !b) return null;
  const [an, ad] = a;
  const [bn, bd] = b;
  if (op === '+') return makeFrac(an * bd + bn * ad, ad * bd);
  if (op === '-') return makeFrac(an * bd - bn * ad, ad * bd);
  if (op === '*') return makeFrac(an * bn, ad * bd);
  if (op === '/') return bn === 0 ? null : makeFrac(an * bd, ad * bn);
  return null;
}

function is24(f) {
  return f !== null && f[0] === 24 && f[1] === 1;
}

const OPS = ['+', '-', '*', '/'];

function permutations4(hand) {
  const res = [];
  const used = [false, false, false, false];
  const cur = [];
  const seen = {};
  function bt() {
    if (cur.length === 4) {
      const k = cur.join(',');
      if (!seen[k]) {
        seen[k] = true;
        res.push([cur[0], cur[1], cur[2], cur[3]]);
      }
      return;
    }
    for (let i = 0; i < 4; i++) {
      if (used[i]) continue;
      used[i] = true;
      cur.push(hand[i]);
      bt();
      cur.pop();
      used[i] = false;
    }
  }
  bt();
  return res;
}

function solve24(hand) {
  const perms = permutations4(hand);
  for (let p = 0; p < perms.length; p++) {
    const [n0, n1, n2, n3] = perms[p];
    const a = [n0, 1];
    const b = [n1, 1];
    const c = [n2, 1];
    const d = [n3, 1];
    for (let i = 0; i < 4; i++) {
      const op1 = OPS[i];
      const ab = applyOp(a, op1, b);
      for (let j = 0; j < 4; j++) {
        const op2 = OPS[j];
        const bc = applyOp(b, op2, c);
        for (let k = 0; k < 4; k++) {
          const op3 = OPS[k];
          if (ab) {
            const abc1 = applyOp(ab, op2, c);
            if (is24(applyOp(abc1, op3, d))) {
              return `((${n0} ${op1} ${n1}) ${op2} ${n2}) ${op3} ${n3}`;
            }
          }
          if (bc) {
            const abc2 = applyOp(a, op1, bc);
            if (is24(applyOp(abc2, op3, d))) {
              return `(${n0} ${op1} (${n1} ${op2} ${n2})) ${op3} ${n3}`;
            }
          }
          const cd = applyOp(c, op3, d);
          if (ab && cd && is24(applyOp(ab, op2, cd))) {
            return `(${n0} ${op1} ${n1}) ${op2} (${n2} ${op3} ${n3})`;
          }
          if (bc) {
            const bcd1 = applyOp(bc, op3, d);
            if (is24(applyOp(a, op1, bcd1))) {
              return `${n0} ${op1} ((${n1} ${op2} ${n2}) ${op3} ${n3})`;
            }
          }
          if (cd) {
            const bcd2 = applyOp(b, op2, cd);
            if (is24(applyOp(a, op1, bcd2))) {
              return `${n0} ${op1} (${n1} ${op2} (${n2} ${op3} ${n3}))`;
            }
          }
        }
      }
    }
  }
  return null;
}

function createSocketClient(headers, handlers) {
  const ws = new WebSocket(TARGET_URL, null, { headers });
  let nextAckId = 1;
  const pendingAcks = {};
  let connected = false;

  function emit(event, payload, onAck) {
    const id = nextAckId++;
    const sentAt = Date.now();
    pendingAcks[id] = (ackData) => {
      if (onAck) onAck(ackData, Date.now() - sentAt);
    };
    ws.send(`42${id}${JSON.stringify([event, payload])}`);
  }

  ws.onmessage = (e) => {
    const msg = e.data;
    if (msg === '2') {
      ws.send('3');
      return;
    }
    if (msg.startsWith('0')) {
      ws.send('40');
      return;
    }
    if (msg.startsWith('40')) {
      if (!connected) {
        connected = true;
        if (handlers.onConnect) handlers.onConnect();
      }
      return;
    }
    if (msg.startsWith('43')) {
      const bracketIdx = msg.indexOf('[');
      if (bracketIdx !== -1) {
        const id = Number(msg.slice(2, bracketIdx));
        const cb = pendingAcks[id];
        if (cb) {
          delete pendingAcks[id];
          const parsed = JSON.parse(msg.slice(bracketIdx));
          cb(parsed[0]);
        }
      }
      return;
    }
    if (msg.startsWith('42')) {
      const parsed = JSON.parse(msg.slice(2));
      const event = parsed[0];
      const payload = parsed[1];
      if (handlers.onEvent) handlers.onEvent(event, payload);
    }
  };

  ws.onerror = (e) => {
    if (handlers.onError) handlers.onError(e);
  };

  return {
    emit,
    close: () => ws.close(),
  };
}

export default function () {
  // A new client address per game: the server rate limits room events per IP.
  const vuIp = `10.${__VU % 256}.${Math.floor(__ITER / 256) % 256}.${__ITER % 256}`;
  const headers = {
    Origin: ORIGIN,
    'X-Forwarded-For': vuIp,
    'X-Real-IP': vuIp,
  };

  let p1Connected = false;
  let p2Connected = false;
  let started = false;
  let finished = false;
  let roomCode = null;
  let lastSolvedRound = -1;

  let p1;
  let p2;

  const timer = setTimeout(() => {
    if (!finished) {
      finished = true;
      check(false, { 'iteration completed within timeout': (v) => v });
      if (p1) p1.close();
      if (p2) p2.close();
    }
  }, ITER_TIMEOUT_MS);

  function cleanup() {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    if (p1) p1.close();
    if (p2) p2.close();
  }

  function maybeCreateRoom() {
    if (!p1Connected || !p2Connected || started) return;
    started = true;
    p1.emit(
      'room:create',
      { gameId: 'challenge24', name: 'P1', config: { rounds: ROUNDS } },
      (res) => {
        const ok = check(res, {
          'room:create ok': (r) => r && r.ok === true && typeof r.code === 'string',
        });
        if (!ok) {
          cleanup();
          return;
        }
        roomCode = res.code;
        p2.emit('room:join', { code: roomCode, name: 'P2' }, (joinRes) => {
          const joinOk = check(joinRes, {
            'room:join ok': (r) => r && r.ok === true,
          });
          if (!joinOk) {
            cleanup();
            return;
          }
          p1.emit('room:start', {}, (startRes) => {
            const startOk = check(startRes, {
              'room:start ok': (r) => r && r.ok === true,
            });
            if (!startOk) {
              cleanup();
            }
          });
        });
      },
    );
  }

  let leaving = false;
  function leaveBoth() {
    if (leaving) return; // the final view can arrive more than once
    leaving = true;
    let leftCount = 0;
    const onLeft = () => {
      leftCount++;
      if (leftCount >= 2) cleanup();
    };
    p1.emit('room:leave', {}, (res) => {
      check(res, { 'p1 room:leave ok': (r) => r && r.ok === true });
      onLeft();
    });
    p2.emit('room:leave', {}, (res) => {
      check(res, { 'p2 room:leave ok': (r) => r && r.ok === true });
      onLeft();
    });
  }

  p1 = createSocketClient(headers, {
    onConnect: () => {
      p1Connected = true;
      maybeCreateRoom();
    },
    onEvent: (event, payload) => {
      if (finished || event !== 'game:view' || !payload || !payload.view) return;
      const { version, view } = payload;
      if (view.over) {
        check(view, { 'played all rounds': (v) => v.round === ROUNDS });
        leaveBoth();
        return;
      }
      if (view.round > lastSolvedRound) {
        lastSolvedRound = view.round;
        const expr = solve24(view.hand);
        const solvable = check(expr, { 'hand solvable': (e) => typeof e === 'string' });
        if (!solvable) {
          cleanup();
          return;
        }
        p1.emit(
          'game:action',
          { expectedVersion: version, action: { type: 'answer', expression: expr } },
          (ack, elapsedMs) => {
            actionAckDuration.add(elapsedMs);
            // A rejected answer leaves the round stuck, so end the game now.
            if (!check(ack, { 'game:action ok': (r) => r && r.ok === true })) cleanup();
          },
        );
      }
    },
    onError: () => {
      check(false, { 'p1 socket no error': (v) => v });
      cleanup();
    },
  });

  p2 = createSocketClient(headers, {
    onConnect: () => {
      p2Connected = true;
      maybeCreateRoom();
    },
    onError: () => {
      check(false, { 'p2 socket no error': (v) => v });
      cleanup();
    },
  });
}
