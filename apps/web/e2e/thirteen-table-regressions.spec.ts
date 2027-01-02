import { expect, test } from '@playwright/test';

interface RectBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

function boxesOverlap(a: RectBox, b: RectBox, tolerancePx = 1): boolean {
  const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return overlapX > tolerancePx && overlapY > tolerancePx;
}

test('desktop top-seat OpponentHand does not collapse via ResizeObserver feedback loop', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();

  try {
    const maxDeals = 5;
    const cardCounts: number[] = [];
    let topSeatMetrics: { cardCount: number; oppHandWidth: number; trackWidth: number } | null =
      null;

    for (let deal = 1; deal <= maxDeals; deal++) {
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

      if (await page.getByTestId('thirteen-game-over').isVisible()) {
        await page.getByRole('button', { name: 'Play again' }).click();
        await expect(page.getByRole('button', { name: 'Start game' })).toBeEnabled();
        await page.getByRole('button', { name: 'Start game' }).click();
        await expect(page.getByTestId('thirteen-screen')).toBeVisible();
      }

      // Allow ResizeObserver frames to settle after initial render
      await page.waitForTimeout(600);

      topSeatMetrics = await page.evaluate(() => {
        const topSeat = document.querySelector<HTMLElement>('[data-seat-position="top"]');
        const oppHand = topSeat?.querySelector<HTMLElement>('[data-testid="opponent-hand"]');
        const track = oppHand?.firstElementChild as HTMLElement | null;
        return {
          cardCount: topSeat?.querySelectorAll('[data-testid="opponent-card-back"]').length ?? 0,
          oppHandWidth: oppHand?.getBoundingClientRect().width ?? 0,
          trackWidth: track?.getBoundingClientRect().width ?? 0,
        };
      });
      cardCounts.push(topSeatMetrics.cardCount);

      if (topSeatMetrics.cardCount > 0) {
        // Desktop horizontal 'sm' fan (38px cardW) should maintain >= 10px visible step per card
        const minExpectedTrackWidth = 38 + (topSeatMetrics.cardCount - 1) * 10;
        expect(topSeatMetrics.trackWidth).toBeGreaterThanOrEqual(minExpectedTrackWidth);
      }

      if (topSeatMetrics.cardCount >= 8) {
        break;
      }
    }

    expect(
      topSeatMetrics?.cardCount ?? 0,
      `Top seat held fewer than 8 cards in all ${maxDeals} deals (counts: ${cardCounts.join(', ')})`,
    ).toBeGreaterThanOrEqual(8);
  } finally {
    await context.close();
  }
});

test('768x1024 narrow-desktop keeps 12-card lastPlay within center without overlapping 24-char opponent seats', async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 768, height: 1024 } });
  const page = await context.newPage();

  try {
    await page.goto('/');

    await page.evaluate(async () => {
      const mainRes = await fetch('/src/main.tsx');
      const screenRes = await fetch('/src/thirteen/ThirteenScreen.tsx');
      const mainJs = await mainRes.text();
      const screenJs = await screenRes.text();

      const extractImport = (src: string, pattern: RegExp): string => {
        const match = src.match(pattern);
        if (!match?.[1]) {
          throw new Error(`Unable to resolve module URL for ${pattern}`);
        }
        return match[1];
      };

      const reactUrl = extractImport(screenJs, /from\s+["']([^"']*\/react\.js[^"']*)["']/);
      const reactDomUrl = extractImport(
        mainJs,
        /from\s+["']([^"']*react-dom_client\.js[^"']*)["']/,
      );
      const screenUrl = '/src/thirteen/ThirteenScreen.tsx';

      const reactMod = (await import(/* @vite-ignore */ reactUrl)) as {
        default?: typeof import('react');
        createElement?: typeof import('react').createElement;
      };
      const reactDomMod = (await import(/* @vite-ignore */ reactDomUrl)) as {
        default?: typeof import('react-dom/client');
        createRoot?: typeof import('react-dom/client').createRoot;
      };
      const screenMod = (await import(/* @vite-ignore */ screenUrl)) as {
        ThirteenScreen: typeof import('../src/thirteen/ThirteenScreen.js').ThirteenScreen;
      };

      const createElement = reactMod.default?.createElement ?? reactMod.createElement;
      const createRoot = reactDomMod.default?.createRoot ?? reactDomMod.createRoot;
      if (!createElement || !createRoot) {
        throw new Error('Failed to load React runtime in browser');
      }

      const longName = 'WWWWWWWWWWWWWWWWWWWWWWWW';
      const room = {
        code: 'ABCD',
        gameId: 'thirteen',
        host: 'p1',
        started: true,
        version: 5,
        gameNumber: 1,
        players: [
          { id: 'p1', name: 'Alice', connected: true, isBot: false },
          { id: 'p2', name: longName, connected: true, isBot: true },
          { id: 'p3', name: longName, connected: true, isBot: true },
          { id: 'p4', name: longName, connected: true, isBot: true },
        ],
      };

      const view = {
        players: ['p1', 'p2', 'p3', 'p4'],
        hand: ['3S', '4C', '5D', '6H', '7S', '8C', '9D', '10H', 'JS', 'QC', 'KD', 'AH', '2S'],
        handCounts: { p1: 13, p2: 1, p3: 13, p4: 13 },
        currentTurn: 'p1',
        trickLeader: 'p2',
        lastPlay: {
          player: 'p2',
          cards: ['3S', '4C', '5D', '6H', '7S', '8C', '9D', '10H', 'JS', 'QC', 'KD', 'AH'],
          comboKind: 'run' as const,
          length: 12,
        },
        passed: [],
        finishedOrder: [],
        knockedOut: [],
        hasPlayed: { p1: true, p2: true, p3: true, p4: true },
        isFirstPlayOfGame: false,
        instantWins: {},
        rankings: null,
        transfers: [],
        history: [],
        pile: [
          {
            player: 'p2',
            cards: ['3S', '4C', '5D', '6H', '7S', '8C', '9D', '10H', 'JS', 'QC', 'KD', 'AH'],
            comboKind: 'run' as const,
            length: 12,
          },
        ],
        earlierPlays: [],
        pointDeltas: null,
        payments: [],
        over: false,
      };

      const rootEl = document.getElementById('root');
      if (!rootEl) {
        throw new Error('Missing #root');
      }
      createRoot(rootEl).render(
        createElement(
          'main',
          {
            className: 'mx-auto flex w-full flex-col gap-3.5 px-3 py-4 sm:px-6 sm:py-6 max-w-5xl',
          },
          createElement(screenMod.ThirteenScreen, {
            room,
            playerId: 'p1',
            view,
            version: 5,
            onAction: async () => ({ ok: true }),
          }),
        ),
      );
    });

    await expect(page.getByTestId('thirteen-screen')).toBeVisible();
    await page.waitForTimeout(500);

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

      const centerBox = toRect(document.querySelector('[data-testid="thirteen-table"]'));
      const leftSeatBox = toRect(document.querySelector('[data-seat-position="left"]'));
      const rightSeatBox = toRect(document.querySelector('[data-seat-position="right"]'));
      const topTrack = document.querySelector(
        '[data-seat-position="top"] [data-testid="opponent-hand"] > div',
      );
      const lastPlayCards = Array.from(
        document.querySelectorAll('[data-testid="thirteen-last-play"] [data-card-id]'),
      )
        .map((c) => toRect(c))
        .filter((r): r is RectBox => r !== null);

      const lastPlayCardsExtent: RectBox | null =
        lastPlayCards.length > 0
          ? {
              left: Math.min(...lastPlayCards.map((c) => c.left)),
              top: Math.min(...lastPlayCards.map((c) => c.top)),
              right: Math.max(...lastPlayCards.map((c) => c.right)),
              bottom: Math.max(...lastPlayCards.map((c) => c.bottom)),
              width:
                Math.max(...lastPlayCards.map((c) => c.right)) -
                Math.min(...lastPlayCards.map((c) => c.left)),
              height:
                Math.max(...lastPlayCards.map((c) => c.bottom)) -
                Math.min(...lastPlayCards.map((c) => c.top)),
            }
          : null;

      return {
        docOverflow: document.documentElement.scrollWidth > window.innerWidth,
        centerBox,
        leftSeatBox,
        rightSeatBox,
        topTrackWidth: topTrack?.getBoundingClientRect().width ?? 0,
        lastPlayCardsExtent,
      };
    });

    expect(metrics.docOverflow).toBe(false);
    expect(metrics.centerBox).not.toBeNull();
    expect(metrics.leftSeatBox).not.toBeNull();
    expect(metrics.rightSeatBox).not.toBeNull();
    expect(metrics.lastPlayCardsExtent).not.toBeNull();

    // 12-card lastPlay must fit inside centerBox and never overlap leftSeat or rightSeat
    expect(metrics.lastPlayCardsExtent!.left).toBeGreaterThanOrEqual(metrics.centerBox!.left - 1);
    expect(metrics.lastPlayCardsExtent!.right).toBeLessThanOrEqual(metrics.centerBox!.right + 1);
    expect(boxesOverlap(metrics.leftSeatBox!, metrics.lastPlayCardsExtent!)).toBe(false);
    expect(boxesOverlap(metrics.rightSeatBox!, metrics.lastPlayCardsExtent!)).toBe(false);
    // Top 13-card fan must not collapse
    expect(metrics.topTrackWidth).toBeGreaterThanOrEqual(158);
  } finally {
    await context.close();
  }
});

test('selecting a card and showing Clear (n) does not shift or expand the hand panel vertically', async ({
  browser,
}) => {
  for (const viewport of [
    { width: 375, height: 812 },
    { width: 1280, height: 800 },
  ]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();

    try {
      await page.goto('/');

      await page.evaluate(async () => {
        const mainRes = await fetch('/src/main.tsx');
        const screenRes = await fetch('/src/thirteen/ThirteenScreen.tsx');
        const mainJs = await mainRes.text();
        const screenJs = await screenRes.text();

        const extractImport = (src: string, pattern: RegExp): string => {
          const match = src.match(pattern);
          if (!match?.[1]) {
            throw new Error(`Unable to resolve module URL for ${pattern}`);
          }
          return match[1];
        };

        const reactUrl = extractImport(screenJs, /from\s+["']([^"']*\/react\.js[^"']*)["']/);
        const reactDomUrl = extractImport(
          mainJs,
          /from\s+["']([^"']*react-dom_client\.js[^"']*)["']/,
        );
        const screenUrl = '/src/thirteen/ThirteenScreen.tsx';

        const reactMod = (await import(/* @vite-ignore */ reactUrl)) as {
          default?: typeof import('react');
          createElement?: typeof import('react').createElement;
        };
        const reactDomMod = (await import(/* @vite-ignore */ reactDomUrl)) as {
          default?: typeof import('react-dom/client');
          createRoot?: typeof import('react-dom/client').createRoot;
        };
        const screenMod = (await import(/* @vite-ignore */ screenUrl)) as {
          ThirteenScreen: typeof import('../src/thirteen/ThirteenScreen.js').ThirteenScreen;
        };

        const createElement = reactMod.default?.createElement ?? reactMod.createElement;
        const createRoot = reactDomMod.default?.createRoot ?? reactDomMod.createRoot;
        if (!createElement || !createRoot) {
          throw new Error('Failed to load React runtime in browser');
        }

        const room = {
          code: 'ABCD',
          gameId: 'thirteen',
          host: 'p1',
          started: true,
          version: 5,
          gameNumber: 1,
          players: [
            { id: 'p1', name: 'Alice', connected: true, isBot: false },
            { id: 'p2', name: 'Bob', connected: true, isBot: true },
            { id: 'p3', name: 'Cara', connected: true, isBot: true },
            { id: 'p4', name: 'Dan', connected: true, isBot: true },
          ],
        };

        const view = {
          players: ['p1', 'p2', 'p3', 'p4'],
          hand: ['3S', '4C', '5D', '6H', '7S', '8C', '9D', '10H', 'JS', 'QC', 'KD', 'AH', '2S'],
          handCounts: { p1: 13, p2: 13, p3: 13, p4: 13 },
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
        };

        const rootEl = document.getElementById('root');
        if (!rootEl) {
          throw new Error('Missing #root');
        }
        createRoot(rootEl).render(
          createElement(
            'main',
            {
              className: 'mx-auto flex w-full flex-col gap-3.5 px-3 py-4 sm:px-6 sm:py-6 max-w-5xl',
            },
            createElement(screenMod.ThirteenScreen, {
              room,
              playerId: 'p1',
              view,
              version: 5,
              onAction: async () => ({ ok: true }),
            }),
          ),
        );
      });

      await expect(page.getByTestId('thirteen-screen')).toBeVisible();
      await page.waitForTimeout(300);

      const measure = () =>
        page.evaluate(() => {
          const hand = document.querySelector<HTMLElement>('[data-testid="card-hand"]');
          const handPanel = hand?.parentElement ?? null;
          const playBtn = Array.from(document.querySelectorAll('button')).find((b) =>
            b.textContent?.trim().startsWith('Play'),
          );
          const panelRect = handPanel?.getBoundingClientRect();
          const handRect = hand?.getBoundingClientRect();
          const playRect = playBtn?.getBoundingClientRect();
          return {
            panelHeight: panelRect?.height ?? 0,
            handOffsetInPanel: handRect && panelRect ? Math.round(handRect.top - panelRect.top) : 0,
            handTop: handRect ? Math.round(handRect.top + window.scrollY) : 0,
            playTop: playRect ? Math.round(playRect.top + window.scrollY) : 0,
          };
        });

      const before = await measure();
      expect(before.panelHeight).toBeGreaterThan(0);

      await page.getByRole('button', { name: '2 of spades' }).click();
      await expect(page.getByRole('button', { name: 'Clear (1)' })).toBeVisible();

      const afterSelect = await measure();
      expect(afterSelect.panelHeight).toBe(before.panelHeight);
      expect(afterSelect.handOffsetInPanel).toBe(before.handOffsetInPanel);
      expect(afterSelect.handTop).toBe(before.handTop);
      expect(afterSelect.playTop).toBe(before.playTop);

      await page.getByRole('button', { name: 'Clear (1)' }).click();
      await expect(page.getByRole('button', { name: 'Clear (1)' })).toHaveCount(0);

      const afterClear = await measure();
      expect(afterClear.panelHeight).toBe(before.panelHeight);
      expect(afterClear.handOffsetInPanel).toBe(before.handOffsetInPanel);
      expect(afterClear.handTop).toBe(before.handTop);
      expect(afterClear.playTop).toBe(before.playTop);
    } finally {
      await context.close();
    }
  }
});
