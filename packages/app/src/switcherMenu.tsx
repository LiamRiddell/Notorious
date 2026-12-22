/**
 * @module
 * The board switcher's row menu (issue #31, kit drop 4): a row's More button, a right-click on
 * the row, or Shift+F10 on the highlighted row opens the same menu a board card has on Home,
 * less Export: Open, Rename board, Duplicate, Move to project, Star, and Delete board. Each item
 * runs a registered command, so an agent can do the same.
 */
import { TREE_CHANGE } from "@notorious/protocol";
import { type ReactNode, useState } from "react";
import type { Bridge } from "./bridge.ts";
import { sayRefusal } from "./navigation.ts";
import { type MenuEntry, PopupMenu } from "./overlays.tsx";
import { useAppStore } from "./store/appStore.ts";
import type { TreeEntry } from "./types.ts";
import { entryMenu } from "./vaultHome/homeEntryMenu.tsx";
import { NameDialog, nameDialogLook } from "./vaultHome/nameDialog.tsx";

/**
 * Where a row menu opens: against the row's More button, or at the pointer.
 */
export type RowMenuAnchor = HTMLElement | { readonly x: number; readonly y: number };

/**
 * What the row menu needs from the app.
 */
export interface RowMenuOptions {
  readonly bridge: Bridge;
  readonly entries: readonly TreeEntry[];
  /**
   * The board shown now, which is renamed in the title bar rather than in a dialog.
   */
  readonly shown: string | null;
  readonly open: (entry: TreeEntry) => void;
  /**
   * Starts renaming the board shown, in the title bar's switcher.
   */
  readonly renameShown: () => void;
  /**
   * Copies a board beside the original, as Duplicate on Home does.
   */
  readonly duplicate: (entry: TreeEntry) => Promise<void>;
}

/**
 * The board a row menu was asked for, or undefined for an id that names no board in the tree:
 * a project, an entry that has gone, or anything else the switcher could send.
 */
export function rowMenuBoard(entries: readonly TreeEntry[], board: unknown): TreeEntry | undefined {
  if (typeof board !== "string") return undefined;
  return entries.find((item) => item.id === board && item.kind === "board");
}

/**
 * The menu for one row: a board card's menu, with Export left to Home and the board's own menu.
 */
export function rowMenuEntries(
  entry: TreeEntry,
  options: Omit<RowMenuOptions, "bridge"> & {
    readonly rename: (entry: TreeEntry) => void;
    readonly tree: (command: string, input: Record<string, unknown>) => unknown;
  },
): MenuEntry[] {
  return entryMenu(entry, {
    open: options.open,
    rename: (picked) =>
      picked.id === options.shown ? options.renameShown() : options.rename(picked),
    duplicate: (picked) => void options.duplicate(picked),
    move: (picked, parent) => options.tree("vault.entry.move", { entry: picked.id, parent }),
    projects: options.entries.filter((other) => other.kind === "project"),
    star: (picked) =>
      options.tree("vault.entry.star", { entry: picked.id, starred: picked.starred !== true }),
    remove: (picked) => {
      const pending = options.tree("vault.entry.remove", { entry: picked.id });
      // Deleting the board on screen leaves it for Home, as the board menu's Delete does.
      if (picked.id === options.shown && pending instanceof Promise) {
        void pending.then(() => leaveDeletedBoard(picked.id));
      }
    },
  });
}

/**
 * Shows Home when `id` is the board on screen and the tree no longer holds it (it was just
 * deleted), so the person never goes on typing into a board that is in Recently deleted.
 */
export function leaveDeletedBoard(id: string): void {
  const { app, board, openBoard } = useAppStore.getState();
  if (board?.id !== id || (app?.entries ?? []).some((entry) => entry.id === id)) return;
  openBoard(null);
}

/**
 * Runs a row menu's vault command and takes the tree it answers (#1191). A refusal (a board an
 * agent has just deleted, a name the vault does not take) is said as the window's notice and the
 * screen stays as it was. Never rejects.
 */
export function runTreeCommand(
  bridge: Pick<Bridge, "command">,
  command: string,
  input: Record<string, unknown>,
): Promise<void> {
  return bridge.command(command, input, TREE_CHANGE).then(
    (change) => useAppStore.getState().setEntries(change.entries),
    sayRefusal,
  );
}

/**
 * The row menu's state: the handler the switcher calls, which row's menu is open, and what to
 * draw over the window (the menu, and the rename dialog for a board that is not shown).
 */
export function useSwitcherRowMenu(options: RowMenuOptions): {
  readonly onRowMenu: (board: string, anchor: RowMenuAnchor) => void;
  readonly rowMenuOpen: string | null;
  readonly overlay: ReactNode;
} {
  const [menu, setMenu] = useState<{ entry: TreeEntry; anchor: RowMenuAnchor } | null>(null);
  const [naming, setNaming] = useState<TreeEntry | null>(null);
  const tree = (command: string, input: Record<string, unknown>) =>
    runTreeCommand(options.bridge, command, input);
  const onRowMenu = (board: string, anchor: RowMenuAnchor) => {
    const entry = rowMenuBoard(options.entries, board);
    if (entry !== undefined) setMenu({ entry, anchor });
  };
  const entries = menu === null
    ? []
    : rowMenuEntries(menu.entry, { ...options, rename: setNaming, tree });
  const overlay = (
    <>
      {menu === null ? null : (
        <PopupMenu
          label={menu.entry.name}
          entries={entries}
          {...("nodeType" in menu.anchor
            ? { at: { x: 0, y: 0 }, anchor: menu.anchor, placement: "bottom-end" as const }
            : { at: menu.anchor })}
          onClose={() => setMenu(null)}
        />
      )}
      {naming === null ? null : (
        <NameDialog
          {...nameDialogLook({ kind: "rename", entry: naming, name: naming.name }, [])}
          onClose={() => setNaming(null)}
          onDone={(name) => {
            setNaming(null);
            if (name !== naming.name) void tree("vault.entry.rename", { entry: naming.id, name });
            return Promise.resolve();
          }}
        />
      )}
    </>
  );
  return { onRowMenu, rowMenuOpen: menu?.entry.id ?? null, overlay };
}
