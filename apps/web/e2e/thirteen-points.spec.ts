import { expect, test, type Page } from '@playwright/test';

async function renderGame(page: Page, spectating: boolean, currentTurn = 'p2') {
  await page.goto('/');
  await page.locator('footer').waitFor();
  await page.evaluate(
    async ({ spectating, currentTurn }) => {
      const mainJs = await (await fetch('/src/main.tsx')).text();
      const screenJs = await (await fetch('/src/thirteen/ThirteenScreen.tsx')).text();
      const url = (source: string, pattern: RegExp) => {
        const match = source.match(pattern);
        if (!match?.[1]) throw new Error(`Missing module: ${pattern}`);
        return match[1];
      };
      const react = await import(
        /* @vite-ignore */ url(screenJs, /from\s+["']([^"']*\/react\.js[^"']*)["']/)
      );
      const dom = await import(
        /* @vite-ignore */ url(mainJs, /from\s+["']([^"']*react-dom_client\.js[^"']*)["']/)
      );
      const screenUrl = '/src/thirteen/ThirteenScreen.tsx';
      const { ThirteenScreen } = await import(/* @vite-ignore */ screenUrl);
      const h = react.default?.createElement ?? react.createElement;
      const createRoot = dom.default?.createRoot ?? dom.createRoot;
      const room = {
        code: 'ABCD',
        gameId: 'thirteen',
        host: 'p1',
        started: true,
        version: 1,
        turnMs: 30000,
        turnLeftMs: 25000,
        players: ['p1', 'p2', 'p3', 'p4'].map((id, i) => ({
          id,
          name: `Very long player name number ${i + 1}`,
          connected: true,
          isBot: false,
          score: i - 2,
        })),
      };
      const view = {
        players: ['p1', 'p2', 'p3', 'p4'],
        hand: ['3S', '4C', '5D', '6H', '7S', '8C', '9D', '10H', 'JS', 'QC', 'KD', 'AH', '2S'],
        handCounts: { p1: 13, p2: 13, p3: 13, p4: 13 },
        currentTurn,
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
        over: false,
      };
      createRoot(document.getElementById('root')!).render(
        h(
          'main',
          {
            className: 'mx-auto flex w-full flex-col gap-1.5 px-3 py-1.5 sm:px-6 sm:py-2 max-w-5xl',
          },
          h(
            'div',
            { className: 'flex h-[44px] items-center justify-between' },
            'Party Games',
            'Quit to lobby',
          ),
          h(ThirteenScreen, {
            room,
            view,
            playerId: spectating ? '' : 'p1',
            spectating,
            version: 1,
            onAction: async () => ({ ok: true }),
          }),
        ),
      );
    },
    { spectating, currentTurn },
  );
  await expect(page.getByTestId('thirteen-turn-timer')).toBeVisible();
}

for (const viewport of [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
]) {
  for (const spectating of [false, true]) {
    test(`points layout at ${viewport.width}x${viewport.height}, spectator=${spectating}`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
      const page = await context.newPage();
      try {
        await renderGame(page, spectating);
        const header = page.getByTestId('thirteen-screen').locator(':scope > div').first();
        const hand = page.getByTestId('card-hand');
        const before = await page.evaluate(() => document.documentElement.scrollHeight);
        const headerBefore = await header.boundingBox();
        const handBefore = spectating ? null : await hand.boundingBox();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        expect(headerBefore!.width).toBeLessThanOrEqual(viewport.width);
        await page.locator('summary').filter({ hasText: 'Points' }).click();
        const panel = await page.getByTestId('thirteen-points').boundingBox();
        expect(panel).not.toBeNull();
        expect(panel!.x).toBeGreaterThanOrEqual(0);
        expect(panel!.x + panel!.width).toBeLessThanOrEqual(viewport.width);
        expect(panel!.y).toBeGreaterThanOrEqual(0);
        expect(panel!.y + panel!.height).toBeLessThanOrEqual(viewport.height);
        expect((await header.boundingBox())!.height).toBe(headerBefore!.height);
        expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(before);
        if (!spectating) {
          expect((await hand.boundingBox())!.y).toBe(handBefore!.y);
          for (const locator of [
            hand,
            page.getByRole('button', { name: /^Play/ }),
            page.getByRole('button', { name: /^(Pass|Stage pass)/ }),
            page.getByRole('button', { name: 'Stage pre-move' }),
          ]) {
            const box = await locator.boundingBox();
            if (!box) throw new Error(`Missing play control: ${locator}`);
            expect(
              panel!.x < box.x + box.width &&
                panel!.x + panel!.width > box.x &&
                panel!.y < box.y + box.height &&
                panel!.y + panel!.height > box.y,
            ).toBe(false);
          }
        }
      } finally {
        await context.close();
      }
    });
  }
}

test('the turn label stays whole beside Points at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await renderGame(page, false, 'p1');
  const label = page.getByTestId('thirteen-turn-indicator').getByText('Your turn');
  await expect(page.locator('summary').filter({ hasText: 'Points' })).toBeVisible();
  expect(await label.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
});
