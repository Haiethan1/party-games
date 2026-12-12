import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SCREENSHOT_DIR = path.resolve(import.meta.dirname, 'screenshots');

async function assertHandFitsHorizontally(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => {
    const docOverflow = document.documentElement.scrollWidth > window.innerWidth;
    const hand = document.querySelector<HTMLElement>('[data-testid="card-hand"]');
    const track = document.querySelector<HTMLElement>('[data-testid="card-hand-track"]');
    const cards = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="card-hand-track"] button'),
    );
    const rects = cards.map((el) => el.getBoundingClientRect());
    const minLeft = Math.min(...rects.map((r) => r.left));
    const maxRight = Math.max(...rects.map((r) => r.right));
    return {
      viewportWidth: window.innerWidth,
      docOverflow,
      handScrollWidth: hand?.scrollWidth ?? 0,
      handClientWidth: hand?.clientWidth ?? 0,
      trackWidth: track?.getBoundingClientRect().width ?? 0,
      cardCount: cards.length,
      minLeft,
      maxRight,
    };
  });

  expect(metrics.cardCount).toBe(13);
  expect(metrics.docOverflow).toBe(false);
  expect(metrics.handScrollWidth).toBeLessThanOrEqual(metrics.handClientWidth);
  expect(metrics.minLeft).toBeGreaterThanOrEqual(0);
  expect(metrics.maxRight).toBeLessThanOrEqual(metrics.viewportWidth);
}

test('kit showcase renders all card-game components cleanly at mobile 390x844 without horizontal scroll', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/kit');

  await expect(page.getByRole('heading', { name: 'Card Game UI Kit' })).toBeVisible();
  await expect(page.getByTestId('pool-display')).toBeVisible();
  await expect(page.getByTestId('countdown-timer')).toBeVisible();
  await expect(page.getByTestId('card-hand')).toBeVisible();
  await expect(page.getByTestId('staging-tray')).toBeVisible();
  await expect(page.getByTestId('scoreboard')).toBeVisible();

  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);

  await assertHandFitsHorizontally(page);

  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'kit-mobile.png'),
    fullPage: true,
  });

  // Also verify 13-card hand fits at 360px wide
  await page.setViewportSize({ width: 360, height: 844 });
  await page.waitForTimeout(150);
  await assertHandFitsHorizontally(page);

  // Verify interactive sort and stale staging re-check flow
  await page.getByRole('button', { name: 'Rank (13)' }).click();
  await page.getByRole('button', { name: 'Advance board version' }).click();
  await expect(page.getByTestId('staging-tray')).toHaveAttribute('data-stale', 'true');
  await expect(page.getByRole('button', { name: 'Submit pre-move' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Re-check' })).toBeEnabled();
});
