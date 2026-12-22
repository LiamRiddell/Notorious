/**
 * @module
 * The page's side of brand colors (#221, ADR-0182): the vault's brand colors as the core last
 * sent them in the app's state, the same list until it changes; Add, Rename and Remove run
 * `vault.brand.color.add`, `.rename` and `.remove`, each answered with the app's state, which
 * every window of the vault then reads. The vault keeps the list in its tree, so every board of
 * the vault shows the same colors first, and so does every device the vault syncs to once it is
 * opened again.
 *
 * ```mermaid
 * flowchart LR
 *   ADD["Add, Rename, Remove"] -->|"vault.brand.color.*"| CORE["The core: the vault's tree"]
 *   CORE -->|"the app's state"| STORE["useAppStore: app.vault.brandColors"]
 *   STORE --> POPOVER["Every style popover: Brand colors"]
 * ```
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import { APP_SNAPSHOT, type BrandColor } from "@notorious/protocol";
import type { BrandPort } from "./boardStyles.ts";
import type { CommandBridge } from "./myColors.ts";
import { useAppStore } from "./store/appStore.ts";

/**
 * No brand colors, the same list each time.
 */
const NONE: readonly BrandColor[] = Object.freeze([]);

/**
 * The brand colors as the app's state holds them.
 */
function current(): readonly BrandColor[] {
  return useAppStore.getState().app?.vault?.brandColors ?? NONE;
}

/**
 * Runs a brand color command and puts the app's state it answers in the store; a refusal leaves
 * the list as it was, and `say` tells the person why.
 */
function run(
  bridge: CommandBridge,
  command: string,
  input: Readonly<Record<string, string>>,
  say: (message: BoardMessage) => void,
) {
  void bridge.command(command, input, APP_SNAPSHOT).then(
    (snapshot) => useAppStore.getState().setApp(snapshot),
    (error: unknown) => say(failure(error instanceof Error ? error.message : String(error))),
  );
}

/**
 * The vault's brand colors through the bridge `bridge` gives when one is changed: what the
 * board's style popovers read and change.
 */
export function brandColorsPort(
  bridge: () => CommandBridge,
  say: (message: BoardMessage) => void,
): BrandPort {
  return {
    colors: current,
    add: (name, hex) => run(bridge(), "vault.brand.color.add", { name, hex }, say),
    rename: (id, name) => {
      // A color gone since the popover opened, or a name unchanged: nothing to write.
      const color = current().find((each) => each.id === id);
      if (color !== undefined && color.name !== name) {
        run(bridge(), "vault.brand.color.rename", { id, name }, say);
      }
    },
    remove: (id) => {
      if (current().some((each) => each.id === id)) {
        run(bridge(), "vault.brand.color.remove", { id }, say);
      }
    },
    subscribe: (listener) =>
      useAppStore.subscribe((state, before) => {
        const now = state.app?.vault?.brandColors ?? NONE;
        if (now !== (before.app?.vault?.brandColors ?? NONE)) listener();
      }),
  };
}
