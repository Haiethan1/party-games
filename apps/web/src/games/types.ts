import type { ComponentType } from 'react';
import type { Challenge24View } from '@party-games/challenge24';
import type { HandMotion, ThirteenAction, ThirteenView } from '@party-games/thirteen';
import type { LobbyInfo } from '@party-games/platform';
import type { PushToastInput } from '@party-games/ui-kit';

export type GameView = Challenge24View | ThirteenView;
export type GameAction = { type: 'answer'; expression: string } | ThirteenAction;
export interface GameViewPayload {
  version: number;
  view: GameView;
}
export type Values = Record<string, string | boolean>;
export type Cue = 'deal' | 'play' | 'pass' | 'chop' | 'win' | 'turn';
export interface ValuesProps {
  values: Values;
  set: (key: string, value: string | boolean) => void;
  busy: boolean;
}
export interface ScreenProps<V> {
  handMotions?: Record<string, HandMotion & { seq: number }>;
  onHandMotion?: (motion: HandMotion) => void;
  room: LobbyInfo;
  spectating?: boolean;
  playerId: string;
  view: V;
  version: number;
  bumpedPlayerId: string | null;
  seatConfirmed?: boolean | undefined;
  onAction: (
    action: GameAction,
    version: number,
  ) => Promise<{ ok: boolean; errorMessage?: string }>;
  onPlayAgain: () => void;
  playingAgain: boolean;
  playAgainError: string | null;
  onBackToHub: () => void;
}
export interface UpdateEffects {
  announcement?: string | undefined;
  cues?: Cue[];
  toasts?: PushToastInput[];
  winner?: { playerId: string; toast?: PushToastInput };
}
export interface Game<V extends GameView> {
  id: string;
  label: string;
  minPlayers: number;
  maxPlayers: number;
  supportsBots: boolean;
  hub: {
    tagline: string;
    description: string;
    initialOptions: Values;
    Options?: ComponentType<ValuesProps>;
    createPayload: (
      options: Values,
    ) => { payload: { turnSeconds?: number }; error?: never } | { error: string; payload?: never };
  };
  lobby: {
    initial: (config: unknown, turnSeconds: number | undefined) => Values;
    Fields: ComponentType<ValuesProps>;
    inputError: (values: Values) => string | null;
    unsaved: (values: Values, config: unknown, turnSeconds: number | undefined) => boolean;
    savePayload: (state: Values) => {
      config?: Record<string, unknown>;
      turnSeconds?: number;
    };
    summary: (config: unknown, seconds: number | undefined) => string;
  };
  room: {
    isView: (view: GameView) => view is V;
    Screen: ComponentType<ScreenProps<V>>;
    GameOver: ComponentType<ScreenProps<V>>;
    wide: boolean;
    update: (
      previous: V | null,
      next: V,
      names: ReadonlyMap<string, string>,
      selfId: string | null,
      sawLobby?: boolean,
    ) => UpdateEffects;
    confirmAction: (
      previous: V | null,
      next: V,
      action: GameAction,
      selfId: string | null,
    ) => boolean;
    /** Optional check for a state reset or new deal even when the version matches expectedVersion. */
    tableMovedOn?: (previous: V | null, next: V) => boolean;
  };
}
