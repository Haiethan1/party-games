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
} from '@party-games/thirteen';
import { expect, test, type Page } from '@playwright/test';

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

test('single browser Thirteen flow with 3 bots from lobby to game over', async ({ browser }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ viewport: MOBILE_VIEWPORT });
  const page = await context.newPage();

  try {
    await page.goto('/');
    await page.getByTestId('game-card-thirteen').click();
    await page.getByLabel('Your name').fill('Alice');
    await page.getByRole('button', { name: 'Create room' }).click();
    await page.waitForURL(/\/r\/[A-Z]{4}$/);

    await expect(page.getByRole('button', { name: 'Start game' })).toBeDisabled();

    const addBotBtn = page.getByRole('button', { name: 'Add bot' });
    await addBotBtn.click();
    await expect(page.getByTestId('lobby-players')).toContainText('Bot 1');
    await addBotBtn.click();
    await expect(page.getByTestId('lobby-players')).toContainText('Bot 2');
    await addBotBtn.click();
    await expect(page.getByTestId('lobby-players')).toContainText('Bot 3');

    await expect(page.getByRole('button', { name: 'Start game' })).toBeEnabled();
    await captureMobileScreenshot(page, 'thirteen-bots-lobby-mobile.png');

    await page.getByRole('button', { name: 'Start game' }).click();

    await expect(
      page.locator('[data-testid="thirteen-screen"], [data-testid="thirteen-game-over"]').first(),
    ).toBeVisible();

    const initial = await readTurnSnapshot(page);
    if (!initial.over) {
      const seats = page.getByTestId('player-seat');
      await expect(seats).toHaveCount(3);
      for (let i = 0; i < 3; i++) {
        await expect(seats.nth(i)).toContainText('Bot');
      }

      for (let step = 0; step < 300; step++) {
        let snap = await readTurnSnapshot(page);
        const deadline = Date.now() + 20_000;
        while (!snap.over && !(snap.isMyTurn && snap.version >= 0)) {
          if (Date.now() > deadline) {
            throw new Error('Timed out waiting for human turn or game over with bots');
          }
          await page.waitForTimeout(40);
          snap = await readTurnSnapshot(page);
        }

        if (snap.over) {
          break;
        }

        const { version, isFirstPlay, hasPassed, handIds, lastPlayIds } = snap;
        const prevCombo = parseComboFromIds(lastPlayIds);
        const legalPlays = enumerateLegalPlays(handIds, prevCombo, DEFAULT_THIRTEEN_CONFIG, {
          mustIncludeCard: isFirstPlay ? THREE_OF_SPADES : undefined,
          onlyTopBreaker: hasPassed,
        });

        if (legalPlays.length === 0) {
          await page.getByRole('button', { name: 'Pass' }).click();
        } else {
          const chosen = legalPlays[0]!;
          for (const card of chosen.cards) {
            await page
              .locator(`[data-testid="card-hand-track"] button[data-card-id="${card.id}"]`)
              .click({ position: { x: 8, y: 24 } });
          }
          const playButton = page.getByRole('button', { name: /^Play/ });
          await expect(playButton).toBeEnabled();
          await playButton.click();
        }

        await expect
          .poll(async () => {
            const next = await readTurnSnapshot(page);
            return next.over || next.version > version;
          })
          .toBe(true);
      }
    }

    await expect(page.getByTestId('thirteen-game-over')).toBeVisible();
    await expect(page.getByTestId('scoreboard')).toBeVisible();
    const text = (await page.getByTestId('thirteen-game-over').textContent()) ?? '';
    expect(text).not.toMatch(/[$€£¥]/);

    // Play again in the same lobby and reach a second deal.
    await page.getByRole('button', { name: 'Play again' }).click();
    await expect(page.getByTestId('lobby-room-code')).toBeVisible();
    await expect(page.getByTestId('lobby-players')).toContainText(/point/);
    await assertNoHorizontalOverflow(page);

    await page.getByRole('button', { name: 'Start game' }).click();
    await expect(
      page.locator('[data-testid="thirteen-screen"], [data-testid="thirteen-game-over"]').first(),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});
