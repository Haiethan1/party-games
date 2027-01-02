import { expect, test, type BrowserContext } from '@playwright/test';

for (const viewport of [
  { name: 'desktop', width: 1280, height: 720 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test(`invite preview flow (${viewport.name})`, async ({ browser }) => {
    test.setTimeout(120_000);
    const contexts: BrowserContext[] = [];
    const open = async () => {
      const ctx = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
      });
      contexts.push(ctx);
      return ctx.newPage();
    };

    try {
      // Unknown code shows unavailable/expired explanation with no form or preview.
      const unknown = await open();
      await unknown.goto('/r/ZZZZ');
      await expect(unknown.getByRole('heading', { name: 'Room unavailable' })).toBeVisible();
      await expect(unknown.getByText(/does not exist|closed|expired/i)).toBeVisible();
      await expect(unknown.getByLabel('Your name')).toHaveCount(0);
      await expect(unknown.getByRole('button', { name: 'Join room' })).toHaveCount(0);
      await expect(unknown.getByRole('button', { name: 'Back to Hub' })).toBeVisible();

      // Private room without #password hides game, seat count, and form.
      const privHost = await open();
      await privHost.goto('/');
      await privHost.getByLabel('Your name').fill('Priya');
      await privHost.getByLabel(/private room/i).check();
      await privHost.getByRole('button', { name: 'Create room' }).click();
      await expect(privHost.getByTestId('lobby-room-code')).toBeVisible();
      const privCode = (await privHost.getByTestId('lobby-room-code').textContent())?.trim();

      const privGuest = await open();
      await privGuest.goto(`/r/${privCode}`);
      await expect(privGuest.getByRole('heading', { name: 'Private room' })).toBeVisible();
      await expect(privGuest.getByText(/room is private/i)).toBeVisible();
      await expect(privGuest.getByLabel('Your name')).toHaveCount(0);
      await expect(privGuest.getByText(/seats taken/i)).toHaveCount(0);
      await expect(privGuest.getByText('Challenge 24', { exact: true })).toHaveCount(0);

      // Game 13 lobby: guest sees game and seat count; returning player reloads to seat.
      const host = await open();
      await host.goto('/');
      await host.getByTestId('game-card-thirteen').click();
      await host.getByLabel('Your name').fill('Alice');
      await host.getByRole('button', { name: 'Create room' }).click();
      await expect(host.getByTestId('lobby-room-code')).toBeVisible();
      const roomUrl = host.url();

      const guest = await open();
      await guest.goto(roomUrl);
      await expect(guest.getByText('13', { exact: true })).toBeVisible();
      await expect(guest.getByText('1 of 4 seats taken')).toBeVisible();
      await expect(guest.getByText('Not playing yet')).toBeVisible();
      await expect(guest.getByRole('button', { name: 'Join room' })).toBeVisible();
      await expect(guest.getByRole('button', { name: 'Watch' })).toBeVisible();

      // Returning player reloads straight to their seat.
      await host.reload();
      await expect(host.getByTestId('lobby-players')).toContainText('Alice');
      await expect(host.getByRole('button', { name: 'Join room' })).toHaveCount(0);

      // Fill room with 3 bots -> full -> Join waitlist -> remove bot -> gets a seat.
      for (let i = 1; i <= 3; i++) {
        await host.getByRole('button', { name: 'Add bot' }).click();
        await expect(host.getByTestId('lobby-players')).toContainText(`Bot ${i}`);
      }
      await guest.reload();
      await expect(guest.getByText('4 of 4 seats taken')).toBeVisible();
      await expect(guest.getByRole('button', { name: 'Join room' })).toHaveCount(0);
      await expect(guest.getByRole('button', { name: 'Join waitlist' })).toBeVisible();
      await guest.getByLabel('Your name').fill('Sam');
      await guest.getByRole('button', { name: 'Join waitlist' }).click();
      await expect(guest.getByText('Waiting for a seat')).toBeVisible();
      await host.getByRole('button', { name: 'Remove Bot 3' }).click();
      await expect(host.getByTestId('lobby-players')).toContainText('Sam');
      await expect(guest.getByTestId('lobby-players')).toContainText('Sam');

      // Fresh guest during play sees "Game underway" and next-game copy.
      const playHost = await open();
      await playHost.goto('/');
      await playHost.getByLabel('Your name').fill('Dana');
      await playHost.getByRole('button', { name: 'Create room' }).click();
      await expect(playHost.getByTestId('lobby-room-code')).toBeVisible();
      const playUrl = playHost.url();
      const playGuest1 = await open();
      await playGuest1.goto(playUrl);
      await playGuest1.getByLabel('Your name').fill('Eli');
      await playGuest1.getByRole('button', { name: 'Join room' }).click();
      await expect(playHost.getByTestId('lobby-players')).toContainText('Eli');
      await playHost.getByRole('button', { name: 'Start game' }).click();
      await expect(playHost.getByTestId('round-indicator')).toBeVisible();

      const lateGuest = await open();
      await lateGuest.goto(playUrl);
      await expect(lateGuest.getByText('Challenge 24', { exact: true })).toBeVisible();
      await expect(lateGuest.getByText('Game underway')).toBeVisible();
      await expect(lateGuest.getByText(/next game/i)).toBeVisible();
      await expect(lateGuest.getByRole('button', { name: 'Join room' })).toBeVisible();
    } finally {
      for (const ctx of contexts) await ctx.close();
    }
  });
}
