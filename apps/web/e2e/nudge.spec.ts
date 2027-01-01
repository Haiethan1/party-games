import { expect, test } from '@playwright/test';

test('player A nudges active player B and B sees the toast', async ({ browser }) => {
  const hostContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const guestContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const host = await hostContext.newPage();
  const guest = await guestContext.newPage();
  try {
    await host.goto('/');
    await host.getByTestId('game-card-thirteen').click();
    await host.getByLabel('Your name').fill('Alice');
    await host.getByRole('button', { name: 'Create room' }).click();
    const code = (await host.getByTestId('lobby-room-code').textContent())!.trim();

    await guest.goto('/');
    await guest.getByLabel('Your name').fill('Bob');
    await guest.getByLabel('Room code character 1').pressSequentially(code);
    await guest.getByRole('button', { name: 'Join room' }).click();
    await expect(host.getByTestId('lobby-players')).toContainText('Bob');

    await host.getByRole('button', { name: 'Add bot' }).click();
    await host.getByRole('button', { name: 'Add bot' }).click();

    const hostTable = host.getByTestId('thirteen-screen');
    const hostOver = host.getByTestId('thirteen-game-over');
    for (let deal = 0; deal < 5; deal++) {
      await host.getByRole('button', { name: 'Start game' }).click();
      await expect(hostTable.or(hostOver)).toBeVisible();
      if (await hostTable.isVisible()) break;
      await host.getByRole('button', { name: /play again/i }).click();
    }
    await expect(hostTable).toBeVisible();

    const guestTable = guest.getByTestId('thirteen-screen');
    await expect
      .poll(
        async () =>
          (await hostTable.getAttribute('data-is-my-turn')) === 'true' ||
          (await guestTable.getAttribute('data-is-my-turn')) === 'true',
      )
      .toBe(true);

    const hostIsTurn = (await hostTable.getAttribute('data-is-my-turn')) === 'true';
    const sender = hostIsTurn ? guest : host;
    const recipient = hostIsTurn ? host : guest;
    const senderName = hostIsTurn ? 'Bob' : 'Alice';
    const recipientName = hostIsTurn ? 'Alice' : 'Bob';

    const nudgeButton = sender.getByRole('button', { name: `Nudge ${recipientName}` });
    await expect(nudgeButton).toBeVisible();
    const box = (await nudgeButton.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);

    await nudgeButton.click();
    await expect(recipient.getByText(`${senderName} nudged you — it's your turn`)).toBeVisible();
  } finally {
    await hostContext.close();
    await guestContext.close();
  }
});
