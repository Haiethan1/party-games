import { expect, test } from '@playwright/test';

test.use({ colorScheme: 'dark' });

function isOpaqueColor(color: string): boolean {
  if (!color || color === 'transparent') {
    return false;
  }
  const rgbaMatch = color.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\s*\)$/);
  if (rgbaMatch) {
    return Number(rgbaMatch[1]) === 1;
  }
  const slashAlphaMatch = color.match(/\/\s*([\d.]+)(%?)\s*\)$/);
  if (slashAlphaMatch) {
    const value = Number(slashAlphaMatch[1]);
    return slashAlphaMatch[2] === '%' ? value === 100 : value === 1;
  }
  return true;
}

test('cards have opaque background colors and root declares dark color-scheme in dark mode', async ({
  page,
}) => {
  await page.goto('/kit');
  await expect(page.getByRole('heading', { name: 'Card Game UI Kit' })).toBeVisible();

  const { rootColorScheme, faceUpColors, faceDownColors } = await page.evaluate(() => {
    const readBg = (el: Element) => getComputedStyle(el).backgroundColor;
    return {
      rootColorScheme: getComputedStyle(document.documentElement).colorScheme,
      faceUpColors: Array.from(document.querySelectorAll('[data-card-id]')).map(readBg),
      faceDownColors: Array.from(document.querySelectorAll('[data-face-down]')).map(readBg),
    };
  });

  expect(faceUpColors.length).toBeGreaterThan(0);
  expect(faceDownColors.length).toBeGreaterThan(0);

  for (const bg of faceUpColors) {
    expect(isOpaqueColor(bg), `Expected opaque face-up card background, got "${bg}"`).toBe(true);
  }
  for (const bg of faceDownColors) {
    expect(isOpaqueColor(bg), `Expected opaque face-down card background, got "${bg}"`).toBe(true);
  }
  expect(rootColorScheme).toContain('dark');
});
