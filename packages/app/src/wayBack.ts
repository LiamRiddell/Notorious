/**
 * @module
 * The way back from a link (docs/features/sub-board-links.md, "The way back", ADR-0072,
 * ADR-0119 addendum). Following a link records where the person was: the board, the view and the
 * block the link was on. A board link and a block link to another board record the board left;
 * a block link to blocks on the same board records that board and its view, so one list covers
 * every hop, across boards or within one. Back takes the last of them and returns to it as it
 * was, with the block selected. The list lives in this window's state only: never saved in the
 * vault or the core, so a restart shows no Back. Opening a board any other way empties it, so
 * Back always means "where I followed a link from". A board deleted meanwhile is skipped.
 *
 * ```mermaid
 * flowchart LR
 *   A[Board A] -->|open link on card c| B[Board B]
 *   B -->|block link to board A| A3[Board A, blocks shown]
 *   A3 -->|Back| B2[Board B, same view]
 *   B2 -->|Back| A2[Board A, same view, c selected]
 *   B -->|switcher, Home, search| C[Another board: the way back is emptied]
 * ```
 */
import type { Camera } from "@notorious/canvas";
import type { TreeEntry } from "./types.ts";

/**
 * How many levels Back remembers; opening a link past it forgets the oldest.
 */
export const MAX_WAY_BACK = 50;

/**
 * How long, in milliseconds, a second hop from the same block counts as the same click: a
 * double click or an impatient press on a link records one step, not two.
 */
export const REPEAT_WINDOW_MS = 800;

/**
 * One step of the way back: the board left (its id in the vault's tree, which survives a
 * rename or a move), the view it was left at, and the link's card to select again.
 */
export interface WayBackStep {
  readonly entry: string;
  readonly camera: Camera | null;
  readonly block: string | null;
  /**
   * When the step was recorded, in milliseconds on the window's clock, for telling a repeated press
   * from a new hop. Absent on a step made by hand.
   */
  readonly at?: number;
}

/**
 * The view Back asks the board already shown to return to, when the step it took was on that
 * same board (a block link to blocks on it, #1253). `serial` tells one return from the next.
 */
export interface ViewReturn {
  readonly camera: Camera | null;
  readonly block: string | null;
  readonly serial: number;
}

/**
 * The view to arrive at when a board opens: Back's step, for the board with that document.
 */
export interface Arrival {
  readonly document: string;
  readonly camera: Camera | null;
  readonly block: string | null;
  /**
   * Blocks a link goes to (#225): fitted, selected and ringed once the board has loaded.
   */
  readonly blocks?: readonly string[];
}

/**
 * Whether `step` repeats the last step of `way`: from the same board and the same block within
 * REPEAT_WINDOW_MS of it, which is one click arriving twice. A step with no block or no time is
 * never a repeat.
 */
export function repeatsLast(way: readonly WayBackStep[], step: WayBackStep): boolean {
  const last = way.at(-1);
  if (last === undefined || step.block === null) return false;
  if (last.at === undefined || step.at === undefined) return false;
  if (last.entry !== step.entry || last.block !== step.block) return false;
  const elapsed = step.at - last.at;
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed < REPEAT_WINDOW_MS;
}

/**
 * The way back with `step` added last, the oldest dropped past MAX_WAY_BACK. A step that repeats
 * the last (`repeatsLast`) is left out.
 */
export function addStep(way: readonly WayBackStep[], step: WayBackStep): WayBackStep[] {
  if (repeatsLast(way, step)) return [...way];
  const next = [...way, step];
  return next.length > MAX_WAY_BACK ? next.slice(next.length - MAX_WAY_BACK) : next;
}

/**
 * The last step whose board is still a board in `entries`, with the steps left before it. Steps
 * after it, for boards deleted meanwhile, are dropped. Null when no step leads anywhere.
 */
export function takeStep(
  way: readonly WayBackStep[],
  entries: readonly TreeEntry[],
): { readonly step: WayBackStep; readonly board: TreeEntry; readonly rest: WayBackStep[] } | null {
  for (let index = way.length - 1; index >= 0; index--) {
    const step = way[index];
    if (step === undefined) continue;
    const board = entries.find((entry) => entry.id === step.entry && entry.kind === "board");
    if (board !== undefined && board.documentId !== null) {
      return { step, board, rest: way.slice(0, index) };
    }
  }
  return null;
}

/**
 * The board Back goes to now, the last step still in the vault, or null when Back has nowhere
 * to go; the way back is left as it is.
 */
export function backTarget(
  way: readonly WayBackStep[],
  entries: readonly TreeEntry[],
): TreeEntry | null {
  return takeStep(way, entries)?.board ?? null;
}

/**
 * What returning to a view does on a board that is already shown (#1253): the camera to glide
 * to, null when the step kept none that can be shown, and the block to select again, null when
 * the link's block has gone (deleted, or its creation undone) since.
 */
export function returnPlan(
  view: Pick<ViewReturn, "camera" | "block">,
  has: (block: string) => boolean,
): { readonly camera: Camera | null; readonly select: string | null } {
  const select = view.block !== null && has(view.block) ? view.block : null;
  return { camera: usableCamera(view.camera), select };
}

/**
 * A camera that can be shown: finite numbers and a zoom above nothing. Anything else is
 * forgotten, and the board opens fitted as it would without one.
 */
export function usableCamera(camera: Camera | null | undefined): Camera | null {
  if (camera === null || camera === undefined) return null;
  const { x, y, zoom } = camera;
  const finite = Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(zoom);
  return finite && zoom > 0 ? { x, y, zoom } : null;
}

/**
 * Back's tooltip and accessible name: "Back to <parent>" with the key.
 */
export function backLabel(parent: string): string {
  const name = parent.trim() === "" ? "the board before" : parent.trim();
  return `Back to ${name} (Alt+Up)`;
}
