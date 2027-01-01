import { expect, test, type Page } from '@playwright/test';

const VIEWPORTS = [
  { name: '320x640', width: 320, height: 640 },
  { name: '1280x640', width: 1280, height: 640 },
] as const;

async function expectNoHorizontalOverflow(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

async function expectVisibleFocusOnTab(page: Page, minFocusableCount = 3) {
  const seen = new Set<string>();
  for (let i = 0; i < minFocusableCount; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      // Some controls draw the ring on their wrapper (has-[:focus-visible]), e.g. a truncated name.
      const own = getComputedStyle(el);
      const style = own.outlineStyle === 'none' ? getComputedStyle(el.parentElement!) : own;
      return {
        tag: el.tagName,
        label:
          el.getAttribute('aria-label') ||
          el.textContent?.trim().slice(0, 40) ||
          el.getAttribute('placeholder') ||
          el.tagName,
        outlineStyle: style.outlineStyle,
        outlineWidth: parseFloat(style.outlineWidth) || 0,
      };
    });
    // Tabbing past the last control leaves the page for one stop (the turn decides what is last).
    if (!info) continue;
    // Outline only: many controls carry a permanent box-shadow, which would pass without focus.
    const hasVisibleIndicator = info.outlineStyle !== 'none' && info.outlineWidth > 0;
    expect(
      hasVisibleIndicator,
      `Focused element "${info.label}" should have a visible focus ring`,
    ).toBe(true);
    seen.add(`${info.tag}:${info.label}`);
  }
  expect(seen.size).toBeGreaterThanOrEqual(Math.min(2, minFocusableCount));
}

async function expectCodeInputsInsideContainer(page: Page) {
  const result = await page.evaluate(() => {
    const group = document.querySelector('[role="group"][aria-labelledby="room-code-label"]');
    if (!group) return { ok: false, reason: 'missing code input group' };
    const form = group.closest('form');
    if (!form) return { ok: false, reason: 'missing parent form' };
    const containerRect = form.getBoundingClientRect();
    const inputs = Array.from(group.querySelectorAll('input'));
    const overflowing = inputs
      .map((input, i) => ({ i, rect: input.getBoundingClientRect() }))
      .filter(
        ({ rect }) => rect.right > containerRect.right + 1 || rect.left < containerRect.left - 1,
      );
    return {
      ok: overflowing.length === 0,
      reason:
        overflowing.length === 0
          ? ''
          : `inputs ${overflowing.map((o) => o.i).join(',')} overflow form right=${containerRect.right}`,
    };
  });
  expect(result.ok, result.reason).toBe(true);
}

for (const vp of VIEWPORTS) {
  test(`hub layout and focus basics at ${vp.name}`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);

    await expectNoHorizontalOverflow(page);
    await expectCodeInputsInsideContainer(page);

    const createBtn = page.getByRole('button', { name: 'Create room' });
    await createBtn.scrollIntoViewIfNeeded();
    await expect(createBtn).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.evaluate(() => window.scrollTo(0, 0));
    await expectVisibleFocusOnTab(page, 4);
  });

  test(`lobby layout and focus basics at ${vp.name}`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/');
    await page.getByTestId('game-card-thirteen').click();
    await page.getByLabel('Your name').fill('Alice');
    await page.getByRole('button', { name: 'Create room' }).click();
    await expect(page.getByTestId('lobby-room-code')).toBeVisible();

    // Fill to 4 players with bots so we verify the full 4-player lobby layout.
    const addBot = page.getByRole('button', { name: 'Add bot' });
    for (let i = 0; i < 3; i++) {
      await expect(addBot).toBeEnabled();
      await addBot.click();
      await expect(page.locator('[data-testid="lobby-players"] > li')).toHaveCount(i + 2);
    }

    await page.evaluate(() => document.fonts.ready);
    await expectNoHorizontalOverflow(page);

    const startBtn = page.getByRole('button', { name: 'Start game' });
    await expect(startBtn).toBeEnabled();
    if (vp.width >= 1280) {
      // On desktop 1280x640, Start game must be visible without scrolling.
      await expect(startBtn).toBeInViewport();
    } else {
      await startBtn.scrollIntoViewIfNeeded();
      await expect(startBtn).toBeVisible();
    }

    await page.evaluate(() => window.scrollTo(0, 0));
    await expectVisibleFocusOnTab(page, 4);
  });

  test(`thirteen in-game layout basics at ${vp.name}`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/');
    await page.getByTestId('game-card-thirteen').click();
    await page.getByLabel('Your name').fill('Alice');
    await page.getByRole('button', { name: 'Create room' }).click();
    await expect(page.getByTestId('lobby-room-code')).toBeVisible();

    const addBot = page.getByRole('button', { name: 'Add bot' });
    for (let i = 0; i < 3; i++) {
      await expect(addBot).toBeEnabled();
      await addBot.click();
      await expect(page.locator('[data-testid="lobby-players"] > li')).toHaveCount(i + 2);
    }

    await page.getByRole('button', { name: 'Start game' }).click();
    await expect(
      page.locator('[data-testid="thirteen-screen"], [data-testid="thirteen-game-over"]').first(),
    ).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await expectNoHorizontalOverflow(page);

    if (await page.getByTestId('thirteen-screen').isVisible()) {
      const playBtn = page.getByRole('button', { name: /^Play/ });
      const passBtn = page.getByRole('button', { name: /^Pass/ });
      await playBtn.scrollIntoViewIfNeeded();
      await expect(playBtn).toBeVisible();
      await expect(passBtn).toBeVisible();
    }
    await expectVisibleFocusOnTab(page);
  });

  test(`challenge24 in-game layout basics at ${vp.name}`, async ({ page, browser }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/');
    await page.getByTestId('game-card-challenge24').click();
    await page.getByLabel('Your name').fill('Alice');
    await page.getByRole('button', { name: 'Create room' }).click();
    const code = (await page.getByTestId('lobby-room-code').textContent())!.trim();

    const guestContext = await browser.newContext();
    try {
      const guest = await guestContext.newPage();
      await guest.goto('/');
      await guest.getByLabel('Your name').fill('Bob');
      await guest.getByLabel('Room code character 1').pressSequentially(code);
      await guest.getByRole('button', { name: 'Join room' }).click();
      await expect(page.locator('[data-testid="lobby-players"] > li')).toHaveCount(2);

      await page.getByRole('button', { name: 'Start game' }).click();
      await expect(page.getByTestId('number-tile-0')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expectNoHorizontalOverflow(page);

      const submitBtn = page.getByRole('button', { name: 'Submit' });
      await submitBtn.scrollIntoViewIfNeeded();
      await expect(submitBtn).toBeVisible();
      await expectVisibleFocusOnTab(page);
    } finally {
      await guestContext.close();
    }
  });
}
