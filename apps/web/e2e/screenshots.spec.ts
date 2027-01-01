import { expect, test } from '@playwright/test';
import { prepare, type Screen } from './screenshot-fixture.js';

const screens: { name: Screen; ready: string }[] = [
  { name: 'hub', ready: 'game-card-thirteen' },
  { name: 'lobby', ready: 'lobby-players' },
  { name: 'challenge24', ready: 'round-indicator' },
  { name: 'thirteen', ready: 'thirteen-last-play' },
  { name: 'thirteen-game-over', ready: 'thirteen-game-over' },
];

for (const viewport of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1280, height: 800 },
]) {
  for (const screen of screens) {
    test(`${screen.name} - ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await prepare(page, screen.name);
      await expect(page.getByTestId(screen.ready)).toBeVisible();
      await expect(page).toHaveScreenshot(`${screen.name}-${viewport.name}.png`, {
        fullPage: true,
        animations: 'disabled',
      });
    });
  }
}

for (const screenshot of [
  ...(['light', 'warm', 'dark'] as const).flatMap((theme) =>
    screens.map((screen) => ({ screen, theme, viewport: 'desktop' as const, hints: false })),
  ),
  ...(['phone', 'desktop'] as const).map((viewport) => ({
    screen: screens[3]!,
    theme: 'dark' as const,
    viewport,
    hints: true,
  })),
]) {
  test(`${screenshot.screen.name} - ${screenshot.viewport} - ${screenshot.hints ? 'hints' : screenshot.theme}`, async ({
    page,
  }) => {
    await page.setViewportSize(
      screenshot.viewport === 'phone' ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    );
    await page.addInitScript(({ theme, hints }) => {
      localStorage.setItem('party-games:settings', JSON.stringify({ theme }));
      localStorage.setItem('party-games-thirteen-beginner-hints', String(hints));
    }, screenshot);
    await prepare(page, screenshot.screen.name);
    await expect(page.getByTestId(screenshot.screen.ready)).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', screenshot.theme);
    if (screenshot.hints) {
      await page.getByRole('button', { name: 'Options' }).click();
      await expect(page.getByRole('button', { name: 'Beginner hints' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await page.getByRole('button', { name: 'Options' }).click();
      const card = page.getByRole('button', { name: '3 of clubs' });
      await expect(card).toHaveAttribute('aria-disabled', 'true');
      await expect(card).toHaveCSS('opacity', '0.45');
    }
    await expect(page).toHaveScreenshot(
      screenshot.hints
        ? `thirteen-hints-${screenshot.viewport}.png`
        : `${screenshot.screen.name}-desktop-${screenshot.theme}.png`,
      { fullPage: true, animations: 'disabled' },
    );
  });
}
