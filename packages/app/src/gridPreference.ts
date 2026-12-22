/**
 * @module
 * How the grid is drawn is this device's `grid` preference (#149): dots, lines or none, kept by
 * the core like the theme, so the next start and every board open with it as the person left it.
 * The board store holds it for the board; this keeps the two in step both ways without echoing a
 * change back to where it came from. A kept value that is not one of the three reads as dots.
 */
import { type GridStyle, isGridStyle } from "@notorious/canvas";
import { shownGrid, useBoardStore } from "./store/boardStore.ts";

/**
 * The style a kept preference draws: the value itself when it is a style, else dots.
 */
export function keptGridStyle(kept: unknown): GridStyle {
  return isGridStyle(kept) ? kept : "dots";
}

/**
 * Writes the preference with `write` each time the grid's style changes on the board (G, the
 * board menu, a command), unless the change came from the preference itself (`kept` already says
 * so). Returns the function that stops following.
 */
export function followGrid(kept: () => unknown, write: (value: GridStyle) => void): () => void {
  return useBoardStore.subscribe((state, before) => {
    const now = shownGrid(state);
    if (now === shownGrid(before) || now === keptGridStyle(kept())) return;
    write(now);
  });
}

/**
 * Shows the kept preference in the board store: on start, and when another window changes it.
 * Nothing is kept yet before the core answers, so the grid is left as it is.
 */
export function applyGridPreference(kept: unknown): void {
  if (kept === undefined) return;
  useBoardStore.getState().setGridStyle(keptGridStyle(kept));
}
