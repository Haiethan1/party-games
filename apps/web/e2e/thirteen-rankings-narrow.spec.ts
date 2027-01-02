import { expect, test, type Page } from '@playwright/test';
import type { LobbyInfo, NextSeat } from '@party-games/platform';
import type { ThirteenView } from '@party-games/thirteen';
import type { GameViewPayload } from '../src/games/types.js';

const LONG_NAME = 'Alexandria Montgomery-Li';

const players: LobbyInfo['players'] = [
  { id: 'p1', name: LONG_NAME, connected: true, isBot: false, score: 12 },
  { id: 'p2', name: 'Bob', connected: true, isBot: true, score: 4 },
  { id: 'p3', name: 'Cara', connected: true, isBot: false, score: -1 },
  { id: 'p4', name: 'Dan', connected: true, isBot: false, score: -3 },
];

const gameOver: ThirteenView = {
  players: ['p1', 'p2', 'p3', 'p4'],
  hand: [],
  handCounts: { p1: 0, p2: 0, p3: 0, p4: 3 },
  currentTurn: null,
  trickLeader: null,
  lastPlay: { player: 'p3', cards: ['AS'], comboKind: 'single', length: 1 },
  passed: [],
  finishedOrder: ['p1', 'p2', 'p3', 'p4'],
  knockedOut: [],
  hasPlayed: { p1: true, p2: true, p3: true, p4: true },
  isFirstPlayOfGame: false,
  instantWins: {},
  rankings: ['p1', 'p2', 'p3', 'p4'],
  transfers: [],
  history: [],
  pile: [{ player: 'p3', cards: ['AS'], comboKind: 'single', length: 1 }],
  earlierPlays: [],
  pointDeltas: { p1: 3, p2: 1, p3: -1, p4: -3 },
  payments: [
    { from: 'p4', to: 'p1', amount: 3, reason: 'place' },
    { from: 'p3', to: 'p2', amount: 1, reason: 'place' },
  ],
  over: true,
};

async function prepareGameOver(page: Page): Promise<void> {
  await page.route('http://localhost:3101/**', (route) => route.abort());
  await page.route('http://127.0.0.1:3101/**', (route) => route.abort());
  await page.route('http://localhost:3191/**', (route) => route.abort());
  await page.route('http://127.0.0.1:3191/**', (route) => route.abort());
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
        gameId: 'thirteen',
        host: 'p1',
        started: true,
        version: 2,
        gameNumber: 1,
        players,
        nextSeats: players.map(({ id, name, avatar, connected, isBot }): NextSeat => ({
          id,
          name,
          ...(avatar ? { avatar } : {}),
          connected,
          isBot,
        })),
      };
      socket.send('42' + JSON.stringify(['room:state', room]));
      const payload: GameViewPayload = { version: room.version, view: gameOver };
      socket.send('42' + JSON.stringify(['game:view', payload]));
      socket.send('43' + match[1] + JSON.stringify([{ ok: true, code: 'ABCD', playerId: 'p1' }]));
    });
  });
  await page.addInitScript((name) => {
    localStorage.setItem(
      'party-games:seat',
      JSON.stringify([{ code: 'ABCD', name, seatToken: 'fixture-seat' }]),
    );
  }, LONG_NAME);
  await page.goto('/r/ABCD');
  await page.evaluate(() => document.fonts.ready);
}

test('Game 13 rankings at 320px keeps long player name readable with aligned labels and no horizontal scroll', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await prepareGameOver(page);
  await expect(page.getByTestId('thirteen-game-over')).toBeVisible();

  const scoreboard = page.getByTestId('scoreboard');
  await expect(scoreboard).toBeVisible();

  const selfRow = scoreboard.locator('ol li').first();
  const nameEl = selfRow.getByText(LONG_NAME, { exact: true });
  await expect(nameEl).toBeVisible();

  const nameBox = await nameEl.boundingBox();
  expect(nameBox).not.toBeNull();
  expect(nameBox!.width).toBeGreaterThanOrEqual(100);

  // Find visible "This hand" and "Room total" labels (per-row when stacked, else header).
  const checkAligned = async (labelText: string, valueText: string) => {
    const inRow = selfRow.locator('span:not(.sr-only)', { hasText: new RegExp(`^${labelText}$`) });
    const inBoard = scoreboard.locator('span:not(.sr-only)', {
      hasText: new RegExp(`^${labelText}$`),
    });
    const labelLocator =
      (await inRow.count()) > 0 && (await inRow.first().isVisible())
        ? inRow.first()
        : inBoard.first();
    await expect(labelLocator).toBeVisible();

    const valueLocator = selfRow
      .locator('span')
      .filter({ hasText: new RegExp(`^(${labelText}: )?${valueText.replace('+', '\\+')}$`) })
      .last();
    await expect(valueLocator).toBeVisible();

    const labelBox = await labelLocator.boundingBox();
    const valueBox = await valueLocator.boundingBox();
    expect(labelBox).not.toBeNull();
    expect(valueBox).not.toBeNull();

    // Label sits above value.
    expect(labelBox!.y + labelBox!.height).toBeLessThanOrEqual(valueBox!.y + 4);
    // Horizontal centers line up.
    const labelCenter = labelBox!.x + labelBox!.width / 2;
    const valueCenter = valueBox!.x + valueBox!.width / 2;
    expect(Math.abs(labelCenter - valueCenter)).toBeLessThanOrEqual(24);
  };

  await checkAligned('This hand', '+3');
  await checkAligned('Room total', '12');

  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth).toBeLessThanOrEqual(320);
});
