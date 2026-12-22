/**
 * @module
 * Who hears that plugin packages' commands joined the page's registry (ADR-0364): the app's key
 * map is made again, so a plugin's keys (the presence plugin's slash, Shift+E and digits, ADR-0373)
 * are bound whether or not a plugin in the same composition brings a block kind.
 */

/**
 * The listeners, called in the order they began.
 */
const LISTENERS = new Set<() => void>();

/**
 * Calls `listener` each time plugin packages' commands join the page's registry; answers how to
 * stop.
 */
export function onCommandsJoined(listener: () => void): () => void {
  LISTENERS.add(listener);
  return () => {
    LISTENERS.delete(listener);
  };
}

/**
 * Tells every listener that commands joined.
 */
export function commandsJoined(): void {
  for (const listener of [...LISTENERS]) listener();
}
