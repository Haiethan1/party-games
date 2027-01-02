import { expect, test, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

interface LayoutSnapshot {
  label: string;
  handTop: number;
  handBottom: number;
  passTop: number;
  playTop: number;
  preMoveRowHeight: number;
  trayTop: number;
  trayHeight: number;
  headerHeight: number;
  tableTop: number;
  docScrollHeight: number;
  viewportHeight: number;
  docOverflowX: boolean;
}

const SCREEN_STATES = [
  {
    label: 'bot-turn-empty-lead-first-play',
    turnMs: 30_000,
    turnLeftMs: 25_000,
    currentTurn: 'p2',
    lastPlay: null,
    isFirstPlayOfGame: true,
    selectedIds: [] as string[],
    stagedCards: [] as string[],
    transfers: [] as Array<{ from: string; to: string; amount: number; reason: 'breaker-on-2' }>,
    version: 1,
  },
  {
    label: 'my-turn-empty-lead-first-play',
    turnMs: 30_000,
    turnLeftMs: 25_000,
    currentTurn: 'p1',
    lastPlay: null,
    isFirstPlayOfGame: true,
    selectedIds: [] as string[],
    stagedCards: [] as string[],
    transfers: [] as Array<{ from: string; to: string; amount: number; reason: 'breaker-on-2' }>,
    version: 2,
  },
  {
    label: 'bot-turn-single-last-play',
    turnMs: 30_000,
    turnLeftMs: 20_000,
    currentTurn: 'p3',
    lastPlay: {
      player: 'p2',
      cards: ['4S'],
      comboKind: 'single' as const,
      length: 1,
    },
    isFirstPlayOfGame: false,
    selectedIds: [] as string[],
    stagedCards: [] as string[],
    transfers: [] as Array<{ from: string; to: string; amount: number; reason: 'breaker-on-2' }>,
    version: 3,
  },
  {
    label: 'my-turn-long-prompt-pair-last-play',
    turnMs: 30_000,
    turnLeftMs: 18_000,
    currentTurn: 'p1',
    lastPlay: {
      player: 'p4',
      cards: ['9S', '9C', '9D'],
      comboKind: 'triple' as const,
      length: 3,
    },
    isFirstPlayOfGame: false,
    selectedIds: [] as string[],
    stagedCards: [] as string[],
    transfers: [] as Array<{ from: string; to: string; amount: number; reason: 'breaker-on-2' }>,
    version: 4,
  },
  {
    label: 'bot-turn-with-breaker-bonus',
    turnMs: 30_000,
    turnLeftMs: 12_000,
    currentTurn: 'p4',
    lastPlay: {
      player: 'p3',
      cards: ['5S', '6C', '7D', '8H', '9S'],
      comboKind: 'run' as const,
      length: 5,
    },
    isFirstPlayOfGame: false,
    selectedIds: [] as string[],
    stagedCards: [] as string[],
    transfers: [{ from: 'p2', to: 'p3', amount: 2, reason: 'breaker-on-2' as const }],
    version: 4,
  },
];

type ScreenState = (typeof SCREEN_STATES)[number] & {
  rejectAction?: boolean;
  knockedOut?: boolean;
  finished?: boolean;
  passed?: string[];
  hand?: string[];
  pile?: NonNullable<(typeof SCREEN_STATES)[number]['lastPlay']>[];
  earlierPlays?: NonNullable<(typeof SCREEN_STATES)[number]['lastPlay']>[];
  playerNames?: Record<string, string>;
};

async function renderThirteenState(
  page: Page,
  state: ScreenState,
  init: boolean,
): Promise<LayoutSnapshot> {
  if (init) {
    await page.goto('/');
    await page.locator('footer').waitFor();
  }

  return page.evaluate(
    async ({ state: s, init: isInit }) => {
      const win = window as unknown as {
        __pgRoot?: { render: (node: import('react').ReactNode) => void };
        __pgCreateElement?: typeof import('react').createElement;
        __pgFooterClass?: string;
        __pgScreen?: typeof import('../src/thirteen/ThirteenScreen.js').ThirteenScreen;
      };

      if (isInit || !win.__pgRoot || !win.__pgCreateElement || !win.__pgScreen) {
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

        // The app's own footer classes, read before this root replaces the page: a copy drifts.
        const footerClass = document.querySelector('footer')?.className;
        if (!footerClass) {
          throw new Error('App footer not found');
        }
        win.__pgFooterClass = footerClass;

        const reactUrl = extractImport(screenJs, /from\s+["']([^"']*\/react\.js[^"']*)["']/);
        const reactDomUrl = extractImport(
          mainJs,
          /from\s+["']([^"']*react-dom_client\.js[^"']*)["']/,
        );

        const reactMod = (await import(/* @vite-ignore */ reactUrl)) as {
          default?: typeof import('react');
          createElement?: typeof import('react').createElement;
        };
        const reactDomMod = (await import(/* @vite-ignore */ reactDomUrl)) as {
          default?: typeof import('react-dom/client');
          createRoot?: typeof import('react-dom/client').createRoot;
        };
        const screenUrl = '/src/thirteen/ThirteenScreen.tsx';
        const screenMod = (await import(/* @vite-ignore */ screenUrl)) as {
          ThirteenScreen: typeof import('../src/thirteen/ThirteenScreen.js').ThirteenScreen;
        };

        const createElement = reactMod.default?.createElement ?? reactMod.createElement;
        const createRoot = reactDomMod.default?.createRoot ?? reactDomMod.createRoot;
        const rootEl = document.getElementById('root');
        if (!createElement || !createRoot || !rootEl) {
          throw new Error('Failed to initialize React root');
        }

        win.__pgCreateElement = createElement;
        win.__pgScreen = screenMod.ThirteenScreen;
        win.__pgRoot = createRoot(rootEl);
      }

      const h = win.__pgCreateElement!;
      const room = {
        code: 'ABCD',
        gameId: 'thirteen',
        host: 'p1',
        started: true,
        version: s.version,
        turnMs: s.turnMs,
        turnLeftMs: s.turnLeftMs,
        players: [
          { id: 'p1', name: 'Alice', connected: true, isBot: false },
          { id: 'p2', name: s.playerNames?.p2 ?? 'Bot 1', connected: true, isBot: true },
          { id: 'p3', name: 'Bot 2', connected: true, isBot: true },
          { id: 'p4', name: 'Christopher', connected: true, isBot: true },
        ],
      };

      const view = {
        players: ['p1', 'p2', 'p3', 'p4'],
        hand: s.finished
          ? []
          : (s.hand ?? [
              '3S',
              '4C',
              '5D',
              '6H',
              '7S',
              '8C',
              '9D',
              '10H',
              'JS',
              'QC',
              'KD',
              'AH',
              '2S',
            ]),
        // The opening deal is 13 each, the tallest the side seats get.
        handCounts: s.isFirstPlayOfGame
          ? { p1: 13, p2: 13, p3: 13, p4: 13 }
          : { p1: s.finished ? 0 : 13, p2: 12, p3: 10, p4: s.knockedOut ? 0 : 9 },
        currentTurn: s.currentTurn,
        trickLeader: s.lastPlay?.player ?? 'p1',
        lastPlay: s.lastPlay,
        passed: s.passed ?? [],
        finishedOrder: s.finished ? ['p1'] : s.knockedOut ? ['p4'] : [],
        knockedOut: s.knockedOut ? ['p1'] : [],
        hasPlayed: { p1: !s.knockedOut, p2: true, p3: true, p4: true },
        isFirstPlayOfGame: s.isFirstPlayOfGame,
        instantWins: {},
        rankings: null,
        transfers: s.transfers,
        history: [],
        pile: s.pile ?? (s.lastPlay ? [s.lastPlay] : []),
        earlierPlays: s.earlierPlays ?? [],
        pointDeltas: null,
        payments: [],
        over: false,
      };

      // Mirror RoomPage's wrapper structure (single top bar + ThirteenScreen + footer)
      win.__pgRoot!.render(
        h(
          'div',
          null,
          h(
            'main',
            {
              className:
                'mx-auto flex w-full flex-col gap-1.5 px-3 py-1.5 sm:px-6 sm:py-2 max-w-5xl xl:max-w-[96rem]',
            },
            h(
              'div',
              { className: 'flex items-center justify-between gap-2' },
              h(
                'header',
                { className: 'flex items-center' },
                h(
                  'a',
                  {
                    href: '/',
                    className:
                      'inline-flex min-h-[44px] items-center gap-2 px-1.5 -ml-1.5 font-display text-lg font-bold text-[#eef0ff]',
                  },
                  'Party Games',
                ),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className:
                    'inline-flex min-h-[44px] items-center justify-center rounded-[12px] px-3.5 text-sm font-semibold text-[#eef0ff]',
                },
                'Quit to lobby',
              ),
            ),
            h(win.__pgScreen!, {
              room,
              playerId: 'p1',
              view,
              version: s.version,
              onAction: async () =>
                s.rejectAction
                  ? { ok: false, errorMessage: 'This play was rejected. Please try again.' }
                  : { ok: true },
            }),
          ),
          h(
            'footer',
            { className: win.__pgFooterClass },
            'Points are for fun only and have no cash value.',
          ),
        ),
      );

      // Wait for React commit, fade-in animation (initial mount), and ResizeObserver frames
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      await new Promise((r) => setTimeout(r, isInit ? 320 : 120));

      const screenEl = document.querySelector<HTMLElement>('[data-testid="thirteen-screen"]');
      const headerEl = screenEl?.firstElementChild as HTMLElement | null;
      const tableEl = document.querySelector<HTMLElement>('[data-testid="card-table"]');
      const handEl = document.querySelector<HTMLElement>('[data-testid="card-hand"]');
      const trayEl = document.querySelector<HTMLElement>('[data-testid="staging-tray"]');
      const passBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        /^Pass( — no legal play)?$/.test(b.textContent?.trim() ?? ''),
      );
      const playBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        /^Play/.test(b.textContent?.trim() ?? ''),
      );
      const preMoveRow = passBtn?.parentElement?.nextElementSibling as HTMLElement | null;

      const handRect = handEl?.getBoundingClientRect();
      const passRect = passBtn?.getBoundingClientRect();
      const playRect = playBtn?.getBoundingClientRect();
      const trayRect = trayEl?.getBoundingClientRect();
      const headerRect = headerEl?.getBoundingClientRect();
      const tableRect = tableEl?.getBoundingClientRect();

      return {
        label: s.label,
        handTop: Math.round((handRect?.top ?? 0) + window.scrollY),
        handBottom: Math.round((handRect?.bottom ?? 0) + window.scrollY),
        passTop: Math.round((passRect?.top ?? 0) + window.scrollY),
        playTop: Math.round((playRect?.top ?? 0) + window.scrollY),
        preMoveRowHeight: Math.round(preMoveRow?.getBoundingClientRect().height ?? 0),
        trayTop: Math.round((trayRect?.top ?? 0) + window.scrollY),
        trayHeight: Math.round(trayRect?.height ?? 0),
        headerHeight: Math.round(headerRect?.height ?? 0),
        tableTop: Math.round((tableRect?.top ?? 0) + window.scrollY),
        docScrollHeight: document.documentElement.scrollHeight,
        viewportHeight: window.innerHeight,
        docOverflowX: document.documentElement.scrollWidth > window.innerWidth,
      };
    },
    { state, init },
  );
}

async function measureLayout(page: Page, label: string): Promise<LayoutSnapshot> {
  return page.evaluate((snapshotLabel) => {
    const screenEl = document.querySelector<HTMLElement>('[data-testid="thirteen-screen"]');
    const headerEl = screenEl?.firstElementChild as HTMLElement | null;
    const tableEl = document.querySelector<HTMLElement>('[data-testid="card-table"]');
    const handEl = document.querySelector<HTMLElement>('[data-testid="card-hand"]');
    const trayEl = document.querySelector<HTMLElement>('[data-testid="staging-tray"]');
    const passBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      /^Pass( — no legal play)?$/.test(b.textContent?.trim() ?? ''),
    );
    const playBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      /^Play/.test(b.textContent?.trim() ?? ''),
    );
    const preMoveRow = passBtn?.parentElement?.nextElementSibling as HTMLElement | null;

    const handRect = handEl?.getBoundingClientRect();
    const passRect = passBtn?.getBoundingClientRect();
    const playRect = playBtn?.getBoundingClientRect();
    const trayRect = trayEl?.getBoundingClientRect();
    const headerRect = headerEl?.getBoundingClientRect();
    const tableRect = tableEl?.getBoundingClientRect();

    return {
      label: snapshotLabel,
      handTop: Math.round((handRect?.top ?? 0) + window.scrollY),
      handBottom: Math.round((handRect?.bottom ?? 0) + window.scrollY),
      passTop: Math.round((passRect?.top ?? 0) + window.scrollY),
      playTop: Math.round((playRect?.top ?? 0) + window.scrollY),
      preMoveRowHeight: Math.round(preMoveRow?.getBoundingClientRect().height ?? 0),
      trayTop: Math.round((trayRect?.top ?? 0) + window.scrollY),
      trayHeight: Math.round(trayRect?.height ?? 0),
      headerHeight: Math.round(headerRect?.height ?? 0),
      tableTop: Math.round((tableRect?.top ?? 0) + window.scrollY),
      docScrollHeight: document.documentElement.scrollHeight,
      viewportHeight: window.innerHeight,
      docOverflowX: document.documentElement.scrollWidth > window.innerWidth,
    };
  }, label);
}

test('passed hand header remains stable and fits when all cards are selected', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await renderThirteenState(page, { ...SCREEN_STATES[1]!, passed: ['p1'] }, true);
  const title = page.getByRole('heading', { name: 'Your hand (13)' });
  const row = title.locator('../..');
  await row.evaluate((node) => ((node as HTMLElement).style.maxWidth = '320px'));
  const toggle = page.getByRole('button', { name: 'Options' });
  const before = (await toggle.boundingBox())!;
  const toggleYBefore = await toggle.evaluate(
    (node) => node.getBoundingClientRect().y + window.scrollY,
  );
  const hand = page.getByTestId('card-hand');
  const handYBefore = await hand.evaluate(
    (node) => node.getBoundingClientRect().y + window.scrollY,
  );
  const cards = page.locator('[data-testid="card-hand-track"] button[data-card-id]');
  for (let i = 0; i < 13; i++) await cards.nth(i).click();
  const clear = page.getByRole('button', { name: 'Clear (13)' });
  const after = (await toggle.boundingBox())!;
  expect(after.x).toBe(before.x);
  expect(await toggle.evaluate((node) => node.getBoundingClientRect().y + window.scrollY)).toBe(
    toggleYBefore,
  );
  expect(await hand.evaluate((node) => node.getBoundingClientRect().y + window.scrollY)).toBe(
    handYBefore,
  );
  const rowBox = (await row.boundingBox())!;
  const boxes = await Promise.all(
    [title, row.getByText('Passed', { exact: true }), clear, toggle].map((item) =>
      item.boundingBox(),
    ),
  );
  for (const [i, box] of boxes.entries()) {
    expect(box).not.toBeNull();
    const a = box!;
    expect(a.x).toBeGreaterThanOrEqual(rowBox.x);
    expect(a.x + a.width).toBeLessThanOrEqual(rowBox.x + rowBox.width);
    for (const b of boxes.slice(i + 1)) {
      expect(
        Math.min(a.x + a.width, b!.x + b!.width) > Math.max(a.x, b!.x) &&
          Math.min(a.y + a.height, b!.y + b!.height) > Math.max(a.y, b!.y),
      ).toBe(false);
    }
  }
  expect(after.height).toBeGreaterThanOrEqual(44);
  expect((await clear.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

const PASSED_PROMPT_CASES = [
  {
    name: 'with a legal top breaker',
    // A 2 on the pile lets the passed player's top breaker play.
    play: { player: 'p2', cards: ['2H'], comboKind: 'single' as const, length: 1 },
    hand: ['3S', '3C', '4S', '4C', '5S', '5C', '6S', '6C', 'JS', 'QC', 'KD', 'AH', '2S'],
    prompt: 'Your turn — play only 4 consecutive pairs (top breaker), or pass',
    passNoLegalPlay: false,
  },
  {
    name: 'with no legal breaker',
    play: { player: 'p2', cards: ['4S'], comboKind: 'single' as const, length: 1 },
    hand: undefined,
    prompt: 'Nothing in your hand can play, so pass',
    passNoLegalPlay: true,
  },
];

for (const width of [320, 390]) {
  for (const testCase of PASSED_PROMPT_CASES) {
    test(`shows the passed-player prompt ${testCase.name} without shifting controls at ${width}px`, async ({
      browser,
    }) => {
      const context = await browser.newContext({
        viewport: { width, height: 844 },
        reducedMotion: 'reduce',
      });
      const page = await context.newPage();
      try {
        const state: ScreenState = {
          ...SCREEN_STATES[2]!,
          currentTurn: 'p1',
          ...(testCase.hand ? { hand: testCase.hand } : {}),
          playerNames: { p2: 'AlexandertheVeryLongPlay' },
          lastPlay: testCase.play,
          pile: [testCase.play],
        };
        const before = await renderThirteenState(page, state, true);
        const after = await renderThirteenState(page, { ...state, passed: ['p1'] }, false);
        await expect(page.getByTestId('pre-move-notice')).toBeEmpty();
        const reason = page.getByTestId('play-disabled-reason');
        await expect(reason).toHaveText(testCase.prompt);
        if (testCase.passNoLegalPlay) {
          await expect(page.getByRole('button', { name: 'Pass — no legal play' })).toBeVisible();
        }
        const dimensions = await reason.evaluate((el) => ({
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
        }));
        expect(dimensions.scrollHeight).toBeLessThanOrEqual(dimensions.clientHeight);
        for (const key of ['handTop', 'handBottom', 'passTop', 'playTop'] as const)
          expect(after[key]).toBe(before[key]);
      } finally {
        await context.close();
      }
    });
  }
}

for (const viewport of [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test(`hand, action buttons, and staging tray keep fixed positions across turns at ${viewport.width}x${viewport.height}`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();

    try {
      const snapshots: LayoutSnapshot[] = [];
      for (let i = 0; i < SCREEN_STATES.length; i++) {
        snapshots.push(await renderThirteenState(page, SCREEN_STATES[i]!, i === 0));
      }

      // Compare the tray with one queued stage and with a larger queue.
      await page
        .locator('[data-testid="card-hand-track"] button[data-card-id="3S"]')
        .click({ position: { x: 8, y: 24 } });
      await page.getByRole('button', { name: 'Stage pre-move' }).click();
      await expect(page.locator('[data-testid="staging-tray"] [data-card-id]')).toHaveCount(1);
      snapshots.push(await measureLayout(page, 'staged-1-card-fresh'));

      // Stage 5 cards while waiting (would wrap inside the desktop tray without fixed overflow)
      for (const cardId of ['4C', '5D', '6H', '7S']) {
        await page
          .locator(`[data-testid="card-hand-track"] button[data-card-id="${cardId}"]`)
          .click({ position: { x: 8, y: 24 } });
      }
      await page.getByRole('button', { name: 'Stage pre-move' }).click();
      await expect(page.getByTestId('staging-tray')).toHaveAttribute('data-stale', 'false');
      await expect(page.locator('[data-testid="staging-tray"] [data-card-id]')).toHaveCount(5);
      await page.waitForTimeout(120);
      snapshots.push(await measureLayout(page, 'staged-5-cards-fresh'));

      // A missed board update cancels the pre-move while preserving the tray layout.
      const cancelledState = {
        ...SCREEN_STATES[3]!,
        label: 'staged-5-cards-cancelled',
        version: 6,
      };
      await renderThirteenState(page, cancelledState, false);
      await expect(page.getByTestId('staging-tray')).toHaveAttribute('data-stale', 'false');
      await expect(page.getByTestId('staging-tray')).toContainText('missed a table update');
      await expect(page.locator('[data-testid="staging-tray"] [data-card-id]')).toHaveCount(0);
      snapshots.push(await measureLayout(page, 'staged-5-cards-cancelled'));

      const baseline = snapshots[0]!;
      for (const snap of snapshots) {
        expect(snap.docOverflowX, `${snap.label}: horizontal overflow`).toBe(false);
        expect(snap.headerHeight, `${snap.label}: headerHeight`).toBe(baseline.headerHeight);
        expect(snap.tableTop, `${snap.label}: tableTop`).toBe(baseline.tableTop);
        expect(snap.handTop, `${snap.label}: handTop`).toBe(baseline.handTop);
        expect(snap.handBottom, `${snap.label}: handBottom`).toBe(baseline.handBottom);
        expect(snap.passTop, `${snap.label}: passTop`).toBe(baseline.passTop);
        expect(snap.playTop, `${snap.label}: playTop`).toBe(baseline.playTop);
        expect(snap.preMoveRowHeight, `${snap.label}: preMoveRowHeight`).toBe(
          baseline.preMoveRowHeight,
        );
        expect(snap.trayTop, `${snap.label}: trayTop`).toBe(baseline.trayTop);
        const trayBaseline =
          snap.label.startsWith('staged-') && snap.label.endsWith('-fresh')
            ? snapshots.find((item) => item.label === 'staged-1-card-fresh')!
            : baseline;
        expect(snap.trayHeight, `${snap.label}: trayHeight`).toBe(trayBaseline.trayHeight);

        if (viewport.width === 1280 && viewport.height === 800) {
          expect(
            snap.docScrollHeight,
            `${snap.label}: must fit 1280x800 without vertical scroll`,
          ).toBeLessThanOrEqual(viewport.height);
        }
      }

      const checkPositions = async (label: string) => {
        const snap = await measureLayout(page, label);
        expect(snap.docOverflowX, `${label}: horizontal overflow`).toBe(false);
        for (const key of ['handTop', 'handBottom', 'passTop', 'playTop'] as const) {
          expect(snap[key], `${label}: ${key}`).toBe(baseline[key]);
        }
        if (viewport.width === 1280) {
          expect(snap.docScrollHeight, `${label}: vertical overflow`).toBeLessThanOrEqual(
            viewport.height,
          );
        }
      };

      const bonusState = SCREEN_STATES[4]!;
      for (const [i, transfers] of [[], bonusState.transfers].entries()) {
        const label = i === 0 ? 'action-error' : 'bonus-plus-action-error';
        await renderThirteenState(
          page,
          {
            ...bonusState,
            label,
            currentTurn: 'p1',
            transfers,
            rejectAction: true,
            version: 7 + i,
          },
          false,
        );
        if (i === 1) await expect(page.getByText(/Breaker bonus:/)).toBeVisible();
        await page.getByRole('button', { name: 'Pass' }).click();
        await expect(page.getByTestId('thirteen-action-error')).toHaveText(
          'This play was rejected. Please try again.',
        );
        if (i === 1) await expect(page.getByText(/Breaker bonus:/)).toHaveCount(0);
        await checkPositions(label);
      }

      const activeHandWidth = (await page.getByTestId('card-hand').boundingBox())!.width;
      for (const [i, label] of (['knocked-out', 'finished'] as const).entries()) {
        const knockedOut = label === 'knocked-out';
        await renderThirteenState(
          page,
          {
            ...bonusState,
            label,
            version: 9 + i,
            knockedOut,
            finished: !knockedOut,
          },
          false,
        );
        await expect(page.getByTestId('thirteen-self-status')).toContainText(
          knockedOut ? 'Knocked out' : 'You finished #1',
        );
        await expect(page.getByRole('button', { name: 'Pass' })).toBeDisabled();
        await expect(page.getByRole('button', { name: 'Play' })).toBeDisabled();
        await expect(page.getByTestId('staging-tray')).toHaveCount(0);
        if (viewport.width === 1280) {
          expect((await page.getByTestId('card-hand').boundingBox())!.width).toBeCloseTo(
            activeHandWidth,
            0,
          );
        }
        await checkPositions(label);
      }

      if (viewport.width === 360) {
        const cards = ['3H', '4H', '5H', '6D', '7H', '8H', '9H', '10D', 'JH', 'QH', 'KH', 'AD'];
        await renderThirteenState(
          page,
          {
            ...bonusState,
            label: 'twelve-card-run',
            version: 11,
            lastPlay: { player: 'p3', cards, comboKind: 'run', length: cards.length },
          },
          false,
        );
        const lastPlay = page.getByTestId('thirteen-last-play');
        const renderedCards = lastPlay.locator('[data-card-id]');
        await expect(renderedCards).toHaveCount(12);
        expect(
          await renderedCards.evaluateAll(
            (nodes) => new Set(nodes.map((node) => (node as HTMLElement).offsetTop)).size,
          ),
        ).toBe(1);
        await checkPositions('twelve-card-run');
      }
    } finally {
      await context.close();
    }
  });
}

for (const viewport of [
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
]) {
  test(`fits ${viewport.width}x${viewport.height} desktop without page scroll`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();

    try {
      const snap = await renderThirteenState(page, SCREEN_STATES[3]!, true);
      expect(snap.docOverflowX).toBe(false);
      expect(snap.docScrollHeight).toBeLessThanOrEqual(viewport.height);
    } finally {
      await context.close();
    }
  });
}

for (const viewport of [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test(`hand cards fit without overlap at ${viewport.width}x${viewport.height}`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    try {
      await renderThirteenState(page, SCREEN_STATES[3]!, true);
      const cards = page.locator('[data-testid="card-hand-track"] button[data-card-id]');
      await expect(cards).toHaveCount(13);
      const check = async () => {
        const boxes = await cards.evaluateAll((nodes) =>
          nodes.map((node) => {
            const r = node.getBoundingClientRect();
            return {
              left: r.left,
              right: r.right,
              top: r.top,
              bottom: r.bottom,
              width: r.width,
              height: r.height,
            };
          }),
        );
        for (const [i, a] of boxes.entries()) {
          expect(a.width).toBeGreaterThanOrEqual(44);
          expect(a.height).toBeGreaterThanOrEqual(44);
          for (const b of boxes.slice(i + 1)) {
            expect(
              Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.1 &&
                Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.1,
            ).toBe(false);
          }
        }
        expect(new Set(boxes.map((box) => Math.round(box.top))).size).toBe(
          viewport.width === 1280 ? 1 : 2,
        );
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
      };
      await check();
      for (const index of [0, 2, 8, 10]) await cards.nth(index).click();
      await page.waitForTimeout(200);
      // Selected cards are lifted, so compare their boxes independently of row count.
      const boxes = await cards.evaluateAll((nodes) =>
        nodes.map((node) => {
          const r = node.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
        }),
      );
      for (const [i, a] of boxes.entries())
        for (const b of boxes.slice(i + 1)) {
          expect(
            Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.1 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.1,
          ).toBe(false);
        }
      if (viewport.width !== 390) {
        const folder = fileURLToPath(new URL('./screenshots/', import.meta.url));
        await mkdir(folder, { recursive: true });
        await page.screenshot({
          path: `${folder}thirteen-hand-${viewport.width}.png`,
          fullPage: true,
        });
      }
    } finally {
      await context.close();
    }
  });
}

test('open plays panel stays above the hand across its entire surface', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 800 });
  const cards = ['5S', '6C', '7D', '8H', '9S'];
  const play = { player: 'p2', cards, comboKind: 'run' as const, length: cards.length };
  await renderThirteenState(
    page,
    {
      ...SCREEN_STATES[4]!,
      playerNames: { p2: 'WWWWWWWWWWWWWWWWWWWWWWWW' },
      lastPlay: play,
      pile: [play],
      earlierPlays: Array.from({ length: 13 }, () => play),
    },
    true,
  );
  const handCards = page.locator('[data-testid="card-hand-track"] button[data-card-id]');
  await expect(handCards).toHaveCount(13);
  await page.getByText('Plays', { exact: true }).click();
  const panel = page.getByTestId('thirteen-pile-inspector');
  await expect(panel).toBeVisible();
  const result = await panel.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const cards = Array.from(
      document.querySelectorAll('[data-testid="card-hand-track"] button[data-card-id]'),
    ).slice(9);
    const overlapsHand = cards.some((card) => {
      const r = card.getBoundingClientRect();
      return (
        Math.min(rect.right, r.right) > Math.max(rect.left, r.left) &&
        Math.min(rect.bottom, r.bottom) > Math.max(rect.top, r.top)
      );
    });
    const misses: string[] = [];
    const inCorner = (x: number, y: number) =>
      (x < rect.left + 8 || x > rect.right - 8) && (y < rect.top + 8 || y > rect.bottom - 8);
    for (let y = rect.top + 1; y < Math.min(rect.bottom, window.innerHeight); y += 2) {
      for (let x = rect.left + 1; x < rect.right; x += 2) {
        if (inCorner(x, y)) continue;
        if (!el.contains(document.elementFromPoint(x, y))) misses.push(`${x},${y}`);
      }
      if (
        !inCorner(rect.right - 1, y) &&
        !el.contains(document.elementFromPoint(rect.right - 1, y))
      )
        misses.push(`right edge,${y}`);
    }
    return { overlapsHand, misses: misses.slice(0, 5) };
  });
  expect(result.overlapsHand).toBe(true);
  expect(result.misses).toEqual([]);
});

test('keeps plays visible across a reset and honors throw origins and reduced motion', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const initial = SCREEN_STATES[1]!;
  const opponent = { player: 'p2', cards: ['4S'], comboKind: 'single' as const, length: 1 };
  const own = { player: 'p1', cards: ['5S'], comboKind: 'single' as const, length: 1 };
  await renderThirteenState(page, initial, true);
  await renderThirteenState(
    page,
    { ...initial, version: 2, lastPlay: opponent, pile: [opponent] },
    false,
  );
  const active = page.getByTestId('thirteen-last-play');
  await expect(active.locator('.pg-animate-play-to-center')).toHaveCount(1);
  expect(
    await active.evaluate((el) => getComputedStyle(el).getPropertyValue('--pg-play-from-x')),
  ).not.toBe('0px');
  await renderThirteenState(
    page,
    { ...initial, version: 3, lastPlay: own, pile: [opponent, own] },
    false,
  );
  await expect(
    page.getByTestId('thirteen-older-plays').locator('[data-trick="current"]'),
  ).toHaveCount(1);
  expect(
    parseFloat(
      await active.evaluate((el) => getComputedStyle(el).getPropertyValue('--pg-play-from-y')),
    ),
  ).toBeGreaterThan(0);
  const older = page.getByTestId('thirteen-older-plays');
  const playsControl = page.getByText('Plays', { exact: true });
  const overlaps = (
    a: { x: number; y: number; width: number; height: number },
    b: { x: number; y: number; width: number; height: number },
  ) =>
    Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) &&
    Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);
  const olderBox = (await older.boundingBox())!;
  const playsBox = (await playsControl.boundingBox())!;
  expect(overlaps(olderBox, (await page.getByTestId('thirteen-played-line').boundingBox())!)).toBe(
    false,
  );
  for (const plate of await page.getByTestId('opponent-name').all()) {
    const box = (await plate.boundingBox())!;
    expect(overlaps(olderBox, box)).toBe(false);
    expect(overlaps(playsBox, box)).toBe(false);
  }
  expect(
    overlaps(playsBox, (await page.getByTestId('thirteen-turn-indicator').boundingBox())!),
  ).toBe(false);
  await page.getByText('Plays', { exact: true }).click();
  await expect(page.getByText('Bot 1: 4 of spades')).toBeVisible();
  const panel = page.getByTestId('thirteen-pile-inspector');
  await expect(panel).toBeVisible();
  const panelBox = (await panel.boundingBox())!;
  expect(panelBox.x).toBeGreaterThanOrEqual(0);
  expect(panelBox.y).toBeGreaterThanOrEqual(0);
  expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(320);
  expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(800);
  await renderThirteenState(
    page,
    { ...initial, version: 4, lastPlay: null, pile: [], earlierPlays: [opponent, own] },
    false,
  );
  await expect(page.getByText('Earlier plays')).toBeVisible();
  await expect(page.getByText('Bot 1: 4 of spades')).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await renderThirteenState(
    page,
    { ...initial, version: 5, lastPlay: opponent, pile: [opponent], earlierPlays: [own] },
    false,
  );
  const duration = await active
    .locator('.pg-animate-play-to-center')
    .first()
    .evaluate((el) => getComputedStyle(el).animationDuration);
  expect(parseFloat(duration)).toBeLessThan(0.01);
});

test('fits a long active play and trick-ending throw at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const initial = { ...SCREEN_STATES[1]!, isFirstPlayOfGame: false, currentTurn: 'p1' };
  const older = { player: 'p2', cards: ['4S'], comboKind: 'single' as const, length: 1 };
  const cards = ['3H', '4H', '5H', '6D', '7H', '8H', '9H', '10D', 'JH', 'QH', 'KH', 'AD'];
  const run = { player: 'p1', cards, comboKind: 'run' as const, length: cards.length };
  await renderThirteenState(page, { ...initial, lastPlay: run, pile: [older, run] }, true);

  const assertCardsFit = async (testId: string, checkExposure: boolean) => {
    const row = page.getByTestId(testId);
    await expect(row.locator('[data-card-id]')).toHaveCount(12);
    const geometry = await row.evaluate((el) => {
      const table = document
        .querySelector('[data-testid="thirteen-table"]')!
        .getBoundingClientRect();
      const cards = Array.from(el.querySelectorAll('[data-card-id]'), (card) => {
        const rect = card.getBoundingClientRect();
        return { left: rect.left, right: rect.right };
      });
      return { left: table.left, right: table.right, cards };
    });
    for (const [index, card] of geometry.cards.entries()) {
      expect(card.left).toBeGreaterThanOrEqual(geometry.left - 0.5);
      expect(card.right).toBeLessThanOrEqual(geometry.right + 0.5);
      if (checkExposure && index > 0) {
        expect(card.left - geometry.cards[index - 1]!.left).toBeGreaterThanOrEqual(20);
      }
    }
  };

  await page
    .getByTestId('thirteen-last-play')
    .locator('[data-card-id]')
    .evaluateAll((nodes) => {
      for (const node of nodes) for (const animation of node.getAnimations()) animation.finish();
    });
  await assertCardsFit('thirteen-last-play', true);

  await page.addStyleTag({
    content: '[data-testid="thirteen-ending-throw"] * { animation-play-state: paused !important; }',
  });
  await renderThirteenState(
    page,
    {
      ...initial,
      version: 2,
      lastPlay: null,
      pile: [],
      earlierPlays: [older, run],
      finished: true,
    },
    false,
  );
  const throwCards = page.getByTestId('thirteen-ending-throw').locator('[data-card-id]');
  await expect(throwCards).toHaveCount(12);
  await throwCards.evaluateAll((nodes) => {
    for (const node of nodes)
      for (const animation of node.getAnimations()) {
        animation.pause();
        animation.currentTime = 259;
      }
  });
  await assertCardsFit('thirteen-ending-throw', false);
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test(`explains a cleared pile without shifting controls at ${viewport.width} with reduced motion`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    const page = await context.newPage();
    try {
      const play = { player: 'p2', cards: ['4S'], comboKind: 'single' as const, length: 1 };
      const before = await renderThirteenState(
        page,
        {
          ...SCREEN_STATES[2]!,
          currentTurn: 'p3',
          playerNames: { p2: 'AlexandertheVeryLongPlay' },
          lastPlay: play,
          pile: [play],
        },
        true,
      );
      const after = await renderThirteenState(
        page,
        {
          ...SCREEN_STATES[2]!,
          version: 4,
          currentTurn: 'p2',
          playerNames: { p2: 'AlexandertheVeryLongPlay' },
          lastPlay: null,
          pile: [],
          earlierPlays: [play],
        },
        false,
      );
      await expect(page.locator('p[data-table-info]')).toHaveText(
        'Pile cleared. AlexandertheVeryLongPlay leads next: everyone else passed on their single.',
      );
      await expect(page.locator('p[data-table-info]')).toBeVisible();
      for (const key of ['handTop', 'handBottom', 'passTop', 'playTop'] as const)
        expect(after[key]).toBe(before[key]);
      expect(after.docOverflowX).toBe(false);
    } finally {
      await context.close();
    }
  });
}
