import { expect, test } from '@playwright/test';

// Named to run last: every spec shares one IP, and these joins would use up its rate limit early.
test('late joiner waits and joins the next game', async ({ browser }) => {
  const hostContext = await browser.newContext();
  const guestContext = await browser.newContext();
  const lateContext = await browser.newContext();
  const host = await hostContext.newPage();
  const guest = await guestContext.newPage();
  const late = await lateContext.newPage();
  try {
    // Earlier specs leave the shared per-IP limit (0.5/s refill) nearly empty.
    await host.waitForTimeout(20_000);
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
