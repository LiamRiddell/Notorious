/**
 * @module
 * The main menu as the window builds it each time it opens (`mainMenu.ts` holds its rows): what the
 * board store, the app's snapshot and this device's preferences say now, as the menu's state, and
 * what its rows run, as the menu's actions. A preference row keeps the choice through the core's
 * `app.preference.set` and shows the answer.
 */
import { failure } from "./boardMessage.ts";
import { APP_SNAPSHOT } from "@notorious/protocol";
import { type Bridge, unlessCoreFailed } from "./bridge.ts";
import type { MainMenuActions, MainMenuState, MenuNavCommand } from "./mainMenu.ts";
import { newWindowChoice } from "./newWindow.ts";
import { runNavCommand } from "./paletteSources.ts";
import type { NavActions } from "./navigation.ts";
import { minimapShows, useBoardStore } from "./store/boardStore.ts";
import { useAppStore } from "./store/appStore.ts";
import type { AppSnapshot } from "./types.ts";

/**
 * The state of the main menu: whether a vault and a board are open, what the board's view shows,
 * and what this device's preferences are (a preference the core did not send reads as its default).
 */
export function mainMenuState(app: AppSnapshot | null, board: boolean): MainMenuState {
  const store = useBoardStore.getState();
  const kept = app?.preferences;
  return {
    vault: app !== null && app.vault !== null,
    board,
    gridVisible: store.gridVisible,
    minimapVisible: minimapShows(store),
    layersOpen: store.layersOpen,
    commentsShown: store.commentsShown,
    commentsPanelOpen: store.commentsPanelOpen,
    framesOpen: store.framesOpen,
    sidePanel: store.sidePanel,
    snapToGrid: store.runner?.snapToGrid === true,
    newWindow: newWindowChoice(app),
    wheel: kept?.wheel === "zooms" ? "zooms" : "pans",
    guides: kept?.alignment !== "off",
    singleKeys: kept?.singleKeys !== "off",
    motion: kept?.motion === "on" || kept?.motion === "off" ? kept.motion : "system",
    contrast: kept?.contrast === "on",
    precise: kept?.precise === "on",
  };
}

/**
 * What the main menu's rows run: a board command through the board's runner (a refusal is said
 * on the board), a section of Settings, a navigation command, the vault list, quitting, and a
 * preference kept by the core.
 */
export function mainMenuActions(
  parts: {
    readonly bridge: Bridge;
    readonly nav: NavActions;
    readonly manageVaults: () => void;
    readonly exit: () => void;
  },
): MainMenuActions {
  return {
    run: (command, input) => {
      try {
        useBoardStore.getState().commands?.run(command, input ?? {});
      } catch (error) {
        useBoardStore.getState().say(
          failure(error instanceof Error ? error.message : String(error)),
        );
      }
    },
    settings: (section) => useAppStore.getState().openSettings(section),
    navigate: (command: MenuNavCommand, input) => runNavCommand(command, parts.nav, input),
    manageVaults: parts.manageVaults,
    exit: parts.exit,
    preference: (name, value) =>
      void parts.bridge.command("app.preference.set", { name, value }, APP_SNAPSHOT).then(
        (snapshot) => useAppStore.getState().setApp(snapshot),
        (error) => unlessCoreFailed(error, undefined),
      ),
  };
}
