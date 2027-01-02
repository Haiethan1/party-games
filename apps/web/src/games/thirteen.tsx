import type { ThirteenView } from '@party-games/thirteen';
import { ThirteenScreen } from '../thirteen/ThirteenScreen.js';
import { ThirteenGameOver } from '../thirteen/ThirteenGameOver.js';
import {
  announceThirteen,
  detectBreakerToast,
  detectKnockoutToast,
  detectCues,
  detectPileTaker,
} from '../thirteen/events.js';
import type { Game, Values, ValuesProps } from './types.js';
import { parseSetting, SETTINGS_INPUT_ERROR } from './settings.js';

function Options({ values, set, busy }: ValuesProps) {
  const hardMode = values.hardMode === true;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-(--pg-text-secondary)">
      <label className="flex min-h-[44px] cursor-pointer items-center gap-2">
        <input
          type="checkbox"
          className="h-5 w-5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-(--pg-focus-ring)"
          disabled={busy}
          checked={hardMode}
          onChange={(e) => set('hardMode', e.target.checked)}
        />
        Hard mode: turn timer
      </label>
      {hardMode ? (
        <label className="flex items-center gap-1">
          <input
            type="number"
            min={5}
            max={300}
            aria-label="Seconds per turn"
            className="min-h-[44px] w-20 rounded border border-(--pg-overlay)/20 bg-transparent px-2 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-(--pg-focus-ring)"
            disabled={busy}
            inputMode="numeric"
            value={String(values.turnSeconds)}
            onChange={(e) => set('turnSeconds', e.target.value)}
          />
          seconds
        </label>
      ) : null}
    </div>
  );
}
function inputError(values: Values): string | null {
  return values.turnTimerEnabled && parseSetting(String(values.turnSecondsInput)) == null
    ? SETTINGS_INPUT_ERROR
    : null;
}
function Fields({ values, set, busy }: ValuesProps) {
  const turnTimerEnabled = values.turnTimerEnabled === true;
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm text-(--pg-text-secondary)">
      <label className="flex min-h-[44px] cursor-pointer items-center gap-2">
        <input
          type="checkbox"
          className="h-5 w-5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-(--pg-focus-ring)"
          disabled={busy}
          checked={turnTimerEnabled}
          onChange={(e) => set('turnTimerEnabled', e.target.checked)}
        />
        Turn timer
      </label>
      {turnTimerEnabled ? (
        <label className="flex items-center gap-2">
          <input
            type="text"
            aria-label="Seconds per turn"
            className="min-h-[44px] w-20 rounded border border-(--pg-overlay)/20 bg-transparent px-2 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-(--pg-focus-ring)"
            disabled={busy}
            inputMode="numeric"
            value={String(values.turnSecondsInput)}
            onChange={(e) => set('turnSecondsInput', e.target.value)}
          />
          seconds
        </label>
      ) : null}
    </div>
  );
}
export const thirteen: Game<ThirteenView> = {
  id: 'thirteen',
  label: '13',
  minPlayers: 4,
  maxPlayers: 4,
  supportsBots: true,
  hub: {
    tagline: '2–4 players · bots fill empty seats',
    description: 'Classic shedding card game with combos, breakers, and points pools.',
    initialOptions: { hardMode: false, turnSeconds: '30' },
    Options,
    createPayload: ({ hardMode, turnSeconds }) =>
      hardMode && !/^\d+$/.test(String(turnSeconds))
        ? { error: 'Seconds per turn must be a whole number from 5 to 300.' }
        : { payload: hardMode ? { turnSeconds: Number(turnSeconds) } : {} },
  },
  lobby: {
    initial: (_config, seconds) => ({
      turnTimerEnabled: seconds !== undefined,
      turnSecondsInput: seconds !== undefined ? String(seconds) : '30',
    }),
    Fields,
    inputError,
    unsaved: (values, _config, seconds) =>
      Boolean(inputError(values)) ||
      (values.turnTimerEnabled ? parseSetting(String(values.turnSecondsInput)) : undefined) !==
        seconds,
    savePayload: ({ turnTimerEnabled, turnSecondsInput }) =>
      turnTimerEnabled ? { turnSeconds: parseSetting(String(turnSecondsInput)) as number } : {},
    summary: (_config, seconds) => `Turn timer: ${seconds !== undefined ? `${seconds}s` : 'Off'}`,
  },
  room: {
    isView: (view): view is ThirteenView => 'transfers' in view,
    Screen: ThirteenScreen,
    GameOver: ThirteenGameOver,
    wide: true,
    update: (prev, next, names, selfId, sawLobby) => {
      const taker = detectPileTaker(prev, next);
      const winner =
        prev && !prev.over && next.over
          ? (Object.keys(next.instantWins)[0] ?? next.rankings?.[0])
          : undefined;
      return {
        cues: detectCues(prev, next, selfId, sawLobby),
        ...(winner
          ? { winner: { playerId: winner } }
          : taker
            ? {
                winner: {
                  playerId: taker,
                  toast: {
                    title: `${taker === selfId ? 'You' : (names.get(taker) ?? taker)} took the pile`,
                    variant: 'success' as const,
                  },
                },
              }
            : {}),
        announcement: announceThirteen(prev, next, names, selfId),
        toasts: [
          detectBreakerToast(prev, next, names),
          detectKnockoutToast(prev, next, names),
        ].filter((toast) => toast !== null),
      };
    },
    confirmAction: (prev, next, action, selfId) => {
      if (!prev || !selfId || action.type !== 'play' || action.cards.length === 0) return false;
      const prevHand = new Set(prev.hand);
      if (!next.hand.every((card) => prevHand.has(card))) return false;
      const nextHand = new Set(next.hand);
      return action.cards.every((card) => prevHand.has(card) && !nextHand.has(card));
    },
    tableMovedOn: (prev, next) => {
      if (!prev) return false;
      const prevHand = new Set(prev.hand);
      return !next.hand.every((card) => prevHand.has(card));
    },
  },
};
