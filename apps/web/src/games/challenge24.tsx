import type { Challenge24View } from '@party-games/challenge24';
import { TextField } from '@party-games/ui-kit';
import { Challenge24Screen } from '../components/Challenge24Screen.js';
import { GameOverScreen } from '../components/GameOverScreen.js';
import type { Game, ValuesProps, ScreenProps } from './types.js';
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

function Fields({ values, set, busy }: ValuesProps) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <TextField
        label="Rounds"
        type="number"
        min={1}
        max={100}
        inputMode="numeric"
        disabled={busy}
        value={String(values.roundsInput)}
        onChange={(e) => set('roundsInput', e.target.value)}
      />
      <TextField
        label="Max number"
        type="number"
        min={3}
        max={13}
        inputMode="numeric"
        disabled={busy}
        value={String(values.maxNumberInput)}
        onChange={(e) => set('maxNumberInput', e.target.value)}
      />
      <TextField
        label="Turn seconds"
        type="number"
        min={5}
        max={300}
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
  onAction,
}: ScreenProps<Challenge24View>) {
  return (
    <Challenge24Screen
      room={room}
      playerId={playerId}
      view={view}
      version={version}
      bumpedPlayerId={bumpedPlayerId}
      onSubmitAnswer={(expression, v) => onAction({ type: 'answer', expression }, v)}
    />
  );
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
    savePayload: (values) => {
      const roundsInput = String(values.roundsInput);
      const maxNumberInput = String(values.maxNumberInput);
      const turnSecondsInput = String(values.turnSecondsInput);
      const config: Record<string, unknown> = {};
      if (roundsInput.trim() !== '') config['rounds'] = Number(roundsInput);
      if (maxNumberInput.trim() !== '') config['maxNumber'] = Number(maxNumberInput);
      const payload: { config?: Record<string, unknown>; turnSeconds?: number } = {};
      if (Object.keys(config).length > 0) payload.config = config;
      if (turnSecondsInput.trim() !== '') payload.turnSeconds = Number(turnSecondsInput);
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
    wide: false,
    update: (prev, next, names) => {
      if (prev) {
        for (const [playerId, score] of Object.entries(next.wins)) {
          if (score > (prev.wins[playerId] ?? 0))
            return {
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
      return {};
    },
  },
};
