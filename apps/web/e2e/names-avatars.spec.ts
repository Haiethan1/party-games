import { expect, test } from '@playwright/test';

test('phone players can reveal a long name and see its avatar', async ({ browser }) => {
  const contexts = await Promise.all(
    Array.from({ length: 4 }, () =>
      browser.newContext({ viewport: { width: 320, height: 700 }, hasTouch: true }),
    ),
  );
  const pages = await Promise.all(contexts.map((context) => context.newPage()));
  const [host, guest, third, fourth] = pages;
  if (!host || !guest || !third || !fourth) throw new Error('Missing pages');
  const name = 'ABCDEFGHIJKLMNOPQRSTUVWX';
  try {
    await host.goto('/');
    await host.getByTestId('game-card-thirteen').click();
    await host.getByLabel('Your name').fill(name);
    await host.getByLabel('Cat', { exact: true }).check();
    await host.getByRole('button', { name: 'Create room' }).click();
    const code = ((await host.getByTestId('lobby-room-code').textContent()) ?? '').trim();
    for (const [page, player] of [
      [guest, 'Bob'],
      [third, 'Cara'],
      [fourth, 'Dan'],
    ] as const) {
      await page.goto('/');
      await page.getByLabel('Your name').fill(player);
      await page.getByLabel('Room code character 1').pressSequentially(code);
      await page.getByRole('button', { name: 'Join room' }).click();
      await page.waitForURL(new RegExp(`/r/${code}$`));
    }
    await expect(guest.getByTestId('lobby-players')).toContainText('🐱');
    await host.getByRole('button', { name: 'Start game' }).click();
    const seatName = guest.getByRole('button', { name, exact: true }).first();
    await guest.screenshot({ path: test.info().outputPath('table.png') });
    await seatName.tap();
    await expect(guest.getByRole('status').filter({ hasText: name })).toContainText(name);
    await seatName.press('Escape');
    await seatName.focus();
    await seatName.press('Enter');
    await expect(guest.getByRole('status').filter({ hasText: name })).toContainText(name);
    expect(
      await guest.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
