/**
 * @module
 * The screen frame (agent chat step 2, docs/features/agent-chat.md section 15): what the screen
 * under the title bar tells a layer drawn over it. A board publishes the rectangle of its canvas
 * in the window, the lane the open panels and the tool rail leave (`BannerLane`), and the registry
 * of chrome parts along the canvas's edges (`CanvasInsets`), so the chat places its bar and its
 * floating panel in the same room the board's own banners and zoom card use. Every other screen
 * (Home, Settings, Welcome) publishes none, and a layer reads that as "no canvas".
 *
 * Only one screen is on show at a time and the window never holds two frames. A frame belongs to
 * the owner that published it, so a board that unmounts after the next screen mounted cannot
 * clear the newer frame. A frame with a canvas that has no size, a number that is not finite or an
 * id that is not a plain name is not published at all: the layer sees no frame rather than a
 * frame it would place itself from by mistake.
 *
 * ```mermaid
 * flowchart LR
 *   BOARD["BoardScreen: canvas, lane, insets"] -->|"publishFrame(owner, frame)"| STORE["The frame store"]
 *   OTHER["Home, Settings, Welcome"] -.->|"publish nothing"| STORE
 *   STORE -->|"useScreenFrame()"| LAYERS["Window layers"]
 *   BOARD -->|"unmount: clearFrame(owner)"| STORE
 * ```
 */
import type { Rect } from "@notorious/canvas";
import { create } from "zustand";
import type { BannerLane } from "./bannerLane.ts";
import type { CanvasInsets } from "./canvasInsets.ts";

/**
 * The longest board id a frame names; ids are short, so a longer one is not an id.
 */
export const MAX_FRAME_BOARD_LENGTH = 128;

/**
 * What a board publishes for the layers over it.
 */
export interface ScreenFrame {
  /**
   * The board the canvas shows.
   */
  readonly board: string;
  /**
   * The canvas in the window's pixels, from the window's top left corner.
   */
  readonly canvas: Rect;
  /**
   * The lane the open panels and the tool rail leave, in the canvas's own pixels.
   */
  readonly lane: BannerLane;
  /**
   * How far the floating parts at the canvas's bottom end corner (the zoom card and its minimap)
   * reach in from the canvas's right edge, in the canvas's own pixels; 0 or absent where none is
   * there. A layer centered along the bottom keeps left of it.
   */
  readonly footEnd?: number;
  /**
   * The chrome parts registered along the canvas's edges; a layer registers its own part here so
   * the zoom card, the minimap and the banners keep clear of it.
   */
  readonly insets: CanvasInsets;
}

/**
 * Whether `value` is a finite number.
 */
function finite(value: number): boolean {
  return Number.isFinite(value);
}

/**
 * Whether a frame can be placed from: an id that is a plain name, a canvas with a size above zero
 * in both directions, and a lane of finite numbers. Anything else, including no frame at all, is
 * not one.
 */
export function usableFrame(frame: ScreenFrame | null | undefined): frame is ScreenFrame {
  if (frame === null || frame === undefined) return false;
  const { board, canvas, lane } = frame;
  if (board === "" || board.length > MAX_FRAME_BOARD_LENGTH) return false;
  if (![canvas.x, canvas.y, canvas.w, canvas.h].every(finite)) return false;
  if (canvas.w <= 0 || canvas.h <= 0) return false;
  if (frame.footEnd !== undefined && (!finite(frame.footEnd) || frame.footEnd < 0)) return false;
  return [lane.left, lane.right, lane.top].every(finite);
}

/**
 * Whether two frames are the same, so a measure that found nothing new draws nothing again.
 */
export function sameFrame(one: ScreenFrame | null, other: ScreenFrame | null): boolean {
  if (one === null || other === null) return one === other;
  return one.board === other.board && one.insets === other.insets &&
    one.canvas.x === other.canvas.x && one.canvas.y === other.canvas.y &&
    one.canvas.w === other.canvas.w && one.canvas.h === other.canvas.h &&
    one.lane.left === other.lane.left && one.lane.right === other.lane.right &&
    one.lane.top === other.lane.top && (one.footEnd ?? 0) === (other.footEnd ?? 0);
}

/**
 * The frame store's state and what changes it.
 */
export interface ScreenFrameState {
  readonly frame: ScreenFrame | null;
  readonly owner: string | null;
  /**
   * Whether any window layer is drawn. A board measures and publishes its frame only while one
   * is, so a window with no layer (the plugin off) pays nothing for the frame.
   */
  readonly wanted: boolean;
  /**
   * Says whether a window layer is drawn now.
   */
  want(wanted: boolean): void;
  /**
   * Publishes `frame` for `owner`, which is now the frame's owner. A frame that cannot be placed
   * from clears the frame when `owner` holds it and is otherwise ignored.
   */
  publish(owner: string, frame: ScreenFrame | null): void;
  /**
   * Clears the frame when `owner` still holds it; a later owner's frame stays.
   */
  clear(owner: string): void;
}

/**
 * The frame the screen on show publishes, or null where there is no canvas.
 */
export const useScreenFrameStore = create<ScreenFrameState>((set, get) => ({
  frame: null,
  owner: null,
  wanted: false,
  want: (wanted) => {
    if (get().wanted !== wanted) set({ wanted });
  },
  publish: (owner, frame) => {
    const state = get();
    if (!usableFrame(frame)) {
      if (state.owner === owner && state.frame !== null) set({ frame: null });
      return;
    }
    if (state.owner === owner && sameFrame(state.frame, frame)) return;
    set({ frame, owner });
  },
  clear: (owner) => {
    if (get().owner === owner) set({ frame: null, owner: null });
  },
}));

/**
 * The frame the screen on show publishes, or null where there is no canvas.
 */
export function useScreenFrame(): ScreenFrame | null {
  return useScreenFrameStore((state) => state.frame);
}
