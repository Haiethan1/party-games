import { expect, test } from '@playwright/test';

for (const viewport of [
  { width: 320, height: 700 },
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test(`unread previews and repeated presets during play at ${viewport.width}px`, async ({
    browser,
  }) => {
    const hostContext = await browser.newContext({ viewport });
    const guestContext = await browser.newContext({ viewport });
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
      const table = host.getByTestId('thirteen-screen');
      const gameOver = host.getByTestId('thirteen-game-over');
      for (let deal = 0; deal < 5; deal++) {
        await host.getByRole('button', { name: 'Start game' }).click();
        await expect(table.or(gameOver)).toBeVisible();
        if (await table.isVisible()) break;
        await host.getByRole('button', { name: /play again/i }).click();
      }
      await expect(table).toBeVisible();
      await expect
        .poll(
          async () =>
            (await table.getAttribute('data-is-my-turn')) === 'true' ||
            (await guest.getByTestId('thirteen-screen').getAttribute('data-is-my-turn')) === 'true',
        )
        .toBe(true);
      await host.waitForFunction(() =>
        document
          .getAnimations()
          .every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity),
      );
      const targets = host.locator(
        '[data-card-id], [data-testid="card-hand"], [data-testid="player-seat"]',
      );
      const before = await Promise.all((await targets.all()).map((item) => item.boundingBox()));
      await guest.getByRole('button', { name: 'Open chat' }).click();
      const preset = guest.getByRole('button', { name: 'Send 👍' });
      await preset.click();
      await preset.click();
      await expect(guest.getByLabel('Room chat')).toBeVisible();
      await expect(host.getByTestId('chat-unread')).toHaveText('2');
      await expect(host.getByTestId('chat-preview')).toHaveText('Bob: 👍');
      const intersects = (
        a: { x: number; y: number; width: number; height: number },
        b: { x: number; y: number; width: number; height: number },
      ) =>
        a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
      for (const indicator of [host.getByTestId('chat-preview'), host.getByTestId('chat-unread')]) {
        const box = (await indicator.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
        for (const target of before) if (target) expect(intersects(box, target)).toBe(false);
      }
      expect(await Promise.all((await targets.all()).map((item) => item.boundingBox()))).toEqual(
        before,
      );
      if (viewport.width > 320) {
        const panel = (await guest.getByLabel('Room chat').boundingBox())!;
        const hand = (await guest.getByTestId('card-hand').boundingBox())!;
        expect(intersects(panel, hand)).toBe(false);
      }
      const longMessage = 'A long chat message '.repeat(4).trim();
      await guest.getByLabel('Chat message').fill(longMessage);
      await guest.getByRole('button', { name: 'Send', exact: true }).click();
      const preview = host.getByTestId('chat-preview');
      await expect(preview).toHaveText(`Bob: ${longMessage}`);
      await expect(preview).toBeVisible();
      const previewBox = (await preview.boundingBox())!;
      expect(previewBox.x).toBeGreaterThanOrEqual(0);
      expect(previewBox.y).toBeGreaterThanOrEqual(0);
      expect(previewBox.x + previewBox.width).toBeLessThanOrEqual(viewport.width);
      expect(previewBox.y + previewBox.height).toBeLessThanOrEqual(viewport.height);
      for (const target of await host
        .locator('a, button, select, summary, [data-testid="card-table"]')
        .all()) {
        if (
          !(await target.isVisible()) ||
          (await target.locator('[data-testid="chat-preview"]').count())
        )
          continue;
        const box = await target.boundingBox();
        if (box) expect(intersects(previewBox, box)).toBe(false);
      }
    } finally {
      await hostContext.close();
      await guestContext.close();
    }
  });
}

test('room chat reaches another player without moving the phone table', async ({ browser }) => {
  const hostContext = await browser.newContext({ viewport: { width: 320, height: 700 } });
  const guestContext = await browser.newContext({ viewport: { width: 320, height: 700 } });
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
    await expect(guest.getByTestId('lobby-players')).toContainText('Alice');
    await host.getByRole('button', { name: 'Open chat' }).click();
    await host.getByLabel('Chat message').fill('Hello Bob');
    await host.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(guest.getByTestId('chat-bubble')).toHaveText('Hello Bob');
    await host.getByRole('button', { name: 'Close chat' }).click();
    await host.getByRole('button', { name: 'Add bot' }).click();
    await host.getByRole('button', { name: 'Add bot' }).click();
    // A deal can be an instant win, which skips the table: deal again.
    const table = host.getByTestId('thirteen-screen');
    const gameOver = host.getByTestId('thirteen-game-over');
    for (let deal = 0; deal < 5; deal++) {
      await host.getByRole('button', { name: 'Start game' }).click();
      await expect(table.or(gameOver)).toBeVisible();
      if (await table.isVisible()) break;
      await host.getByRole('button', { name: /play again/i }).click();
    }
    await expect(table).toBeVisible();
    // Wait for the bots to finish opening plays; either human turn stays put.
    await expect
      .poll(
        async () =>
          (await host.getByTestId('thirteen-screen').getAttribute('data-is-my-turn')) === 'true' ||
          (await guest.getByTestId('thirteen-screen').getAttribute('data-is-my-turn')) === 'true',
      )
      .toBe(true);
    // Entry and card animations would otherwise be measured mid-flight.
    await host.waitForFunction(() =>
      document
        .getAnimations()
        .every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity),
    );
    const hand = host.getByTestId('card-hand');
    const seat = host.locator('[data-testid="opponent-name"]').first();
    const beforeHand = await hand.boundingBox();
    const beforeSeat = await seat.boundingBox();
    const intersects = (
      a: { x: number; y: number; width: number; height: number },
      b: { x: number; y: number; width: number; height: number },
    ) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
    const chatButton = host.getByRole('button', { name: 'Open chat' });
    const buttonBox = (await chatButton.boundingBox())!;
    for (const item of await host.locator('[data-card-id], [data-testid="player-seat"]').all()) {
      const box = await item.boundingBox();
      if (box) expect(intersects(buttonBox, box)).toBe(false);
    }
    await chatButton.click();
    expect(
      intersects((await host.getByLabel('Room chat').boundingBox())!, (await hand.boundingBox())!),
    ).toBe(false);
    await host.getByLabel('Chat message').fill('x'.repeat(100));
    await host.getByRole('button', { name: 'Send', exact: true }).click();
    await host.getByRole('button', { name: 'Close chat' }).click();
    const bubble = host.getByTestId('chat-bubble');
    await expect(bubble).toHaveText('x'.repeat(100));
    expect(await hand.boundingBox()).toEqual(beforeHand);
    expect(await seat.boundingBox()).toEqual(beforeSeat);
    await host.setViewportSize({ width: 390, height: 844 });
    const headerRow = host.locator('header').first().locator('..');
    const rowHeight = (await headerRow.boundingBox())!.height;
    // A handle, because a role locator cannot find the button once it is hidden.
    const buttonElement = (await chatButton.elementHandle())!;
    await buttonElement.evaluate((button: HTMLElement) => {
      button.style.display = 'none';
    });
    expect((await headerRow.boundingBox())!.height).toBe(rowHeight);
    await buttonElement.evaluate((button: HTMLElement) => {
      button.style.display = '';
    });
    await chatButton.click();
    expect(
      intersects((await host.getByLabel('Room chat').boundingBox())!, (await hand.boundingBox())!),
    ).toBe(false);
    await host.getByRole('button', { name: 'Close chat' }).click();
    const rect = (await bubble.boundingBox())!;
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.x + rect.width).toBeLessThanOrEqual(390);
    for (const card of await host.locator('[data-card-id]').all()) {
      const box = await card.boundingBox();
      if (box)
        expect(
          rect.x < box.x + box.width &&
            rect.x + rect.width > box.x &&
            rect.y < box.y + box.height &&
            rect.y + rect.height > box.y,
        ).toBe(false);
    }
    await guest.getByRole('button', { name: 'Open chat' }).click();
    for (let i = 0; i < 5; i++) {
      await guest.getByLabel('Chat message').fill(`${i} ${'long message '.repeat(7)}`);
      await guest.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(guest.getByLabel('Chat message')).toHaveValue('');
    }
    await chatButton.click();
    await expect(host.getByLabel('Recent messages').locator('li')).toHaveCount(7);
    const messageInput = host.getByLabel('Chat message');
    const sendButton = host.getByRole('button', { name: 'Send', exact: true });
    const error = host.getByRole('alert');
    for (let i = 0; i < 10; i++) {
      await messageInput.fill('Rate limit test');
      await sendButton.click();
      await expect
        .poll(async () => (await error.count()) > 0 || (await messageInput.inputValue()) === '')
        .toBe(true);
      if (await error.count()) break;
    }
    await expect(error).toContainText('Too many requests');
    for (const viewport of [
      { width: 320, height: 700 },
      { width: 375, height: 667 },
      { width: 320, height: 568 },
      { width: 390, height: 844 },
    ]) {
      await host.setViewportSize(viewport);
      const panelBox = (await host.getByLabel('Room chat').boundingBox())!;
      expect(intersects(panelBox, (await hand.boundingBox())!)).toBe(false);
      for (const element of [sendButton, error]) {
        const box = (await element.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(panelBox.x);
        expect(box.y).toBeGreaterThanOrEqual(panelBox.y);
        expect(box.x + box.width).toBeLessThanOrEqual(panelBox.x + panelBox.width);
        expect(box.y + box.height).toBeLessThanOrEqual(panelBox.y + panelBox.height);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
      }
    }
  } finally {
    await hostContext.close();
    await guestContext.close();
  }
});
