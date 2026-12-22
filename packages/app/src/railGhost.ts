/**
 * @module
 * The ghost of a block dragged from the rail (#1739, design specification 4.22): over the board it is
 * the block's box at the board's zoom, its default size, at `opacity-dimmed` with the pointer at its
 * middle; over chrome it shrinks to a chip the height of a block header and the cursor says no drop.
 * It appears over `duration-fast`; a drop fades it over `duration-fast` where it is, and a drag
 * stopped with Escape, or let go over chrome, flies it back to its source over `duration-base` on
 * `ease-out-soft` and fades it; under reduced motion it just goes. The sizes are pure so a test reads
 * them; the motion is the page's.
 */
import { DURATION, EASING, OPACITY } from "@notorious/ui/motion";

/**
 * A page point, as `clientX` and `clientY` read it.
 */
export interface GhostPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * The ghost's strength: `opacity-dimmed`, content shown but not live.
 */
export const GHOST_OPACITY: number = OPACITY["opacity-dimmed"];

/**
 * The chip's side over chrome, in pixels: `block-header-height`.
 */
export const GHOST_CHIP = 32;

/**
 * The most of the window's width or height a ghost covers, so a frame dragged at a high zoom does
 * not hide the board it is going to.
 */
export const GHOST_MOST_SHARE = 0.6;

/**
 * Where and how big the ghost is drawn.
 */
export interface GhostBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  /**
   * Whether it is the small chip over chrome.
   */
  readonly chip: boolean;
}

/**
 * The scale between board units and page pixels at a page point, from `fromScreen`: one board unit
 * is this many pixels. 1 when the board cannot say, or says something that is no scale.
 */
export function zoomUnder(
  fromScreen: ((client: GhostPoint) => GhostPoint | undefined) | undefined,
  at: GhostPoint,
): number {
  const here = fromScreen?.(at);
  const there = fromScreen?.({ x: at.x + 1, y: at.y });
  if (here === undefined || there === undefined) return 1;
  const unit = there.x - here.x;
  return unit > 0 && Number.isFinite(unit) ? 1 / unit : 1;
}

/**
 * The ghost at the page point `at`: a block of `size` board units at `zoom` with the pointer at its
 * middle (or, anchored at its `start`, its top start there), cut to GHOST_MOST_SHARE of a `window`
 * of that size, or the chip over chrome. A size or zoom that is no positive number gives the
 * chip's square, never a box of no size.
 */
export function ghostBox(
  at: GhostPoint,
  size: { readonly w: number; readonly h: number },
  zoom: number,
  over: { readonly board: boolean; readonly window: { readonly w: number; readonly h: number } },
  anchor: "middle" | "start" = "middle",
): GhostBox {
  const usable = [size.w, size.h, zoom].every((value) => Number.isFinite(value) && value > 0);
  if (!over.board || !usable) {
    return {
      left: at.x - GHOST_CHIP / 2,
      top: at.y - GHOST_CHIP / 2,
      width: GHOST_CHIP,
      height: GHOST_CHIP,
      chip: true,
    };
  }
  const most = (side: number) => Math.max(GHOST_CHIP, side * GHOST_MOST_SHARE);
  const width = Math.min(size.w * zoom, most(over.window.w));
  const height = Math.min(size.h * zoom, most(over.window.h));
  // A template lands with its top start at the pointer (#3431), so its ghost hangs from there.
  return anchor === "start"
    ? { left: at.x, top: at.y, width, height, chip: false }
    : { left: at.x - width / 2, top: at.y - height / 2, width, height, chip: false };
}

/**
 * The keyframes of the ghost appearing: clear to its strength over `duration-fast`.
 */
export const GHOST_APPEAR: {
  readonly keyframes: Keyframe[];
  readonly options: KeyframeAnimationOptions;
} = Object.freeze({
  keyframes: [{ opacity: 0 }, { opacity: GHOST_OPACITY }],
  options: { duration: DURATION["duration-fast"], easing: EASING["ease-standard"] },
});

/**
 * The keyframes of the ghost fading where it is let go: its strength to clear over `duration-fast`.
 */
export const GHOST_DROP: {
  readonly keyframes: Keyframe[];
  readonly options: KeyframeAnimationOptions;
} = Object.freeze({
  keyframes: [{ opacity: GHOST_OPACITY }, { opacity: 0 }],
  options: { duration: DURATION["duration-fast"], easing: EASING["ease-standard"] },
});

/**
 * The keyframes of the ghost flying back to its source, `by` pixels away on each axis from where it
 * was let go, fading as it goes, over `duration-base` on `ease-out-soft`.
 */
export function ghostFlight(
  by: GhostPoint,
): { keyframes: Keyframe[]; options: KeyframeAnimationOptions } {
  const shift = Number.isFinite(by.x) && Number.isFinite(by.y) ? by : { x: 0, y: 0 };
  return {
    keyframes: [
      { opacity: GHOST_OPACITY, translate: "0 0" },
      { opacity: 0, translate: `${shift.x}px ${shift.y}px` },
    ],
    options: { duration: DURATION["duration-base"], easing: EASING["ease-out-soft"] },
  };
}
