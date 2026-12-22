/**
 * @module
 * The page's side of My colors (#219): the person's custom colors as the core last sent them in
 * the app's state, the same list until it changes; a color used goes first through
 * `app.palette.color.add`, and Remove runs `app.palette.color.remove`, each answered with the
 * app's state, which every window then reads. The core keeps the list in the app data folder,
 * so it is the same on every board of every vault and after a restart.
 *
 * ```mermaid
 * flowchart LR
 *   USED["A custom color set"] -->|"app.palette.color.add"| CORE["The core: My colors"]
 *   REMOVE["Remove"] -->|"app.palette.color.remove"| CORE
 *   CORE -->|"the app's state"| STORE["useAppStore: app.colors"]
 *   STORE --> POPOVER["Every style popover"]
 * ```
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import { APP_SNAPSHOT } from "@notorious/protocol";
import type { PalettePort } from "./boardStyles.ts";
import type { Bridge } from "./bridge.ts";
import { useAppStore } from "./store/appStore.ts";

/**
 * The part of the bridge My colors uses: running one registered command.
 */
export type CommandBridge = Pick<Bridge, "command">;

/**
 * No colors, the same list each time.
 */
const NONE: readonly string[] = Object.freeze([]);

/**
 * My colors as the app's state holds them.
 */
function current(): readonly string[] {
  return useAppStore.getState().app?.colors ?? NONE;
}

/**
 * Runs a My colors command and puts the app's state it answers in the store; a refusal leaves
 * the list as it was, and `say` tells the person.
 */
function run(
  bridge: CommandBridge,
  command: string,
  color: string,
  say: (message: BoardMessage) => void,
) {
  void bridge.command(command, { color }, APP_SNAPSHOT).then(
    (snapshot) => useAppStore.getState().setApp(snapshot),
    (error: unknown) => say(failure(error instanceof Error ? error.message : String(error))),
  );
}

/**
 * My colors through the bridge `bridge` gives when one is changed: what the board's style
 * popovers read and change.
 */
export function myColorsPort(
  bridge: () => CommandBridge,
  say: (message: BoardMessage) => void,
): PalettePort {
  return {
    colors: current,
    keep: (color) => {
      // Already first: nothing to change, and nothing written.
      if (current()[0] !== color) run(bridge(), "app.palette.color.add", color, say);
    },
    forget: (color) => {
      if (current().includes(color)) run(bridge(), "app.palette.color.remove", color, say);
    },
    subscribe: (listener) =>
      useAppStore.subscribe((state, before) => {
        if ((state.app?.colors ?? NONE) !== (before.app?.colors ?? NONE)) listener();
      }),
  };
}
