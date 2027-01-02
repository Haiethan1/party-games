import type { Challenge24View } from '@party-games/challenge24';
import type { LobbyInfo } from '@party-games/platform';
import type { ThirteenView } from '@party-games/thirteen';
import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';
import type { GameView, GameViewPayload } from '../src/games/types.js';

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
] as const;

const C24_PLAYERS: LobbyInfo['players'] = [
  { id: 'p1', name: 'Alice', connected: true, isBot: false },
  { id: 'p2', name: 'Bob', connected: true, isBot: false },
];

const THIRTEEN_PLAYERS: LobbyInfo['players'] = [
  { id: 'p1', name: 'Alice', connected: true, isBot: false },
  { id: 'p2', name: 'Bob', connected: true, isBot: true },
  { id: 'p3', name: 'Cara', connected: true, isBot: false },
  { id: 'p4', name: 'Dan', connected: true, isBot: false },
];

function makeC24View(overrides: Partial<Challenge24View> = {}): Challenge24View {
  return {
    players: ['p1', 'p2'],
    round: 0,
    rounds: 10,
    hand: [1, 2, 3, 4],
    wins: { p1: 0, p2: 0 },
    pool: 2,
    over: false,
    ...overrides,
  };
}

function makeThirteenView(overrides: Partial<ThirteenView> = {}): ThirteenView {
  return {
    players: ['p1', 'p2', 'p3', 'p4'],
    hand: ['3S', '4S', '5D'],
    handCounts: { p1: 3, p2: 3, p3: 3, p4: 3 },
    currentTurn: 'p1',
    trickLeader: 'p1',
    lastPlay: null,
    passed: [],
    finishedOrder: [],
    knockedOut: [],
    hasPlayed: { p1: true, p2: true, p3: true, p4: true },
    isFirstPlayOfGame: false,
    instantWins: {},
    rankings: null,
    transfers: [],
    history: [],
    pile: [],
    earlierPlays: [],
    pointDeltas: null,
    payments: [],
    over: false,
    ...overrides,
  };
}

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const width = page.viewportSize()?.width ?? 1280;
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth).toBeLessThanOrEqual(width);
}

interface MockController {
  reconnectCount: number;
  actionCount: number;
  holdNextReconnectAck: boolean;
  holdActionAck: boolean;
  currentRoom: LobbyInfo;
  currentPayload: GameViewPayload;
  closeActive: () => Promise<void>;
  releaseHeldReconnectAck: () => void;
  setState: (room: LobbyInfo, view: GameView, version: number) => void;
}

async function mountMockedRoom(
  page: Page,
  initialRoom: LobbyInfo,
  initialView: GameView,
): Promise<MockController> {
  let activeSocket: WebSocketRoute | null = null;
  let heldReconnect: (() => void) | null = null;

  const ctrl: MockController = {
    reconnectCount: 0,
    actionCount: 0,
    holdNextReconnectAck: false,
    holdActionAck: false,
    currentRoom: initialRoom,
    currentPayload: { version: initialRoom.version, view: initialView },
    closeActive: async () => {
      if (activeSocket) {
        const ws = activeSocket;
        activeSocket = null;
        await ws.close();
      }
    },
    releaseHeldReconnectAck: () => {
      const fn = heldReconnect;
      heldReconnect = null;
      fn?.();
    },
    setState: (room, view, version) => {
      ctrl.currentRoom = { ...room, version };
      ctrl.currentPayload = { version, view };
    },
  };

  await page.route('http://localhost:3101/**', (route) => route.abort());
  await page.route('http://127.0.0.1:3101/**', (route) => route.abort());
  await page.routeWebSocket(/\/socket\.io\//, (socket) => {
    activeSocket = socket;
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
      const ackId = match[1]!;
      const event: unknown = JSON.parse(match[2]!);
      if (!Array.isArray(event)) return;

      if (event[0] === 'room:reconnect') {
        ctrl.reconnectCount += 1;
        socket.send('42' + JSON.stringify(['room:state', ctrl.currentRoom]));
        if (ctrl.currentRoom.started) {
          socket.send('42' + JSON.stringify(['game:view', ctrl.currentPayload]));
        }
        const sendAck = () => {
          socket.send('43' + ackId + JSON.stringify([{ ok: true, code: 'ABCD', playerId: 'p1' }]));
        };
        if (ctrl.holdNextReconnectAck) {
          ctrl.holdNextReconnectAck = false;
          heldReconnect = sendAck;
        } else {
          sendAck();
        }
      } else if (event[0] === 'game:action') {
        ctrl.actionCount += 1;
        if (!ctrl.holdActionAck) {
          socket.send(
            '43' + ackId + JSON.stringify([{ ok: true, version: ctrl.currentPayload.version + 1 }]),
          );
        }
      }
    });
  });

  await page.addInitScript(() => {
    localStorage.setItem(
      'party-games:seat',
      JSON.stringify([{ code: 'ABCD', name: 'Alice', seatToken: 'fixture-seat' }]),
    );
  });

  await page.goto('/r/ABCD');
  return ctrl;
}

async function buildC24Expression(page: Page): Promise<void> {
  await page.getByTestId('number-tile-0').click();
  await page.getByRole('button', { name: 'Multiply' }).click();
  await page.getByTestId('number-tile-1').click();
  await page.getByRole('button', { name: 'Multiply' }).click();
  await page.getByTestId('number-tile-2').click();
  await page.getByRole('button', { name: 'Multiply' }).click();
  await page.getByTestId('number-tile-3').click();
}

for (const vp of VIEWPORTS) {
  test.describe(`reconnect flows (${vp.name})`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test('Challenge 24: slow ack reconciles accepted outcome, prevents duplicates, and fits viewport', async ({
      page,
    }) => {
      const ctrl = await mountMockedRoom(
        page,
        {
          code: 'ABCD',
          gameId: 'challenge24',
          host: 'p1',
          started: true,
          version: 1,
          players: C24_PLAYERS,
        },
        makeC24View(),
      );
      await expect(page.getByTestId('round-indicator')).toHaveText('Round 1 / 10');

      ctrl.holdActionAck = true;
      ctrl.holdNextReconnectAck = true;
      ctrl.setState(
        {
          code: 'ABCD',
          gameId: 'challenge24',
          host: 'p1',
          started: true,
          version: 2,
          players: C24_PLAYERS,
        },
        makeC24View({ round: 1, hand: [2, 3, 4, 6], wins: { p1: 1, p2: 0 } }),
        2,
      );

      await buildC24Expression(page);
      const submitBtn = page.getByRole('button', { name: 'Submit' });
      await submitBtn.click();
      await expect(submitBtn).toBeDisabled();
      await page.keyboard.press('Enter');
      expect(ctrl.actionCount).toBe(1);

      // After the 8s emitAck timeout, the client checks the move via room:reconnect.
      await expect(page.getByText('Checking your move...')).toBeVisible({ timeout: 12_000 });
      await assertNoHorizontalOverflow(page);
      expect(ctrl.reconnectCount).toBe(2);

      ctrl.releaseHeldReconnectAck();
      await expect(page.getByText('Your move went through.')).toBeVisible();
      await expect(page.getByTestId('round-indicator')).toHaveText('Round 2 / 10');
      await assertNoHorizontalOverflow(page);
    });

    test('Challenge 24: disconnect mid-action holds banner until seat ack and allows retry on same version', async ({
      page,
    }) => {
      const ctrl = await mountMockedRoom(
        page,
        {
          code: 'ABCD',
          gameId: 'challenge24',
          host: 'p1',
          started: true,
          version: 1,
          players: C24_PLAYERS,
        },
        makeC24View(),
      );
      await expect(page.getByTestId('round-indicator')).toHaveText('Round 1 / 10');

      ctrl.holdActionAck = true;
      ctrl.holdNextReconnectAck = true;
      await buildC24Expression(page);
      const submitBtn = page.getByRole('button', { name: 'Submit' });
      await submitBtn.click();
      await expect(submitBtn).toBeDisabled();

      await ctrl.closeActive();
      await expect(page.getByText('Reconnecting...')).toBeVisible();
      await expect(page.getByText(/last confirmed table/i)).toBeVisible();
      await expect(page.getByText(/held|reserved/i)).toHaveCount(0);
      await assertNoHorizontalOverflow(page);

      // Even after socket reconnects, seat ack is still held so Submit stays disabled.
      await expect.poll(() => ctrl.reconnectCount).toBe(2);
      await expect(page.getByText('Reconnecting...')).toBeVisible();
      await expect(submitBtn).toBeDisabled();
      await page.keyboard.press('Enter');
      expect(ctrl.actionCount).toBe(1);

      ctrl.releaseHeldReconnectAck();
      await expect(page.getByText('Back in your seat')).toBeVisible();
      await expect(
        page.getByText('Your move did not go through. You can try again.').first(),
      ).toBeVisible();
      await expect(submitBtn).toBeEnabled();
      expect(ctrl.actionCount).toBe(1);
    });

    test('Challenge 24: reload mid-action restores authoritative state cleanly', async ({
      page,
    }) => {
      const ctrl = await mountMockedRoom(
        page,
        {
          code: 'ABCD',
          gameId: 'challenge24',
          host: 'p1',
          started: true,
          version: 1,
          players: C24_PLAYERS,
        },
        makeC24View(),
      );
      await expect(page.getByTestId('round-indicator')).toHaveText('Round 1 / 10');

      ctrl.holdActionAck = true;
      await buildC24Expression(page);
      await page.getByRole('button', { name: 'Submit' }).click();
      await expect(page.getByRole('button', { name: 'Submit' })).toBeDisabled();

      ctrl.setState(
        {
          code: 'ABCD',
          gameId: 'challenge24',
          host: 'p1',
          started: true,
          version: 2,
          players: C24_PLAYERS,
        },
        makeC24View({ round: 1, hand: [2, 3, 4, 6], wins: { p1: 1, p2: 0 } }),
        2,
      );
      await page.reload();
      await expect(page.getByTestId('round-indicator')).toHaveText('Round 2 / 10');
      await expect(page.getByRole('button', { name: 'Submit' })).toBeDisabled();
      await page.getByTestId('number-tile-0').click();
      await expect(page.getByRole('button', { name: 'Submit' })).toBeEnabled();
      await assertNoHorizontalOverflow(page);
    });

    test('Thirteen: slow ack reconciles accepted play and disconnect/reconnect allows retry', async ({
      page,
    }) => {
      const ctrl = await mountMockedRoom(
        page,
        {
          code: 'ABCD',
          gameId: 'thirteen',
          host: 'p1',
          started: true,
          version: 1,
          players: THIRTEEN_PLAYERS,
        },
        makeThirteenView(),
      );
      await expect(page.getByTestId('thirteen-screen')).toBeVisible();

      // Part 1: Slow ack -> proved accepted when 3S is gone from hand
      ctrl.holdActionAck = true;
      ctrl.holdNextReconnectAck = true;
      ctrl.setState(
        {
          code: 'ABCD',
          gameId: 'thirteen',
          host: 'p1',
          started: true,
          version: 2,
          players: THIRTEEN_PLAYERS,
        },
        makeThirteenView({
          hand: ['4S', '5D'],
          handCounts: { p1: 2, p2: 3, p3: 3, p4: 3 },
          currentTurn: 'p2',
          lastPlay: { player: 'p1', cards: ['3S'], comboKind: 'single', length: 1 },
        }),
        2,
      );
      await page.locator('[data-testid="card-hand-track"] button[data-card-id="3S"]').click();
      const playSingleBtn = page.getByRole('button', { name: 'Play Single', exact: true });
      await playSingleBtn.click();
      await expect(playSingleBtn).toBeDisabled();
      expect(ctrl.actionCount).toBe(1);

      await expect(page.getByText('Checking your move...')).toBeVisible({ timeout: 12_000 });
      await assertNoHorizontalOverflow(page);
      ctrl.releaseHeldReconnectAck();
      await expect(page.getByText('Your move went through.')).toBeVisible();

      // Part 2: Disconnect mid-action -> same version -> retry allowed
      ctrl.setState(
        {
          code: 'ABCD',
          gameId: 'thirteen',
          host: 'p1',
          started: true,
          version: 2,
          players: THIRTEEN_PLAYERS,
        },
        makeThirteenView({
          hand: ['4S', '5D'],
          handCounts: { p1: 2, p2: 3, p3: 3, p4: 3 },
          currentTurn: 'p1',
          lastPlay: null,
        }),
        2,
      );
      await page.reload();
      await expect(
        page.locator('[data-testid="card-hand-track"] button[data-card-id="4S"]'),
      ).toBeVisible();

      ctrl.holdActionAck = true;
      ctrl.holdNextReconnectAck = true;
      await page.locator('[data-testid="card-hand-track"] button[data-card-id="4S"]').click();
      await page.getByRole('button', { name: 'Play Single', exact: true }).click();
      await ctrl.closeActive();

      await expect(page.getByText('Reconnecting...')).toBeVisible();
      await expect(page.getByText(/last confirmed table/i)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Play Single', exact: true })).toBeDisabled();
      await expect.poll(() => ctrl.reconnectCount).toBe(4);
      ctrl.releaseHeldReconnectAck();
      await expect(page.getByText('Back in your seat')).toBeVisible();
      await expect(
        page.getByText('Your move did not go through. You can try again.').first(),
      ).toBeVisible();
      await expect(page.getByRole('button', { name: 'Play Single', exact: true })).toBeEnabled();
      await assertNoHorizontalOverflow(page);
    });

    test('Thirteen: reload mid-action restores authoritative state cleanly', async ({ page }) => {
      const ctrl = await mountMockedRoom(
        page,
        {
          code: 'ABCD',
          gameId: 'thirteen',
          host: 'p1',
          started: true,
          version: 1,
          players: THIRTEEN_PLAYERS,
        },
        makeThirteenView(),
      );
      await expect(page.getByTestId('thirteen-screen')).toBeVisible();

      ctrl.holdActionAck = true;
      await page.locator('[data-testid="card-hand-track"] button[data-card-id="3S"]').click();
      await page.getByRole('button', { name: 'Play Single', exact: true }).click();

      ctrl.setState(
        {
          code: 'ABCD',
          gameId: 'thirteen',
          host: 'p1',
          started: true,
          version: 2,
          players: THIRTEEN_PLAYERS,
        },
        makeThirteenView({
          hand: ['4S', '5D'],
          handCounts: { p1: 2, p2: 3, p3: 3, p4: 3 },
          currentTurn: 'p1',
        }),
        2,
      );
      await page.reload();
      await expect(
        page.locator('[data-testid="card-hand-track"] button[data-card-id="4S"]'),
      ).toBeVisible();
      await page.locator('[data-testid="card-hand-track"] button[data-card-id="4S"]').click();
      await expect(page.getByRole('button', { name: 'Play Single', exact: true })).toBeEnabled();
      await assertNoHorizontalOverflow(page);
    });

    test('Challenge 24 timed grace expiry: disconnected player lands in lobby with seat kept', async ({
      browser,
    }) => {
      const hostCtx = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
      });
      const guestCtx = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
      });
      const hostPage = await hostCtx.newPage();
      const guestPage = await guestCtx.newPage();

      let blockGuest = false;
      const blockedWs: WebSocketRoute[] = [];
      const guest: {
        ws: WebSocketRoute | null;
        server: ReturnType<WebSocketRoute['connectToServer']> | null;
      } = { ws: null, server: null };
      await guestPage.routeWebSocket(/\/socket\.io\//, (ws) => {
        if (blockGuest) {
          blockedWs.push(ws);
          return;
        }
        const server = ws.connectToServer();
        guest.ws = ws;
        guest.server = server;
        ws.onMessage((msg) => server.send(msg));
        server.onMessage((msg) => ws.send(msg));
      });

      try {
        await hostPage.goto('/');
        await hostPage.getByLabel('Your name').fill('Alice');
        await hostPage.getByRole('button', { name: 'Create room' }).click();
        await hostPage.waitForURL(/\/r\/[A-Z]{4}$/);
        const code = ((await hostPage.getByTestId('lobby-room-code').textContent()) ?? '').trim();

        await guestPage.goto(`/r/${code}`);
        await guestPage.getByLabel('Your name').fill('Bob');
        await guestPage.getByRole('button', { name: 'Join room' }).click();
        await expect(hostPage.getByTestId('lobby-players')).toContainText('Bob');

        await hostPage.getByRole('button', { name: 'Start game' }).click();
        await expect(hostPage.getByTestId('round-indicator')).toHaveText('Round 1 / 10');
        await expect(guestPage.getByTestId('round-indicator')).toHaveText('Round 1 / 10');

        // Drop Bob's socket deterministically and block immediate reconnect until grace expires.
        blockGuest = true;
        await guest.server?.close();
        await guest.ws?.close();
        await expect(guestPage.getByText('Reconnecting...')).toBeVisible();
        await expect(hostPage.getByText(/Bob disconnected/)).toBeVisible();

        await expect(hostPage.getByTestId('lobby-room-code')).toHaveText(code, {
          timeout: 20_000,
        });

        // Allow Bob to reconnect -> lands in lobby knowing the game ended and seat is kept.
        blockGuest = false;
        for (const ws of blockedWs.splice(0)) {
          await ws.close();
        }
        await expect(guestPage.getByTestId('lobby-room-code')).toHaveText(code, {
          timeout: 25_000,
        });
        await expect(
          guestPage.getByText('The game ended while you were away. You still have your seat.'),
        ).toBeVisible();
        await assertNoHorizontalOverflow(guestPage);
      } finally {
        await hostCtx.close();
        await guestCtx.close();
      }
    });

    test('Thirteen timed grace expiry: disconnected player lands in lobby with seat kept', async ({
      browser,
    }) => {
      const hostCtx = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
      });
      const guestCtx = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
      });
      const hostPage = await hostCtx.newPage();
      const guestPage = await guestCtx.newPage();

      let blockGuest = false;
      const blockedWs: WebSocketRoute[] = [];
      const guest: {
        ws: WebSocketRoute | null;
        server: ReturnType<WebSocketRoute['connectToServer']> | null;
      } = { ws: null, server: null };
      await guestPage.routeWebSocket(/\/socket\.io\//, (ws) => {
        if (blockGuest) {
          blockedWs.push(ws);
          return;
        }
        const server = ws.connectToServer();
        guest.ws = ws;
        guest.server = server;
        ws.onMessage((msg) => server.send(msg));
        server.onMessage((msg) => ws.send(msg));
      });

      try {
        await hostPage.goto('/');
        await hostPage.getByTestId('game-card-thirteen').click();
        await hostPage.getByLabel('Your name').fill('Alice');
        await hostPage.getByRole('button', { name: 'Create room' }).click();
        await hostPage.waitForURL(/\/r\/[A-Z]{4}$/);
        const code = ((await hostPage.getByTestId('lobby-room-code').textContent()) ?? '').trim();

        await guestPage.goto(`/r/${code}`);
        await guestPage.getByLabel('Your name').fill('Bob');
        await guestPage.getByRole('button', { name: 'Join room' }).click();
        await expect(hostPage.getByTestId('lobby-players')).toContainText('Bob');

        await hostPage.getByRole('button', { name: 'Add bot' }).click();
        await expect(hostPage.getByTestId('lobby-players')).toContainText('Bot 1');
        await hostPage.getByRole('button', { name: 'Add bot' }).click();
        await expect(hostPage.getByTestId('lobby-players')).toContainText('Bot 2');

        await hostPage.getByRole('button', { name: 'Start game' }).click();
        await expect(hostPage.getByTestId('thirteen-screen')).toBeVisible();
        await expect(guestPage.getByTestId('thirteen-screen')).toBeVisible();

        blockGuest = true;
        await guest.server?.close();
        await guest.ws?.close();
        await expect(guestPage.getByText('Reconnecting...')).toBeVisible();
        await expect(hostPage.getByText(/Bob disconnected/)).toBeVisible();

        await expect(hostPage.getByTestId('lobby-room-code')).toHaveText(code, {
          timeout: 20_000,
        });

        blockGuest = false;
        for (const ws of blockedWs.splice(0)) {
          await ws.close();
        }
        await expect(guestPage.getByTestId('lobby-room-code')).toHaveText(code, {
          timeout: 25_000,
        });
        await expect(
          guestPage.getByText('The game ended while you were away. You still have your seat.'),
        ).toBeVisible();
        await assertNoHorizontalOverflow(guestPage);
      } finally {
        await hostCtx.close();
        await guestCtx.close();
      }
    });
  });
}
