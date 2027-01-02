import type { Challenge24View } from '@party-games/challenge24';
import { TextField } from '@party-games/ui-kit';
import { Challenge24Screen } from '../components/Challenge24Screen.js';
import { GameOverScreen } from '../components/GameOverScreen.js';
import { formatDisplayExpression } from '../game24/builder.js';
import type { Game, Values, ValuesProps, ScreenProps } from './types.js';
import { parseSetting, SETTINGS_INPUT_ERROR } from './settings.js';
const C24_DEFAULT_ROUNDS = 10;
const C24_DEFAULT_MAX_NUMBER = 9;

function readC24Config(config: unknown): { rounds: number; maxNumber: number } {
  const obj =
    config !== null && typeof config === 'object' ? (config as Record<string, unknown>) : {};
  return {
    rounds: typeof obj['rounds'] === 'number' ? obj['rounds'] : C24_DEFAULT_ROUNDS,
    maxNumber: typeof obj['maxNumber'] === 'number' ? obj['maxNumber'] : C24_DEFAULT_MAX_NUMBER,
  };
}

function inputError(values: Values): string | null {
  return [values.roundsInput, values.maxNumberInput, values.turnSecondsInput].some(
    (value) => parseSetting(String(value)) === null,
  )
    ? SETTINGS_INPUT_ERROR
    : null;
}

function Fields({ values, set, busy }: ValuesProps) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <TextField
        label="Rounds"
        type="text"
        inputMode="numeric"
        disabled={busy}
        value={String(values.roundsInput)}
        onChange={(e) => set('roundsInput', e.target.value)}
      />
      <TextField
        label="Max number"
        type="text"
        inputMode="numeric"
        disabled={busy}
        value={String(values.maxNumberInput)}
        onChange={(e) => set('maxNumberInput', e.target.value)}
      />
      <TextField
        label="Turn seconds"
        type="text"
        inputMode="numeric"
        placeholder="Off"
        disabled={busy}
        value={String(values.turnSecondsInput)}
        onChange={(e) => set('turnSecondsInput', e.target.value)}
      />
    </div>
  );
}
function Screen({
  room,
  playerId,
  view,
  version,
  bumpedPlayerId,
  spectating,
  onAction,
}: ScreenProps<Challenge24View>) {
  return (
    <Challenge24Screen
      room={room}
      playerId={playerId}
      view={view}
      version={version}
      bumpedPlayerId={bumpedPlayerId}
      spectating={spectating}
      onSubmitAnswer={(expression, v) => onAction({ type: 'answer', expression }, v)}
    />
  );
}
export function announceChallenge24(
  prev: Challenge24View | null,
  next: Challenge24View,
  names: ReadonlyMap<string, string>,
  selfId: string | null,
): string | undefined {
  const messages: string[] = [];
  if (prev) {
    for (const [id, wins] of Object.entries(next.wins)) {
      if (wins > (prev.wins[id] ?? 0)) {
        const expr =
          next.lastRound?.winner === id && next.lastRound.expression
            ? ` with ${formatDisplayExpression(next.lastRound.expression)}`
            : '';
        messages.push(`${id === selfId ? 'You' : (names.get(id) ?? id)} won the hand${expr}.`);
      }
    }
    if (next.round !== prev.round && next.lastRound?.winner === null) {
      messages.push(`Nobody solved round ${next.round}.`);
    }
  }
  if (!next.over && (!prev || next.round !== prev.round)) {
    messages.push(
      `Round ${next.round + 1} of ${next.rounds}. Numbers: ${(next.hand ?? []).join(', ')}.`,
    );
  }
  return messages.length ? messages.join(' ') : undefined;
}

export const challenge24: Game<Challenge24View> = {
  id: 'challenge24',
  label: 'Challenge 24',
  minPlayers: 2,
  maxPlayers: 8,
  supportsBots: false,
  hub: {
    tagline: '2–8 players · Speed math',
    description:
      'Combine 4 dealt numbers using +, −, ×, ÷ to make 24. Fastest correct answer wins the round.',
    initialOptions: {},
    createPayload: () => ({ payload: { turnSeconds: 120 } }),
  },
  lobby: {
    initial: (config, seconds) => {
      const c = readC24Config(config);
      return {
        roundsInput: String(c.rounds),
        maxNumberInput: String(c.maxNumber),
        turnSecondsInput: seconds !== undefined ? String(seconds) : '',
      };
    },
    Fields,
    inputError,
    unsaved: (values, config, seconds) => {
      const current = readC24Config(config);
      return (
        Boolean(inputError(values)) ||
        (parseSetting(String(values.roundsInput)) ?? C24_DEFAULT_ROUNDS) !== current.rounds ||
        (parseSetting(String(values.maxNumberInput)) ?? C24_DEFAULT_MAX_NUMBER) !==
          current.maxNumber ||
        parseSetting(String(values.turnSecondsInput)) !== seconds
      );
    },
    savePayload: (values) => {
      const roundsInput = parseSetting(String(values.roundsInput));
      const maxNumberInput = parseSetting(String(values.maxNumberInput));
      const turnSecondsInput = parseSetting(String(values.turnSecondsInput));
      const config: Record<string, unknown> = {};
      if (roundsInput != null) config['rounds'] = roundsInput;
      if (maxNumberInput != null) config['maxNumber'] = maxNumberInput;
      const payload: { config?: Record<string, unknown>; turnSeconds?: number } = {};
      if (Object.keys(config).length > 0) payload.config = config;
      if (turnSecondsInput != null) payload.turnSeconds = turnSecondsInput;
      return payload;
    },
    summary: (config, seconds) => {
      const c = readC24Config(config);
      return `Rounds: ${c.rounds} · Max number: ${c.maxNumber} · Turn timer: ${seconds !== undefined ? `${seconds}s` : 'Off'}`;
    },
  },
  room: {
    isView: (view): view is Challenge24View => !('transfers' in view),
    Screen,
    GameOver: GameOverScreen,
    wide: true,
    update: (prev, next, names, selfId) => {
      const announcement = announceChallenge24(prev, next, names, selfId);
      const cues: ('deal' | 'win')[] = [];
      if (!next.over && (!prev || next.round !== prev.round)) cues.push('deal');
      if (prev) {
        for (const [playerId, score] of Object.entries(next.wins)) {
          if (score > (prev.wins[playerId] ?? 0))
            return {
              cues: ['win', ...cues],
              announcement,
              winner: {
                playerId,
                ...(!next.over
                  ? {
                      toast: {
                        title: `${names.get(playerId) ?? 'Someone'} got it!`,
                        variant: 'success',
                      },
                    }
                  : {}),
              },
            };
        }
      }
      return { cues, announcement };
    },
  },
};
