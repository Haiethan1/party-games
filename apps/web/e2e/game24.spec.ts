import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { solve } from '@party-games/challenge24';
import { expect, test, type Page } from '@playwright/test';

const SCREENSHOT_DIR = path.resolve(import.meta.dirname, 'screenshots');

const OP_LABEL: Record<string, string> = {
  '+': 'Plus',
  '-': 'Minus',
  '*': 'Multiply',
  '/': 'Divide',
  '(': 'Open parenthesis',
  ')': 'Close parenthesis',
};

function tokenizeSolution(expr: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i]!;
    if (ch === ' ') {
      i++;
      continue;
    }
    if (ch >= '0' && ch <= '9') {
      let j = i + 1;
      while (j < expr.length && expr[j]! >= '0' && expr[j]! <= '9') {
        j++;
      }
      tokens.push(expr.slice(i, j));
      i = j;
      continue;
    }
    tokens.push(ch);
    i++;
  }
  return tokens;
}

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    return document.documentElement.scrollWidth > window.innerWidth;
  });
  expect(overflow).toBe(false);
}

async function captureMobileAndDesktop(page: Page, name: string): Promise<void> {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const prevViewport = page.viewportSize() ?? { width: 390, height: 844 };

  // Verify zero horizontal scroll at 360px
  await page.setViewportSize({ width: 360, height: 844 });
  await assertNoHorizontalOverflow(page);

  // Mobile screenshot at 390x844
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(350);
  await assertNoHorizontalOverflow(page);
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, `${name}-mobile.png`),
    fullPage: true,
  });

  // Desktop screenshot at 1280x800
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => document.fonts.ready);
  await assertNoHorizontalOverflow(page);
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, `${name}-desktop.png`),
    fullPage: true,
  });

  await page.setViewportSize(prevViewport);
}

async function readHandFromDom(page: Page): Promise<number[]> {
  const hand: number[] = [];
  for (let i = 0; i < 4; i++) {
    const tile = page.getByTestId(`number-tile-${i}`);
    await expect(tile).toBeVisible();
    const raw = (await tile.textContent()) ?? '';
    hand.push(Number(raw.trim()));
  }
  return hand;
}

async function solveCurrentRoundViaKeypad(page: Page): Promise<void> {
  const hand = await readHandFromDom(page);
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
      await page.getByTestId(`number-tile-${tileIndex}`).click();
    } else {
      const ariaLabel = OP_LABEL[tok];
      expect(ariaLabel).toBeDefined();
      await page.getByRole('button', { name: ariaLabel! }).click();
    }
  }

  await page.getByRole('button', { name: 'Submit' }).click();
}

test('full Challenge 24 multiplayer flow with reconnect and mobile/desktop screenshots', async ({
  browser,
}) => {
  const hostContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 } });

  const hostPage = await hostContext.newPage();
  const guestPage = await guestContext.newPage();

  try {
    // 1. Hub
    await hostPage.goto('/');
    await expect(hostPage.getByRole('heading', { name: 'Party Games' })).toBeVisible();
    await expect(hostPage.getByText('Coming soon')).toBeVisible();
    await captureMobileAndDesktop(hostPage, 'hub');

    // 2. Host creates room
    await hostPage.getByLabel('Your name').fill('Alice');
    await hostPage.getByRole('button', { name: 'Create room' }).click();
    await hostPage.waitForURL(/\/r\/[A-Z]{4}$/);

    const code = ((await hostPage.getByTestId('lobby-room-code').textContent()) ?? '').trim();
    expect(code).toMatch(/^[A-Z]{4}$/);
    await expect(hostPage.getByRole('button', { name: 'Start game' })).toBeDisabled();

    // 3. Guest joins using 4-letter code form (auto-advance)
    await guestPage.goto('/');
    await guestPage.getByLabel('Your name').fill('Bob');
    await guestPage.getByLabel('Room code character 1').click();
    await guestPage.getByLabel('Room code character 1').pressSequentially(code);
    await guestPage.getByRole('button', { name: 'Join room' }).click();
    await guestPage.waitForURL(new RegExp(`/r/${code}$`));

    // Both see both players in lobby
    await expect(hostPage.getByTestId('lobby-players')).toContainText('Alice');
    await expect(hostPage.getByTestId('lobby-players')).toContainText('Bob');
    await expect(guestPage.getByTestId('lobby-players')).toContainText('Alice');
    await expect(hostPage.getByRole('button', { name: 'Start game' })).toBeEnabled();

    await captureMobileAndDesktop(hostPage, 'lobby');

    // 4. Start game
    await hostPage.getByRole('button', { name: 'Start game' }).click();
    await expect(hostPage.getByTestId('round-indicator')).toHaveText('Round 1 / 10');
    await expect(guestPage.getByTestId('round-indicator')).toHaveText('Round 1 / 10');
    await expect(hostPage.getByTestId('game24-turn-timer')).toBeVisible();
    await expect(guestPage.getByTestId('game24-turn-timer')).toBeVisible();

    await captureMobileAndDesktop(hostPage, 'game');

    // 5. Host solves Round 1 via tiles + keypad
    await solveCurrentRoundViaKeypad(hostPage);
    await expect(hostPage.getByText('Alice got it!')).toBeVisible();
    await expect(guestPage.getByText('Alice got it!')).toBeVisible();
    await expect(hostPage.getByTestId('round-indicator')).toHaveText('Round 2 / 10');
    await expect(hostPage.getByTestId('scoreboard')).toContainText('1');

    // 6. Reload guest page to verify reconnect restores seat & active round
    await guestPage.reload();
    await expect(guestPage.getByTestId('round-indicator')).toHaveText('Round 2 / 10');
    await expect(guestPage.getByTestId('scoreboard')).toContainText('Bob');
    await expect(guestPage.getByTestId('number-tile-0')).toBeVisible();

    // 7. Play remaining rounds (2..10) to reach Game Over
    for (let round = 2; round <= 10; round++) {
      await expect(hostPage.getByTestId('round-indicator')).toHaveText(`Round ${round} / 10`);
      const solverPage = round % 2 === 0 ? guestPage : hostPage;
      await solveCurrentRoundViaKeypad(solverPage);
      if (round < 10) {
        await expect(hostPage.getByTestId('round-indicator')).toHaveText(`Round ${round + 1} / 10`);
      }
    }

    // 8. Verify Game Over screen on both clients
    await expect(hostPage.getByText('Game Over')).toBeVisible();
    await expect(guestPage.getByText('Game Over')).toBeVisible();
    await expect(hostPage.getByTestId('final-standings')).toContainText('Alice');
    await expect(hostPage.getByTestId('final-standings')).toContainText('Bob');

    await captureMobileAndDesktop(hostPage, 'game-over');
  } finally {
    await hostContext.close();
    await guestContext.close();
  }
});

test('late joiner waits and joins the next game', async ({ browser }) => {
  const hostContext = await browser.newContext();
  const guestContext = await browser.newContext();
  const lateContext = await browser.newContext();
  const host = await hostContext.newPage();
  const guest = await guestContext.newPage();
  const late = await lateContext.newPage();
  try {
    await host.goto('/');
    await host.getByLabel('Your name').fill('Alice');
    await host.getByRole('button', { name: 'Create room' }).click();
    const code = ((await host.getByTestId('lobby-room-code').textContent()) ?? '').trim();
    for (const [page, name] of [
      [guest, 'Bob'],
      [late, 'Charlie'],
    ] as const) {
      if (name === 'Charlie') {
        await host.getByRole('button', { name: 'Start game' }).click();
        await expect(host.getByTestId('round-indicator')).toBeVisible();
      }
      await page.goto('/');
      await page.getByLabel('Your name').fill(name);
      await page.getByLabel('Room code character 1').pressSequentially(code);
      await page.getByRole('button', { name: 'Join room' }).click();
      await page.waitForURL(new RegExp(`/r/${code}$`));
    }
    await expect(late.getByRole('heading', { name: 'Waiting for the next game' })).toBeVisible();
    await expect(late.getByText('Waiting: Charlie')).toBeVisible();
    if (process.env['PG_SHOT']) await late.screenshot({ path: process.env['PG_SHOT'] });
    host.on('dialog', (dialog) => void dialog.accept());
    await host.getByRole('button', { name: 'Quit to lobby' }).click();
    await expect(late.getByTestId('lobby-players')).toContainText('Charlie');
    await host.getByRole('button', { name: 'Start game' }).click();
    await expect(late.getByTestId('round-indicator')).toBeVisible();
    await expect(late.getByTestId('number-tile-0')).toBeVisible();
  } finally {
    await hostContext.close();
    await guestContext.close();
    await lateContext.close();
  }
});
