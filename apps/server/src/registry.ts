import { challenge24 } from '@party-games/challenge24';
import type { PluginRegistry } from '@party-games/platform';

/** Creates the default game plugin registry for the server. */
export function createRegistry(): PluginRegistry {
  return {
    [challenge24.id]: challenge24,
  };
}

export const defaultRegistry: PluginRegistry = createRegistry();
