import { expect, test } from '@playwright/test';

test('invite previews, returning seats, and full lobbies keep the host start action visible', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const contexts = [];
  const hostContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  contexts.push(hostContext);
  try {
    const host = await hostContext.newPage();
    await host.goto('/');
    await host.getByLabel('Your name').fill('Alice');
    await host.getByRole('button', { name: 'Create room' }).click();
    await expect(host.getByTestId('lobby-room-code')).toBeVisible();
    const roomUrl = host.url();
    for (let i = 1; i <= 7; i++) {
      const context = await browser.newContext();
      contexts.push(context);
      const guest = await context.newPage();
      await guest.goto(roomUrl);
      if (i === 1) {
        await expect(guest.getByText('Challenge 24', { exact: true })).toBeVisible();
        await expect(guest.getByRole('button', { name: 'Join room' })).toBeVisible();
      }
      await guest.getByLabel('Your name').fill(`Guest ${i}`);
      await guest.getByRole('button', { name: 'Join room' }).click();
      await expect(host.getByTestId('lobby-players')).toContainText(`Guest ${i}`);
      if (i === 1) {
        // The seat is saved on the join reply, which can arrive after the host sees the guest.
        await expect(guest.getByTestId('lobby-players')).toBeVisible();
        await guest.reload();
        await expect(guest.getByTestId('lobby-players')).toContainText('Guest 1');
        await expect(guest.getByRole('button', { name: 'Join room' })).toHaveCount(0);
      }
    }
    const start = host.getByRole('button', { name: 'Start game' });
    await expect(start).toBeInViewport({ ratio: 1 });
    const viewerContext = await browser.newContext();
    contexts.push(viewerContext);
    const viewer = await viewerContext.newPage();
    await viewer.goto(roomUrl);
    await expect(viewer.getByText(/room is full/i)).toBeVisible();
    await expect(viewer.getByRole('button', { name: 'Join room' })).toHaveCount(0);
    await expect(viewer.getByRole('button', { name: 'Watch' })).toBeVisible();

    const thirteenContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    contexts.push(thirteenContext);
    const thirteen = await thirteenContext.newPage();
    await thirteen.goto('/');
    await thirteen.getByTestId('game-card-thirteen').click();
    await thirteen.getByLabel('Your name').fill('Host');
    await thirteen.getByRole('button', { name: 'Create room' }).click();
    for (let i = 1; i <= 3; i++) {
      await thirteen.getByRole('button', { name: 'Add bot' }).click();
      await expect(thirteen.getByTestId('lobby-players')).toContainText(`Bot ${i}`);
    }
    await expect(thirteen.getByRole('button', { name: 'Start game' })).toBeInViewport({ ratio: 1 });
  } finally {
    for (const context of contexts) await context.close();
  }
});
