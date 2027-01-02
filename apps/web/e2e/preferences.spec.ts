import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('preferences persist across room navigation and reload, pass axe, and fit viewports', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Preferences' }).click();

  const dialog = page.getByRole('dialog', { name: 'Preferences' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Preferences' }).click();

  // Set every preference on the hub.
  await dialog.getByLabel('Theme').selectOption('light');
  await dialog.getByLabel('Reduce motion').selectOption('reduce');
  await dialog.getByLabel('Readable cards').check();
  await dialog.getByRole('button', { name: 'Mute sound' }).click();
  await dialog.getByLabel('Turn alerts').uncheck();
  await dialog.getByLabel('Sound effects').uncheck();

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('html')).toHaveAttribute('data-reduce-motion', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-readable-cards', 'true');

  // Verify axe compliance with the modal dialog open.
  await page.evaluate(() => document.fonts.ready);
  const axeResults = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axeResults.violations).toEqual([]);

  // Check dialog fits cleanly at 390x844 and 1366x650.
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1366, height: 650 },
  ]) {
    await page.setViewportSize(viewport);
    const box = await dialog.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
  }

  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();

  // Navigate into a room and confirm settings and attributes survive.
  await page.getByLabel('Your name').fill('Alice');
  await page.getByRole('button', { name: 'Create room' }).click();
  await page.waitForURL(/\/r\/[A-Z]{4}$/);

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('html')).toHaveAttribute('data-reduce-motion', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-readable-cards', 'true');

  // Reload and verify everything persists.
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('html')).toHaveAttribute('data-reduce-motion', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-readable-cards', 'true');

  await page.getByRole('button', { name: 'Preferences' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Theme')).toHaveValue('light');
  await expect(dialog.getByLabel('Reduce motion')).toHaveValue('reduce');
  await expect(dialog.getByLabel('Readable cards')).toBeChecked();
  await expect(dialog.getByRole('button', { name: 'Mute sound' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(dialog.getByLabel('Turn alerts')).not.toBeChecked();
  await expect(dialog.getByLabel('Sound effects')).not.toBeChecked();

  // With chat already open, Escape closes only the panel.
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: /chat/i }).first().click();
  const chat = page.getByRole('region', { name: 'Room chat' });
  await expect(chat).toBeVisible();
  await page.getByRole('button', { name: 'Preferences' }).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(chat).toBeVisible();
});

test('readable cards enlarge desktop ranks and keep "10" inside the overlap strip', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/kit');
  const rank = page.locator('[data-testid="card-hand-track"] [data-rank="10"] .pg-card-rank');
  const fontSize = () => rank.first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const before = await fontSize();
  await page.evaluate(() => {
    document.documentElement.dataset.readableCards = 'true';
  });
  expect(await fontSize()).toBeGreaterThanOrEqual(before * 1.4);
  await expect(page.locator('[data-size="md"] .pg-card-rank').first()).toBeVisible();

  // A small card as drawn in long table plays: its right neighbour starts 26px along.
  const edge = await rank.first().evaluate((el) => {
    const corner = el.parentElement!;
    const card = corner.closest('[data-rank]')!;
    corner.dataset.size = 'sm';
    (card as HTMLElement).style.padding = '4px';
    return el.getBoundingClientRect().right - card.getBoundingClientRect().left;
  });
  expect(edge).toBeLessThanOrEqual(26);
});

test('readable cards keep rank "10" inside a 40px card at 320px without check overlap', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/kit');
  await page.evaluate(() => {
    document.documentElement.dataset.readableCards = 'true';
  });

  // The selected card in the interactive hand is the one that draws a check mark.
  const tenCard = page.locator('[data-testid="card-hand-track"] button[data-rank="10"]').first();
  await tenCard.click();
  await expect(tenCard).toHaveAttribute('data-selected', 'true');

  const metrics = await tenCard.evaluate((el) => {
    const htmlEl = el as HTMLElement;
    const prevWidth = htmlEl.style.width;
    const prevHeight = htmlEl.style.height;
    htmlEl.style.width = '40px';
    htmlEl.style.height = '72px';
    const cardRect = htmlEl.getBoundingClientRect();
    const rankEl = htmlEl.querySelector('.pg-card-rank') as HTMLElement | null;
    const rankRect = rankEl?.getBoundingClientRect() ?? null;
    const checkEl = htmlEl.querySelector('.pg-card-check') as HTMLElement | null;
    const checkRect = checkEl?.getBoundingClientRect() ?? null;
    htmlEl.style.width = prevWidth;
    htmlEl.style.height = prevHeight;
    return { cardRect, rankRect, checkRect };
  });

  expect(metrics.rankRect).not.toBeNull();
  expect(metrics.rankRect!.left).toBeGreaterThanOrEqual(metrics.cardRect.left);
  expect(metrics.rankRect!.right).toBeLessThanOrEqual(metrics.cardRect.right);
  expect(metrics.checkRect).not.toBeNull();
  const overlaps =
    metrics.rankRect!.left < metrics.checkRect!.right &&
    metrics.rankRect!.right > metrics.checkRect!.left &&
    metrics.rankRect!.top < metrics.checkRect!.bottom &&
    metrics.rankRect!.bottom > metrics.checkRect!.top;
  expect(overlaps).toBe(false);
});
