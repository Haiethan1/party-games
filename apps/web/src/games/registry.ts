import { challenge24 } from './challenge24.js';
import { thirteen } from './thirteen.js';
import type { Game, GameView } from './types.js';

// Each guard selects the corresponding view before its screen or update handler is used.
export const games = [challenge24, thirteen] as Game<GameView>[];
export const defaultGame = games[0]!;
export const getGame = (id: string) => games.find((game) => game.id === id);
export const getGameForView = (view: GameView) =>
  games.find((game) => game.room.isView(view)) ?? defaultGame;
