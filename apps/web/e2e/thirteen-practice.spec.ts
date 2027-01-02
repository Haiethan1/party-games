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

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test(`practice teaches a legal play at ${viewport.width}px`, async ({ browser }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    try {
      await page.goto('/');
      await page.getByTestId('game-card-thirteen').click();
      await page.getByLabel('Your name').fill('Alice');
      await page.getByRole('button', { name: 'Practice with bots' }).click();
      await page.waitForURL(/\/r\/[A-Z]{4}$/);
      let checkedHints = false;
      for (let deal = 0; deal < 10; deal++) {
        await expect(
          page
            .locator('[data-testid="thirteen-screen"], [data-testid="thirteen-game-over"]')
            .first(),
        ).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        for (let step = 0; step < 300; step++) {
          let snap = await readTurnSnapshot(page);
          if (!snap.over && snap.version >= 0 && !checkedHints) {
            await page.getByRole('button', { name: 'Options' }).click();
            await expect(page.getByRole('button', { name: 'Beginner hints' })).toHaveAttribute(
              'aria-pressed',
              'true',
            );
            checkedHints = true;
          }
          const deadline = Date.now() + 20_000;
          while (!snap.over && !(snap.isMyTurn && snap.version >= 0)) {
            if (Date.now() > deadline) throw new Error('Timed out waiting for a turn');
            await page.waitForTimeout(40);
            snap = await readTurnSnapshot(page);
          }
          if (snap.over) break;
          if (!checkedHints) {
            await page.getByRole('button', { name: 'Options' }).click();
            await expect(page.getByRole('button', { name: 'Beginner hints' })).toHaveAttribute(
              'aria-pressed',
              'true',
            );
            checkedHints = true;
          }
          const legal = enumerateLegalPlays(
            snap.handIds,
            parseComboFromIds(snap.lastPlayIds),
            DEFAULT_THIRTEEN_CONFIG,
            {
              mustIncludeCard: snap.isFirstPlay ? THREE_OF_SPADES : undefined,
              onlyTopBreaker: snap.hasPassed,
            },
          );
          if (legal.length) {
            for (const card of legal[0]!.cards)
              await page
                .locator(`[data-testid="card-hand-track"] button[data-card-id="${card.id}"]`)
                .click({ position: { x: 8, y: 24 } });
            const play = page.getByRole('button', { name: /^Play/ });
            await expect(play).toBeEnabled();
            await play.click();
          } else {
            await page.getByRole('button', { name: /^Pass/ }).click();
          }
          await expect
            .poll(async () => {
              const next = await readTurnSnapshot(page);
              return next.over || next.version > snap.version;
            })
            .toBe(true);
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          ).toBe(true);
          const next = await readTurnSnapshot(page);
          if (legal.length && next.version > snap.version) return;
          if (next.over) break;
        }
        if (deal < 9) {
          await page.getByRole('button', { name: 'Play again' }).click();
          await page.getByRole('button', { name: 'Start game' }).click();
        }
      }
      throw new Error('No legal play with a version advance after 10 deals');
    } finally {
      await context.close();
    }
  });
}
