/**
 * @module
 * The title bar's board menu wired to the app (ADR-0046, #148): whether it is open, the rows it
 * draws (from the board store's grid, minimap, history and selection, the scene's snapping and
 * the person's preferences), and what a chosen row does: a view or history command through the
 * board screen's runner, a preference through the core, or the board's rename, Duplicate, Board
 * details, Show in File Explorer and Delete. A row's command runs on the board shown, exactly as
 * its key or its rail button runs it.
 */
import { useCallback, useState } from "react";
import type { NuiMenuItem } from "@notorious/ui/kit";
import { minimapShows, shownGrid, useBoardStore } from "./store/boardStore.ts";
import { useAppStore } from "./store/appStore.ts";
import { boardPreferences } from "./boardPreferences.ts";
import { checksSpelling } from "./blocks/shared/spellCheck.ts";
import {
  type BoardMenuAction,
  boardMenuAction,
  type BoardMenuChoice,
  boardMenuItems,
  type BoardMenuView,
} from "./titleBarMenu.ts";
import type { PageCall } from "./toolSlots.ts";

/**
 * What the app does for the board menu's rows that are not the board's own commands.
 */
export interface BoardMenuDoers {
  /**
   * Runs a command on the board shown, through its page runner.
   */
  page(call: PageCall): void;
  /**
   * Runs an app command in the core (a preference).
   */
  core(call: PageCall): void;
  /**
   * Renames the board shown in its place on the path.
   */
  rename(): void;
  /**
   * Copies the board shown beside it.
   */
  duplicate(): void;
  /**
   * Shows the board's details: when it was made and edited, what it holds and where its files
   * are.
   */
  details(): void;
  /**
   * Opens File Explorer at the board's folder in the vault.
   */
  reveal(): void;
  /**
   * Deletes the board shown (to Recently deleted) and goes Home.
   */
  remove(): void;
}

/**
 * Does what a row asks.
 */
export function runBoardMenuAction(action: BoardMenuAction, doers: BoardMenuDoers): void {
  switch (action.kind) {
    case "page":
      return doers.page(action.call);
    case "core":
      return doers.core(action.call);
    case "board":
      switch (action.does) {
        case "rename":
          return doers.rename();
        case "duplicate":
          return doers.duplicate();
        case "details":
          return doers.details();
        case "reveal":
          return doers.reveal();
        case "delete":
          return doers.remove();
      }
  }
}

/**
 * The board menu's view of the board on screen, from the board store and the preferences.
 */
function useBoardMenuView(theme: BoardMenuView["theme"], explorer: boolean): BoardMenuView {
  // What the board shows and can do, from the board store.
  const grid = useBoardStore(shownGrid);
  const minimap = useBoardStore(minimapShows);
  const layers = useBoardStore((state) => state.layersOpen);
  const comments = useBoardStore((state) => state.commentsShown);
  const commentsPanel = useBoardStore((state) => state.commentsPanelOpen);
  const frames = useBoardStore((state) => state.framesOpen);
  const canUndo = useBoardStore((state) => state.history.undo > 0);
  const canRedo = useBoardStore((state) => state.history.redo > 0);
  const undoLabel = useBoardStore((state) => state.history.undoLabel);
  const redoLabel = useBoardStore((state) => state.history.redoLabel);
  const selected = useBoardStore((state) => state.selection.length);
  const snap = useBoardStore((state) => state.runner?.snapToGrid === true);
  const background = useBoardStore((state) => state.background);
  // The device's preferences, read with their defaults.
  const navigation = useAppStore((state) => state.app?.preferences?.navigation);
  const cursors = useAppStore((state) => state.app?.preferences?.cursors);
  const alignment = useAppStore((state) => state.app?.preferences?.alignment);
  const bringing = useAppStore((state) => state.app?.preferences?.bringing);
  const toolbar = useAppStore((state) => state.app?.preferences?.toolbar);
  const proximity = useAppStore((state) => state.app?.preferences?.proximity);
  const smartDrawing = useAppStore((state) => state.app?.preferences?.smartDrawing);
  const kept = boardPreferences({
    navigation,
    cursors,
    alignment,
    bringing,
    toolbar,
    proximity,
    smartDrawing,
  });
  const spelling = useAppStore((state) => checksSpelling(state.app?.preferences?.spelling));
  return {
    grid,
    snap,
    background,
    minimap,
    layers,
    comments,
    commentsPanel,
    frames,
    canUndo,
    canRedo,
    undoLabel,
    redoLabel,
    selected,
    theme,
    navigation: kept.navigation,
    cursors: kept.cursors,
    alignment: kept.alignment,
    bringing: kept.bringing,
    toolbarOnSelect: !kept.toolbarKeyboardOnly,
    proximityConnect: kept.proximityConnect,
    smartDrawing: kept.smartDrawing,
    spelling,
    explorer,
  };
}

/**
 * The board menu's open state, its rows, and the chooser for them. A row the board cannot do
 * now is dimmed, so choosing one does nothing.
 *
 * The rows are taken as the menu opens and kept while it is open. The kit's Menu keeps a switch
 * it turned itself, and starts again from its rows, closing every submenu and dropping the
 * keyboard, whenever a row's check changes under it; so a switch turned in the menu must not come
 * back as new rows until the menu is opened again.
 */
export function useBoardMenu(
  theme: BoardMenuView["theme"],
  doers: BoardMenuDoers,
  explorer = true,
): {
  readonly open: boolean;
  readonly items: NuiMenuItem[];
  readonly setOpen: (open: boolean) => void;
  readonly choose: (choice: BoardMenuChoice) => void;
} {
  const view = useBoardMenuView(theme, explorer);
  const live = boardMenuItems(view);
  const [opened, setOpened] = useState<NuiMenuItem[] | null>(null);
  const choose = useCallback((choice: BoardMenuChoice) => {
    const action = boardMenuAction(choice, view);
    if (action !== null) runBoardMenuAction(action, doers);
  }, [view, doers]);
  const setOpen = (open: boolean) => setOpened(open ? live : null);
  return { open: opened !== null, items: opened ?? live, setOpen, choose };
}
