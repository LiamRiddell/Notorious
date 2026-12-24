/**
 * @module
 * Draws with the app's store at a given moment, for the parts that ask whether the first setup
 * shows. `renderToStaticMarkup` reads a store as it was first made, never what was set since, so
 * the moment is put there for the length of one act and taken away after it.
 */
import { type AppState, useAppStore } from "../src/store/appStore.ts";
import type { AppSnapshot } from "../src/types.ts";

/**
 * The parts of the store the first setup is known by.
 */
export type SetupMoment = Pick<AppState, "app" | "onboarding">;

/**
 * The core's snapshot on a new computer: no vault, open or recent.
 */
export const NEW_COMPUTER: AppSnapshot = {
  vault: null,
  entries: [],
  recent: [],
  defaultLocation: "C:\\Users\\Sam\\Documents\\Notorious",
  person: "Sam",
};

/**
 * The same computer once its vault is made.
 */
export const WITH_VAULT: AppSnapshot = {
  ...NEW_COMPUTER,
  vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\v" },
};

/**
 * Every moment of the first setup: before a step is on, on each step, and with the vault made.
 */
export const DURING_SETUP: readonly SetupMoment[] = [
  { app: NEW_COMPUTER, onboarding: null },
  { app: NEW_COMPUTER, onboarding: { step: 1, board: null } },
  { app: NEW_COMPUTER, onboarding: { step: 2, board: null } },
  { app: WITH_VAULT, onboarding: { step: 3, board: null } },
  { app: WITH_VAULT, onboarding: { step: 4, board: null } },
];

/**
 * The setup is done, or was long ago.
 */
export const SET_UP: SetupMoment = { app: WITH_VAULT, onboarding: null };

/**
 * What `act` answers while a static drawing reads the store at `moment`.
 */
export function atMoment<Answer>(moment: SetupMoment, act: () => Answer): Answer {
  const first = useAppStore.getInitialState();
  const { app, onboarding } = first;
  Object.assign(first, moment);
  try {
    return act();
  } finally {
    Object.assign(first, { app, onboarding });
  }
}
