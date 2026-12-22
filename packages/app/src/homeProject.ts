/**
 * @module
 * Which project the navigation panel selects (#2299). The person's own pick holds across Home leaving and
 * coming back (Settings and Back) until they open a board; opening a board makes its project the
 * pick, so Home from a board lands among the boards they were working with. With no pick, Home
 * selects the project of the board opened last (the core keeps the boards opened lately, newest
 * first, so a reload on Home lands there too), and with none of those, the first project.
 *
 * ```mermaid
 * flowchart TD
 *   PICK{"picked here, or a board opened?"} -->|"yes"| PICKED["the pick"]
 *   PICK -->|"no"| LAST{"a board opened lately in a project?"}
 *   LAST -->|"yes"| OF["that board's project"]
 *   LAST -->|"no"| FIRST["the first project"]
 * ```
 */
import { create } from "zustand";
import { useAppStore } from "./store/appStore.ts";
import type { TreeEntry } from "./types.ts";

/**
 * The pick the person made on Home, for the vault it was made in: a project's id, null for the
 * boards in no project, or undefined for none made.
 */
export interface HomeProjectState {
  readonly vault: string | null;
  readonly chosen: string | null | undefined;
  /**
   * Keeps a pick made on Home in `vault`.
   */
  choose(vault: string | null, project: string | null): void;
}

/**
 * The Home pick, held outside the screen so it outlives it.
 */
export const useHomeProject = create<HomeProjectState>()((set) => ({
  vault: null,
  chosen: undefined,
  choose: (vault, project) => set({ vault, chosen: project }),
}));

/**
 * The project Home selects: the pick when it names a project (or the boards in none) that is still
 * there; else the project of the newest board of `recentBoards` (document ids, newest first) that
 * sits in one; else the first project, or null when there is none.
 */
export function homeProjectOf(
  entries: readonly TreeEntry[],
  recentBoards: readonly string[],
  chosen: string | null | undefined,
): string | null {
  const projects = entries.filter((entry) => entry.kind === "project");
  if (chosen === null) return null;
  if (chosen !== undefined && projects.some((project) => project.id === chosen)) return chosen;
  for (const document of recentBoards) {
    const board = entries.find((entry) => entry.kind === "board" && entry.documentId === document);
    const parent = board?.parent ?? null;
    if (parent !== null && projects.some((project) => project.id === parent)) return parent;
  }
  return projects[0]?.id ?? null;
}

/**
 * The project a new board is made in: beside the board on screen, in its project (null for a board
 * in none); with no board on screen, in the project Home shows, so New board from the keys or the
 * menu lands where the page's own New board button does.
 */
export function newBoardParent(
  entries: readonly TreeEntry[],
  shown: string | null,
  recentBoards: readonly string[],
  chosen: string | null | undefined,
): string | null {
  if (shown !== null) return entries.find((entry) => entry.id === shown)?.parent ?? null;
  return homeProjectOf(entries, recentBoards, chosen);
}

// A board shown makes its project the pick, in the vault it is shown in, so Home from the board
// lands among the boards the person was working with.
useAppStore.subscribe((state, before) => {
  const board = state.board;
  if (board === null || board === before.board || board.parent === null) return;
  useHomeProject.getState().choose(state.app?.vault?.id ?? null, board.parent);
});
