import { mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_THIRTEEN_CONFIG,
  THREE_OF_SPADES,
  classifyCombo,
  enumerateLegalPlays,
  parseCardId,
  type Card,
  type Combo,
  type ThirteenView,
} from '@party-games/thirteen';
import type { LobbyInfo } from '@party-games/platform';
import { expect, test, type Page } from '@playwright/test';
import type { GameViewPayload } from '../src/games/types.js';

const SCREENSHOT_DIR = path.resolve(import.meta.dirname, 'screenshots');
const MOBILE_VIEWPORT = { width: 390, height: 844 };

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    return document.documentElement.scrollWidth > window.innerWidth;
  });
  expect(overflow).toBe(false);
}

async function captureMobileScreenshot(page: Page, filename: string): Promise<void> {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.setViewportSize(MOBILE_VIEWPORT);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  await assertNoHorizontalOverflow(page);
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, filename),
    fullPage: true,
  });
}

async function joinThirteenRoom(page: Page, name: string, code: string): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Room code character 1').click();
  await page.getByLabel('Room code character 1').pressSequentially(code);
  await page.getByRole('button', { name: 'Join room' }).click();
  await page.waitForURL(new RegExp(`/r/${code}$`));
}

function parseComboFromIds(ids: readonly string[]): Combo | null {
  if (ids.length === 0) {
    return null;
  }
  const cards: Card[] = [];
  for (const id of ids) {
    const parsed = parseCardId(id);
    if (!parsed) {
      return null;
    }
    cards.push(parsed);
  }
  return classifyCombo(cards, DEFAULT_THIRTEEN_CONFIG.suitOrder);
}

async function readTurnSnapshot(page: Page): Promise<{
  over: boolean;
  isMyTurn: boolean;
  version: number;
  isFirstPlay: boolean;
  hasPassed: boolean;
  handIds: string[];
  lastPlayIds: string[];
}> {
  return await page.evaluate(() => {
    const overEl = document.querySelector('[data-testid="thirteen-game-over"]');
    if (overEl) {
      return {
        over: true,
        isMyTurn: false,
        version: -1,
        isFirstPlay: false,
        hasPassed: false,
        handIds: [],
        lastPlayIds: [],
      };
    }

    const screenEl = document.querySelector('[data-testid="thirteen-screen"]');
    if (!screenEl) {
      return {
        over: false,
        isMyTurn: false,
        version: -1,
        isFirstPlay: false,
        hasPassed: false,
        handIds: [],
        lastPlayIds: [],
      };
    }

    const handIds = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-testid="card-hand-track"] button[data-card-id]',
      ),
    )
      .map((el) => el.getAttribute('data-card-id'))
      .filter((id): id is string => Boolean(id));

    const lastPlayIds = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="thirteen-last-play"] [data-card-id]'),
    )
      .map((el) => el.getAttribute('data-card-id'))
      .filter((id): id is string => Boolean(id));

    return {
      over: false,
      isMyTurn: screenEl.getAttribute('data-is-my-turn') === 'true',
      version: Number(screenEl.getAttribute('data-version') ?? '-1'),
      isFirstPlay: screenEl.getAttribute('data-first-play') === 'true',
      hasPassed: screenEl.getAttribute('data-self-passed') === 'true',
      handIds,
      lastPlayIds,
    };
  });
}

async function findActivePage(pages: readonly Page[]): Promise<{
  over: boolean;
  activeIndex: number;
  snapshot: Awaited<ReturnType<typeof readTurnSnapshot>>;
}> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    for (let i = 0; i < pages.length; i++) {
      const snap = await readTurnSnapshot(pages[i]!);
      if (snap.over) {
        return { over: true, activeIndex: i, snapshot: snap };
      }
      if (snap.isMyTurn && snap.version >= 0) {
        return { over: false, activeIndex: i, snapshot: snap };
      }
    }
    await pages[0]!.waitForTimeout(25);
  }
  throw new Error('Timed out waiting for an active Thirteen turn or game-over state');
}

test('selected cards can be dragged between rows with touch at phone width', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 360, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const host = await context.newPage();
  try {
    const room: LobbyInfo = {
      code: 'ABCD',
      gameId: 'thirteen',
      host: 'p1',
      started: true,
      version: 2,
      players: ['Alice', 'Bob', 'Cara', 'Dan'].map((name, i) => ({
        id: `p${i + 1}`,
        name,
        connected: true,
        isBot: false,
      })),
    };
    const view: ThirteenView = {
      players: ['p1', 'p2', 'p3', 'p4'],
      hand: ['3S', '4C', '5D', '6H', '7S', '8C', '9D', '10H', 'JS', 'QC', 'KD', 'AH', '2S'],
      handCounts: { p1: 13, p2: 13, p3: 13, p4: 13 },
      currentTurn: 'p1',
      trickLeader: null,
      lastPlay: null,
      passed: [],
      finishedOrder: [],
      knockedOut: [],
      hasPlayed: { p1: false, p2: false, p3: false, p4: false },
      isFirstPlayOfGame: true,
      instantWins: {},
      rankings: null,
      transfers: [],
      history: [],
      pile: [],
      earlierPlays: [],
      pointDeltas: null,
      payments: [],
      over: false,
    };
    await host.routeWebSocket(/\/socket\.io\//, (socket) => {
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
        const payload: GameViewPayload = { version: room.version, view };
        socket.send('42' + JSON.stringify(['room:state', room]));
        socket.send('42' + JSON.stringify(['game:view', payload]));
        socket.send('43' + match[1] + JSON.stringify([{ ok: true, code: 'ABCD', playerId: 'p1' }]));
      });
    });
    await host.addInitScript(() => {
      localStorage.setItem(
        'party-games:seat',
        JSON.stringify([{ code: 'ABCD', name: 'Alice', seatToken: 'fixture-seat' }]),
      );
    });
    await host.goto('/r/ABCD');
    await expect(host.getByTestId('card-hand-track')).toBeVisible();
    const cards = host.locator('[data-testid="card-hand-track"] button[data-card-id]');
    await expect(cards).toHaveCount(13);
    const before = await cards.evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('data-card-id')),
    );
    await cards.nth(0).click();
    await cards.nth(1).click();
    await host.getByRole('button', { name: 'Options' }).click();
    const toggle = host.getByRole('button', { name: 'Raise cards' });
    await expect(toggle).toBeVisible();
    const positions = await host
      .getByTestId('card-hand')
      .locator('button')
      .evaluateAll((elements) =>
        elements
          .filter((element) =>
            ['Rank (13)', 'Suit', 'Raise cards', 'Move card left', 'Move card right'].includes(
              element.getAttribute('aria-label') ?? element.textContent?.trim() ?? '',
            ),
          )
          .map((element) => element.getBoundingClientRect().top),
      );
    expect(positions).toHaveLength(5);
    expect(Math.max(...positions) - Math.min(...positions)).toBeLessThan(2);
    await host.evaluate(() => {
      document.body.style.minHeight = '1800px';
    });
    await cards.nth(0).scrollIntoViewIfNeeded();
    const box = await cards.nth(0).boundingBox();
    expect(box).not.toBeNull();
    const cdp = await host.context().newCDPSession(host);
    const x = box!.x + box!.width / 2;
    const y = box!.y + box!.height / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (const delta of [15, 35, 60, 90]) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: y + delta }],
      });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect
      .poll(() =>
        cards.evaluateAll((elements) =>
          elements.map((element) => element.getAttribute('data-card-id')),
        ),
      )
      .toEqual([...before.slice(2, 8), before[0], before[1], ...before.slice(8)]);
  } finally {
    await context.close();
  }
});

test('full 4-player Thirteen flow with lobby 4-player gate, random legal play loop, and mobile screenshots', async ({
  browser,
}) => {
  const contexts = await Promise.all([
    browser.newContext({ viewport: MOBILE_VIEWPORT }),
    browser.newContext({ viewport: MOBILE_VIEWPORT }),
    browser.newContext({ viewport: MOBILE_VIEWPORT }),
    browser.newContext({ viewport: MOBILE_VIEWPORT }),
  ]);
  const pages = await Promise.all(contexts.map((ctx) => ctx.newPage()));
  const [hostPage, p2Page, p3Page, p4Page] = pages as [Page, Page, Page, Page];

  try {
    // 1. Host picks Thirteen ('13') on Hub and creates room
    await hostPage.goto('/');
    await hostPage.getByTestId('game-card-thirteen').click();
    await hostPage.getByLabel('Your name').fill('Alice');
    await hostPage.getByRole('button', { name: 'Create room' }).click();
    await hostPage.waitForURL(/\/r\/[A-Z]{4}$/);

    const code = ((await hostPage.getByTestId('lobby-room-code').textContent()) ?? '').trim();
    expect(code).toMatch(/^[A-Z]{4}$/);

    // Lobby start requires exactly 4 players
    await expect(hostPage.getByRole('button', { name: 'Start game' })).toBeDisabled();
    await expect(hostPage.getByText('Need 4 players to start a match.')).toBeVisible();

    // 2. Remaining 3 players join
    await joinThirteenRoom(p2Page, 'Bob', code);
    await expect(hostPage.getByRole('button', { name: 'Start game' })).toBeDisabled();

    await joinThirteenRoom(p3Page, 'Cara', code);
    await expect(hostPage.getByRole('button', { name: 'Start game' })).toBeDisabled();

    await joinThirteenRoom(p4Page, 'Dan', code);
    await expect(hostPage.getByTestId('lobby-players')).toContainText('Dan');
    await expect(hostPage.getByRole('button', { name: 'Start game' })).toBeEnabled();

    await captureMobileScreenshot(hostPage, 'thirteen-lobby-mobile.png');

    // 3. Start game
    await hostPage.getByRole('button', { name: 'Start game' }).click();

    await Promise.all(
      pages.map((p) =>
        expect(
          p.locator('[data-testid="thirteen-screen"], [data-testid="thirteen-game-over"]').first(),
        ).toBeVisible(),
      ),
    );

    const initialState = await findActivePage(pages);

    // Capture mid-game screenshot unless the deal was an instant win
    if (!initialState.over) {
      await hostPage.setViewportSize({ width: 1280, height: 800 });
      await expect(hostPage.getByRole('button', { name: 'Quit to lobby' })).toBeVisible();
      await expect
        .poll(() => hostPage.evaluate(() => document.documentElement.scrollHeight))
        .toBeLessThanOrEqual(800);
      await hostPage.setViewportSize({ width: 360, height: 844 });
      await assertNoHorizontalOverflow(hostPage);
      await captureMobileScreenshot(hostPage, 'thirteen-midgame-mobile.png');

      // 4. Play random legal moves via UI until terminal state
      for (let step = 0; step < 500; step++) {
        const turn = await findActivePage(pages);
        if (turn.over) {
          break;
        }

        const activePage = pages[turn.activeIndex]!;
        const { version, isFirstPlay, hasPassed, handIds, lastPlayIds } = turn.snapshot;
        const prevCombo = parseComboFromIds(lastPlayIds);
        const legalPlays = enumerateLegalPlays(handIds, prevCombo, DEFAULT_THIRTEEN_CONFIG, {
          mustIncludeCard: isFirstPlay ? THREE_OF_SPADES : undefined,
          onlyTopBreaker: hasPassed,
        });

        const canPass = lastPlayIds.length > 0;
        const choosePass = canPass && (legalPlays.length === 0 || Math.random() < 0.15);

        if (choosePass) {
          await activePage.getByRole('button', { name: 'Pass' }).click();
        } else {
          expect(legalPlays.length).toBeGreaterThan(0);
          const chosen = legalPlays[Math.floor(Math.random() * legalPlays.length)]!;
          for (const card of chosen.cards) {
            // Click left visible strip of overlapping hand cards to avoid sibling interception
            await activePage
              .locator(`[data-testid="card-hand-track"] button[data-card-id="${card.id}"]`)
              .click({ position: { x: 8, y: 24 } });
          }
          const playButton = activePage.getByRole('button', { name: /^Play/ });
          await expect(playButton).toBeEnabled();
          await playButton.click();
        }

        // Wait for server broadcast to advance version or reach game over
        await expect
          .poll(async () => {
            const next = await readTurnSnapshot(activePage);
            return next.over || next.version > version;
          })
          .toBe(true);
      }
    }

    // 5. Verify terminal Game Over screen across all 4 clients (handles both normal & instant-win)
    await Promise.all(
      pages.map(async (p) => {
        await expect(p.getByTestId('thirteen-game-over')).toBeVisible();
        await expect(p.getByTestId('scoreboard')).toBeVisible();
        await expect(
          p.getByRole('button', { name: /^(Quit to lobby|Skip the wait)$/ }),
        ).toHaveCount(0);
        const text = (await p.getByTestId('thirteen-game-over').textContent()) ?? '';
        expect(text).not.toMatch(/[$€£¥]/);
      }),
    );

    if (!initialState.over) {
      const historyPanel = hostPage.getByTestId('thirteen-round-history');
      await expect(historyPanel).toBeVisible();
      await historyPanel.locator('summary').click();
      const rowCount = await historyPanel.locator('ol > li').count();
      expect(rowCount).toBeGreaterThan(0);

      await hostPage.setViewportSize({ width: 360, height: 844 });
      await assertNoHorizontalOverflow(hostPage);

      await p2Page.reload();
      await expect(p2Page.getByTestId('thirteen-game-over')).toBeVisible();
      const p2History = p2Page.getByTestId('thirteen-round-history');
      await expect(p2History).toBeVisible();
      await p2History.locator('summary').click();
      await expect(p2History.locator('ol > li')).toHaveCount(rowCount);
    } else {
      await expect(hostPage.getByTestId('thirteen-round-history')).toHaveCount(0);
    }

    await captureMobileScreenshot(hostPage, 'thirteen-game-over-mobile.png');
  } finally {
    await Promise.all(contexts.map((ctx) => ctx.close()));
  }
});

test('queues and removes successive stages on a mobile table', async ({ browser }) => {
  const contexts = await Promise.all(
    Array.from({ length: 4 }, () => browser.newContext({ viewport: MOBILE_VIEWPORT })),
  );
  const pages = await Promise.all(contexts.map((context) => context.newPage()));
  const [host, ...guests] = pages as [Page, Page, Page, Page];
  try {
    await host.goto('/');
    await host.getByTestId('game-card-thirteen').click();
    await host.getByLabel('Your name').fill('Alice');
    await host.getByRole('button', { name: 'Create room' }).click();
    const code = ((await host.getByTestId('lobby-room-code').textContent()) ?? '').trim();
    for (let i = 0; i < guests.length; i++) {
      await joinThirteenRoom(guests[i]!, `Player ${i + 2}`, code);
    }
    await host.getByRole('button', { name: 'Start game' }).click();
    const table = host.getByTestId('thirteen-screen');
    const over = host.getByTestId('thirteen-game-over');
    await expect(table.or(over)).toBeVisible();
    while (await over.isVisible()) {
      await host.getByRole('button', { name: 'Play again' }).click();
      await expect(host.getByTestId('lobby-room-code')).toBeVisible();
      await host.getByRole('button', { name: 'Start game' }).click();
      await expect(table.or(over)).toBeVisible();
    }
    await Promise.all(
      pages.map((page) => expect(page.getByTestId('thirteen-screen')).toBeVisible()),
    );
    let offTurn: Page | undefined;
    for (const page of pages) {
      if ((await page.getByTestId('thirteen-screen').getAttribute('data-is-my-turn')) === 'false') {
        offTurn = page;
        break;
      }
    }
    expect(offTurn).toBeDefined();
    const page = offTurn!;
    const cards = page.locator('[data-testid="card-hand-track"] button[data-card-id]');
    await cards.nth(0).click({ position: { x: 8, y: 24 } });
    await page.getByRole('button', { name: 'Stage pre-move', exact: true }).click();
    await cards.nth(1).click({ position: { x: 8, y: 24 } });
    await page.getByRole('button', { name: 'Stage lead', exact: true }).click();
    const tray = page.getByTestId('staging-tray');
    await expect(tray).toContainText('1. follow');
    await expect(tray).toContainText('2. lead');
    await assertNoHorizontalOverflow(page);
    await expect
      .poll(() =>
        page
          .locator('.pg-effects-overlay .pg-effect')
          .evaluateAll((effects) =>
            effects.every(
              (effect) =>
                getComputedStyle(effect).opacity === '0' &&
                effect.getAnimations().every((animation) => animation.playState === 'finished'),
            ),
          ),
      )
      .toBe(true);
    mkdirSync('test-results', { recursive: true });
    await page.screenshot({ path: 'test-results/thirteen-queued-mobile.png', fullPage: true });
    await page.getByRole('button', { name: 'Remove stage 1' }).click();
    await expect(tray).toContainText('1. lead');
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(tray).toContainText('Empty');
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
