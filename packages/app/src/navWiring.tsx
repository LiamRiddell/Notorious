/**
 * @module
 * Connects navigation to the app (ADR-0278): what the core does for it (opening a vault, making a
 * board), the rows of the arrows' menus, the Go to panel over the window, the row menu a board row
 * has there (#31), the refusal notice, and the keys on screens with no board. The rules are
 * `navModel.ts` and `navMenus.ts`; the commands' work is `navigation.ts`.
 */
import { APP_SNAPSHOT } from "@notorious/protocol";
import { type ReactNode, useEffect, useRef } from "react";
import { Nui } from "@notorious/ui/kit";
import type { Bridge } from "./bridge.ts";
import { translate, useTranslate } from "./language.ts";
import { crumbMenu, type MenuActions } from "./navMenus.ts";
import type { NavLevel, NavSnapshot } from "./navModel.ts";
import {
  chooseVault,
  followRecentBoards,
  navActions,
  navSnapshot,
  setNavHost,
} from "./navigation.ts";
import { useNavStore } from "./navStore.ts";
import { listenForNavKeys } from "./keyboard/navKeys.ts";
import type { MenuEntry } from "./overlays.tsx";
import { type RowMenuAnchor, useSwitcherRowMenu } from "./switcherMenu.tsx";
import { useAppStore } from "./store/appStore.ts";
import { useSetupShowing } from "./setupShowing.ts";
import { holdFor, useToastHold } from "./toastHold.ts";
import type { TreeEntry } from "./types.ts";

/**
 * What navigation needs from the app.
 */
export interface NavWiring {
  readonly bridge: Bridge;
  readonly entries: readonly TreeEntry[];
  readonly shown: string | null;
  /**
   * Whether a vault is open and the first run is over: before that, no navigation keys.
   */
  readonly enabled: boolean;
  newBoard(): Promise<void>;
  renameShown(): void;
  duplicate(entry: TreeEntry): Promise<void>;
}

/**
 * How long a refusal's notice stays, in milliseconds: `duration-toast-hold`.
 */
export const NOTICE_MS: number = holdFor(false);

/**
 * The rows of the menus the arrows open, doing what they say through the navigation commands.
 */
export function menuActions(): MenuActions {
  return {
    translate,
    pick: (kind, id) => void navActions.switch(kind, id),
    find: (column) => navActions.open(column),
    newBoard: () => void navActions.newBoard(),
    newProject: () => navActions.newProject(),
    chooseVault,
  };
}

/**
 * The rows of one level's arrow menu for the app as it is now; none before the app is known.
 */
export function siblingRows(
  level: NavLevel,
  snapshot: NavSnapshot | null = navSnapshot(),
): MenuEntry[] {
  return snapshot === null ? [] : crumbMenu(level, snapshot, menuActions());
}

/**
 * Gives navigation the app's own parts for as long as the app lives, remembers the boards shown,
 * and listens for the navigation keys when no board has the keyboard.
 */
function useNavHost(wiring: NavWiring): void {
  const { bridge } = wiring;
  const latest = useRef(wiring);
  latest.current = wiring;
  useEffect(() => {
    const stopHost = setNavHost({
      openVault: async (path) => {
        const snapshot = await bridge.command("app.vault.open", { path }, APP_SNAPSHOT);
        useAppStore.getState().setApp(snapshot);
      },
      chooseVault: () => {
        const { app, openBoard, setApp } = useAppStore.getState();
        openBoard(null);
        if (app !== null) setApp({ ...app, vault: null });
      },
      newBoard: () => latest.current.newBoard(),
      // A vault in a window of its own (#1380): the snapshot says which vaults other windows hold.
      openInWindow: async (vault) => {
        const snapshot = await bridge.command("app.vault.open_in_window", { vault }, APP_SNAPSHOT);
        useAppStore.getState().setApp(snapshot);
      },
    });
    const stopRecent = followRecentBoards();
    return () => {
      stopHost();
      stopRecent();
    };
  }, [bridge]);
  useEffect(() => wiring.enabled ? listenForNavKeys(navActions) : undefined, [wiring.enabled]);
}

/**
 * The refusal notice: what the last refused move or action says (`sayRefusal`), over whatever
 * screen is on, gone after a while or when dismissed. One said during the first setup waits for its
 * end, and only then starts its while (#4212).
 */
export function NavNotice(): ReactNode {
  const t = useTranslate();
  const notice = useNavStore((state) => state.notice);
  const action = useNavStore((state) => state.noticeAction);
  const setup = useSetupShowing();
  const shown = notice !== null && !setup;
  // A notice that offers something stays twice as long, as the board's messages do.
  useToastHold(
    shown,
    action !== null,
    () => useNavStore.getState().setNotice(null),
    notice,
  );
  if (!shown) return null;
  return (
    <Nui.Toast
      tone="warning"
      title={notice}
      dismissLabel={t("nav.notice.dismiss")}
      onDismiss={() => useNavStore.getState().setNotice(null)}
      {...(action === null ? {} : { action: action.label, onAction: action.run })}
    />
  );
}

/**
 * Navigation's pieces for the app: the arrows' rows and what to draw over the window.
 */
export function useNavigation(wiring: NavWiring): {
  readonly siblings: (level: NavLevel) => readonly MenuEntry[];
  readonly overlay: ReactNode;
  /**
   * Opens the board card's menu for a board row of the navigation panel (ADR-0462).
   */
  readonly onBoardMenu: (board: string, anchor: RowMenuAnchor) => void;
} {
  useNavHost(wiring);
  // A row of the panel's boards has the board card's menu (issue #31).
  const rowMenu = useSwitcherRowMenu({
    bridge: wiring.bridge,
    entries: wiring.entries,
    shown: wiring.shown,
    open: (entry) => {
      useNavStore.getState().closePanel();
      useAppStore.getState().openBoard(entry);
    },
    renameShown: wiring.renameShown,
    duplicate: wiring.duplicate,
  });
  // The tree a row menu was asked for may have lost the board; the menu then does not open, and
  // the person is told.
  const onBoardMenu = (board: string, anchor: RowMenuAnchor) => {
    if (!wiring.entries.some((entry) => entry.id === board)) {
      useNavStore.getState().setNotice(translate("nav.refused.board"));
      return;
    }
    rowMenu.onRowMenu(board, anchor);
  };
  return {
    siblings: (level) => siblingRows(level),
    onBoardMenu,
    overlay: (
      <>
        {rowMenu.overlay}
        <NavNotice />
      </>
    ),
  };
}
