/**
 * @module
 * How `app.chat.model.menu`, a command with no screen of its own, reaches the model chip that opens
 * the menu (agent chat step 12d): the command asks, the chip in the composer, when there is one,
 * hears it and opens the menu with the keyboard in its search field. A command run while no chip is
 * drawn (the chat is closed, or the core reports no agents) changes nothing and says so.
 */

/**
 * A listener for a request to open the menu.
 */
export type MenuRequestListener = () => void;

const listeners = new Set<MenuRequestListener>();

/**
 * Hears requests to open the model menu until the returned function is called.
 */
export function subscribeToMenuRequests(listener: MenuRequestListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Asks the model menu to open. Answers whether a chip heard it.
 */
export function requestModelMenu(): boolean {
  for (const listener of [...listeners]) listener();
  return listeners.size > 0;
}
