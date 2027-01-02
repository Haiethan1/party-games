import { expect, test, type Locator, type Page } from '@playwright/test';
import type { LobbyInfo } from '@party-games/platform';
import type { ThirteenView } from '@party-games/thirteen';
import type { GameViewPayload } from '../src/games/types.js';

const players: LobbyInfo['players'] = [
  { id: 'p1', name: 'Alice', connected: true, isBot: false },
  { id: 'p2', name: 'Bob', connected: true, isBot: true },
  { id: 'p3', name: 'Cara', connected: true, isBot: false },
  { id: 'p4', name: 'Dan', connected: true, isBot: false },
];

const FOUR_PAIR_HAND = ['3S', '3C', '4S', '4C', '5S', '5C', '6S', '6C'];

function makeView(overrides: Partial<ThirteenView> = {}): ThirteenView {
  return {
    players: ['p1', 'p2', 'p3', 'p4'],
    hand: FOUR_PAIR_HAND,
    handCounts: { p1: FOUR_PAIR_HAND.length, p2: 8, p3: 9, p4: 7 },
    currentTurn: 'p1',
    trickLeader: 'p3',
    lastPlay: { player: 'p3', cards: ['2H'], comboKind: 'single', length: 1 },
    passed: [],
    finishedOrder: [],
    knockedOut: [],
    hasPlayed: { p1: true, p2: true, p3: true, p4: true },
    isFirstPlayOfGame: false,
    instantWins: {},
    rankings: null,
    transfers: [],
    history: [],
    pile: [],
    earlierPlays: [],
    pointDeltas: null,
    payments: [],
    over: false,
    ...overrides,
  };
}

interface RecordedAction {
  type: string;
  cards?: string[];
}

async function mountMockedThirteen(
  page: Page,
  view: ThirteenView,
  options: { hints?: boolean } = {},
): Promise<RecordedAction[]> {
  const actions: RecordedAction[] = [];

  await page.route('http://localhost:3101/**', (route) => route.abort());
  await page.route('http://127.0.0.1:3101/**', (route) => route.abort());
  await page.routeWebSocket(/\/socket\.io\//, (socket) => {
    socket.send(
      '0' +
        JSON.stringify({
          sid: 'engine-id',
          upgrades: [],
          pingInterval: 25000,
          pingTimeout: 20000,
          maxPayload: 1000000,
        }),
    );
    socket.onMessage((message) => {
      if (typeof message !== 'string') return;
      if (message === '40') {
        socket.send('40' + JSON.stringify({ sid: 'socket-id' }));
        return;
      }
      if (message === '2') {
        socket.send('3');
        return;
      }
      const match = /^42(\d+)(\[.*\])$/.exec(message);
      if (!match) return;
      const event: unknown = JSON.parse(match[2]!);
      if (!Array.isArray(event)) return;
      if (event[0] === 'room:reconnect') {
        const room: LobbyInfo = {
          code: 'ABCD',
          gameId: 'thirteen',
          host: 'p1',
          started: true,
          version: 2,
          gameNumber: 1,
          players,
        };
        socket.send('42' + JSON.stringify(['room:state', room]));
        const payload: GameViewPayload = { version: room.version, view };
        socket.send('42' + JSON.stringify(['game:view', payload]));
        socket.send('43' + match[1] + JSON.stringify([{ ok: true, code: 'ABCD', playerId: 'p1' }]));
      } else if (event[0] === 'game:action') {
        const payload = event[1] as { action?: RecordedAction };
        if (payload?.action) {
          actions.push(payload.action);
        }
        socket.send('43' + match[1] + JSON.stringify([{ ok: true }]));
      }
    });
  });

  await page.addInitScript(
    ({ hints }) => {
      localStorage.setItem(
        'party-games:seat',
        JSON.stringify([{ code: 'ABCD', name: 'Alice', seatToken: 'fixture-seat' }]),
      );
      localStorage.setItem('party-games-thirteen-beginner-hints', String(Boolean(hints)));
    },
    { hints: options.hints },
  );

  await page.goto('/r/ABCD');
  await expect(page.getByTestId('thirteen-last-play')).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      document.getAnimations().map((animation) => animation.finished.catch(() => {})),
    );
  });
  return actions;
}

async function assertButtonsGeometry(
  page: Page,
  passBtn: Locator,
  playBtn: Locator,
  width: number,
  label: string,
) {
  await expect(passBtn).toBeVisible();
  await expect(playBtn).toBeVisible();
  const passBox = (await passBtn.boundingBox())!;
  const playBox = (await playBtn.boundingBox())!;

  expect(passBox, `${label}: pass visible`).not.toBeNull();
  expect(playBox, `${label}: play visible`).not.toBeNull();

  // Touch targets >= 44px high
  expect(passBox.height, `${label}: pass height >= 44`).toBeGreaterThanOrEqual(44);
  expect(playBox.height, `${label}: play height >= 44`).toBeGreaterThanOrEqual(44);

  // Side by side, same height, Pass on left, Play wider on right
  expect(Math.abs(passBox.y - playBox.y), `${label}: same top`).toBeLessThanOrEqual(1);
  expect(Math.abs(passBox.height - playBox.height), `${label}: same height`).toBeLessThanOrEqual(1);
  expect(passBox.x + passBox.width, `${label}: pass left of play`).toBeLessThan(playBox.x);
  expect(playBox.width, `${label}: play wider than pass`).toBeGreaterThan(passBox.width);

  // Within viewport horizontally and no document overflow
  expect(passBox.x, `${label}: pass x >= 0`).toBeGreaterThanOrEqual(0);
  expect(playBox.x + playBox.width, `${label}: play within viewport`).toBeLessThanOrEqual(width);
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth, `${label}: no horizontal overflow`).toBeLessThanOrEqual(width);

  if (width === 390) {
    expect(passBox.y + passBox.height, `${label}: pass within 844`).toBeLessThanOrEqual(844);
    expect(playBox.y + playBox.height, `${label}: play within 844`).toBeLessThanOrEqual(844);
  }

  return { passBox, playBox };
}

for (const width of [320, 390, 640, 1280]) {
  test(`Play and Pass stay distinct across legal, disabled, longest-combo, and recommended-pass states at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });

    // 1. Normal state: Pass legal, Play disabled (no selection)
    await mountMockedThirteen(page, makeView());
    const passBtn = page.getByRole('button', { name: 'Pass', exact: true });
    const playBtn = page.getByRole('button', { name: 'Play', exact: true });
    await expect(passBtn).toBeEnabled();
    await expect(playBtn).toBeDisabled();

    const normal = await assertButtonsGeometry(page, passBtn, playBtn, width, `normal@${width}`);

    // Non-color styling difference: Pass is transparent + dashed border, Play is filled + solid border
    const styles = await Promise.all([
      passBtn.evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          bg: cs.backgroundColor,
          borderStyle: cs.borderTopStyle,
          borderWidth: cs.borderTopWidth,
          fontWeight: Number(cs.fontWeight),
        };
      }),
      playBtn.evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          bg: cs.backgroundColor,
          bgImage: cs.backgroundImage,
          borderStyle: cs.borderTopStyle,
          borderWidth: cs.borderTopWidth,
          fontWeight: Number(cs.fontWeight),
        };
      }),
    ]);
    expect(styles[0].bg).toBe('rgba(0, 0, 0, 0)');
    expect(styles[0].borderStyle).toBe('dashed');
    expect(styles[1].bgImage).not.toBe('none');
    expect(styles[1].borderStyle).toBe('solid');
    expect(styles[1].fontWeight).toBeGreaterThan(styles[0].fontWeight);

    // 2. Longest combo name: select all 8 cards -> 'Play 4-pair run (breaker)'
    const cards = page.locator('[data-testid="card-hand-track"] button[data-card-id]');
    for (let i = 0; i < FOUR_PAIR_HAND.length; i++) {
      await cards.nth(i).click();
    }
    const longestPlayBtn = page.getByRole('button', {
      name: 'Play 4-pair run (breaker)',
      exact: true,
    });
    await expect(longestPlayBtn).toBeEnabled();
    await assertButtonsGeometry(page, passBtn, longestPlayBtn, width, `longest-combo@${width}`);

    // 3. Recommended-pass state (hints on, nothing beats 2H)
    await mountMockedThirteen(
      page,
      makeView({
        hand: ['3S'],
        handCounts: { p1: 1, p2: 8, p3: 9, p4: 7 },
      }),
      { hints: true },
    );
    const recPassBtn = page.getByRole('button', { name: 'Pass — no legal play', exact: true });
    const recPlayBtn = page.getByRole('button', { name: 'Play', exact: true });
    await expect(recPassBtn).toBeEnabled();
    await expect(recPlayBtn).toBeDisabled();
    await expect(page.getByTestId('play-disabled-reason')).toHaveText(
      'Nothing can play, so pass. Chop: 44 55 66 or four of a kind',
    );

    expect(
      await page
        .getByTestId('play-disabled-reason')
        .evaluate((el) => el.scrollHeight <= el.clientHeight),
    ).toBe(true);

    const recPassStyle = await recPassBtn.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        borderTopStyle: cs.borderTopStyle,
        borderTopWidth: cs.borderTopWidth,
      };
    });
    expect(recPassStyle.borderTopStyle).toBe('solid');
    expect(recPassStyle.borderTopWidth).toBe('3px');

    const recommended = await assertButtonsGeometry(
      page,
      recPassBtn,
      recPlayBtn,
      width,
      `recommended-pass@${width}`,
    );

    // Pass stays in the same column, position & height (no layout shift) between normal and recommended states
    expect(Math.abs(recommended.passBox.x - normal.passBox.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(recommended.passBox.width - normal.passBox.width)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(recommended.passBox.height - normal.passBox.height),
      `recommended-pass@${width}: same height as normal`,
    ).toBeLessThanOrEqual(1);
    expect(
      await recPassBtn.evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
      `recommended-pass@${width}: label not clipped vertically`,
    ).toBe(true);
    expect(
      await recPassBtn.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      `recommended-pass@${width}: label not clipped horizontally`,
    ).toBe(true);
    await mountMockedThirteen(
      page,
      makeView({
        hand: ['2H'],
        handCounts: { p1: 1, p2: 8, p3: 9, p4: 7 },
        lastPlay: { player: 'p3', cards: ['2S'], comboKind: 'single', length: 1 },
      }),
      { hints: true },
    );
    const status = page.getByTestId('play-disabled-reason');
    await expect(status).toHaveText(
      "Your turn — beat Cara's single, or pass. Chop: 44 55 66 or four of a kind",
    );
    expect(await status.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
  });
}

test('keyboard navigation: Tab order Pass then Play, visible focus, Enter/Space activates, disabled skipped', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });

  // A. Both enabled (select 3S+3C+4S+4C+5S+5C+6S+6C to enable Play, Pass already enabled)
  const actions = await mountMockedThirteen(page, makeView());
  const cards = page.locator('[data-testid="card-hand-track"] button[data-card-id]');
  for (let i = 0; i < FOUR_PAIR_HAND.length; i++) {
    await cards.nth(i).click();
  }
  const passBtn = page.getByRole('button', { name: 'Pass', exact: true });
  const playBtn = page.getByRole('button', { name: 'Play 4-pair run (breaker)', exact: true });
  await expect(passBtn).toBeEnabled();
  await expect(playBtn).toBeEnabled();

  // Keyboard focus on Pass shows visible focus outline
  await passBtn.focus();
  await page.keyboard.press('Tab');
  await expect(playBtn).toBeFocused();
  const focusOutline = await playBtn.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) };
  });
  expect(focusOutline.style).not.toBe('none');
  expect(focusOutline.width).toBeGreaterThan(0);

  // Shift+Tab back to Pass confirms order Pass -> Play and shows visible focus outline on Pass
  await page.keyboard.press('Shift+Tab');
  await expect(passBtn).toBeFocused();
  const passFocusOutline = await passBtn.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) };
  });
  expect(passFocusOutline.style).not.toBe('none');
  expect(passFocusOutline.width).toBeGreaterThan(0);

  // Enter activates Pass
  await page.keyboard.press('Enter');
  await expect.poll(() => actions.length).toBe(1);
  expect(actions[0]).toEqual({ type: 'pass' });

  // Space activates Play
  await expect(playBtn).toBeEnabled();
  await playBtn.focus();
  await page.keyboard.press('Space');
  await expect.poll(() => actions.length).toBe(2);
  expect(actions[1]?.type).toBe('play');

  // B. Disabled Play is skipped on Tab
  await mountMockedThirteen(page, makeView());
  const passOnly = page.getByRole('button', { name: 'Pass', exact: true });
  const disabledPlay = page.getByRole('button', { name: 'Play', exact: true });
  await expect(passOnly).toBeEnabled();
  await expect(disabledPlay).toBeDisabled();
  await passOnly.focus();
  await page.keyboard.press('Tab');
  await expect(disabledPlay).not.toBeFocused();
  await expect(passOnly).not.toBeFocused();

  // C. Disabled Pass is skipped on Tab when leading with a legal selection
  await mountMockedThirteen(page, makeView({ lastPlay: null, trickLeader: 'p1' }));
  await page.locator('[data-testid="card-hand-track"] button[data-card-id="3S"]').click();
  const disabledPass = page.getByRole('button', { name: 'Pass', exact: true });
  const enabledPlay = page.getByRole('button', { name: 'Play Single', exact: true });
  await expect(disabledPass).toBeDisabled();
  await expect(enabledPlay).toBeEnabled();
  await page.locator('[data-testid="card-hand-track"] button[data-card-id="3S"]').focus();
  // Press Tab until we reach a button outside the hand track; Pass must never receive focus
  for (let step = 0; step < 20; step++) {
    await page.keyboard.press('Tab');
    const focusedText = await page.evaluate(() => document.activeElement?.textContent?.trim());
    expect(focusedText).not.toBe('Pass');
    if (focusedText === 'Play Single') break;
  }
  await expect(enabledPlay).toBeFocused();
});
