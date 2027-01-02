import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { solve } from '@party-games/challenge24';
import {
  DEFAULT_THIRTEEN_CONFIG,
  THREE_OF_SPADES,
  classifyCombo,
  enumerateLegalPlays,
  parseCardId,
  rankIndex,
  type Card,
  type Combo,
} from '@party-games/thirteen';
import { expect, test, type Locator, type Page, type WebSocketRoute } from '@playwright/test';

const SHOT_DIR = process.env['PLAYTEST_SHOTS']?.trim() ?? '';
const DESKTOP_VIEWPORT = { width: 1280, height: 800 };
const MOBILE_VIEWPORT = { width: 375, height: 667 };
const MOBILE_CONTEXT_OPTIONS = {
  viewport: MOBILE_VIEWPORT,
  hasTouch: true,
  isMobile: true,
} as const;

const OP_LABEL: Record<string, string> = {
  '+': 'Plus',
  '-': 'Minus',
  '*': 'Multiply',
  '/': 'Divide',
  '(': 'Open parenthesis',
  ')': 'Close parenthesis',
};

test.setTimeout(120_000);

function createShotRecorder(game: string, who: string) {
  let seq = 0;
  return async (page: Page, step: string): Promise<void> => {
    if (!SHOT_DIR) {
      return;
    }
    seq += 1;
    mkdirSync(SHOT_DIR, { recursive: true });
    const num = String(seq).padStart(2, '0');
    await page.screenshot({
      path: path.join(SHOT_DIR, `${game}-${who}-${num}-${step}.png`),
      fullPage: false,
    });
  };
}

interface WsControl {
  connectCount: () => number;
  actionCount: () => number;
  lastActionSentAt: () => number;
  heldCount: () => number;
  holdServerFrames: (hold: boolean) => void;
  holdNextConnection: (hold: boolean) => void;
  dropActive: () => Promise<void>;
  dispose: () => void;
}

async function attachWsControl(page: Page): Promise<WsControl> {
  interface Pair {
    client: WebSocketRoute;
    server: WebSocketRoute;
    closed: boolean;
    heldFrames: Array<string | Buffer>;
  }

  const pairs = new Set<Pair>();
  let connects = 0;
  let actions = 0;
  let lastActionAt = 0;
  let holdFrames = false;
  let holdNextConnect = false;
  let heldConnectQueue: Array<{ pair: Pair; frames: Array<string | Buffer> }> = [];
  let disposed = false;

  const isGameActionFrame = (message: string | Buffer): boolean => {
    const text = typeof message === 'string' ? message : message.toString('utf8');
    return /^42\d*\["game:action",/.test(text);
  };

  const isSocketIoPacket = (message: string | Buffer): boolean => {
    const text = typeof message === 'string' ? message : message.toString('utf8');
    return text.startsWith('42') || text.startsWith('43');
  };

  const flushPair = (pair: Pair): void => {
    if (pair.closed) {
      pair.heldFrames = [];
      return;
    }
    const frames = pair.heldFrames;
    pair.heldFrames = [];
    for (const frame of frames) {
      try {
        pair.client.send(frame);
      } catch {
        break;
      }
    }
  };

  await page.routeWebSocket(/\/socket\.io\//, (ws) => {
    const server = ws.connectToServer();
    connects += 1;
    const holdThisConnect = holdNextConnect;
    if (holdNextConnect) {
      holdNextConnect = false;
    }

    const pair: Pair = {
      client: ws,
      server,
      closed: false,
      heldFrames: [],
    };
    const connectBuffer: Array<string | Buffer> = [];
    const heldEntry = holdThisConnect ? { pair, frames: connectBuffer } : null;
    if (heldEntry) {
      heldConnectQueue.push(heldEntry);
    }
    pairs.add(pair);

    const markClosed = (): void => {
      if (pair.closed) {
        return;
      }
      pair.closed = true;
      pairs.delete(pair);
    };

    ws.onClose(() => {
      markClosed();
      try {
        void server.close();
      } catch {
        // Ignore close errors after peer disconnect.
      }
    });

    server.onClose(() => {
      markClosed();
      try {
        void ws.close();
      } catch {
        // Ignore close errors after peer disconnect.
      }
    });

    ws.onMessage((message) => {
      if (isGameActionFrame(message)) {
        actions += 1;
        lastActionAt = Date.now();
      }
      if (!pair.closed) {
        try {
          server.send(message);
        } catch {
          // Ignore send errors on closing socket.
        }
      }
    });

    server.onMessage((message) => {
      if (pair.closed) {
        return;
      }
      if (heldEntry && heldConnectQueue.includes(heldEntry)) {
        heldEntry.frames.push(message);
        return;
      }
      if (holdFrames && isSocketIoPacket(message)) {
        pair.heldFrames.push(message);
        return;
      }
      try {
        ws.send(message);
      } catch {
        // Ignore send errors on closing socket.
      }
    });
  });

  return {
    connectCount: () => connects,
    actionCount: () => actions,
    lastActionSentAt: () => lastActionAt,
    heldCount: () => {
      let total = 0;
      for (const pair of pairs) {
        total += pair.heldFrames.length;
      }
      return total;
    },
    holdServerFrames: (hold: boolean) => {
      holdFrames = hold;
      if (!hold) {
        for (const pair of pairs) {
          flushPair(pair);
        }
      }
    },
    holdNextConnection: (hold: boolean) => {
      holdNextConnect = hold;
      if (!hold) {
        const pending = heldConnectQueue;
        heldConnectQueue = [];
        for (const entry of pending) {
          if (entry.pair.closed) {
            continue;
          }
          for (const frame of entry.frames) {
            try {
              entry.pair.client.send(frame);
            } catch {
              break;
            }
          }
        }
      }
    },
    dropActive: async () => {
      const current = [...pairs];
      for (const pair of current) {
        pair.closed = true;
        pairs.delete(pair);
        await pair.client.close({ code: 4000, reason: 'simulated drop' }).catch(() => {});
        await pair.server.close({ code: 4000, reason: 'simulated drop' }).catch(() => {});
      }
    },
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      holdFrames = false;
      holdNextConnect = false;
      const pending = heldConnectQueue;
      heldConnectQueue = [];
      for (const entry of pending) {
        entry.frames.length = 0;
      }
      for (const pair of pairs) {
        flushPair(pair);
      }
    },
  };
}

function tokenizeSolution(expr: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i]!;
    if (ch === ' ') {
      i += 1;
      continue;
    }
    if (ch >= '0' && ch <= '9') {
      let j = i + 1;
      while (j < expr.length && expr[j]! >= '0' && expr[j]! <= '9') {
        j += 1;
      }
      tokens.push(expr.slice(i, j));
      i = j;
      continue;
    }
    tokens.push(ch);
    i += 1;
  }
  return tokens;
}

async function readChallenge24Hand(page: Page): Promise<number[]> {
  const hand: number[] = [];
  for (let i = 0; i < 4; i++) {
    const tile = page.getByTestId(`number-tile-${i}`);
    await expect(tile).toBeVisible();
    const raw = (await tile.textContent()) ?? '';
    hand.push(Number(raw.trim()));
  }
  return hand;
}

async function buildChallenge24Solution(
  page: Page,
  mode: 'click' | 'tap',
  submit = true,
): Promise<void> {
  const hand = await readChallenge24Hand(page);
  const expr = solve(hand);
  expect(expr).not.toBeNull();
  const tokens = tokenizeSolution(expr!);
  const usedIndices = new Set<number>();

  const act = async (locator: Locator) => {
    if (mode === 'tap') {
      await locator.tap();
    } else {
      await locator.click();
    }
  };

  for (const tok of tokens) {
    if (/^\d+$/.test(tok)) {
      const targetVal = Number(tok);
      const tileIndex = hand.findIndex((val, idx) => val === targetVal && !usedIndices.has(idx));
      expect(tileIndex).toBeGreaterThanOrEqual(0);
      usedIndices.add(tileIndex);
      await act(page.getByTestId(`number-tile-${tileIndex}`));
    } else {
      const ariaLabel = OP_LABEL[tok];
      expect(ariaLabel).toBeDefined();
      await act(page.getByRole('button', { name: ariaLabel! }));
    }
  }

  if (submit) {
    await act(page.getByRole('button', { name: 'Submit' }));
  }
}

async function actByMode(
  locator: Locator,
  mode: 'click' | 'tap',
  options?: { force?: boolean },
): Promise<void> {
  if (mode === 'tap') {
    await locator.tap(options);
  } else {
    await locator.click(options);
  }
}

async function assertChallenge24DelayedAck(
  hostPage: Page,
  guestPage: Page,
  hostWs: WsControl,
  mode: 'click' | 'tap',
  hostShot: (page: Page, step: string) => Promise<void>,
  guestShot?: (page: Page, step: string) => Promise<void>,
): Promise<void> {
  const actionsBefore = hostWs.actionCount();
  hostWs.holdServerFrames(true);
  await buildChallenge24Solution(hostPage, mode, true);

  await expect.poll(() => hostWs.heldCount()).toBeGreaterThan(0);
  const submitBtn = hostPage.getByRole('button', { name: 'Submit' });
  await expect(submitBtn).toBeDisabled();
  await expect(submitBtn).toHaveAttribute('aria-busy', 'true');
  await hostShot(hostPage, 'action-pending');

  await actByMode(submitBtn, mode, { force: true });
  await expect.poll(() => Date.now() - hostWs.lastActionSentAt()).toBeGreaterThanOrEqual(600);
  expect(hostWs.actionCount()).toBe(actionsBefore + 1);
  await expect(hostPage.getByTestId('round-indicator')).toHaveText('Round 1 / 10');
  await expect(submitBtn).toHaveAttribute('aria-busy', 'true');

  hostWs.holdServerFrames(false);
  await expect(hostPage.getByTestId('round-indicator')).toHaveText('Round 2 / 10');
  await expect(guestPage.getByTestId('round-indicator')).toHaveText('Round 2 / 10');
  await expect(hostPage.getByText('Alice got it!')).toBeVisible();
  await expect(guestPage.getByText('Alice got it!')).toBeVisible();
  await hostShot(hostPage, 'after-action');
  if (guestShot) {
    await guestShot(guestPage, 'after-other-action');
  }
}

async function assertSocketDropReconnect(
  page: Page,
  ws: WsControl,
  shot: (page: Page, step: string) => Promise<void>,
  verifyRecovered: () => Promise<void>,
): Promise<void> {
  const connectsBefore = ws.connectCount();
  ws.holdNextConnection(true);
  await ws.dropActive();
  const reconnectBanner = page.getByRole('status').filter({ hasText: 'Reconnecting...' });
  await expect(reconnectBanner).toBeVisible();
  await shot(page, 'reconnecting');

  ws.holdNextConnection(false);
  await expect.poll(() => ws.connectCount()).toBeGreaterThan(connectsBefore);
  await expect(reconnectBanner).toHaveCount(0);
  await verifyRecovered();
}

async function assertThirteenDelayedAck(
  activePage: Page,
  otherPage: Page,
  activeWs: WsControl,
  snap: ThirteenSnapshot,
  mode: 'click' | 'tap',
  activeShot: (page: Page, step: string) => Promise<void>,
  otherShot: (page: Page, step: string) => Promise<void>,
): Promise<void> {
  const prevVersion = snap.version;
  await activeShot(activePage, 'my-turn');
  const actionsBefore = activeWs.actionCount();
  activeWs.holdServerFrames(true);
  const { actionBtn } = await selectAndSubmitThirteenMove(activePage, snap, mode);

  await expect.poll(() => activeWs.heldCount()).toBeGreaterThan(0);
  await expect(actionBtn).toBeDisabled();
  await expect(activePage.locator('[aria-busy="true"]')).toHaveCount(1);
  await activeShot(activePage, 'action-pending');

  await actByMode(actionBtn, mode, { force: true });
  await expect.poll(() => Date.now() - activeWs.lastActionSentAt()).toBeGreaterThanOrEqual(600);
  expect(activeWs.actionCount()).toBe(actionsBefore + 1);
  const midSnap = await readThirteenSnapshot(activePage);
  expect(midSnap.over || midSnap.version > prevVersion).toBe(false);

  activeWs.holdServerFrames(false);
  await expect
    .poll(async () => {
      const next = await readThirteenSnapshot(activePage);
      return next.over || next.version > prevVersion;
    })
    .toBe(true);
  await activeShot(activePage, 'after-action');
  await otherShot(otherPage, 'after-other-action');
}

async function focusByLabel(page: Page, labelText: string): Promise<void> {
  for (let dir = 0; dir < 2; dir++) {
    const key = dir === 0 ? 'Tab' : 'Shift+Tab';
    for (let step = 0; step < 30; step++) {
      const match = await page.evaluate((expected) => {
        const el = document.activeElement;
        if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
          return false;
        }
        const labels = el.labels ? Array.from(el.labels) : [];
        return labels.some((l) => l.textContent?.trim() === expected);
      }, labelText);
      if (match) {
        return;
      }
      await page.keyboard.press(key);
    }
  }
  throw new Error(`Could not focus input labeled "${labelText}" via Tab`);
}

async function createRoomByKeyboard(
  page: Page,
  playerName: string,
  gameCardTestId?: string,
): Promise<void> {
  if (gameCardTestId) {
    await expect(page.getByTestId(gameCardTestId)).toBeVisible();
    await focusByTestId(page, gameCardTestId);
    await page.keyboard.press('Enter');
  }
  await expect(page.getByLabel('Your name')).toBeVisible();
  await focusByLabel(page, 'Your name');
  await page.keyboard.type(playerName);
  await focusButtonByName(page, 'Create room');
  await page.keyboard.press('Enter');
}

async function joinRoomByKeyboard(page: Page, playerName: string): Promise<void> {
  await expect(page.getByLabel('Your name')).toBeVisible();
  await focusByLabel(page, 'Your name');
  await page.keyboard.type(playerName);
  await focusButtonByName(page, 'Join room');
  await page.keyboard.press('Enter');
}

async function focusByTestId(page: Page, testId: string): Promise<void> {
  for (let dir = 0; dir < 2; dir++) {
    const key = dir === 0 ? 'Tab' : 'Shift+Tab';
    for (let step = 0; step < 30; step++) {
      const match = await page.evaluate((id) => {
        return document.activeElement?.getAttribute('data-testid') === id;
      }, testId);
      if (match) {
        return;
      }
      await page.keyboard.press(key);
    }
  }
  await expect(page.getByTestId(testId)).toBeFocused();
}

async function focusButtonByName(page: Page, name: string): Promise<void> {
  for (let dir = 0; dir < 2; dir++) {
    const key = dir === 0 ? 'Tab' : 'Shift+Tab';
    for (let step = 0; step < 30; step++) {
      const match = await page.evaluate((expected) => {
        const el = document.activeElement;
        return el instanceof HTMLButtonElement && el.textContent?.trim() === expected;
      }, name);
      if (match) {
        return;
      }
      await page.keyboard.press(key);
    }
  }
  const activeDesc = await page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return '<none>';
    return `${el.tagName}[data-testid=${el.getAttribute('data-testid')}] "${el.textContent?.trim()}"`;
  });
  throw new Error(`Could not focus button "${name}" via Tab (at ${activeDesc})`);
}

async function solveChallenge24ViaKeyboard(page: Page): Promise<void> {
  const hand = await readChallenge24Hand(page);
  const expr = solve(hand);
  expect(expr).not.toBeNull();
  const tokens = tokenizeSolution(expr!);
  const usedIndices = new Set<number>();

  for (const tok of tokens) {
    if (/^\d+$/.test(tok)) {
      const targetVal = Number(tok);
      const tileIndex = hand.findIndex((val, idx) => val === targetVal && !usedIndices.has(idx));
      expect(tileIndex).toBeGreaterThanOrEqual(0);
      usedIndices.add(tileIndex);
      await focusByTestId(page, `number-tile-${tileIndex}`);
      await page.keyboard.press('Enter');
    } else {
      await page.keyboard.press(tok);
    }
  }

  await focusButtonByName(page, 'Submit');
  await page.keyboard.press('Enter');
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

interface ThirteenSnapshot {
  over: boolean;
  isMyTurn: boolean;
  version: number;
  isFirstPlay: boolean;
  hasPassed: boolean;
  handIds: string[];
  lastPlayIds: string[];
}

async function readThirteenSnapshot(page: Page): Promise<ThirteenSnapshot> {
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

async function waitForActiveThirteenPage(
  pages: readonly Page[],
  timeoutMs = 25_000,
): Promise<{ over: boolean; activeIndex: number; snapshot: ThirteenSnapshot }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (let i = 0; i < pages.length; i++) {
      const snap = await readThirteenSnapshot(pages[i]!);
      if (snap.over) {
        return { over: true, activeIndex: i, snapshot: snap };
      }
      if (snap.isMyTurn && snap.version >= 0) {
        return { over: false, activeIndex: i, snapshot: snap };
      }
    }
    await pages[0]!.waitForTimeout(30);
  }
  throw new Error('Timed out waiting for a human turn or game over in Thirteen');
}

function chooseFastLegalPlay(snap: ThirteenSnapshot): Combo | null {
  const prevCombo = parseComboFromIds(snap.lastPlayIds);
  const legal = enumerateLegalPlays(snap.handIds, prevCombo, DEFAULT_THIRTEEN_CONFIG, {
    mustIncludeCard: snap.isFirstPlay ? THREE_OF_SPADES : undefined,
    onlyTopBreaker: snap.hasPassed,
  });
  if (legal.length === 0) {
    return null;
  }
  // Prefer shedding the largest combo, then the highest combo, to keep games quick.
  return legal.reduce((best, candidate) => {
    if (candidate.cards.length !== best.cards.length) {
      return candidate.cards.length > best.cards.length ? candidate : best;
    }
    return rankIndex(candidate.topCard.rank) > rankIndex(best.topCard.rank) ? candidate : best;
  });
}

async function selectAndSubmitThirteenMove(
  page: Page,
  snap: ThirteenSnapshot,
  mode: 'click' | 'tap',
): Promise<{ actionBtn: Locator; isPass: boolean }> {
  const chosen = chooseFastLegalPlay(snap);
  if (!chosen) {
    const passBtn = page.getByRole('button', { name: /^Pass/ });
    await expect(passBtn).toBeEnabled();
    if (mode === 'tap') {
      await passBtn.tap();
    } else {
      await passBtn.click();
    }
    return { actionBtn: passBtn, isPass: true };
  }

  for (const card of chosen.cards) {
    const cardBtn = page.locator(
      `[data-testid="card-hand-track"] button[data-card-id="${card.id}"]`,
    );
    if (mode === 'tap') {
      await cardBtn.tap();
    } else {
      await cardBtn.click({ position: { x: 8, y: 24 } });
    }
  }
  const playBtn = page.getByRole('button', { name: /^Play/ });
  await expect(playBtn).toBeEnabled();
  if (mode === 'tap') {
    await playBtn.tap();
  } else {
    await playBtn.click();
  }
  return { actionBtn: playBtn, isPass: false };
}

async function focusCardById(page: Page, cardId: string): Promise<void> {
  for (let dir = 0; dir < 2; dir++) {
    const key = dir === 0 ? 'Tab' : 'Shift+Tab';
    for (let step = 0; step < 60; step++) {
      const match = await page.evaluate((id) => {
        const el = document.activeElement;
        return el instanceof HTMLButtonElement && el.getAttribute('data-card-id') === id;
      }, cardId);
      if (match) {
        return;
      }
      await page.keyboard.press(key);
    }
  }
  throw new Error(`Could not focus card ${cardId} via Tab`);
}

async function focusButtonMatching(page: Page, pattern: RegExp): Promise<void> {
  for (let dir = 0; dir < 2; dir++) {
    const key = dir === 0 ? 'Tab' : 'Shift+Tab';
    for (let step = 0; step < 60; step++) {
      const match = await page.evaluate(
        ({ source, flags }) => {
          const el = document.activeElement;
          if (!(el instanceof HTMLButtonElement) || el.disabled) {
            return false;
          }
          const text = (el.textContent ?? '').trim();
          return new RegExp(source, flags).test(text);
        },
        { source: pattern.source, flags: pattern.flags },
      );
      if (match) {
        return;
      }
      await page.keyboard.press(key);
    }
  }
  throw new Error(`Could not focus button matching ${pattern} via Tab`);
}

async function selectAndSubmitThirteenMoveKeyboard(
  page: Page,
  snap: ThirteenSnapshot,
  preferPass = false,
): Promise<{ isPass: boolean }> {
  const canPass = snap.lastPlayIds.length > 0;
  const chosen = preferPass && canPass ? null : chooseFastLegalPlay(snap);
  if (!chosen) {
    await focusButtonMatching(page, /^Pass/);
    await page.keyboard.press('Enter');
    return { isPass: true };
  }

  for (const card of chosen.cards) {
    await focusCardById(page, card.id);
    await page.keyboard.press('Enter');
  }
  await focusButtonMatching(page, /^Play/);
  await page.keyboard.press('Enter');
  return { isPass: false };
}

async function assertNoHorizontalOverflow(page: Page, width: number): Promise<void> {
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth).toBeLessThanOrEqual(width);
}

test('Challenge 24 desktop session: invite, returning seat, spectator, delayed ack, reconnect, rematch', async ({
  browser,
}) => {
  const hostContext = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
  const guestContext = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
  const spectatorContext = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
  const hostPage = await hostContext.newPage();
  const guestPage = await guestContext.newPage();
  const spectatorPage = await spectatorContext.newPage();
  const hostWs = await attachWsControl(hostPage);
  const hostShot = createShotRecorder('c24', 'host');
  const guestShot = createShotRecorder('c24', 'guest');
  const spectatorShot = createShotRecorder('c24', 'spectator');

  try {
    await hostPage.goto('/');
    await hostPage.getByLabel('Your name').fill('Alice');
    await hostPage.getByRole('button', { name: 'Create room' }).click();
    await hostPage.waitForURL(/\/r\/[A-Z]{4}$/);
    const roomUrl = hostPage.url();
    const code = ((await hostPage.getByTestId('lobby-room-code').textContent()) ?? '').trim();
    await hostShot(hostPage, 'lobby');

    // Fresh guest opens invite URL.
    await guestPage.goto(roomUrl);
    await expect(guestPage.getByText('Challenge 24', { exact: true })).toBeVisible();
    await expect(guestPage.getByRole('button', { name: 'Join room' })).toBeVisible();
    await expect(guestPage.getByRole('button', { name: 'Watch' })).toBeVisible();
    await guestShot(guestPage, 'invite-landing');

    await guestPage.getByLabel('Your name').fill('Bob');
    await guestPage.getByRole('button', { name: 'Join room' }).click();
    await expect(guestPage.getByTestId('lobby-players')).toContainText('Bob');
    await expect(hostPage.getByTestId('lobby-players')).toContainText('Bob');

    // Returning player reloads the invite URL in the same context and keeps name and seat.
    await guestPage.reload();
    await expect(guestPage.getByTestId('lobby-players')).toContainText('Bob');
    await expect(guestPage.getByRole('button', { name: 'Join room' })).toHaveCount(0);
    const savedSeatName = await guestPage.evaluate((roomCode) => {
      const raw = localStorage.getItem('party-games:seat');
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Array<{ code: string; name: string }>;
      return parsed.find((seat) => seat.code === roomCode)?.name ?? null;
    }, code);
    expect(savedSeatName).toBe('Bob');
    await guestShot(guestPage, 'lobby');

    // Spectator enters through the invite link.
    await spectatorPage.goto(roomUrl);
    await expect(spectatorPage.getByRole('button', { name: 'Watch' })).toBeVisible();
    await spectatorShot(spectatorPage, 'invite-landing');
    await spectatorPage.getByLabel('Your name').fill('Sam');
    await spectatorPage.getByRole('button', { name: 'Watch' }).click();
    await expect(spectatorPage.getByText('Spectating')).toBeVisible();
    await expect(spectatorPage.getByText('Waiting for the next game')).toBeVisible();
    await expect(hostPage.getByText('1 spectator', { exact: true })).toBeVisible();

    // Start game.
    await hostPage.getByRole('button', { name: 'Start game' }).click();
    await expect(hostPage.getByTestId('round-indicator')).toHaveText('Round 1 / 10');
    await expect(guestPage.getByTestId('round-indicator')).toHaveText('Round 1 / 10');
    await expect(spectatorPage.getByTestId('round-indicator')).toHaveText('Round 1 / 10');
    await expect(spectatorPage.getByRole('button', { name: 'Submit' })).toHaveCount(0);
    await hostShot(hostPage, 'my-turn');
    await spectatorShot(spectatorPage, 'watching');

    // Delayed acknowledgement on Round 1: hold server->client frames, verify pending state & no double-send.
    await assertChallenge24DelayedAck(hostPage, guestPage, hostWs, 'click', hostShot, guestShot);

    // Mid-game real socket drop on host: prove drop and reconnect banner, then recovery.
    await assertSocketDropReconnect(hostPage, hostWs, hostShot, async () => {
      await expect(hostPage.getByTestId('round-indicator')).toHaveText('Round 2 / 10');
      await expect(hostPage.getByTestId('scoreboard')).toContainText('Alice');
      await expect(hostPage.getByTestId('number-tile-0')).toBeVisible();
    });

    // Mid-game reload and invite reopen on guest: returning player keeps seat and state.
    await guestPage.reload();
    await expect(guestPage.getByTestId('round-indicator')).toHaveText('Round 2 / 10');
    await expect(guestPage.getByTestId('scoreboard')).toContainText('Bob');
    await expect(guestPage.getByTestId('number-tile-0')).toBeVisible();
    await guestPage.goto(roomUrl);
    await expect(guestPage.getByTestId('round-indicator')).toHaveText('Round 2 / 10');
    await expect(guestPage.getByRole('button', { name: 'Join room' })).toHaveCount(0);
    await guestShot(guestPage, 'reconnected');

    // Play rounds 2..10 to game over.
    for (let round = 2; round <= 10; round++) {
      const solver = round % 2 === 0 ? guestPage : hostPage;
      await expect(solver.getByTestId('round-indicator')).toHaveText(`Round ${round} / 10`);
      await buildChallenge24Solution(solver, 'click', true);
      if (round < 10) {
        await expect(hostPage.getByTestId('round-indicator')).toHaveText(`Round ${round + 1} / 10`);
      }
    }

    await expect(hostPage.getByText('Game Over')).toBeVisible();
    await expect(guestPage.getByText('Game Over')).toBeVisible();
    await expect(spectatorPage.getByText('Game Over')).toBeVisible();
    await expect(hostPage.getByTestId('final-standings')).toContainText('Alice');
    await expect(hostPage.getByTestId('final-standings')).toContainText('Bob');
    await expect(spectatorPage.getByRole('button', { name: 'Play again' })).toHaveCount(0);
    await hostShot(hostPage, 'game-over');
    await guestShot(guestPage, 'game-over');
    await spectatorShot(spectatorPage, 'game-over');

    // Second game: host plays again, starts, and plays Round 1 into Round 2.
    await hostPage.getByRole('button', { name: 'Play again' }).click();
    await expect(hostPage.getByTestId('lobby-room-code')).toBeVisible();
    await hostPage.getByRole('button', { name: 'Start game' }).click();
    await expect(hostPage.getByTestId('round-indicator')).toHaveText('Round 1 / 10');
    await expect(guestPage.getByTestId('round-indicator')).toHaveText('Round 1 / 10');
    await hostShot(hostPage, 'second-game-start');
    await guestShot(guestPage, 'second-game-start');

    await buildChallenge24Solution(hostPage, 'click', true);
    await expect(hostPage.getByTestId('round-indicator')).toHaveText('Round 2 / 10');
    await expect(guestPage.getByTestId('round-indicator')).toHaveText('Round 2 / 10');
  } finally {
    hostWs.dispose();
    await hostContext.close();
    await guestContext.close();
    await spectatorContext.close();
  }
});

test('Challenge 24 keyboard-only pass: full game and rematch via keyboard', async ({ browser }) => {
  const hostContext = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
  const guestContext = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
  const hostPage = await hostContext.newPage();
  const guestPage = await guestContext.newPage();
  const hostShot = createShotRecorder('c24', 'kbd');

  try {
    await hostPage.goto('/');
    await createRoomByKeyboard(hostPage, 'Alice');
    await hostPage.waitForURL(/\/r\/[A-Z]{4}$/);
    const roomUrl = hostPage.url();

    await guestPage.goto(roomUrl);
    await joinRoomByKeyboard(guestPage, 'Bob');
    await expect(hostPage.getByTestId('lobby-players')).toContainText('Bob');

    await focusButtonByName(hostPage, 'Start game');
    await hostPage.keyboard.press('Enter');
    await expect(hostPage.getByTestId('round-indicator')).toHaveText('Round 1 / 10');
    await hostShot(hostPage, 'my-turn');

    for (let round = 1; round <= 10; round++) {
      await expect(hostPage.getByTestId('round-indicator')).toHaveText(`Round ${round} / 10`);
      await solveChallenge24ViaKeyboard(hostPage);
      if (round === 1) {
        await expect(hostPage.getByTestId('round-indicator')).toHaveText('Round 2 / 10');
        await hostShot(hostPage, 'after-action');
      } else if (round < 10) {
        await expect(hostPage.getByTestId('round-indicator')).toHaveText(`Round ${round + 1} / 10`);
      }
    }

    await expect(hostPage.getByText('Game Over')).toBeVisible();
    await expect(guestPage.getByText('Game Over')).toBeVisible();
    await hostShot(hostPage, 'game-over');

    // Rematch and start second game using keyboard only.
    await focusButtonByName(hostPage, 'Play again');
    await hostPage.keyboard.press('Enter');
    await expect(hostPage.getByTestId('lobby-room-code')).toBeVisible();

    await focusButtonByName(hostPage, 'Start game');
    await hostPage.keyboard.press('Enter');
    await expect(hostPage.getByTestId('round-indicator')).toHaveText('Round 1 / 10');
    await hostShot(hostPage, 'second-game-start');

    await solveChallenge24ViaKeyboard(hostPage);
    await expect(hostPage.getByTestId('round-indicator')).toHaveText('Round 2 / 10');
  } finally {
    await hostContext.close();
    await guestContext.close();
  }
});

test('Challenge 24 mobile touch session: 375x667 tap-only with delayed ack, reconnect, and second game', async ({
  browser,
}) => {
  const hostContext = await browser.newContext(MOBILE_CONTEXT_OPTIONS);
  const guestContext = await browser.newContext(MOBILE_CONTEXT_OPTIONS);
  const hostPage = await hostContext.newPage();
  const guestPage = await guestContext.newPage();
  const hostWs = await attachWsControl(hostPage);
  const hostShot = createShotRecorder('c24-mobile', 'host');
  const guestShot = createShotRecorder('c24-mobile', 'guest');

  try {
    await hostPage.goto('/');
    await hostPage.getByLabel('Your name').tap();
    await hostPage.getByLabel('Your name').fill('Alice');
    await hostPage.getByRole('button', { name: 'Create room' }).tap();
    await hostPage.waitForURL(/\/r\/[A-Z]{4}$/);
    const roomUrl = hostPage.url();
    await assertNoHorizontalOverflow(hostPage, MOBILE_VIEWPORT.width);
    await hostShot(hostPage, 'lobby');

    await guestPage.goto(roomUrl);
    await expect(guestPage.getByRole('button', { name: 'Join room' })).toBeVisible();
    await guestShot(guestPage, 'invite-landing');
    await guestPage.getByLabel('Your name').tap();
    await guestPage.getByLabel('Your name').fill('Bob');
    await guestPage.getByRole('button', { name: 'Join room' }).tap();
    await expect(hostPage.getByTestId('lobby-players')).toContainText('Bob');

    await hostPage.getByRole('button', { name: 'Start game' }).tap();
    await expect(hostPage.getByTestId('round-indicator')).toHaveText('Round 1 / 10');
    await assertNoHorizontalOverflow(hostPage, MOBILE_VIEWPORT.width);
    await hostShot(hostPage, 'my-turn');

    // Delayed acknowledgement with a second tap() during the wait.
    await assertChallenge24DelayedAck(hostPage, guestPage, hostWs, 'tap', hostShot);

    // Mid-game real socket drop on host: prove drop and reconnect banner, then recovery.
    await assertSocketDropReconnect(hostPage, hostWs, hostShot, async () => {
      await expect(hostPage.getByTestId('round-indicator')).toHaveText('Round 2 / 10');
      await expect(hostPage.getByTestId('scoreboard')).toContainText('Alice');
      await expect(hostPage.getByTestId('number-tile-0')).toBeVisible();
    });

    for (let round = 2; round <= 10; round++) {
      const solver = round % 2 === 0 ? guestPage : hostPage;
      await expect(solver.getByTestId('round-indicator')).toHaveText(`Round ${round} / 10`);
      await buildChallenge24Solution(solver, 'tap', true);
      if (round < 10) {
        await expect(hostPage.getByTestId('round-indicator')).toHaveText(`Round ${round + 1} / 10`);
      }
    }

    await expect(hostPage.getByText('Game Over')).toBeVisible();
    await expect(guestPage.getByText('Game Over')).toBeVisible();
    await assertNoHorizontalOverflow(hostPage, MOBILE_VIEWPORT.width);
    await hostShot(hostPage, 'game-over');

    await hostPage.getByRole('button', { name: 'Play again' }).tap();
    await expect(hostPage.getByTestId('lobby-room-code')).toBeVisible();
    await hostPage.getByRole('button', { name: 'Start game' }).tap();
    await expect(hostPage.getByTestId('round-indicator')).toHaveText('Round 1 / 10');
    await expect(guestPage.getByTestId('round-indicator')).toHaveText('Round 1 / 10');
    await hostShot(hostPage, 'second-game-start');

    await buildChallenge24Solution(guestPage, 'tap', true);
    await expect(hostPage.getByTestId('round-indicator')).toHaveText('Round 2 / 10');
  } finally {
    hostWs.dispose();
    await hostContext.close();
    await guestContext.close();
  }
});

test('Thirteen desktop session: invite, returning seat, spectator, delayed ack, reconnect, second game', async ({
  browser,
}) => {
  const hostContext = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
  const guestContext = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
  const spectatorContext = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
  const hostPage = await hostContext.newPage();
  const guestPage = await guestContext.newPage();
  const spectatorPage = await spectatorContext.newPage();
  const hostWs = await attachWsControl(hostPage);
  const guestWs = await attachWsControl(guestPage);
  const hostShot = createShotRecorder('t13', 'host');
  const guestShot = createShotRecorder('t13', 'guest');
  const spectatorShot = createShotRecorder('t13', 'spectator');

  try {
    await hostPage.goto('/');
    await hostPage.getByTestId('game-card-thirteen').click();
    await hostPage.getByLabel('Your name').fill('Alice');
    await hostPage.getByRole('button', { name: 'Create room' }).click();
    await hostPage.waitForURL(/\/r\/[A-Z]{4}$/);
    const roomUrl = hostPage.url();
    const code = ((await hostPage.getByTestId('lobby-room-code').textContent()) ?? '').trim();

    // Fresh guest arrives via invite link.
    await guestPage.goto(roomUrl);
    await expect(guestPage.getByText('13', { exact: true })).toBeVisible();
    await expect(guestPage.getByRole('button', { name: 'Join room' })).toBeVisible();
    await guestShot(guestPage, 'invite-landing');

    await guestPage.getByLabel('Your name').fill('Bob');
    await guestPage.getByRole('button', { name: 'Join room' }).click();
    await expect(guestPage.getByTestId('lobby-players')).toContainText('Bob');
    await expect(hostPage.getByTestId('lobby-players')).toContainText('Bob');

    // Returning player reloads the lobby in the same context.
    await guestPage.reload();
    await expect(guestPage.getByTestId('lobby-players')).toContainText('Bob');
    await expect(guestPage.getByRole('button', { name: 'Join room' })).toHaveCount(0);
    const savedSeatName = await guestPage.evaluate((roomCode) => {
      const raw = localStorage.getItem('party-games:seat');
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Array<{ code: string; name: string }>;
      return parsed.find((seat) => seat.code === roomCode)?.name ?? null;
    }, code);
    expect(savedSeatName).toBe('Bob');

    // Fill remaining 2 seats with bots and start.
    for (let i = 1; i <= 2; i++) {
      await hostPage.getByRole('button', { name: 'Add bot' }).click();
      await expect(hostPage.getByTestId('lobby-players')).toContainText(`Bot ${i}`);
    }
    await hostShot(hostPage, 'lobby');

    const table = hostPage.getByTestId('thirteen-screen');
    const over = hostPage.getByTestId('thirteen-game-over');
    await hostPage.getByRole('button', { name: 'Start game' }).click();
    await expect(table.or(over)).toBeVisible();

    // Handle rare instant-win deals so we exercise a live game.
    while (await over.isVisible()) {
      await hostPage.getByRole('button', { name: 'Play again' }).click();
      await hostPage.getByRole('button', { name: 'Start game' }).click();
      await expect(table.or(over)).toBeVisible();
    }

    // Spectator joins via invite link.
    await spectatorPage.goto(roomUrl);
    await expect(spectatorPage.getByRole('button', { name: 'Watch' })).toBeVisible();
    await spectatorShot(spectatorPage, 'invite-landing');
    await spectatorPage.getByLabel('Your name').fill('Sam');
    await spectatorPage.getByRole('button', { name: 'Watch' }).click();
    await expect(spectatorPage.getByText('Spectating')).toBeVisible();
    await expect(spectatorPage.getByTestId('thirteen-table')).toBeVisible();
    await expect(spectatorPage.getByTestId('card-hand')).toHaveCount(0);
    await expect(spectatorPage.getByRole('button', { name: /^(Play|Pass)/ })).toHaveCount(0);
    await expect(hostPage.getByText('1 spectator', { exact: true })).toBeVisible();
    await spectatorShot(spectatorPage, 'watching');

    const humanPages = [hostPage, guestPage] as const;
    const humanNames = ['Alice', 'Bob'] as const;
    const humanWs = [hostWs, guestWs] as const;
    const humanShots = [hostShot, guestShot] as const;

    let testedDelayedAck = false;
    let testedDrop = false;
    let testedReload = false;
    let verifiedOtherFeedback = false;
    let lastHumanMove: { name: string; isPass: boolean; version: number } | null = null;

    for (let deal = 0; deal < 10; deal++) {
      lastHumanMove = null;
      for (let step = 0; step < 300; step++) {
        const turn = await waitForActiveThirteenPage(humanPages);
        if (turn.over) {
          break;
        }

        const activeIdx = turn.activeIndex;
        const otherIdx = activeIdx === 0 ? 1 : 0;
        const activePage = humanPages[activeIdx]!;
        const otherPage = humanPages[otherIdx]!;
        const activeName = humanNames[activeIdx]!;
        const activeWs = humanWs[activeIdx]!;
        const activeShot = humanShots[activeIdx]!;
        const otherShot = humanShots[otherIdx]!;
        const prevVersion = turn.snapshot.version;

        // Verify turn controls match whose turn it is, and check feedback when the previous move was the other human.
        if (!verifiedOtherFeedback && lastHumanMove && lastHumanMove.name !== activeName) {
          if (turn.snapshot.version === lastHumanMove.version + 1) {
            if (turn.snapshot.lastPlayIds.length > 0) {
              if (lastHumanMove.isPass) {
                await expect(
                  activePage
                    .locator('[data-testid="player-seat"][data-passed="true"]')
                    .filter({ hasText: lastHumanMove.name }),
                ).toBeVisible();
                await expect(activePage.locator('[data-table-info]').first()).toContainText(
                  /passed/i,
                );
              } else {
                await expect(activePage.getByTestId('thirteen-played-line')).toContainText(
                  lastHumanMove.name,
                );
                await expect(activePage.getByTestId('thirteen-played-line')).toContainText(
                  'played',
                );
              }
              verifiedOtherFeedback = true;
            }
          }
        }
        await expect(otherPage.getByRole('button', { name: /^Play/ })).toBeDisabled();
        await expect(otherPage.getByRole('button', { name: /^Pass/ })).toBeDisabled();
        const otherInactive =
          (await otherPage.getByTestId('thirteen-self-status').count()) > 0 ||
          (await otherPage.getByTestId('thirteen-game-over').count()) > 0;
        if (!otherInactive) {
          await expect(otherPage.getByTestId('play-disabled-reason')).toContainText(
            /Wait for your turn|You passed/,
          );
        }

        if (!testedDelayedAck) {
          testedDelayedAck = true;
          await assertThirteenDelayedAck(
            activePage,
            otherPage,
            activeWs,
            turn.snapshot,
            'click',
            activeShot,
            otherShot,
          );
          lastHumanMove = null;
          continue;
        }

        // Drop the host's socket only when it is the HOST's turn and before the host moves.
        if (!testedDrop && activeIdx === 0) {
          const chosen = chooseFastLegalPlay(turn.snapshot);
          const willNotEndGame = !chosen || chosen.cards.length < turn.snapshot.handIds.length;
          if (willNotEndGame) {
            testedDrop = true;
            const beforeVersion: number = prevVersion;
            const beforeHandIds = [...turn.snapshot.handIds];
            await assertSocketDropReconnect(hostPage, hostWs, hostShot, async () => {
              await expect(hostPage.getByRole('alert')).toHaveCount(0);
              await expect(hostPage.getByRole('button', { name: 'Join room' })).toHaveCount(0);
              await expect(table).toBeVisible();
              const afterSnap = await readThirteenSnapshot(hostPage);
              expect(afterSnap.over).toBe(false);
              expect(afterSnap.isMyTurn).toBe(true);
              expect(afterSnap.version).toBe(beforeVersion);
              expect(afterSnap.handIds).toEqual(beforeHandIds);
              await hostShot(hostPage, 'reconnected');
            });

            const afterReconnectSnap = await readThirteenSnapshot(hostPage);
            const { isPass } = await selectAndSubmitThirteenMove(
              hostPage,
              afterReconnectSnap,
              'click',
            );
            await expect
              .poll(async () => {
                const next = await readThirteenSnapshot(hostPage);
                return next.version;
              })
              .toBeGreaterThan(beforeVersion);
            lastHumanMove = { name: activeName, isPass, version: beforeVersion };
            continue;
          }
        }

        const { isPass } = await selectAndSubmitThirteenMove(activePage, turn.snapshot, 'click');
        await expect
          .poll(async () => {
            const next = await readThirteenSnapshot(activePage);
            return next.over || next.version > prevVersion;
          })
          .toBe(true);
        lastHumanMove = { name: activeName, isPass, version: prevVersion };

        if (!testedReload && !(await over.isVisible())) {
          testedReload = true;
          const beforeSnap = await readThirteenSnapshot(guestPage);
          await guestPage.reload();
          await expect(
            guestPage
              .locator('[data-testid="thirteen-screen"], [data-testid="thirteen-game-over"]')
              .first(),
          ).toBeVisible();
          await expect
            .poll(async () => {
              const next = await readThirteenSnapshot(guestPage);
              return next.over || next.version >= beforeSnap.version;
            })
            .toBe(true);
          await guestPage.goto(roomUrl);
          await expect(
            guestPage
              .locator('[data-testid="thirteen-screen"], [data-testid="thirteen-game-over"]')
              .first(),
          ).toBeVisible();
          await expect(guestPage.getByRole('button', { name: 'Join room' })).toHaveCount(0);
          await guestShot(guestPage, 'reconnected');
        }
      }

      if (testedDelayedAck && testedDrop && testedReload && verifiedOtherFeedback) {
        break;
      }
      await expect(over).toBeVisible();
      await hostPage.getByRole('button', { name: 'Play again' }).click();
      await expect(hostPage.getByTestId('lobby-room-code')).toBeVisible();
      await hostPage.getByRole('button', { name: 'Start game' }).click();
      await expect(table.or(over)).toBeVisible();
    }

    expect(testedDelayedAck).toBe(true);
    expect(testedDrop).toBe(true);
    expect(testedReload).toBe(true);
    expect(verifiedOtherFeedback).toBe(true);
    await expect(hostPage.getByTestId('thirteen-game-over')).toBeVisible();
    await expect(guestPage.getByTestId('thirteen-game-over')).toBeVisible();
    await expect(spectatorPage.getByTestId('thirteen-game-over')).toBeVisible();
    await expect(hostPage.getByTestId('scoreboard')).toBeVisible();
    await expect(spectatorPage.getByRole('button', { name: 'Play again' })).toHaveCount(0);
    await hostShot(hostPage, 'game-over');
    await guestShot(guestPage, 'game-over');
    await spectatorShot(spectatorPage, 'game-over');

    // Second game: Play again, Start game, and play into the second deal.
    let playedSecondGameMove = false;
    for (let attempt = 0; attempt < 5 && !playedSecondGameMove; attempt++) {
      await hostPage.getByRole('button', { name: 'Play again' }).click();
      await expect(hostPage.getByTestId('lobby-room-code')).toBeVisible();
      if (attempt === 0) {
        await expect(hostPage.getByTestId('lobby-players')).toContainText(/point/);
      }

      await hostPage.getByRole('button', { name: 'Start game' }).click();
      await expect(table.or(over)).toBeVisible();
      while (await over.isVisible()) {
        await hostPage.getByRole('button', { name: 'Play again' }).click();
        await expect(hostPage.getByTestId('lobby-room-code')).toBeVisible();
        await hostPage.getByRole('button', { name: 'Start game' }).click();
        await expect(table.or(over)).toBeVisible();
      }
      await hostShot(hostPage, 'second-game-start');
      await guestShot(guestPage, 'second-game-start');

      const secondTurn = await waitForActiveThirteenPage(humanPages);
      if (secondTurn.over) {
        continue;
      }
      const activePage = humanPages[secondTurn.activeIndex]!;
      const prevVersion = secondTurn.snapshot.version;
      await selectAndSubmitThirteenMove(activePage, secondTurn.snapshot, 'click');
      await expect
        .poll(async () => {
          const next = await readThirteenSnapshot(activePage);
          return next.over || next.version > prevVersion;
        })
        .toBe(true);
      playedSecondGameMove = true;
    }
    expect(playedSecondGameMove).toBe(true);
  } finally {
    hostWs.dispose();
    guestWs.dispose();
    await hostContext.close();
    await guestContext.close();
    await spectatorContext.close();
  }
});

test('Thirteen desktop keyboard-only session: play, pass, rematch, and second game via keyboard', async ({
  browser,
}) => {
  const hostContext = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
  const guestContext = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
  const hostPage = await hostContext.newPage();
  const guestPage = await guestContext.newPage();
  const hostShot = createShotRecorder('t13', 'kbd');
  const guestShot = createShotRecorder('t13', 'kbd-guest');

  try {
    await hostPage.goto('/');
    await createRoomByKeyboard(hostPage, 'Alice', 'game-card-thirteen');
    await hostPage.waitForURL(/\/r\/[A-Z]{4}$/);
    const roomUrl = hostPage.url();

    await guestPage.goto(roomUrl);
    await joinRoomByKeyboard(guestPage, 'Bob');
    await expect(hostPage.getByTestId('lobby-players')).toContainText('Bob');

    for (let i = 1; i <= 2; i++) {
      await focusButtonMatching(hostPage, /^Add bot$/);
      await hostPage.keyboard.press('Enter');
      await expect(hostPage.getByTestId('lobby-players')).toContainText(`Bot ${i}`);
    }

    const humanPages = [hostPage, guestPage] as const;
    const humanShots = [hostShot, guestShot] as const;
    const table = hostPage.getByTestId('thirteen-screen');
    const over = hostPage.getByTestId('thirteen-game-over');
    await focusButtonMatching(hostPage, /^Start game$/);
    await hostPage.keyboard.press('Enter');
    await expect(table.or(over)).toBeVisible();

    let testedPlay = false;
    let testedPass = false;
    let guestPlayed = false;

    for (let deal = 0; deal < 10; deal++) {
      while (await over.isVisible()) {
        await focusButtonMatching(hostPage, /^Play again$/);
        await hostPage.keyboard.press('Enter');
        await expect(hostPage.getByTestId('lobby-room-code')).toBeVisible();
        await focusButtonMatching(hostPage, /^Start game$/);
        await hostPage.keyboard.press('Enter');
        await expect(table.or(over)).toBeVisible();
      }

      for (let step = 0; step < 300; step++) {
        const turn = await waitForActiveThirteenPage(humanPages);
        if (turn.over) {
          break;
        }
        const activeIdx = turn.activeIndex;
        const activePage = humanPages[activeIdx]!;
        const activeShot = humanShots[activeIdx]!;
        const prevVersion = turn.snapshot.version;
        if (!testedPlay) {
          await activeShot(activePage, 'my-turn');
        }
        const preferPass = testedPlay && !testedPass && turn.snapshot.lastPlayIds.length > 0;
        const { isPass } = await selectAndSubmitThirteenMoveKeyboard(
          activePage,
          turn.snapshot,
          preferPass,
        );
        await expect
          .poll(async () => {
            const next = await readThirteenSnapshot(activePage);
            return next.over || next.version > prevVersion;
          })
          .toBe(true);
        if (activeIdx === 1) {
          guestPlayed = true;
        }
        if (isPass && !testedPass) {
          testedPass = true;
          await activeShot(activePage, 'after-pass');
        } else if (!isPass && !testedPlay) {
          testedPlay = true;
          await activeShot(activePage, 'after-play');
        }
      }

      if (testedPlay && testedPass && guestPlayed) {
        break;
      }
    }

    expect(testedPlay).toBe(true);
    expect(testedPass).toBe(true);
    expect(guestPlayed).toBe(true);
    await expect(over).toBeVisible();
    await hostShot(hostPage, 'game-over');

    let playedSecondGameMove = false;
    for (let attempt = 0; attempt < 5 && !playedSecondGameMove; attempt++) {
      await focusButtonMatching(hostPage, /^Play again$/);
      await hostPage.keyboard.press('Enter');
      await expect(hostPage.getByTestId('lobby-room-code')).toBeVisible();

      await focusButtonMatching(hostPage, /^Start game$/);
      await hostPage.keyboard.press('Enter');
      await expect(table.or(over)).toBeVisible();
      while (await over.isVisible()) {
        await focusButtonMatching(hostPage, /^Play again$/);
        await hostPage.keyboard.press('Enter');
        await expect(hostPage.getByTestId('lobby-room-code')).toBeVisible();
        await focusButtonMatching(hostPage, /^Start game$/);
        await hostPage.keyboard.press('Enter');
        await expect(table.or(over)).toBeVisible();
      }
      await hostShot(hostPage, 'second-game-start');

      const secondTurn = await waitForActiveThirteenPage(humanPages);
      if (secondTurn.over) {
        continue;
      }
      const activePage = humanPages[secondTurn.activeIndex]!;
      const prevVersion = secondTurn.snapshot.version;
      await selectAndSubmitThirteenMoveKeyboard(activePage, secondTurn.snapshot);
      await expect
        .poll(async () => {
          const next = await readThirteenSnapshot(activePage);
          return next.over || next.version > prevVersion;
        })
        .toBe(true);
      await hostShot(hostPage, 'second-game-after-move');
      playedSecondGameMove = true;
    }
    expect(playedSecondGameMove).toBe(true);
  } finally {
    await hostContext.close();
    await guestContext.close();
  }
});

test('Thirteen mobile touch session: 375x667 tap-only with spectator, delayed ack, reconnect, and second game', async ({
  browser,
}) => {
  const hostContext = await browser.newContext(MOBILE_CONTEXT_OPTIONS);
  const guestContext = await browser.newContext(MOBILE_CONTEXT_OPTIONS);
  const spectatorContext = await browser.newContext(MOBILE_CONTEXT_OPTIONS);
  const hostPage = await hostContext.newPage();
  const guestPage = await guestContext.newPage();
  const spectatorPage = await spectatorContext.newPage();
  const hostWs = await attachWsControl(hostPage);
  const guestWs = await attachWsControl(guestPage);
  const hostShot = createShotRecorder('t13-mobile', 'host');
  const guestShot = createShotRecorder('t13-mobile', 'guest');
  const spectatorShot = createShotRecorder('t13-mobile', 'spectator');

  try {
    await hostPage.goto('/');
    await hostPage.getByTestId('game-card-thirteen').tap();
    await hostPage.getByLabel('Your name').tap();
    await hostPage.getByLabel('Your name').fill('Alice');
    await hostPage.getByRole('button', { name: 'Create room' }).tap();
    await hostPage.waitForURL(/\/r\/[A-Z]{4}$/);
    const roomUrl = hostPage.url();
    await assertNoHorizontalOverflow(hostPage, MOBILE_VIEWPORT.width);

    await guestPage.goto(roomUrl);
    await expect(guestPage.getByRole('button', { name: 'Join room' })).toBeVisible();
    await guestShot(guestPage, 'invite-landing');
    await guestPage.getByLabel('Your name').tap();
    await guestPage.getByLabel('Your name').fill('Bob');
    await guestPage.getByRole('button', { name: 'Join room' }).tap();
    await expect(guestPage.getByTestId('lobby-players')).toContainText('Bob');
    await expect(hostPage.getByTestId('lobby-players')).toContainText('Bob');

    for (let i = 1; i <= 2; i++) {
      await hostPage.getByRole('button', { name: 'Add bot' }).tap();
      await expect(hostPage.getByTestId('lobby-players')).toContainText(`Bot ${i}`);
    }
    await assertNoHorizontalOverflow(hostPage, MOBILE_VIEWPORT.width);
    await hostShot(hostPage, 'lobby');

    const table = hostPage.getByTestId('thirteen-screen');
    const over = hostPage.getByTestId('thirteen-game-over');
    await hostPage.getByRole('button', { name: 'Start game' }).tap();
    await expect(table.or(over)).toBeVisible();

    while (await over.isVisible()) {
      await hostPage.getByRole('button', { name: 'Play again' }).tap();
      await expect(hostPage.getByTestId('lobby-room-code')).toBeVisible();
      await hostPage.getByRole('button', { name: 'Start game' }).tap();
      await expect(table.or(over)).toBeVisible();
    }
    await assertNoHorizontalOverflow(hostPage, MOBILE_VIEWPORT.width);

    // Spectator enters on narrow phone using tap() only.
    await spectatorPage.goto(roomUrl);
    await expect(spectatorPage.getByRole('button', { name: 'Watch' })).toBeVisible();
    await spectatorShot(spectatorPage, 'invite-landing');
    await spectatorPage.getByLabel('Your name').tap();
    await spectatorPage.getByLabel('Your name').fill('Sam');
    await spectatorPage.getByRole('button', { name: 'Watch' }).tap();
    await expect(spectatorPage.getByText('Spectating')).toBeVisible();
    await expect(spectatorPage.getByTestId('thirteen-table')).toBeVisible();
    await expect(spectatorPage.getByTestId('card-hand')).toHaveCount(0);
    await expect(spectatorPage.getByRole('button', { name: /^(Play|Pass)/ })).toHaveCount(0);
    await expect(hostPage.getByText('1 spectator', { exact: true })).toBeVisible();
    await assertNoHorizontalOverflow(spectatorPage, MOBILE_VIEWPORT.width);
    await spectatorShot(spectatorPage, 'watching');

    const humanPages = [hostPage, guestPage] as const;
    const humanWs = [hostWs, guestWs] as const;
    const humanShots = [hostShot, guestShot] as const;
    let testedDelayedAck = false;
    let testedDrop = false;
    let testedReload = false;

    for (let deal = 0; deal < 10; deal++) {
      for (let step = 0; step < 300; step++) {
        const turn = await waitForActiveThirteenPage(humanPages);
        if (turn.over) {
          break;
        }
        const activeIdx = turn.activeIndex;
        const otherIdx = activeIdx === 0 ? 1 : 0;
        const activePage = humanPages[activeIdx]!;
        const otherPage = humanPages[otherIdx]!;
        const activeWs = humanWs[activeIdx]!;
        const activeShot = humanShots[activeIdx]!;
        const otherShot = humanShots[otherIdx]!;
        const prevVersion = turn.snapshot.version;

        if (!testedDelayedAck) {
          testedDelayedAck = true;
          await assertThirteenDelayedAck(
            activePage,
            otherPage,
            activeWs,
            turn.snapshot,
            'tap',
            activeShot,
            otherShot,
          );
          continue;
        }

        // Drop the host's socket only when it is the HOST's turn and before the host moves.
        if (!testedDrop && activeIdx === 0) {
          const chosen = chooseFastLegalPlay(turn.snapshot);
          const willNotEndGame = !chosen || chosen.cards.length < turn.snapshot.handIds.length;
          if (willNotEndGame) {
            testedDrop = true;
            const beforeVersion: number = prevVersion;
            const beforeHandIds = [...turn.snapshot.handIds];
            await assertSocketDropReconnect(hostPage, hostWs, hostShot, async () => {
              await expect(hostPage.getByRole('alert')).toHaveCount(0);
              await expect(hostPage.getByRole('button', { name: 'Join room' })).toHaveCount(0);
              await expect(table).toBeVisible();
              const afterSnap = await readThirteenSnapshot(hostPage);
              expect(afterSnap.over).toBe(false);
              expect(afterSnap.isMyTurn).toBe(true);
              expect(afterSnap.version).toBe(beforeVersion);
              expect(afterSnap.handIds).toEqual(beforeHandIds);
              await hostShot(hostPage, 'reconnected');
            });

            const afterReconnectSnap = await readThirteenSnapshot(hostPage);
            await selectAndSubmitThirteenMove(hostPage, afterReconnectSnap, 'tap');
            await expect
              .poll(async () => {
                const next = await readThirteenSnapshot(hostPage);
                return next.version;
              })
              .toBeGreaterThan(beforeVersion);
            continue;
          }
        }

        await selectAndSubmitThirteenMove(activePage, turn.snapshot, 'tap');
        await expect
          .poll(async () => {
            const next = await readThirteenSnapshot(activePage);
            return next.over || next.version > prevVersion;
          })
          .toBe(true);

        if (!testedReload && !(await over.isVisible())) {
          testedReload = true;
          const beforeSnap = await readThirteenSnapshot(guestPage);
          await guestPage.reload();
          await expect(
            guestPage
              .locator('[data-testid="thirteen-screen"], [data-testid="thirteen-game-over"]')
              .first(),
          ).toBeVisible();
          await expect
            .poll(async () => {
              const next = await readThirteenSnapshot(guestPage);
              return next.over || next.version >= beforeSnap.version;
            })
            .toBe(true);
          await expect(guestPage.getByRole('button', { name: 'Join room' })).toHaveCount(0);
          await guestShot(guestPage, 'reconnected');
        }
      }

      if (testedDelayedAck && testedDrop && testedReload) {
        break;
      }
      await expect(over).toBeVisible();
      await hostPage.getByRole('button', { name: 'Play again' }).tap();
      await expect(hostPage.getByTestId('lobby-room-code')).toBeVisible();
      await hostPage.getByRole('button', { name: 'Start game' }).tap();
      await expect(table.or(over)).toBeVisible();
    }

    expect(testedDelayedAck).toBe(true);
    expect(testedDrop).toBe(true);
    expect(testedReload).toBe(true);
    await expect(hostPage.getByTestId('thirteen-game-over')).toBeVisible();
    await expect(guestPage.getByTestId('thirteen-game-over')).toBeVisible();
    await expect(spectatorPage.getByTestId('thirteen-game-over')).toBeVisible();
    await expect(spectatorPage.getByRole('button', { name: 'Play again' })).toHaveCount(0);
    await assertNoHorizontalOverflow(hostPage, MOBILE_VIEWPORT.width);
    await hostShot(hostPage, 'game-over');

    // Second game using tap() only.
    let playedSecondGameMove = false;
    for (let attempt = 0; attempt < 5 && !playedSecondGameMove; attempt++) {
      await hostPage.getByRole('button', { name: 'Play again' }).tap();
      await expect(hostPage.getByTestId('lobby-room-code')).toBeVisible();
      await hostPage.getByRole('button', { name: 'Start game' }).tap();
      await expect(table.or(over)).toBeVisible();
      while (await over.isVisible()) {
        await hostPage.getByRole('button', { name: 'Play again' }).tap();
        await expect(hostPage.getByTestId('lobby-room-code')).toBeVisible();
        await hostPage.getByRole('button', { name: 'Start game' }).tap();
        await expect(table.or(over)).toBeVisible();
      }
      await hostShot(hostPage, 'second-game-start');

      const secondTurn = await waitForActiveThirteenPage(humanPages);
      if (secondTurn.over) {
        continue;
      }
      const activePage = humanPages[secondTurn.activeIndex]!;
      const prevVersion = secondTurn.snapshot.version;
      await selectAndSubmitThirteenMove(activePage, secondTurn.snapshot, 'tap');
      await expect
        .poll(async () => {
          const next = await readThirteenSnapshot(activePage);
          return next.over || next.version > prevVersion;
        })
        .toBe(true);
      playedSecondGameMove = true;
    }
    expect(playedSecondGameMove).toBe(true);
  } finally {
    hostWs.dispose();
    guestWs.dispose();
    await hostContext.close();
    await guestContext.close();
    await spectatorContext.close();
  }
});
