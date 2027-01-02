import { expect, test } from '@playwright/test';

test('a player gives up a seat to the queue and both refresh at 320px', async ({ browser }) => {
  test.setTimeout(60_000);
  const host = await browser.newContext({ viewport: { width: 320, height: 844 } });
  const watcher = await browser.newContext({ viewport: { width: 320, height: 844 } });
  try {
    const page = await host.newPage();
    // Earlier specs share the server's per-IP room event limit.
    await page.waitForTimeout(20_000);
    await page.goto('/');
    await page.getByTestId('game-card-thirteen').click();
    await page.getByLabel('Your name').fill('Alice');
    await page.getByRole('button', { name: 'Create room' }).click();
    await page.waitForURL(/\/r\/[A-Z]{4}$/);
    for (let i = 1; i <= 3; i++) {
      await page.getByRole('button', { name: 'Add bot' }).click();
      await expect(page.getByTestId('lobby-players')).toContainText(`Bot ${i}`);
    }
    await page.getByRole('button', { name: 'Start game' }).click();
    const table = page.getByTestId('thirteen-screen');
    const over = page.getByTestId('thirteen-game-over');
    await expect(table.or(over)).toBeVisible();
    while (await over.isVisible()) {
      await page.getByRole('button', { name: 'Play again' }).click();
      await page.getByRole('button', { name: 'Start game' }).click();
      await expect(table.or(over)).toBeVisible();
    }
    const spectator = await watcher.newPage();
    await spectator.goto(page.url());
    await spectator.getByRole('button', { name: 'Watch' }).click();
    await spectator.getByLabel('Queue name').fill('Sam');
    await spectator.getByRole('button', { name: 'Join queue' }).click();
    await expect(page.getByRole('list', { name: 'Waiting queue' })).toContainText('Sam');
    await page.getByRole('button', { name: 'Step down after this game' }).click();
    page.on('dialog', (dialog) => void dialog.accept());
    await page.getByRole('button', { name: 'Quit to lobby' }).click();
    await expect(page.getByText('Spectating')).toBeVisible();
    await expect(spectator.getByTestId('lobby-players')).toContainText('Sam');
    await page.reload();
    await spectator.reload();
    await expect(page.getByText('Spectating')).toBeVisible();
    await expect(spectator.getByTestId('lobby-players')).toContainText('Sam');
    for (const current of [page, spectator]) {
      expect(
        await current.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
    }
  } finally {
    await host.close();
    await watcher.close();
  }
});

test('watch a running Thirteen game across a refresh', async ({ browser }) => {
  test.setTimeout(60_000);
  const host = await browser.newContext();
  const watcher = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const page = await host.newPage();
    // Earlier specs share the server's per-IP room event limit.
    await page.waitForTimeout(20_000);
    await page.goto('/');
    await page.getByTestId('game-card-thirteen').click();
    await page.getByLabel('Your name').fill('Alice');
    await page.getByRole('button', { name: 'Create room' }).click();
    await page.waitForURL(/\/r\/[A-Z]{4}$/);
    const code = page.url().match(/\/r\/([A-Z]{4})$/)![1];
    for (let i = 1; i <= 3; i++) {
      await page.getByRole('button', { name: 'Add bot' }).click();
      await expect(page.getByTestId('lobby-players')).toContainText(`Bot ${i}`);
    }
    const table = page.getByTestId('thirteen-screen');
    const over = page.getByTestId('thirteen-game-over');
    await page.getByRole('button', { name: 'Start game' }).click();
    await expect(table.or(over)).toBeVisible();
    // Some deals win instantly; redeal until there is a game to watch.
    while (await over.isVisible()) {
      await page.getByRole('button', { name: 'Play again' }).click();
      await page.getByRole('button', { name: 'Start game' }).click();
      await expect(table.or(over)).toBeVisible();
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const spectator = await watcher.newPage();
    await spectator.goto(`/r/${code}`);
    await spectator.getByLabel('Your name').fill('Viewer');
    await spectator.getByRole('button', { name: 'Watch' }).click();
    await expect(page.getByText('1 spectator', { exact: true })).toBeVisible();
    const originalViewport = spectator.viewportSize()!;
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 1366, height: 650 },
    ]) {
      await spectator.setViewportSize(viewport);
      await spectator.getByRole('button', { name: 'Preferences' }).click();
      for (const control of [
        spectator.getByLabel('Theme'),
        spectator.getByRole('button', { name: 'Mute sound' }),
      ]) {
        const box = await control.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.y).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
        expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
      }
      await spectator.getByRole('button', { name: 'Close' }).click();
    }
    await spectator.setViewportSize(originalViewport);
    const stepDown = page.getByRole('button', { name: 'Step down after this game' });
    const quit = page.getByRole('button', { name: 'Quit to lobby' });
    const stepBox = (await stepDown.boundingBox())!;
    const quitBox = (await quit.boundingBox())!;
    expect(stepBox.y).toBe(quitBox.y);
    for (const name of ['Pass', 'Play']) {
      const box = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(844);
    }
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const summary = await page.getByText('1 spectator', { exact: true }).boundingBox();
      const tableBox = await page.getByTestId('thirteen-table').boundingBox();
      expect(summary!.y + summary!.height).toBeLessThanOrEqual(tableBox!.y);
      expect(summary!.x).toBeGreaterThanOrEqual(0);
      expect(summary!.x + summary!.width).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    }
    await page.setViewportSize({ width: 320, height: 844 });
    await page.getByText('1 spectator', { exact: true }).click();
    await expect(page.getByText('Viewer', { exact: true })).toBeVisible();
    const hostList = await page.getByRole('list', { name: 'Spectators' }).boundingBox();
    expect(hostList!.x).toBeGreaterThanOrEqual(0);
    expect(hostList!.x + hostList!.width).toBeLessThanOrEqual(320);
    await page.setViewportSize({ width: 390, height: 844 });
    await spectator.getByText('1 spectator', { exact: true }).click();
    const spectatorSummary = await spectator
      .getByText('1 spectator', { exact: true })
      .boundingBox();
    const spectatorList = await spectator.getByRole('list', { name: 'Spectators' }).boundingBox();
    expect(spectatorSummary!.x + spectatorSummary!.width).toBeCloseTo(
      spectatorList!.x + spectatorList!.width,
      0,
    );
    await expect(spectator.getByText('Spectating')).toBeVisible();
    await expect(spectator.getByTestId('thirteen-table')).toBeVisible();
    await expect(spectator.getByRole('region', { name: "Alice's cards" })).toBeVisible();
    await expect(spectator.getByRole('button', { name: /^(Play|Pass)/ })).toHaveCount(0);
    await expect(spectator.getByRole('button', { name: 'Quit to lobby' })).toHaveCount(0);
    await expect(spectator.getByTestId('card-hand')).toHaveCount(0);
    await expect(spectator.getByTestId('staging-tray')).toHaveCount(0);
    expect(
      await spectator.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    // Alice rearranges; the onlooker sees it on card backs only.
    const theirs = spectator.getByRole('region', { name: "Alice's cards" });
    const raised = theirs.getByRole('img', { name: 'Face-down card, raised' });
    // Movement marks last half a second, shorter than a slow poll, so record them as they appear.
    await spectator.evaluate(() => {
      const seen: string[] = [];
      Object.assign(window, { seenMotions: seen });
      new MutationObserver(() => {
        for (const el of document.querySelectorAll('[data-motion]')) {
          seen.push(el.getAttribute('data-motion')!);
        }
      }).observe(document.body, { subtree: true, childList: true, attributes: true });
    });
    const seen = (kind: string) =>
      expect
        .poll(() =>
          spectator.evaluate(
            (k) => (window as unknown as { seenMotions: string[] }).seenMotions.includes(k),
            kind,
          ),
        )
        .toBe(true);
    await page.getByTestId('card-hand-track').getByRole('button').first().click();
    await page.getByRole('button', { name: 'Options' }).click();
    await page.getByRole('button', { name: 'Raise cards' }).click();
    await expect(raised).toHaveCount(1);
    await page.getByRole('button', { name: 'Move card right' }).click();
    await seen('move');
    await page.getByRole('button', { name: 'Rank (13)' }).click();
    await seen('sort');

    await spectator.reload();
    await expect(page.getByText('1 spectator', { exact: true })).toHaveCount(1);
    if (!(await page.getByText('Viewer', { exact: true }).isVisible())) {
      await page.getByText('1 spectator', { exact: true }).click();
    }
    await expect(page.getByText('Viewer', { exact: true })).toBeVisible();
    await expect(spectator.getByText('Spectating')).toBeVisible();
    await expect(spectator.getByTestId('thirteen-table')).toBeVisible();
    await expect(raised).toHaveCount(1);
    await spectator.getByRole('button', { name: 'Leave' }).click();
    await expect(page.getByText('1 spectator', { exact: true })).toHaveCount(0);
    await expect(spectator).toHaveURL('/');
  } finally {
    await host.close();
    await watcher.close();
  }
});

test('a queued spectator takes an open seat and keeps it after refresh', async ({ browser }) => {
  test.setTimeout(60_000);
  const host = await browser.newContext();
  const watcher = await browser.newContext({ viewport: { width: 320, height: 844 } });
  const guest = await browser.newContext();
  try {
    const page = await host.newPage();
    // Earlier specs share the server's per-IP room event limit.
    await page.waitForTimeout(20_000);
    await page.goto('/');
    await page.getByTestId('game-card-thirteen').click();
    await page.getByLabel('Your name').fill('Alice');
    await page.getByRole('button', { name: 'Create room' }).click();
    await page.waitForURL(/\/r\/[A-Z]{4}$/);
    const guestPage = await guest.newPage();
    guestPage.on('dialog', (dialog) => void dialog.accept());
    await guestPage.goto(page.url());
    await guestPage.getByLabel('Your name').fill('Bob');
    await guestPage.getByRole('button', { name: 'Join room' }).click();
    await expect(page.getByTestId('lobby-players')).toContainText('Bob');
    for (let i = 1; i <= 2; i++) {
      await page.getByRole('button', { name: 'Add bot' }).click();
      await expect(page.getByTestId('lobby-players')).toContainText(`Bot ${i}`);
    }
    const table = page.getByTestId('thirteen-screen');
    const over = page.getByTestId('thirteen-game-over');
    await page.getByRole('button', { name: 'Start game' }).click();
    await expect(table.or(over)).toBeVisible();
    while (await over.isVisible()) {
      await page.getByRole('button', { name: 'Play again' }).click();
      await page.getByRole('button', { name: 'Start game' }).click();
      await expect(table.or(over)).toBeVisible();
    }
    const spectator = await watcher.newPage();
    await spectator.goto(page.url());
    await spectator.getByRole('button', { name: 'Watch' }).click();
    await spectator.getByLabel('Queue name').fill('Sam');
    await spectator.getByRole('button', { name: 'Join queue' }).click();
    await expect(page.getByRole('list', { name: 'Waiting queue' })).toContainText('Sam');
    expect(
      await spectator.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await guestPage.getByRole('button', { name: 'Quit to lobby' }).click();
    await guestPage.getByRole('button', { name: 'Leave' }).click();
    await expect(spectator.getByText('Spectating')).toHaveCount(0);
    await spectator.reload();
    await expect(spectator.getByTestId('lobby-players')).toContainText('Sam');
    await expect(spectator.getByText('Spectating')).toHaveCount(0);
  } finally {
    await host.close();
    await watcher.close();
    await guest.close();
  }
});
