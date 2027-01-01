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

interface TurnSnapshot {
  over: boolean;
  isMyTurn: boolean;
  version: number;
  isFirstPlay: boolean;
  hasPassed: boolean;
  handIds: string[];
  lastPlayIds: string[];
}

declare global {
  interface Window {
    __recordedFreqs: number[];
  }
}

function parseComboFromIds(ids: readonly string[]): Combo | null {
  if (ids.length === 0) return null;
  const cards: Card[] = [];
  for (const id of ids) {
    const parsed = parseCardId(id);
    if (!parsed) return null;
    cards.push(parsed);
  }
  return classifyCombo(cards, DEFAULT_THIRTEEN_CONFIG.suitOrder);
}

async function stubAudioContext(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__recordedFreqs = [];
    class FakeAudioContext {
      state = 'running';
      currentTime = 0;
      destination = {};
      resume() {
        this.state = 'running';
        return Promise.resolve();
      }
      createOscillator() {
        return {
          type: 'sine',
          frequency: {
            setValueAtTime(value: number) {
              window.__recordedFreqs.push(value);
            },
          },
          connect() {},
          start() {},
          stop() {},
        };
      }
      createGain() {
        return {
          gain: {
            setValueAtTime() {},
            exponentialRampToValueAtTime() {},
          },
          connect() {},
        };
      }
    }
    window.AudioContext = FakeAudioContext as unknown as typeof AudioContext;
  });
}

async function readTurnSnapshot(page: Page): Promise<TurnSnapshot> {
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

async function playOneTurn(page: Page, snap: TurnSnapshot): Promise<void> {
  const prevCombo = parseComboFromIds(snap.lastPlayIds);
  const legalPlays = enumerateLegalPlays(snap.handIds, prevCombo, DEFAULT_THIRTEEN_CONFIG, {
    mustIncludeCard: snap.isFirstPlay ? THREE_OF_SPADES : undefined,
    onlyTopBreaker: snap.hasPassed,
  });
  if (legalPlays.length === 0) {
    await page.getByRole('button', { name: 'Pass' }).click();
    return;
  }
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

async function getFreqs(page: Page): Promise<number[]> {
  return await page.evaluate(() => [...window.__recordedFreqs]);
}

async function clearFreqs(pages: readonly Page[]): Promise<void> {
  await Promise.all(pages.map((p) => p.evaluate(() => (window.__recordedFreqs = []))));
}

async function findActiveIndex(pages: readonly Page[]): Promise<number> {
  for (let i = 0; i < pages.length; i++) {
    const snap = await readTurnSnapshot(pages[i]!);
    if (snap.isMyTurn) return i;
  }
  return -1;
}

test('Thirteen plays distinct turn sounds for active vs other players and honors mute', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const names = ['Alice', 'Bob', 'Cara', 'Dan'];
  const contexts = await Promise.all(
    names.map(() => browser.newContext({ viewport: { width: 1280, height: 844 } })),
  );
  const pages = await Promise.all(contexts.map((ctx) => ctx.newPage()));

  try {
    await Promise.all(pages.map((p) => stubAudioContext(p)));

    // Alice creates the room.
    const host = pages[0]!;
    await host.goto('/');
    await host.getByTestId('game-card-thirteen').click();
    await host.getByLabel('Your name').fill(names[0]!);
    await host.getByRole('button', { name: 'Create room' }).click();
    await host.waitForURL(/\/r\/[A-Z]{4}$/);
    const roomUrl = host.url();

    // Other 3 players join.
    for (let i = 1; i < pages.length; i++) {
      const p = pages[i]!;
      await p.goto(roomUrl);
      await p.getByLabel('Your name').fill(names[i]!);
      await p.getByRole('button', { name: 'Join room' }).click();
    }

    await expect(host.getByRole('button', { name: 'Start game' })).toBeEnabled();

    // Start the game (retry once if an instant win ends the deal immediately).
    for (let attempt = 0; attempt < 3; attempt++) {
      await host.getByRole('button', { name: 'Start game' }).click();
      await Promise.all(
        pages.map((p) =>
          expect(
            p
              .locator('[data-testid="thirteen-screen"], [data-testid="thirteen-game-over"]')
              .first(),
          ).toBeVisible(),
        ),
      );
      const snap = await readTurnSnapshot(host);
      if (!snap.over) break;
      await host.getByRole('button', { name: 'Play again' }).click();
      await expect(host.getByTestId('lobby-room-code')).toBeVisible();
    }

    // Find whichever player was dealt the first turn.
    let firstIdx = -1;
    await expect
      .poll(async () => {
        firstIdx = await findActiveIndex(pages);
        return firstIdx;
      })
      .toBeGreaterThanOrEqual(0);

    const firstPage = pages[firstIdx]!;
    const firstSnap = await readTurnSnapshot(firstPage);

    // Clear recorded frequencies before the turn transition so the deal cue (440/550/660) isn't included.
    await clearFreqs(pages);
    await playOneTurn(firstPage, firstSnap);

    // Wait for the turn to transition to the next player.
    let secondIdx = -1;
    await expect
      .poll(async () => {
        const idx = await findActiveIndex(pages);
        if (idx >= 0 && idx !== firstIdx) {
          secondIdx = idx;
          return true;
        }
        return false;
      })
      .toBe(true);

    const secondPage = pages[secondIdx]!;
    const otherPage = firstPage;

    await expect.poll(() => getFreqs(secondPage)).toEqual(expect.arrayContaining([660, 880]));
    await expect.poll(() => getFreqs(otherPage)).toContain(330);
    expect(await getFreqs(otherPage)).not.toContain(660);

    // Mute sound on the first player and verify a new turn transition records nothing new.
    await otherPage.getByRole('button', { name: 'Mute sound' }).click();
    await clearFreqs([otherPage]);
    const secondSnap = await readTurnSnapshot(secondPage);
    await playOneTurn(secondPage, secondSnap);

    await expect
      .poll(async () => {
        const idx = await findActiveIndex(pages);
        return idx >= 0 && idx !== secondIdx;
      })
      .toBe(true);

    await otherPage.waitForTimeout(200);
    expect(await getFreqs(otherPage)).toEqual([]);
  } finally {
    await Promise.all(contexts.map((ctx) => ctx.close()));
  }
});
