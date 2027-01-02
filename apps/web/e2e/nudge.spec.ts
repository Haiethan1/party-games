import { expect, test } from '@playwright/test';

const MAX_NAME_LENGTH = 24;

const cases = [
  {
    label: 'desktop',
    viewport: { width: 1280, height: 800 },
    alice: 'Alice',
    bob: 'Bob',
  },
  {
    label: 'phone sender with max-length names',
    viewport: { width: 360, height: 740 },
    alice: 'AlexandriaBartholomewAAA'.slice(0, MAX_NAME_LENGTH),
    bob: 'BartholomewAlexandriaBBB'.slice(0, MAX_NAME_LENGTH),
  },
];

for (const { label, viewport, alice, bob } of cases) {
  test(`player A nudges active player B and B sees the toast (${label})`, async ({ browser }) => {
    const hostContext = await browser.newContext({ viewport });
    const guestContext = await browser.newContext({ viewport });
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();
    try {
      await host.goto('/');
      await host.getByTestId('game-card-thirteen').click();
      await host.getByLabel('Your name').fill(alice);
      await host.getByRole('button', { name: 'Create room' }).click();
      const code = (await host.getByTestId('lobby-room-code').textContent())!.trim();

      await guest.goto('/');
      await guest.getByLabel('Your name').fill(bob);
      await guest.getByLabel('Room code character 1').pressSequentially(code);
      await guest.getByRole('button', { name: 'Join room' }).click();
      await expect(host.getByTestId('lobby-players')).toContainText(bob);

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
      const senderName = hostIsTurn ? bob : alice;
      const recipientName = hostIsTurn ? alice : bob;

      const nudgeButton = sender.getByRole('button', { name: `Nudge ${recipientName}` });
      await expect(nudgeButton).toBeVisible();
      const box = (await nudgeButton.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 0.5);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 0.5);

      // The explanation bar must be unclipped and not overlapped by the Nudge button.
      // (If a bot led first, the bar is intentionally empty and invisible, but still has layout.)
      const barCheck = await sender.evaluate(
        ({ name }) => {
          const btn = document.querySelector(`button[aria-label="Nudge ${name}"]`);
          const bar = document.querySelector('[data-testid="thirteen-table"] p[data-table-info]');
          if (!btn || !bar) return { ok: false, reason: 'missing bar or button' };
          if (bar.scrollWidth > bar.clientWidth + 1) {
            return {
              ok: false,
              reason: `bar horizontally clipped: scrollWidth=${bar.scrollWidth} clientWidth=${bar.clientWidth}`,
            };
          }
          const span = bar.querySelector('span');
          if (!span) return { ok: false, reason: 'missing bar span' };
          if (span.scrollHeight > span.clientHeight + 1) {
            return {
              ok: false,
              reason: `bar span vertically clipped: scrollHeight=${span.scrollHeight} clientHeight=${span.clientHeight}`,
            };
          }
          if (span.scrollWidth > span.clientWidth + 1) {
            return {
              ok: false,
              reason: `bar span horizontally clipped: scrollWidth=${span.scrollWidth} clientWidth=${span.clientWidth}`,
            };
          }
          const barRect = bar.getBoundingClientRect();
          const btnRect = btn.getBoundingClientRect();
          const intersectsX =
            btnRect.left < barRect.right - 0.5 && btnRect.right > barRect.left + 0.5;
          const intersectsY =
            btnRect.top < barRect.bottom - 0.5 && btnRect.bottom > barRect.top + 0.5;
          if (intersectsX && intersectsY) {
            return { ok: false, reason: 'nudge button intersects bar' };
          }
          return { ok: true };
        },
        { name: recipientName },
      );
      expect(barCheck).toEqual({ ok: true });

      await nudgeButton.click();
      await expect(recipient.getByText(`${senderName} nudged you — it's your turn`)).toBeVisible();
    } finally {
      await hostContext.close();
      await guestContext.close();
    }
  });
}
