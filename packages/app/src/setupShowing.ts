/**
 * @module
 * Whether the first setup is on the screen. The setup fills the window and asks for one thing at a
 * time, so nothing that can wait opens over it (#4212): a toast, a recovery banner and What's new
 * all ask here, and come once the setup is done.
 */
import { type AppState, useAppStore } from "./store/appStore.ts";

/**
 * Whether the first setup shows: one of its steps is on, or the app has loaded and knows no vault
 * at all, open or recent.
 */
export function setupShowing(state: Pick<AppState, "app" | "onboarding">): boolean {
  const { app, onboarding } = state;
  return onboarding !== null || (app !== null && app.vault === null && app.recent.length === 0);
}

/**
 * `setupShowing` of the app's store, kept current. Only for the first script: a screen of the
 * second script would read a store of its own that nobody fills (ADR-0167).
 */
export function useSetupShowing(): boolean {
  return useAppStore(setupShowing);
}
