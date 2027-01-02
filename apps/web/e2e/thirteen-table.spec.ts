import { expect, test, type Page } from '@playwright/test';

interface RectBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

interface CapturedGameView {
  version: number;
  view: {
    players: string[];
    hand: string[];
    handCounts: Record<string, number>;
    lastPlay: { player: string; cards: string[] } | null;
    over: boolean;
    [key: string]: unknown;
  };
}

function boxesOverlap(a: RectBox, b: RectBox, tolerancePx = 1): boolean {
  const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return overlapX > tolerancePx && overlapY > tolerancePx;
}

function parseSocketIoGameViewFrame(payload: string): CapturedGameView | null {
  // Socket.IO v4 text event packet begins with "42" followed by a JSON array ["eventName", data]
  if (!payload.startsWith('42')) {
    return null;
  }
  const bracketIdx = payload.indexOf('[');
  if (bracketIdx === -1) {
    return null;
  }
  try {
    const parsed = JSON.parse(payload.slice(bracketIdx)) as unknown;
    if (!Array.isArray(parsed) || parsed[0] !== 'game:view') {
      return null;
    }
    const data = parsed[1] as Partial<CapturedGameView> | undefined;
    if (!data || typeof data.view !== 'object' || data.view === null) {
      return null;
    }
    return data as CapturedGameView;
  } catch {
    return null;
  }
}

async function assertLayoutBoundsAndNoOverlap(
  page: Page,
  mode: 'desktop' | 'mobile',
): Promise<void> {
  const metrics = await page.evaluate(() => {
    const toRect = (el: Element | null): RectBox | null => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
      };
    };

    const seats = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="player-seat"]'));
    const seatData = seats.map((seat) => ({
      playerId: seat.getAttribute('data-player-id') ?? '',
      position: seat.getAttribute('data-seat-position') ?? '',
      passed: seat.getAttribute('data-passed') === 'true',
      activeTurn: seat.getAttribute('data-active-turn') === 'true',
      nameText: seat.querySelector('[data-testid="opponent-name"]')?.textContent?.trim() ?? '',
      fullText: seat.textContent?.trim() ?? '',
      cardBackCount: seat.querySelectorAll('[data-testid="opponent-card-back"]').length,
      orientation:
        seat.querySelector('[data-testid="opponent-hand"]')?.getAttribute('data-orientation') ?? '',
      leakedCardAttrs: seat.querySelectorAll('[data-card-id], [data-suit], [data-rank]').length,
      box: toRect(seat),
    }));

    const opponentsEl = document.querySelector('[data-testid="thirteen-opponents"]');
    const centerEl = document.querySelector('[data-testid="thirteen-table"]');
    const handEl = document.querySelector('[data-testid="card-hand"]');
    const playBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      /^Play/.test(b.textContent?.trim() ?? ''),
    );
    const passBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) => {
      const text = b.textContent?.trim();
      return text === 'Pass' || text === 'Stage pass';
    });

    return {
      viewportWidth: window.innerWidth,
      docOverflow: document.documentElement.scrollWidth > window.innerWidth,
      handOverflow: handEl ? handEl.scrollWidth > handEl.clientWidth + 1 : false,
      opponentsContainsCenter: Boolean(opponentsEl && centerEl && opponentsEl.contains(centerEl)),
      opponentsContainsHand: Boolean(opponentsEl && handEl && opponentsEl.contains(handEl)),
      seats: seatData,
      centerBox: toRect(centerEl),
      handBox: toRect(handEl),
      playBox: toRect(playBtn ?? null),
      passBox: toRect(passBtn ?? null),
    };
  });

  expect(metrics.docOverflow).toBe(false);
  expect(metrics.handOverflow).toBe(false);
  expect(metrics.opponentsContainsCenter).toBe(false);
  expect(metrics.opponentsContainsHand).toBe(false);
  expect(metrics.seats).toHaveLength(3);
  expect(metrics.centerBox).not.toBeNull();
  expect(metrics.handBox).not.toBeNull();

  const centerBox = metrics.centerBox!;
  const handBox = metrics.handBox!;

  for (const seat of metrics.seats) {
    expect(seat.box).not.toBeNull();
    expect(seat.box!.width).toBeGreaterThan(0);
    expect(seat.box!.height).toBeGreaterThan(0);
    expect(seat.box!.left).toBeGreaterThanOrEqual(-1);
    expect(seat.box!.right).toBeLessThanOrEqual(metrics.viewportWidth + 1);
    // Nameplate and visible count/pass status
    expect(seat.nameText).toMatch(/^Bot [123]$/);
    expect(seat.fullText).toBe(
      `${seat.nameText}${seat.cardBackCount} ${seat.cardBackCount === 1 ? 'card' : 'cards'}${seat.activeTurn ? 'Turn' : seat.passed ? 'Passed' : ''}`,
    );
    // Zero hidden-info leaks in DOM
    expect(seat.leakedCardAttrs).toBe(0);
    // No seat overlaps center or local hand
    expect(boxesOverlap(seat.box!, centerBox)).toBe(false);
    expect(boxesOverlap(seat.box!, handBox)).toBe(false);
  }

  // Opponent seats must never overlap each other
  for (let i = 0; i < metrics.seats.length; i++) {
    for (let j = i + 1; j < metrics.seats.length; j++) {
      expect(boxesOverlap(metrics.seats[i]!.box!, metrics.seats[j]!.box!)).toBe(false);
    }
  }

  expect(boxesOverlap(centerBox, handBox)).toBe(false);
  expect(handBox.top).toBeGreaterThanOrEqual(centerBox.bottom - 2);
  expect(handBox.left).toBeGreaterThanOrEqual(-1);
  expect(handBox.right).toBeLessThanOrEqual(metrics.viewportWidth + 1);

  if (metrics.playBox && metrics.passBox) {
    expect(boxesOverlap(metrics.playBox, metrics.passBox)).toBe(false);
    expect(metrics.playBox.right).toBeLessThanOrEqual(metrics.viewportWidth + 1);
    expect(metrics.passBox.left).toBeGreaterThanOrEqual(-1);
  }

  if (mode === 'desktop') {
    const leftSeat = metrics.seats.find((s) => s.position === 'left');
    const topSeat = metrics.seats.find((s) => s.position === 'top');
    const rightSeat = metrics.seats.find((s) => s.position === 'right');

    expect(leftSeat).toBeDefined();
    expect(topSeat).toBeDefined();
    expect(rightSeat).toBeDefined();

    expect(leftSeat!.orientation).toBe('vertical');
    expect(topSeat!.orientation).toBe('horizontal');
    expect(rightSeat!.orientation).toBe('vertical');

    expect(leftSeat!.box!.right).toBeLessThanOrEqual(centerBox.left + 2);
    expect(rightSeat!.box!.left).toBeGreaterThanOrEqual(centerBox.right - 2);
    expect(topSeat!.box!.bottom).toBeLessThanOrEqual(centerBox.top + 2);
  } else {
    for (const seat of metrics.seats) {
      expect(seat.orientation).toBe('horizontal');
    }
  }
}

test('desktop & mobile top-down Thirteen table layout, live bot card-back counts, and hidden-info Socket.IO checks', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();

  const capturedViews: CapturedGameView[] = [];
  const recordSocketPayload = (raw: string) => {
    for (const packet of raw.split('\x1e')) {
      const parsed = parseSocketIoGameViewFrame(packet);
      if (parsed && Array.isArray(parsed.view.players) && 'handCounts' in parsed.view) {
        capturedViews.push(parsed);
      }
    }
  };
  page.on('websocket', (ws) => {
    ws.on('framereceived', (frame) => {
      if (typeof frame.payload === 'string') {
        recordSocketPayload(frame.payload);
      }
    });
  });
  page.on('response', async (response) => {
    if (response.url().includes('/socket.io/') && response.status() === 200) {
      try {
        const body = await response.text();
        recordSocketPayload(body);
      } catch {
        // Ignore aborted or unreadable polling responses on page teardown
      }
    }
  });

  try {
    await page.goto('/');
    await page.getByTestId('game-card-thirteen').click();
    await page.getByLabel('Your name').fill('Alice');
    await page.getByRole('button', { name: 'Create room' }).click();
    await page.waitForURL(/\/r\/[A-Z]{4}$/);

    const addBotBtn = page.getByRole('button', { name: 'Add bot' });
    await addBotBtn.click();
    await expect(page.getByTestId('lobby-players')).toContainText('Bot 1');
    await addBotBtn.click();
    await expect(page.getByTestId('lobby-players')).toContainText('Bot 2');
    await addBotBtn.click();
    await expect(page.getByTestId('lobby-players')).toContainText('Bot 3');

    await page.getByRole('button', { name: 'Start game' }).click();
    await expect(
      page.locator('[data-testid="thirteen-screen"], [data-testid="thirteen-game-over"]').first(),
    ).toBeVisible();

    // If an instant-win deal happened immediately, start a fresh deal via Play again
    while (await page.getByTestId('thirteen-game-over').isVisible()) {
      await page.getByRole('button', { name: 'Play again' }).click();
      await expect(page.getByRole('button', { name: 'Start game' })).toBeEnabled();
      await page.getByRole('button', { name: 'Start game' }).click();
      await expect(
        page.locator('[data-testid="thirteen-screen"], [data-testid="thirteen-game-over"]').first(),
      ).toBeVisible();
    }

    // 1. Desktop (1280x800) layout & bounding-box geometry
    await expect(page.getByTestId('card-table')).toBeVisible();
    await assertLayoutBoundsAndNoOverlap(page, 'desktop');

    // Lead a card if the human goes first, so bots can act
    const { isMyTurn, isFirstPlay, hasCardsOnTable } = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="thirteen-screen"]');
      return {
        isMyTurn: el?.getAttribute('data-is-my-turn') === 'true',
        isFirstPlay: el?.getAttribute('data-first-play') === 'true',
        hasCardsOnTable: !!document.querySelector(
          '[data-testid="thirteen-last-play"] [data-card-id]',
        ),
      };
    });
    if (isMyTurn && !hasCardsOnTable) {
      await page
        .locator(
          isFirstPlay
            ? '[data-testid="card-hand-track"] button[data-card-id="3S"]'
            : '[data-testid="card-hand-track"] button[data-card-id]',
        )
        .first()
        .click({ position: { x: 8, y: 24 } });
      const playButton = page.getByRole('button', { name: /^Play/ });
      await expect(playButton).toBeEnabled();
      await playButton.click();
    }

    // Wait until at least one opponent (bot) has played (or game over), then check exact DOM count == latest view.handCounts
    const opponentIds = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>('[data-testid="player-seat"]'))
        .map((s) => s.getAttribute('data-player-id') ?? '')
        .filter(Boolean),
    );
    await expect
      .poll(
        () => {
          const latest = capturedViews.at(-1);
          if (!latest) return false;
          return (
            latest.view.over || opponentIds.some((id) => (latest.view.handCounts[id] ?? 13) < 13)
          );
        },
        { timeout: 15_000 },
      )
      .toBe(true);

    if (await page.getByTestId('thirteen-screen').isVisible()) {
      const domSnapshot = await page.evaluate(() => {
        const screenEl = document.querySelector('[data-testid="thirteen-screen"]');
        const version = Number(screenEl?.getAttribute('data-version') ?? '-1');
        const counts = Array.from(
          document.querySelectorAll<HTMLElement>('[data-testid="player-seat"]'),
        ).map((seat) => ({
          playerId: seat.getAttribute('data-player-id') ?? '',
          count: seat.querySelectorAll('[data-testid="opponent-card-back"]').length,
        }));
        return { version, counts };
      });

      const matchingView = capturedViews.find((v) => v.version === domSnapshot.version);
      expect(matchingView).toBeDefined();
      expect(domSnapshot.counts).toHaveLength(3);
      for (const item of domSnapshot.counts) {
        expect(item.count).toBe(matchingView!.view.handCounts[item.playerId]);
      }

      // 2. Mobile 390x844 layout & no-overlap / no-overflow checks (allow ResizeObserver + React layout to settle)
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(async () => {
        await assertLayoutBoundsAndNoOverlap(page, 'mobile');
      }).toPass({ timeout: 3000 });

      // 3. Narrow Mobile 360x640 layout & no-overlap / no-overflow checks
      await page.setViewportSize({ width: 360, height: 640 });
      await expect(async () => {
        await assertLayoutBoundsAndNoOverlap(page, 'mobile');
      }).toPass({ timeout: 3000 });
    }

    // 4. Hidden-info Socket.IO payload verification across every captured game:view frame
    expect(capturedViews.length).toBeGreaterThan(0);
    for (const frame of capturedViews) {
      const v = frame.view;
      expect(Array.isArray(v.hand)).toBe(true);
      expect(v.hand.length).toBeLessThanOrEqual(13);
      expect(v).not.toHaveProperty('hands');
      expect(v).not.toHaveProperty('seed');
      for (const count of Object.values(v.handCounts)) {
        expect(Number.isInteger(count)).toBe(true);
        expect(count).toBeGreaterThanOrEqual(0);
      }
    }
  } finally {
    await context.close();
  }
});
