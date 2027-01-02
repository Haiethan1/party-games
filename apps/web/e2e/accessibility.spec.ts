import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function join(page: Page, name: string, code: string) {
  await page.goto('/');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Room code character 1').pressSequentially(code);
  await page.getByRole('button', { name: 'Join room' }).click();
  await page.waitForURL(new RegExp(`/r/${code}$`));
}

async function scan(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  // Reduced motion keeps entry delays; a half-faded element is skipped or misjudged by axe.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
        .map((animation) => animation.finished),
    ),
  );
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

test('Thirteen passed labels and card counts meet WCAG A and AA', async ({ browser }) => {
  const contexts = await Promise.all(
    Array.from({ length: 4 }, () => browser.newContext({ reducedMotion: 'reduce' })),
  );
  try {
    const pages = await Promise.all(contexts.map((context) => context.newPage()));
    const host = pages[0]!;
    await host.goto('/');
    await host.getByTestId('game-card-thirteen').click();
    await host.getByLabel('Your name').fill('Alice');
    await host.getByRole('button', { name: 'Create room' }).click();
    const code = (await host.getByTestId('lobby-room-code').textContent())!.trim();
    for (let i = 1; i < pages.length; i++)
      await join(pages[i]!, ['Alice', 'Bob', 'Cara', 'Dan'][i]!, code);
    await expect(host.getByRole('button', { name: 'Start game' })).toBeEnabled();
    await host.getByRole('button', { name: 'Start game' }).click();
    await expect(
      host.locator('[data-testid="thirteen-screen"], [data-testid="thirteen-game-over"]').first(),
    ).toBeVisible();
    for (let i = 0; i < 3 && (await host.getByTestId('thirteen-game-over').isVisible()); i++) {
      await host.getByRole('button', { name: 'Play again' }).click();
      await host.getByRole('button', { name: 'Start game' }).click();
      await expect(
        host.locator('[data-testid="thirteen-screen"], [data-testid="thirteen-game-over"]').first(),
      ).toBeVisible();
    }
    await expect(host.getByTestId('thirteen-screen')).toBeVisible();
    await expect
      .poll(async () =>
        (
          await Promise.all(
            pages.map((page) =>
              page.locator('[data-testid="thirteen-screen"][data-is-my-turn="true"]').count(),
            ),
          )
        ).findIndex(Boolean),
      )
      .toBeGreaterThanOrEqual(0);
    const leaderIndex = (
      await Promise.all(
        pages.map((page) =>
          page.locator('[data-testid="thirteen-screen"][data-is-my-turn="true"]').count(),
        ),
      )
    ).findIndex(Boolean);
    const leader = pages[leaderIndex]!;
    await leader
      // The lowest card: 3S on an opening hand, any card after a "Play again".
      .locator('[data-testid="card-hand-track"] button[data-card-id]')
      .first()
      .click({ position: { x: 8, y: 24 } });
    await leader.getByRole('button', { name: /^Play/ }).click();
    await expect
      .poll(async () =>
        (
          await Promise.all(
            pages.map((page) =>
              page.locator('[data-testid="thirteen-screen"][data-is-my-turn="true"]').count(),
            ),
          )
        ).findIndex((count, i) => count > 0 && i !== leaderIndex),
      )
      .toBeGreaterThanOrEqual(0);
    const passerIndex = (
      await Promise.all(
        pages.map((page) =>
          page.locator('[data-testid="thirteen-screen"][data-is-my-turn="true"]').count(),
        ),
      )
    ).findIndex((count, i) => count > 0 && i !== leaderIndex);
    await pages[passerIndex]!.getByRole('button', { name: /^Pass( — no legal play)?$/ }).click();
    const observer = pages.find((_, index) => index !== passerIndex && index !== leaderIndex)!;
    const passedSeat = observer.locator('[data-testid="player-seat"][data-passed="true"]');
    await expect(passedSeat.getByText('Passed', { exact: true })).toBeVisible();
    await expect(passedSeat.getByText(/\d+ cards?/, { exact: true })).toBeVisible();
    await scan(observer);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test('Challenge 24 meets WCAG A and AA', async ({ browser }) => {
  const contexts = await Promise.all([
    browser.newContext({ reducedMotion: 'reduce' }),
    browser.newContext({ reducedMotion: 'reduce' }),
  ]);
  try {
    const host = await contexts[0]!.newPage();
    const guest = await contexts[1]!.newPage();
    await host.goto('/');
    await host.getByLabel('Your name').fill('Alice');
    await host.getByRole('button', { name: 'Create room' }).click();
    const code = (await host.getByTestId('lobby-room-code').textContent())!.trim();
    await join(guest, 'Bob', code);
    await expect(host.getByRole('button', { name: 'Start game' })).toBeEnabled();
    await host.getByRole('button', { name: 'Start game' }).click();
    await expect(host.getByTestId('round-indicator')).toBeVisible();
    await scan(host);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
