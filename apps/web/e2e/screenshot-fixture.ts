import type { Page } from '@playwright/test';
import type { Challenge24View } from '@party-games/challenge24';
import type { LobbyInfo } from '@party-games/platform';
import type { ThirteenView } from '@party-games/thirteen';
import type { GameViewPayload } from '../src/games/types.js';

const players: LobbyInfo['players'] = [
  { id: 'p1', name: 'Alice', connected: true, isBot: false },
  { id: 'p2', name: 'Bob', connected: true, isBot: true },
  { id: 'p3', name: 'Cara', connected: true, isBot: false },
  { id: 'p4', name: 'Dan', connected: true, isBot: false },
];

const thirteen: ThirteenView = {
  players: ['p1', 'p2', 'p3', 'p4'],
  hand: ['3C', '5D', '6D', '7D', '8S', '2H'],
  handCounts: { p1: 6, p2: 8, p3: 9, p4: 7 },
  currentTurn: 'p1',
  trickLeader: 'p3',
  lastPlay: { player: 'p3', cards: ['4S'], comboKind: 'single', length: 1 },
  passed: ['p4'],
  finishedOrder: [],
  knockedOut: [],
  hasPlayed: { p1: true, p2: true, p3: true, p4: true },
  isFirstPlayOfGame: false,
  instantWins: {},
  rankings: null,
  transfers: [],
  history: [],
  pile: [{ player: 'p3', cards: ['4S'], comboKind: 'single', length: 1 }],
  earlierPlays: [],
  pointDeltas: null,
  payments: [],
  over: false,
};

const challenge24: Challenge24View = {
  players: ['p1', 'p2', 'p3', 'p4'],
  round: 2,
  rounds: 10,
  hand: [6, 4, 1, 1],
  wins: { p1: 1, p2: 1, p3: 0, p4: 0 },
  pool: 4,
  over: false,
};

const gameOver: ThirteenView = {
  ...thirteen,
  hand: [],
  handCounts: { p1: 0, p2: 0, p3: 0, p4: 3 },
  currentTurn: null,
  trickLeader: null,
  lastPlay: { player: 'p3', cards: ['AS'], comboKind: 'single', length: 1 },
  pile: [{ player: 'p3', cards: ['AS'], comboKind: 'single', length: 1 }],
  passed: [],
  finishedOrder: ['p1', 'p2', 'p3', 'p4'],
  rankings: ['p1', 'p2', 'p3', 'p4'],
  pointDeltas: { p1: 3, p2: 1, p3: -1, p4: -3 },
  over: true,
};

export type Screen = 'hub' | 'lobby' | 'challenge24' | 'thirteen' | 'thirteen-game-over';

export async function prepare(page: Page, screen: Screen, currentTurn = 'p1'): Promise<void> {
  await page.clock.setFixedTime(new Date('2025-01-01T12:00:00Z'));
  await page.route('http://localhost:3101/**', (route) => route.abort());
  await page.route('http://127.0.0.1:3101/**', (route) => route.abort());
  await page.routeWebSocket(/\/socket\.io\//, (socket) => {
    socket.send(
      '0' +
        JSON.stringify({
          sid: 'engine-id',
          upgrades: [],
          pingInterval: 25000,
          pingTimeout: 20000,
          maxPayload: 1000000,
        }),
    );
    socket.onMessage((message) => {
      if (typeof message !== 'string') return;
      if (message === '40') {
        socket.send('40' + JSON.stringify({ sid: 'socket-id' }));
        return;
      }
      if (message === '2') {
        socket.send('3');
        return;
      }
      const match = /^42(\d+)(\[.*\])$/.exec(message);
      if (!match) return;
      const event: unknown = JSON.parse(match[2]!);
      if (!Array.isArray(event) || event[0] !== 'room:reconnect') return;
      const room: LobbyInfo = {
        code: 'ABCD',
        gameId: screen === 'challenge24' ? 'challenge24' : 'thirteen',
        host: 'p1',
        started: screen !== 'lobby',
        version: 2,
        gameNumber: 1,
        players:
          screen === 'challenge24'
            ? players.map((player) => ({ ...player, isBot: false }))
            : players,
      };
      socket.send('42' + JSON.stringify(['room:state', room]));
      if (room.started) {
        const payload: GameViewPayload = {
          version: room.version,
          view:
            screen === 'challenge24'
              ? challenge24
              : screen === 'thirteen-game-over'
                ? gameOver
                : { ...thirteen, currentTurn },
        };
        socket.send('42' + JSON.stringify(['game:view', payload]));
      }
      socket.send('43' + match[1] + JSON.stringify([{ ok: true, code: 'ABCD', playerId: 'p1' }]));
    });
  });
  if (screen !== 'hub') {
    await page.addInitScript(() => {
      localStorage.setItem(
        'party-games:seat',
        JSON.stringify([{ code: 'ABCD', name: 'Alice', seatToken: 'fixture-seat' }]),
      );
    });
  }
  await page.goto(screen === 'hub' ? '/' : '/r/ABCD');
  await page.evaluate(() => document.fonts.ready);
  await page.addStyleTag({
    content: '[aria-live="polite"].fixed { visibility: hidden !important; }',
  });
}
