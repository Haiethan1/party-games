import { expect, test, type Page } from '@playwright/test';
import { prepare } from './screenshot-fixture.js';

// Positions are measured after the screen's 4px fade-in has finished.
async function settle(page: Page) {
  await expect(page.getByTestId('thirteen-last-play')).toBeVisible();
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
        .map((animation) => animation.finished),
    ),
  );
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1366, height: 650 },
  { width: 1280, height: 720 },
  { width: 1280, height: 640 },
]) {
  test(`game controls fit at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await prepare(page, 'thirteen');
    await expect(page.getByTestId('thirteen-last-play')).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    for (const element of [
      page.getByTestId('thirteen-last-play'),
      page.getByTestId('card-hand'),
      page.getByRole('button', { name: /^Play/ }),
      page.getByRole('button', { name: /^Pass/ }),
    ]) {
      const box = await element.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
    }
  });
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 1920, height: 1080 },
]) {
  test(`wide table and stable controls at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await prepare(page, 'thirteen');
    await settle(page);
    const table = page.getByTestId('card-table');
    const hand = page.getByTestId('card-hand');
    const controls = [
      hand,
      page.getByRole('button', { name: /^Play/ }),
      page.getByRole('button', { name: /^Pass/ }),
    ];
    await expect(table).toBeVisible();
    expect((await table.boundingBox())!.width).toBeGreaterThan(900);
    expect((await hand.boundingBox())!.width).toBeGreaterThanOrEqual(630);
    const positions = async () =>
      Promise.all(controls.map(async (control) => (await control.boundingBox())!.y));
    const before = await positions();
    await page.getByRole('button', { name: 'Open chat' }).click();
    await expect(page.getByLabel('Room chat')).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await positions()).toEqual(before);
    await page.getByRole('button', { name: 'Hide side panel' }).click();
    await expect(page.getByRole('button', { name: 'Show side panel' })).toBeFocused();
    expect(await positions()).toEqual(before);
    await page.getByRole('button', { name: 'Show side panel' }).click();
    await expect(page.getByRole('button', { name: 'Hide side panel' })).toBeFocused();
    expect(await positions()).toEqual(before);
  });
}

test('staging in the side panel keeps the hand and actions in place', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await prepare(page, 'thirteen', 'p2');
  await settle(page);
  const hand = page.getByTestId('card-hand');
  const play = page.getByRole('button', { name: /^Play/ });
  const pass = page.getByRole('button', { name: /^(Stage pass|Pass)/ });
  await expect(hand).toBeVisible();
  const positions = async () =>
    Promise.all([hand, play, pass].map(async (item) => (await item.boundingBox())!.y));
  const before = await positions();
  await page.getByRole('button', { name: '3 of clubs' }).click();
  await page.getByRole('button', { name: 'Stage pre-move' }).click();
  await expect(page.getByTestId('staging-tray').locator('[data-card-id]')).toHaveCount(1);
  expect(await positions()).toEqual(before);
  await page.getByRole('button', { name: 'Hide side panel' }).click();
  await expect(page.getByTestId('staging-tray')).toHaveCount(1);
  expect(await positions()).toEqual(before);
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1366, height: 650 },
]) {
  test(`menu controls fit at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await prepare(page, 'thirteen');
    await page.getByText('Menu', { exact: true }).click();
    for (const control of [
      page.getByLabel('Theme'),
      page.getByRole('button', { name: 'Mute sound' }),
    ]) {
      await expect(control).toBeVisible();
      const box = await control.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
    }
  });
}
