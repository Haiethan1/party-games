import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const MOBILE_VIEWPORT = { width: 390, height: 844 };

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([]);
}

test('Thirteen game screen announces turns and has no axe violations', async ({ browser }) => {
  const context = await browser.newContext({ viewport: MOBILE_VIEWPORT });
  const page = await context.newPage();

  try {
    await page.goto('/');
    await page.getByTestId('game-card-thirteen').click();
    await page.getByLabel('Your name').fill('Alice');
    await page.getByRole('button', { name: 'Create room' }).click();
    await page.waitForURL(/\/r\/[A-Z]{4}$/);

    const addBotBtn = page.getByRole('button', { name: 'Add bot' });
    for (let i = 1; i <= 3; i++) {
      await addBotBtn.click();
      await expect(page.getByTestId('lobby-players')).toContainText(`Bot ${i}`);
    }
    await page.getByRole('button', { name: 'Start game' }).click();
    await expect(page.getByTestId('thirteen-screen')).toBeVisible();

    const announcer = page.getByTestId('thirteen-announcer');
    await expect(announcer).toHaveAttribute('aria-live', 'polite');
    await expect(announcer).toHaveText(/(Your turn|'s turn|Round ending)\.$/);

    await expectNoAxeViolations(page);
  } finally {
    await context.close();
  }
});

test('Challenge 24 game screen announces the hand and has no axe violations', async ({
  browser,
}) => {
  const hostContext = await browser.newContext({ viewport: MOBILE_VIEWPORT });
  const guestContext = await browser.newContext({ viewport: MOBILE_VIEWPORT });
  const hostPage = await hostContext.newPage();
  const guestPage = await guestContext.newPage();

  try {
    await hostPage.goto('/');
    await hostPage.getByLabel('Your name').fill('Alice');
    await hostPage.getByRole('button', { name: 'Create room' }).click();
    await hostPage.waitForURL(/\/r\/[A-Z]{4}$/);
    const code = ((await hostPage.getByTestId('lobby-room-code').textContent()) ?? '').trim();

    await guestPage.goto('/');
    await guestPage.getByLabel('Your name').fill('Bob');
    await guestPage.getByLabel('Room code character 1').click();
    await guestPage.getByLabel('Room code character 1').pressSequentially(code);
    await guestPage.getByRole('button', { name: 'Join room' }).click();
    await guestPage.waitForURL(new RegExp(`/r/${code}$`));

    await expect(hostPage.getByRole('button', { name: 'Start game' })).toBeEnabled();
    await hostPage.getByRole('button', { name: 'Start game' }).click();
    await expect(hostPage.getByTestId('round-indicator')).toHaveText('Round 1 / 10');

    await expect(hostPage.getByTestId('challenge24-announcer')).toHaveText(
      /^Round 1 of 10\. Numbers: \d+, \d+, \d+, \d+\.$/,
    );

    await expectNoAxeViolations(hostPage);
  } finally {
    await hostContext.close();
    await guestContext.close();
  }
});
