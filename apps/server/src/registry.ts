import { challenge24 } from '@party-games/challenge24';
import type { PluginRegistry } from '@party-games/platform';
import { thirteen } from '@party-games/thirteen';

/** Creates the default game plugin registry for the server. */
export function createRegistry(): PluginRegistry {
  return {
    [challenge24.id]: challenge24,
    [thirteen.id]: thirteen,
  };
}

export const defaultRegistry: PluginRegistry = createRegistry();
