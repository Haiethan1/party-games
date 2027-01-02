import { expect, test } from '@playwright/test';

for (const theme of ['dark', 'light', 'warm', 'warm-dark']) {
  test(`${theme} persists and cards remain opaque`, async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Preferences' }).click();
    await page.getByLabel('Theme').selectOption(theme);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await page.getByRole('button', { name: 'Preferences' }).click();
    await expect(page.getByLabel('Theme')).toHaveValue(theme);
    await page.getByRole('button', { name: 'Close' }).click();
    expect(await page.locator('html').evaluate((el) => getComputedStyle(el).colorScheme)).toBe(
      theme === 'light' || theme === 'warm' ? 'light only' : 'dark',
    );
    await page.goto('/kit');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const cards = page.locator('[data-testid="card-hand-track"] button');
    expect(await cards.count()).toBeGreaterThan(0);
    for (const background of await cards.evaluateAll((els) =>
      els.map((el) => getComputedStyle(el).backgroundColor),
    )) {
      expect(background).not.toBe('transparent');
      const alpha = background.match(/rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)/)?.[1];
      if (alpha !== undefined) expect(Number(alpha)).toBe(1);
    }
  });
}
