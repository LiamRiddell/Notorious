/**
 * @module
 * The rows of the menus the arrows beside the path's names open (ADR-0278): the vault's arrow lists
 * the vaults, the project's lists the projects with their board counts (each opening a flyout of
 * its boards, so one choice reaches any board in the vault), and the board's lists the boards of
 * its project, with New board at the foot. The shown one is marked. A list longer than
 * eight rows gets Find at its head, which opens the Go to panel on that column; a list too long
 * to draw is cut with "N more…", which does the same, so ten thousand boards are never ten
 * thousand rows. Names are rows' text, never markup. A vault another window holds is dimmed and
 * says so.
 */
import { formatShortcut } from "@notorious/commands";
import type { Translate } from "./language.ts";
import type { MenuEntry } from "./overlays.tsx";
import {
  boardCounts,
  boardsOf,
  type NavLevel,
  type NavSnapshot,
  projectOf,
  projectsOf,
} from "./navModel.ts";
import type { NavColumn } from "./navStore.ts";
import type { TreeEntry } from "./types.ts";

/**
 * More rows than this, and the menu starts with Find.
 */
export const FIND_ABOVE = 8;

/**
 * The most projects, boards and vaults a menu draws before "N more…".
 */
export const ROWS_SHOWN = Object.freeze({ vaults: 12, projects: 20, boards: 40, flyout: 6 });

/**
 * What a menu's rows do.
 */
export interface MenuActions {
  readonly translate: Translate;
  /**
   * Shows a vault, project or board.
   */
  pick(kind: NavLevel, id: string): void;
  /**
   * Opens the Go to panel on a column, with the project whose boards it starts on.
   */
  find(column: NavColumn): void;
  newBoard(): void;
  newProject(): void;
  chooseVault(): void;
}

/**
 * The Find row at the head of a long list.
 */
function findRow(
  label: string,
  column: NavColumn,
  actions: MenuActions,
): readonly MenuEntry[] {
  return [
    { label, icon: "search", run: () => actions.find(column) },
    { label: "", separator: true },
  ];
}

/**
 * The "N more…" row that ends a cut list.
 */
function moreRow(count: number, column: NavColumn, actions: MenuActions): readonly MenuEntry[] {
  return count <= 0 ? [] : [{
    label: actions.translate("nav.more", { count }),
    run: () => actions.find(column),
  }];
}

/**
 * The vault arrow's menu: the vault open here, marked, then the others from the recent list,
 * then Open another vault. A vault another window holds is dimmed and named; one that is missing
 * or damaged says so.
 */
export function vaultMenu(snapshot: NavSnapshot, actions: MenuActions): MenuEntry[] {
  const { translate } = actions;
  const others = snapshot.recent.filter((vault) => vault.id !== snapshot.vault?.id);
  const shown = others.slice(0, ROWS_SHOWN.vaults);
  // The vault open here is first and marked: choosing it goes to its Home.
  const current: MenuEntry[] = snapshot.vault === null ? [] : [{
    label: snapshot.vault.name,
    icon: "folder",
    type: "radio",
    checked: true,
    run: () => actions.pick("vault", snapshot.vault?.id ?? ""),
  }];
  // A vault another window holds, or one whose folder is missing, is dimmed and says why.
  const rows = shown.map((vault): MenuEntry => {
    const held = snapshot.elsewhere.includes(vault.id);
    const unusable = vault.status !== undefined && vault.status !== null;
    return {
      label: vault.name,
      icon: "folder",
      ...(held
        ? { description: translate("nav.vault.elsewhere"), disabled: true }
        : unusable
        ? { description: translate(`nav.vault.${vault.status ?? "missing"}`), disabled: true }
        : { run: () => actions.pick("vault", vault.id) }),
    };
  });
  const all = current.length + others.length;
  return [
    ...(all > FIND_ABOVE ? findRow(translate("nav.find.vault"), "vault", actions) : []),
    ...current,
    ...rows,
    ...moreRow(others.length - shown.length, "vault", actions),
    { label: "", separator: true },
    { label: translate("nav.vault.open"), icon: "folder-open", run: actions.chooseVault },
  ];
}

/**
 * A project's flyout: its page, then its boards, each opening that board, cut with "N more…".
 */
function flyout(
  project: TreeEntry,
  snapshot: NavSnapshot,
  actions: MenuActions,
): MenuEntry[] {
  const boards = boardsOf(snapshot.entries, project.id);
  // A project with ten thousand boards draws its first dozen and a row that opens its page.
  const shown = boards.slice(0, ROWS_SHOWN.flyout);
  return [
    {
      label: actions.translate("nav.project.page"),
      icon: "folder-open",
      run: () => actions.pick("project", project.id),
    },
    { label: "", separator: true },
    ...(boards.length === 0
      ? [{ label: actions.translate("nav.project.noBoards"), disabled: true }]
      : []),
    ...shown.map((board): MenuEntry => ({
      label: board.name,
      icon: "board",
      ...(board.id === snapshot.board ? { type: "radio" as const, checked: true } : {}),
      run: () => actions.pick("board", board.id),
    })),
    ...(boards.length > shown.length
      ? [{
        label: actions.translate("nav.more", { count: boards.length - shown.length }),
        run: () => actions.pick("project", project.id),
      }]
      : []),
  ];
}

/**
 * The project arrow's menu: each project with its board count and a flyout of its boards, the
 * project holding the board shown first, then New project.
 */
export function projectMenu(snapshot: NavSnapshot, actions: MenuActions): MenuEntry[] {
  const { translate } = actions;
  const projects = projectsOf(snapshot.entries);
  const counts = boardCounts(snapshot.entries);
  const here = projectOf(snapshot.entries, snapshot.board);
  // The project holding the board shown goes first, the rest keep the tree order.
  const ordered = here === undefined
    ? projects
    : [here, ...projects.filter((project) => project.id !== here.id)];
  const shown = ordered.slice(0, ROWS_SHOWN.projects);
  return [
    ...(projects.length > FIND_ABOVE
      ? findRow(translate("nav.find.project"), "projects", actions)
      : []),
    ...shown.map((project): MenuEntry => ({
      label: project.name,
      icon: "folder",
      hint: String(counts.get(project.id) ?? 0),
      ...(project.id === here?.id ? { description: translate("nav.project.current") } : {}),
      items: flyout(project, snapshot, actions),
    })),
    ...moreRow(projects.length - shown.length, "projects", actions),
    { label: "", separator: true },
    {
      label: translate("nav.project.new"),
      icon: "plus",
      kbd: formatShortcut("Ctrl+Shift+P"),
      run: actions.newProject,
    },
  ];
}

/**
 * The board arrow's menu: the boards beside the one shown, it marked, then New board.
 */
export function boardMenu(snapshot: NavSnapshot, actions: MenuActions): MenuEntry[] {
  const { translate } = actions;
  const here = projectOf(snapshot.entries, snapshot.board);
  const boards = boardsOf(snapshot.entries, here?.id ?? null);
  const shown = boards.slice(0, ROWS_SHOWN.boards);
  return [
    ...(boards.length > FIND_ABOVE ? findRow(translate("nav.find.board"), "boards", actions) : []),
    ...shown.map((board): MenuEntry => ({
      label: board.name,
      icon: "board",
      ...(board.id === snapshot.board ? { type: "radio" as const, checked: true } : {}),
      run: () => actions.pick("board", board.id),
    })),
    ...moreRow(boards.length - shown.length, "boards", actions),
    { label: "", separator: true },
    {
      label: translate("nav.board.new"),
      icon: "plus",
      kbd: formatShortcut("Ctrl+T"),
      run: actions.newBoard,
    },
  ];
}

/**
 * The menu a level's arrow opens.
 */
export function crumbMenu(
  level: NavLevel,
  snapshot: NavSnapshot,
  actions: MenuActions,
): MenuEntry[] {
  if (level === "vault") return vaultMenu(snapshot, actions);
  return level === "project" ? projectMenu(snapshot, actions) : boardMenu(snapshot, actions);
}
