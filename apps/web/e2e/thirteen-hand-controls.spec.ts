import { expect, test, type Page } from '@playwright/test';
import type { LobbyInfo } from '@party-games/platform';
import type { ThirteenView } from '@party-games/thirteen';
import type { GameViewPayload } from '../src/games/types.js';

const players: LobbyInfo['players'] = [
  { id: 'p1', name: 'Alice', connected: true, isBot: false },
  { id: 'p2', name: 'Bob', connected: true, isBot: true },
  { id: 'p3', name: 'Cara', connected: true, isBot: false },
  { id: 'p4', name: 'Dan', connected: true, isBot: false },
];

const FOUR_PAIR_HAND = ['3S', '3C', '4S', '4C', '5S', '5C', '6S', '6C'];

function makeView(overrides: Partial<ThirteenView> = {}): ThirteenView {
  return {
    players: ['p1', 'p2', 'p3', 'p4'],
    hand: FOUR_PAIR_HAND,
    handCounts: { p1: FOUR_PAIR_HAND.length, p2: 8, p3: 9, p4: 7 },
    currentTurn: 'p1',
    trickLeader: 'p3',
    lastPlay: { player: 'p3', cards: ['2H'], comboKind: 'single', length: 1 },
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

interface RecordedAction {
  type: string;
  cards?: string[];
}

async function mountMockedThirteen(
  page: Page,
  view: ThirteenView,
  options: { hints?: boolean } = {},
): Promise<RecordedAction[]> {
  const actions: RecordedAction[] = [];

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
      if (!Array.isArray(event)) return;
      if (event[0] === 'room:reconnect') {
        const room: LobbyInfo = {
          code: 'ABCD',
          gameId: 'thirteen',
          host: 'p1',
          started: true,
          version: 2,
          gameNumber: 1,
          players,
        };
        socket.send('42' + JSON.stringify(['room:state', room]));
        const payload: GameViewPayload = { version: room.version, view };
        socket.send('42' + JSON.stringify(['game:view', payload]));
        socket.send('43' + match[1] + JSON.stringify([{ ok: true, code: 'ABCD', playerId: 'p1' }]));
      } else if (event[0] === 'game:action') {
        const payload = event[1] as { action?: RecordedAction };
        if (payload?.action) {
          actions.push(payload.action);
        }
        socket.send('43' + match[1] + JSON.stringify([{ ok: true }]));
      }
    });
  });

  await page.addInitScript(
    ({ hints }) => {
      localStorage.setItem(
        'party-games:seat',
        JSON.stringify([{ code: 'ABCD', name: 'Alice', seatToken: 'fixture-seat' }]),
      );
      localStorage.setItem('party-games-thirteen-beginner-hints', String(Boolean(hints)));
    },
    { hints: options.hints },
  );

  await page.goto('/r/ABCD');
  await expect(page.getByTestId('thirteen-last-play')).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      document.getAnimations().map((animation) => animation.finished.catch(() => {})),
    );
  });
  return actions;
}

const previous = { player: 'p2', cards: ['4S'], comboKind: 'single' as const, length: 1 };
const active = { player: 'p3', cards: ['5S'], comboKind: 'single' as const, length: 1 };
const view = makeView({ currentTurn: 'p2', lastPlay: active, pile: [previous, active] });

test.describe('hand controls on touch', () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true });

  test('options and empty felt work by touch while other areas preserve selection', async ({
    page,
  }) => {
    await mountMockedThirteen(page, view);
    const cards = page.locator('[data-testid="card-hand-track"] button[data-card-id]');
    await cards.first().tap();
    await page.getByTestId('thirteen-table').tap({ position: { x: 5, y: 5 } });
    await expect(page.getByRole('button', { name: 'Clear (1)' })).toHaveCount(0);
    await cards.first().tap();
    await page.getByTestId('thirteen-older-plays').locator('[data-card-id]').first().tap();
    await expect(page.getByRole('button', { name: 'Clear (1)' })).toBeVisible();
    await page.getByRole('button', { name: 'Options' }).tap();
    await page.getByRole('button', { name: 'Suit' }).tap();
    await page.getByRole('button', { name: 'Raise cards' }).tap();
    await page.getByRole('button', { name: 'Beginner hints' }).tap();
    await expect(page.getByRole('button', { name: 'Beginner hints' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByText('Plays', { exact: true }).tap();
    await page.getByTestId('thirteen-pile-inspector').getByText('This pile').tap();
    await page.getByTestId('player-seat').first().tap();
    await page.getByTestId('thirteen-last-play').locator('[data-card-id]').first().tap();
    await page.getByTestId('staging-tray').tap();
    await expect(page.getByRole('button', { name: 'Clear (1)' })).toBeVisible();
    await page.getByText('Plays', { exact: true }).tap();
    await page.getByRole('button', { name: 'Clear (1)' }).tap();
    await expect(page.getByRole('button', { name: 'Clear (1)' })).toHaveCount(0);
  });
});

test('keyboard can open options, arrange cards, toggle hints and clear', async ({ page }) => {
  await mountMockedThirteen(page, view);
  async function reach(name: string) {
    for (let i = 0; i < 100; i++) {
      if (
        await page
          .getByRole('button', { name, exact: true })
          .evaluate((node) => node === document.activeElement)
      )
        return;
      await page.keyboard.press('Tab');
    }
    throw new Error(`Could not focus ${name}`);
  }
  await reach('Options');
  await page.keyboard.press('Enter');
  await reach('Suit');
  await page.keyboard.press('Enter');
  await reach('3 of spades');
  await page.keyboard.press('Space');
  await page.keyboard.press('Shift+ArrowRight');
  await reach('Beginner hints');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Beginner hints' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await reach('Clear (1)');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Clear (1)' })).toHaveCount(0);
});

test('dragging a selected card onto felt keeps selection', async ({ page }) => {
  await mountMockedThirteen(page, view);
  const card = page.locator('[data-testid="card-hand-track"] button[data-card-id]').first();
  await card.click();
  const from = (await card.boundingBox())!;
  const felt = (await page.getByTestId('thirteen-table').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(felt.x + 5, felt.y + 5, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Clear (1)' })).toBeVisible();
});

test('clicking empty felt beside the top opponent clears selection on desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mountMockedThirteen(page, view);
  await page.locator('[data-testid="card-hand-track"] button[data-card-id]').first().click();
  await expect(page.getByRole('button', { name: 'Clear (1)' })).toBeVisible();
  const topWrapper = page.getByTestId('thirteen-opponents').locator(':scope > div').nth(1);
  await topWrapper.click({ position: { x: 5, y: 5 } });
  await expect(page.getByRole('button', { name: 'Clear (1)' })).toHaveCount(0);
});
