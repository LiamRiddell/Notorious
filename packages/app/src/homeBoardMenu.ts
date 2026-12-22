/**
 * @module
 * A board's rows in its menu on Home, after Duplicate (#1732, #3035, #3036): Move to project, Star
 * or Unstar, Copy board link, Export board and Details, each shown where the app can do it. The
 * menu itself, with Open and Delete around them, is `entryMenu` in `vaultHome.tsx`.
 */
import type { MenuEntry } from "./overlays.tsx";
import { translate } from "./language.ts";
import type { TreeEntry } from "./types.ts";
import type { EntryHandlers } from "./vaultHome/homeHelpers.ts";

/**
 * Move to project's rows: each project the entry is not in. A board has no way out of every
 * project (ADR-0186); a project nested in another keeps a row to the top. With nowhere to go the
 * kit draws the submenu disabled.
 */
export function moveEntries(entry: TreeEntry, handlers: EntryHandlers): MenuEntry[] {
  const move = handlers.move;
  if (move === undefined) return [];
  const top = entry.parent === null || entry.kind !== "project"
    ? []
    : [{ label: translate("vaultHome.topOfVault"), icon: "folder", run: () => move(entry, null) }];
  const projects = (handlers.projects ?? []).filter((project) => project.id !== entry.parent);
  return [
    ...top,
    ...projects.map((project) => ({
      label: project.name,
      icon: "folder",
      run: () => move(entry, project.id),
    })),
  ];
}

/**
 * A board's own rows after Duplicate: Move to project, Star or Unstar, and Export board, each
 * shown where the app can do it.
 */
export function boardEntries(entry: TreeEntry, handlers: EntryHandlers): MenuEntry[] {
  const { star, exportBoard } = handlers;
  // A row is left out where the app cannot do it, so the menu never offers what would be refused.
  return [
    ...(handlers.move === undefined ? [] : [{
      label: translate("vaultHome.moveToProject"),
      icon: "move",
      items: moveEntries(entry, handlers),
    }]),
    ...(star === undefined ? [] : [{
      label: translate(entry.starred === true ? "vaultHome.unstar" : "vaultHome.star"),
      icon: "star",
      kbd: "S",
      run: () => star(entry),
    }]),
    ...(handlers.copyLink === undefined ? [] : [{
      label: translate("home.menu.copyLink"),
      icon: "link",
      run: () => handlers.copyLink?.(entry),
    }]),
    ...(exportBoard === undefined ? [] : [{
      label: translate("vaultHome.exportBoard"),
      icon: "download",
      run: () => exportBoard(entry),
    }]),
    ...(handlers.details === undefined ? [] : [{
      label: translate("home.menu.details"),
      icon: "info",
      run: () => handlers.details?.(entry),
    }]),
  ];
}
