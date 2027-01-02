import { expect, test } from '@playwright/test';
import path from 'node:path';

test('resumes an active room from the hub on phone and desktop', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByLabel('Your name').fill('Alice');
  await page.getByRole('button', { name: 'Create room' }).click();
  await expect(page.getByTestId('lobby-room-code')).toBeVisible();
  const code = ((await page.getByTestId('lobby-room-code').textContent()) ?? '').trim();
  await expect(page.getByTestId('lobby-players')).toContainText('Alice');

  // Phone viewport (390x844)
  await page.goto('/');
  const resumeSection = page.getByRole('region', { name: 'Resume a room' });
  await expect(resumeSection).toBeVisible();
  await expect(resumeSection).toContainText('Challenge 24');
  await expect(resumeSection).toContainText(code);
  if (process.env['PG_SHOT_DIR']) {
    await page.screenshot({
      path: path.join(process.env['PG_SHOT_DIR'], 'resume-room-phone.png'),
      fullPage: true,
    });
  }
  await resumeSection.getByRole('link', { name: `Resume Challenge 24 in room ${code}` }).click();
  await page.waitForURL(new RegExp(`/r/${code}$`));
  await expect(page.getByTestId('lobby-room-code')).toHaveText(code);
  await expect(page.getByTestId('lobby-players')).toContainText('Alice');

  // Desktop viewport (1280x800), reusing the same room to avoid rate-limit pressure
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(resumeSection).toBeVisible();
  await expect(resumeSection).toContainText('Challenge 24');
  await expect(resumeSection).toContainText(code);
  if (process.env['PG_SHOT_DIR']) {
    await page.screenshot({
      path: path.join(process.env['PG_SHOT_DIR'], 'resume-room-desktop.png'),
      fullPage: true,
    });
  }
  await resumeSection.getByRole('link', { name: `Resume Challenge 24 in room ${code}` }).click();
  await page.waitForURL(new RegExp(`/r/${code}$`));
  await expect(page.getByTestId('lobby-room-code')).toHaveText(code);
  await expect(page.getByTestId('lobby-players')).toContainText('Alice');
});

test('shows closed message for a stale saved seat and removes it on click', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.evaluate(() => {
    window.localStorage.setItem(
      'party-games:seat',
      JSON.stringify([{ code: 'ZZZZ', name: 'Alice', seatToken: 'stale' }]),
    );
  });
  await page.reload();
  const resumeSection = page.getByRole('region', { name: 'Resume a room' });
  await expect(
    resumeSection.getByText('Room ZZZZ has closed, or you are no longer in it.'),
  ).toBeVisible();
  if (process.env['PG_SHOT_DIR']) {
    await page.screenshot({
      path: path.join(process.env['PG_SHOT_DIR'], 'resume-room-stale.png'),
      fullPage: true,
    });
  }
  await resumeSection.getByRole('button', { name: 'Remove room ZZZZ' }).click();
  await expect(resumeSection).not.toBeVisible();
  const stored = await page.evaluate(() => window.localStorage.getItem('party-games:seat'));
  expect(stored).toBeNull();
});
