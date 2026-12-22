/**
 * @module
 * The Go to panel's columns and keys, with no screen in them (ADR-0278). The panel lists the
 * vaults in one column, the projects in a second and the boards of the chosen project in a third;
 * the arrow keys move within a column and across them, and typing replaces the columns with
 * ranked results. This module makes the rows, steps the highlight and says what Enter does, so
 * a panel of ten thousand boards, a project deleted under it or an empty vault are plain cases
 * with plain answers: a column draws at most `PANEL_ROWS` rows and says how many it left out.
 */
import {
  boardCounts,
  boardsOf,
  type NavHit,
  type NavLevel,
  type NavSnapshot,
  projectOf,
  projectsOf,
} from "./navModel.ts";
import type { NavColumn } from "./navStore.ts";
import type { TreeEntry } from "./types.ts";

/**
 * The most rows a column draws; the rest are one line saying how many.
 */
export const PANEL_ROWS = 200;

/**
 * A row of a column.
 */
export type PanelRow =
  | {
    readonly kind: "vault";
    readonly id: string;
    readonly name: string;
    readonly current: boolean;
    /**
     * Why the vault cannot be chosen, or null.
     */
    readonly blocked: "elsewhere" | "missing" | "newer" | "older" | "damaged" | "locked" | null;
  }
  | {
    readonly kind: "project";
    readonly id: string;
    readonly name: string;
    readonly count: number;
    readonly current: boolean;
  }
  | {
    readonly kind: "board";
    readonly id: string;
    readonly name: string;
    readonly documentId: string;
    readonly current: boolean;
    readonly entry: TreeEntry;
  }
  | { readonly kind: "action"; readonly action: "open-vault" | "new-project" | "new-board" };

/**
 * The three columns, and the project whose boards the third lists.
 */
export interface PanelColumns {
  readonly vault: readonly PanelRow[];
  readonly projects: readonly PanelRow[];
  readonly boards: readonly PanelRow[];
  /**
   * The project chosen, or null when the vault has none.
   */
  readonly project: TreeEntry | null;
  /**
   * How many rows each column left out.
   */
  readonly left: { readonly projects: number; readonly boards: number };
}

/**
 * The project whose boards are listed: the one asked for if the tree still has it, else the one
 * holding the board shown, else the first.
 */
export function chosenProject(snapshot: NavSnapshot, asked: string | null): TreeEntry | null {
  const projects = projectsOf(snapshot.entries);
  return projects.find((project) => project.id === asked) ??
    projectOf(snapshot.entries, snapshot.board) ?? projects[0] ?? null;
}

/**
 * The vault column's rows: the vault open here first and marked, then the others from the recent
 * list, each saying why it cannot be chosen when another window holds it or it will not open.
 */
export function vaultRows(snapshot: NavSnapshot): PanelRow[] {
  const rows: PanelRow[] = [];
  if (snapshot.vault !== null) {
    const { id, name } = snapshot.vault;
    rows.push({ kind: "vault", id, name, current: true, blocked: null });
  }
  for (const vault of snapshot.recent) {
    if (vault.id === snapshot.vault?.id) continue;
    const held = snapshot.elsewhere.includes(vault.id);
    rows.push({
      kind: "vault",
      id: vault.id,
      name: vault.name,
      current: false,
      blocked: held ? "elsewhere" : vault.status ?? null,
    });
  }
  return rows;
}

/**
 * The panel's columns for the tree as it is now.
 */
export function panelColumns(snapshot: NavSnapshot, asked: string | null): PanelColumns {
  const project = chosenProject(snapshot, asked);
  const here = projectOf(snapshot.entries, snapshot.board)?.id ?? null;
  const counts = boardCounts(snapshot.entries);
  const projects = projectsOf(snapshot.entries);
  // A column draws at most PANEL_ROWS rows and counts what it left out.
  const boards = project === null ? [] : boardsOf(snapshot.entries, project.id);
  return {
    vault: [...vaultRows(snapshot).slice(0, PANEL_ROWS), { kind: "action", action: "open-vault" }],
    projects: [
      ...projects.slice(0, PANEL_ROWS).map((entry): PanelRow => ({
        kind: "project",
        id: entry.id,
        name: entry.name,
        count: counts.get(entry.id) ?? 0,
        current: entry.id === here,
      })),
      { kind: "action", action: "new-project" },
    ],
    boards: [
      ...boards.slice(0, PANEL_ROWS).flatMap((entry): PanelRow[] =>
        entry.documentId === null ? [] : [{
          kind: "board",
          id: entry.id,
          name: entry.name,
          documentId: entry.documentId,
          current: entry.id === snapshot.board,
          entry,
        }]
      ),
      ...(project === null ? [] : [{ kind: "action", action: "new-board" } as const]),
    ],
    project,
    left: {
      projects: Math.max(0, projects.length - PANEL_ROWS),
      boards: Math.max(0, boards.length - PANEL_ROWS),
    },
  };
}

/**
 * Where the highlight is.
 */
export interface PanelState {
  readonly column: NavColumn;
  readonly at: Readonly<Record<NavColumn, number>>;
  /**
   * The project whose boards the third column lists, by id, or null for the default.
   */
  readonly project: string | null;
  /**
   * The highlighted result while a search is typed.
   */
  readonly result: number;
}

/**
 * The keys the panel reads.
 */
export type PanelKey = "up" | "down" | "left" | "right" | "home" | "end";

/**
 * The columns in order.
 */
const ORDER: readonly NavColumn[] = ["vault", "projects", "boards"];

/**
 * The state a panel opens in: the column asked for (else the boards), on the project of the board
 * shown, the highlight on the row that is open now.
 */
export function openingState(
  snapshot: NavSnapshot,
  column: NavColumn | null,
): PanelState {
  const columns = panelColumns(snapshot, null);
  const projects = columns.projects.findIndex((row) => row.kind === "project" && row.current);
  const boards = columns.boards.findIndex((row) => row.kind === "board" && row.current);
  return {
    column: column ?? "boards",
    at: { vault: 0, projects: Math.max(0, projects), boards: Math.max(0, boards) },
    project: columns.project?.id ?? null,
    result: 0,
  };
}

/**
 * A step within `count` rows, kept inside them.
 */
export function stepWithin(at: number, delta: number, count: number): number {
  if (count <= 0) return 0;
  const next = Number.isFinite(at + delta) ? Math.trunc(at + delta) : 0;
  return Math.min(count - 1, Math.max(0, next));
}

/**
 * The state after a key with the columns drawn, or while a search is typed (`results` rows).
 * Up and Down stop at the first and last row; Left and Right change column and stop at the
 * ends; Home and End go to the first and last row. A project row highlighted chooses that project
 * for the third column; a column that has no rows keeps the highlight at nothing.
 */
export function pressKey(
  state: PanelState,
  key: PanelKey,
  columns: PanelColumns,
  results: number | null,
): PanelState {
  if (results !== null) {
    if (key === "up" || key === "down") {
      return { ...state, result: stepWithin(state.result, key === "up" ? -1 : 1, results) };
    }
    return key === "home"
      ? { ...state, result: 0 }
      : key === "end"
      ? { ...state, result: Math.max(0, results - 1) }
      : state;
  }
  if (key === "left" || key === "right") {
    const to = ORDER[stepWithin(ORDER.indexOf(state.column), key === "left" ? -1 : 1, 3)];
    return to === undefined ? state : { ...state, column: to };
  }
  const rows = columns[state.column];
  const next = key === "home"
    ? 0
    : key === "end"
    ? Math.max(0, rows.length - 1)
    : stepWithin(state.at[state.column], key === "up" ? -1 : 1, rows.length);
  const moved = { ...state, at: { ...state.at, [state.column]: next } };
  const row = rows[next];
  // Highlighting a project lists its boards in the third column, starting at its first.
  return state.column === "projects" && row?.kind === "project"
    ? { ...moved, project: row.id, at: { ...moved.at, boards: 0 } }
    : moved;
}

/**
 * What Enter, or a press on a row, does.
 */
export type PanelAction =
  | { readonly kind: "switch"; readonly level: NavLevel; readonly id: string }
  | { readonly kind: "new-board" | "new-project" | "choose-vault" };

/**
 * Search results in the order they are drawn: boards, then projects, then vaults, each kept in its
 * rank, so the keys step through the rows as they stand on screen.
 */
export function groupHits(hits: readonly NavHit[]): NavHit[] {
  return (["board", "project", "vault"] as const).flatMap((kind) =>
    hits.filter((hit) => hit.kind === kind)
  );
}

/**
 * What a row does when chosen, or null for a row that cannot be (a vault another window holds, a
 * vault that is missing).
 */
export function actionOf(row: PanelRow | undefined): PanelAction | null {
  if (row === undefined) return null;
  switch (row.kind) {
    case "vault":
      return row.blocked === null ? { kind: "switch", level: "vault", id: row.id } : null;
    case "project":
      return { kind: "switch", level: "project", id: row.id };
    case "board":
      return { kind: "switch", level: "board", id: row.id };
    case "action":
      return {
        kind: row.action === "open-vault"
          ? "choose-vault"
          : row.action === "new-board"
          ? "new-board"
          : "new-project",
      };
  }
}

/**
 * What a search result does when chosen.
 */
export function hitAction(hit: NavHit | undefined): PanelAction | null {
  if (hit === undefined || hit.disabled) return null;
  return { kind: "switch", level: hit.kind, id: hit.id };
}

/**
 * The row highlighted in the column the keyboard is in.
 */
export function highlighted(state: PanelState, columns: PanelColumns): PanelRow | undefined {
  return columns[state.column][state.at[state.column]];
}

/**
 * The state with every highlight kept inside the rows there are now: a project deleted under the
 * panel, or a column that shrank, never leaves the highlight on nothing.
 */
export function settled(
  state: PanelState,
  columns: PanelColumns,
  results: number | null,
): PanelState {
  const at = {
    vault: stepWithin(state.at.vault, 0, columns.vault.length),
    projects: stepWithin(state.at.projects, 0, columns.projects.length),
    boards: stepWithin(state.at.boards, 0, columns.boards.length),
  };
  const result = stepWithin(state.result, 0, results ?? 0);
  return at.vault === state.at.vault && at.projects === state.at.projects &&
      at.boards === state.at.boards && result === state.result
    ? state
    : { ...state, at, result };
}
