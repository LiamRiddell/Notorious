/**
 * @module
 * Which screen the window shows and how a window layer reaches the core from it (agent chat step 7,
 * docs/features/agent-chat.md sections 2.2 and 8). A layer such as the agent chat is drawn over every
 * screen with a vault, and on Home, a project and Settings no board's host is there to carry its
 * commands, so the app hands the window one port to the core (`setWindowCommands`) while it is
 * connected, and says which screen is on show: a board, Settings, or Home with the project the
 * navigation panel selects (none for the boards in no project, which is the vault's home).
 *
 * ```mermaid
 * flowchart LR
 *   APP["App: bridge"] -->|"setWindowCommands"| PORT["Window command port"]
 *   PORT --> LAYER["Window layer"]
 *   STORE["App store, Home pick"] --> SCREEN["windowScreen()"]
 *   SCREEN --> LAYER
 * ```
 */
import { APP_SNAPSHOT } from "@notorious/protocol";
import type { Bridge } from "./bridge.ts";
import type { AppCommandPort } from "./plugins/appViews.ts";
import { homeProjectOf, useHomeProject } from "./homeProject.ts";
import { useAppStore } from "./store/appStore.ts";

/**
 * The screen on show: a board, Settings, or Home, which is the vault's home (`project` null) or a
 * project's.
 */
export type WindowScreen =
  | { readonly kind: "board" }
  | { readonly kind: "settings" }
  | {
    readonly kind: "home";
    readonly project: { readonly id: string; readonly name: string } | null;
  };

/**
 * The port a window layer runs app commands through over `bridge`: `run` is an app command whose
 * answer, the app as it now is, the page then shows; `ask` is a command that answers something else,
 * read against its schema. Both reject with the core's reason when it refuses.
 */
export function windowPortOf(bridge: Pick<Bridge, "command" | "subscribe">): AppCommandPort {
  return {
    run: async (command, input) =>
      useAppStore.getState().setApp(await bridge.command(command, { ...input }, APP_SNAPSHOT)),
    ask: (command, input, answer) => bridge.command(command, input, answer),
    follow: (topic, listener) => bridge.subscribe(topic, listener),
  };
}

/**
 * The port to the core the window holds now, or null while the app is not connected to one.
 */
let port: AppCommandPort | null = null;

/**
 * Hands the window its port to the core, or takes it back with null (the page lost its core).
 */
export function setWindowCommands(next: AppCommandPort | null): void {
  port = next;
}

/**
 * The port a window layer runs app commands through, or null when the core cannot be reached.
 */
export function windowCommands(): AppCommandPort | null {
  return port;
}

/**
 * The screen on show now, read from the app's state: Settings while a section is open, a board
 * while one is shown, else Home with the project the navigation panel selects (named as the tree names it).
 */
export function windowScreen(): WindowScreen {
  const state = useAppStore.getState();
  if (state.settings !== null) return { kind: "settings" };
  if (state.board !== null) return { kind: "board" };
  const entries = state.app?.entries ?? [];
  const chosen = useHomeProject.getState();
  const vault = state.app?.vault ?? null;
  const picked = vault !== null && chosen.vault === vault.id ? chosen.chosen : undefined;
  const id = homeProjectOf(entries, vault?.recentBoards ?? [], picked);
  const project = id === null ? undefined : entries.find((entry) => entry.id === id);
  return {
    kind: "home",
    project: project === undefined ? null : { id: project.id, name: project.name },
  };
}

/**
 * Calls `listener` when the screen on show may have changed; answers the function that stops it.
 */
export function subscribeWindowScreen(listener: () => void): () => void {
  const stops = [
    useAppStore.subscribe((state, before) => {
      if (
        state.settings !== before.settings || state.board !== before.board ||
        state.app?.entries !== before.app?.entries
      ) listener();
    }),
    useHomeProject.subscribe(listener),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
