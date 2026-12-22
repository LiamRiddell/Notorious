/**
 * @module
 * Whether an agent or a model is set up, as the context toolbar listens for it (#107). The
 * board store holds the answer (`agentsReady`), which the agents area sets when a model is
 * added or an agent is allowed; this wraps it as the toolbar's watch, calling the listener only
 * when the answer changes, not for each of the store's other changes.
 */
import type { AgentsWatch } from "./composedToolbar.ts";
import { useBoardStore } from "./store/boardStore.ts";

/**
 * The watch over the board store.
 */
export const STORE_AGENTS: AgentsWatch = Object.freeze({
  subscribe: (listener: () => void): () => void =>
    useBoardStore.subscribe((state, before) => {
      if (state.agentsReady !== before.agentsReady) listener();
    }),
  ready: (): boolean => useBoardStore.getState().agentsReady,
});
