import {
  DEFAULT_THIRTEEN_CONFIG,
  THREE_OF_SPADES,
  classifyCombo,
  enumerateLegalPlays,
  parseCardId,
  type Card,
  type Combo,
} from '@party-games/thirteen';
import { expect, test, type Page } from '@playwright/test';

const MOBILE_VIEWPORT = { width: 390, height: 844 };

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

async function finishHand(players: Page[]): Promise<void> {
  for (let step = 0; step < 300; step++) {
    const snaps = await Promise.all(players.map((p) => readTurnSnapshot(p)));
    if (snaps.every((s) => s.over)) {
      return;
    }

    const activeIdx = snaps.findIndex((s) => !s.over && s.isMyTurn && s.version >= 0);
    if (activeIdx === -1) {
      await players[0]!.waitForTimeout(40);
      continue;
    }

    const activePage = players[activeIdx]!;
    const { version, isFirstPlay, hasPassed, handIds, lastPlayIds } = snaps[activeIdx]!;
    const prevCombo = parseComboFromIds(lastPlayIds);
    const legalPlays = enumerateLegalPlays(handIds, prevCombo, DEFAULT_THIRTEEN_CONFIG, {
      mustIncludeCard: isFirstPlay ? THREE_OF_SPADES : undefined,
      onlyTopBreaker: hasPassed,
    });

    if (legalPlays.length === 0) {
      await activePage.getByRole('button', { name: 'Pass' }).click();
    } else {
      const chosen = legalPlays[0]!;
      for (const card of chosen.cards) {
        await activePage
          .locator(`[data-testid="card-hand-track"] button[data-card-id="${card.id}"]`)
          .click({ position: { x: 8, y: 24 } });
      }
      const playButton = activePage.getByRole('button', { name: /^Play/ });
      await expect(playButton).toBeEnabled();
      await playButton.click();
    }

    await expect
      .poll(async () => {
        const next = await readTurnSnapshot(activePage);
        return next.over || next.version > version;
      })
      .toBe(true);
  }

  throw new Error('Timed out finishing Thirteen hand');
}

async function readNextDealNames(page: Page): Promise<string[]> {
  return await page
    .locator('[data-testid="thirteen-next-deal"] ol li')
    .evaluateAll((items) => items.map((li) => li.textContent?.replace(/\s+/g, ' ').trim() ?? ''));
}

test('results screen shows matching Next deal list for host, guest, and queued spectator', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const hostCtx = await browser.newContext();
  const guestCtx = await browser.newContext();
  const watcherCtx = await browser.newContext({ viewport: MOBILE_VIEWPORT });
  try {
    const host = await hostCtx.newPage();
    const guest = await guestCtx.newPage();
    const spectator = await watcherCtx.newPage();

    await host.goto('/');
    await host.getByTestId('game-card-thirteen').click();
    await host.getByLabel('Your name').fill('Alice');
    await host.getByRole('button', { name: 'Create room' }).click();
    await host.waitForURL(/\/r\/[A-Z]{4}$/);
    const code = host.url().match(/\/r\/([A-Z]{4})$/)![1]!;

    await guest.goto(host.url());
    await guest.getByLabel('Your name').fill('Bob');
    await guest.getByRole('button', { name: 'Join room' }).click();
    await expect(host.getByTestId('lobby-players')).toContainText('Bob');

    for (let i = 1; i <= 2; i++) {
      await host.getByRole('button', { name: 'Add bot' }).click();
      await expect(host.getByTestId('lobby-players')).toContainText(`Bot ${i}`);
    }

    await host.getByRole('button', { name: 'Start game' }).click();
    await expect(
      host.locator('[data-testid="thirteen-screen"], [data-testid="thirteen-game-over"]').first(),
    ).toBeVisible();
    await expect(
      guest.locator('[data-testid="thirteen-screen"], [data-testid="thirteen-game-over"]').first(),
    ).toBeVisible();

    await spectator.goto(host.url());
    await spectator.getByLabel('Your name').fill('Sam');
    await spectator.getByRole('button', { name: 'Watch' }).click();
    await expect(spectator.getByText('Spectating')).toBeVisible();

    await finishHand([host, guest]);

    for (const page of [host, guest, spectator]) {
      await expect(page.getByTestId('thirteen-game-over')).toBeVisible();
      await expect(page.getByTestId('thirteen-next-deal')).toBeVisible();
      await expect(page.getByTestId('thirteen-next-deal')).toContainText(code);
    }

    await spectator.getByLabel('Queue name').fill('Sam');
    await spectator.getByRole('button', { name: 'Join queue' }).click();
    await expect(host.getByRole('list', { name: 'Waiting queue' })).toContainText('Sam');

    await guest.getByRole('button', { name: 'Give up seat after this game' }).click();

    for (const page of [host, guest, spectator]) {
      const nextDeal = page.getByTestId('thirteen-next-deal');
      await expect(nextDeal).toContainText('4 of 4 seats ready');
      await expect(nextDeal).toContainText('Bob gives up their seat');
      await expect(nextDeal).toContainText('Sam');
      await expect(nextDeal).toContainText('Joining from queue');
    }

    await expect(guest.getByText('Waiting for the host...')).toBeVisible();
    await expect(spectator.getByText('Waiting for the next deal...')).toBeVisible();

    // Normalize per-viewer "(you)" marker when comparing the ordered seat lists.
    const stripYou = (rows: string[]) =>
      rows.map((row) => row.replace('(you)', '').replace(/\s+/g, ' ').trim());
    const hostSeats = stripYou(await readNextDealNames(host));
    const guestSeats = stripYou(await readNextDealNames(guest));
    const spectatorSeats = stripYou(await readNextDealNames(spectator));
    expect(hostSeats).toEqual(guestSeats);
    expect(hostSeats).toEqual(spectatorSeats);
    expect(hostSeats).toHaveLength(4);
    const expectedOrder = ['Alice', 'Bot 1', 'Bot 2', 'Sam'];
    for (const [i, name] of expectedOrder.entries()) {
      await expect(host.locator('[data-testid="thirteen-next-deal"] ol li').nth(i)).toContainText(
        name,
      );
    }

    expect(
      await spectator.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(MOBILE_VIEWPORT.width);

    await host.getByRole('button', { name: 'Play again' }).click();
    await expect(host.getByTestId('lobby-players')).toContainText('Sam');
    await expect(host.getByTestId('lobby-players')).not.toContainText('Bob');
    await expect(guest.getByText('Spectating')).toBeVisible();
    await expect(spectator.getByTestId('lobby-players')).toContainText('Sam');

    const lobbyItems = host.getByTestId('lobby-players').locator('li');
    await expect(lobbyItems).toHaveCount(4);
    for (const [i, name] of expectedOrder.entries()) {
      await expect(lobbyItems.nth(i)).toContainText(name);
    }

    expect(
      await spectator.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(MOBILE_VIEWPORT.width);

    await host.getByRole('button', { name: 'Start game' }).click();
    await expect(
      host.locator('[data-testid="thirteen-screen"], [data-testid="thirteen-game-over"]').first(),
    ).toBeVisible();
    await expect(
      spectator
        .locator('[data-testid="thirteen-screen"], [data-testid="thirteen-game-over"]')
        .first(),
    ).toBeVisible();
    await expect(spectator.getByText('Spectating')).toHaveCount(0);
  } finally {
    await hostCtx.close();
    await guestCtx.close();
    await watcherCtx.close();
  }
});
