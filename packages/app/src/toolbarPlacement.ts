/**
 * @module
 * Where the context toolbar goes (#178), as the reference whiteboard places it and fixing what the
 * reference whiteboard's users complain of: above the selection, centered on the part of it that is
 * on screen, 8 pixels clear of its handles and dots (the anchor) and `space-4` above that; below it
 * only when there is no room above inside the view, as the reference whiteboard's does, even when
 * the room above covers another block (#1794); pinned at the top of the safe area when neither fits
 * (a selection taller than the screen), and at its bottom when the top would cover the caret's line
 * of an edit, and lowered under the chrome it meets when a bar too wide to slide beside it has no
 * clear place at either end (#3976). It keeps the side it had until that side no longer fits, so it
 * does not jump while a block grows. It stays 8 pixels inside the safe area (the canvas less the
 * chrome along its edges) and slides away from chrome floating in a corner. A selection wholly off
 * screen, or anything that is not a number, hides it. Pure, so every edge is tested without a
 * screen.
 *
 * ```mermaid
 * flowchart TB
 *   INPUT["selection on screen, toolbar size, viewport, chrome, neighbors, caret"] --> SAFE["safe area"]
 *   SAFE -->|"selection off screen"| HIDDEN["hidden"]
 *   SAFE --> SIDES["above, below, pinned: fits? clear of chrome and caret?"]
 *   SIDES --> KEEP{"last side still fits?"}
 *   KEEP -->|"yes"| SAME["same side"]
 *   KEEP -->|"no"| CHOOSE["above when it fits, else below"]
 * ```
 */
import { DOT_OFFSET, type Point, type Rect } from "@notorious/canvas";
import { SIZE, SPACING } from "@notorious/ui";
import { type CanvasInset, safeArea, usableRect } from "./canvasInsets.ts";

/**
 * How far the anchor reaches past the selection on every side, in screen pixels: to the outer
 * edge of a connection dot at its hover size. The selection the scene reports is the selection as
 * drawn, an outset kind's line included (ADR-0418), and the canvas sets every dot `DOT_OFFSET` past
 * it, the one place that offset lives; half of `connection-dot-hover-size` 20 reaches the dot's
 * outer edge, which also takes in the handles. The bar never covers a dot a person reaches for
 * (#1794, fiveStars parity selection.md).
 */
export const ANCHOR_GROWTH: number = DOT_OFFSET + SIZE["connection-dot-hover-size"] / 2;

/**
 * The gap between the anchor and the toolbar: `space-4` 16, so a sticky's bar sits 46 above the
 * sticky, as the reference whiteboard's does.
 */
export const ANCHOR_CLEARANCE: number = SPACING["space-4"];

/**
 * The gap between the toolbar and the safe area's edges.
 */
export const TOOLBAR_GAP = 8;

/**
 * How much further from the selection the toolbar keeps when the board is used with a finger,
 * which would cover a closer one (#233, ADR-0108), in screen pixels.
 */
export const TOUCH_CLEARANCE = 16;

/**
 * Which side of the selection the toolbar is on.
 */
export type ToolbarSide = "above" | "below" | "pinned";

/**
 * Where the toolbar goes: its side and its top left corner on the canvas.
 */
export interface ToolbarPlacement {
  readonly side: ToolbarSide;
  readonly x: number;
  readonly y: number;
}

/**
 * What the toolbar keeps clear of: the chrome over the canvas, the other blocks on screen near
 * the selection, and the caret's line while a block is edited.
 */
export interface PlacementObstacles {
  readonly chrome: readonly CanvasInset[];
  readonly neighbors: readonly Rect[];
  readonly keepClear: Rect | null;
  /**
   * How much further from the selection than ANCHOR_GROWTH the toolbar keeps, in pixels:
   * TOUCH_CLEARANCE for a finger, none when left out. Anything not a number above 0 is none.
   */
  readonly clearance?: number;
}

/**
 * A size in pixels.
 */
interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * Whether two rectangles share some area.
 */
function overlaps(one: Rect, other: Rect): boolean {
  return one.x < other.x + other.w && other.x < one.x + one.w &&
    one.y < other.y + other.h && other.y < one.y + one.h;
}

/**
 * The part of `rect` inside `area`, edges included, or null when it lies wholly outside.
 */
function within(rect: Rect, area: Rect): Rect | null {
  const left = Math.max(rect.x, area.x);
  const top = Math.max(rect.y, area.y);
  const right = Math.min(rect.x + rect.w, area.x + area.w);
  const bottom = Math.min(rect.y + rect.h, area.y + area.h);
  return right >= left && bottom >= top
    ? { x: left, y: top, w: right - left, h: bottom - top }
    : null;
}

/**
 * The left edge that centers the toolbar on `center`, kept TOOLBAR_GAP inside the safe area.
 */
function clampedLeft(center: number, width: number, safe: Rect): number {
  const lowest = safe.x + TOOLBAR_GAP;
  const highest = safe.x + safe.w - TOOLBAR_GAP - width;
  return Math.max(lowest, Math.min(highest, center - width / 2));
}

/**
 * The box at `y` moved sideways off the chrome floating over the canvas, or null when it cannot
 * be: first to the left of a part it meets, then to its right, staying inside the safe area.
 */
function clearOfChrome(box: Rect, chrome: readonly CanvasInset[], safe: Rect): Rect | null {
  const floating = chrome.filter((inset) => inset.edge === "none" && usableRect(inset.rect));
  let placed = box;
  // Each part can push the box once; a box still meeting one after that has no room.
  for (let round = 0; round <= floating.length; round++) {
    const hit = floating.find((inset) => overlaps(placed, inset.rect));
    if (hit === undefined) return placed;
    const leftOf = hit.rect.x - TOOLBAR_GAP - placed.w;
    const rightOf = hit.rect.x + hit.rect.w + TOOLBAR_GAP;
    if (leftOf >= safe.x + TOOLBAR_GAP) placed = { ...placed, x: leftOf };
    else if (rightOf + placed.w <= safe.x + safe.w - TOOLBAR_GAP) {
      placed = { ...placed, x: rightOf };
    } else return null;
  }
  return floating.some((inset) => overlaps(placed, inset.rect)) ? null : placed;
}

/**
 * One side the toolbar could take: its box, or null when it does not fit there.
 */
interface Candidate {
  readonly side: ToolbarSide;
  readonly box: Rect | null;
}

/**
 * The box for a side at `y`, or null when it leaves the safe area, meets chrome it cannot slide
 * off, or covers the caret's line.
 */
function candidate(
  side: ToolbarSide,
  y: number,
  fits: boolean,
  start: { readonly x: number; readonly size: Size; readonly safe: Rect },
  obstacles: PlacementObstacles,
): Candidate {
  if (!fits) return { side, box: null };
  const box = { x: start.x, y, w: start.size.width, h: start.size.height };
  const placed = clearOfChrome(box, obstacles.chrome, start.safe);
  const caret = obstacles.keepClear;
  const blocked = placed === null ||
    (caret !== null && usableRect(caret) && overlaps(placed, caret));
  return { side, box: blocked ? null : placed };
}

/**
 * Where the toolbar goes for a selection at `selection` on the canvas, or null when it hides: no
 * selection on screen, a canvas or toolbar that cannot be measured, or a number that is not one.
 */
export function placeToolbar(
  selection: Rect | null,
  toolbar: Size,
  viewport: Size,
  obstacles: PlacementObstacles,
  previous: ToolbarSide | null,
): ToolbarPlacement | null {
  const size = { width: toolbar.width, height: toolbar.height };
  if (!usableRect(selection) || !usableRect({ x: 0, y: 0, w: size.width, h: size.height })) {
    return null;
  }
  const safe = safeArea(viewport, obstacles.chrome);
  if (safe.w <= 0 || safe.h <= 0 || within(selection, safe) === null) return null;
  const extra = obstacles.clearance;
  const growth = ANCHOR_GROWTH +
    (extra !== undefined && Number.isFinite(extra) && extra > 0 ? Math.min(extra, 64) : 0);
  const anchor = {
    x: selection.x - growth,
    y: selection.y - growth,
    w: selection.w + growth * 2,
    h: selection.h + growth * 2,
  };
  // Centered on the part of the anchor on screen, so a selection half off an edge keeps its bar.
  const shown = within(anchor, safe) ?? anchor;
  const start = { x: clampedLeft(shown.x + shown.w / 2, size.width, safe), size, safe };
  const aboveY = anchor.y - ANCHOR_CLEARANCE - size.height;
  const belowY = anchor.y + anchor.h + ANCHOR_CLEARANCE;
  const above = candidate("above", aboveY, aboveY >= safe.y + TOOLBAR_GAP, start, obstacles);
  const below = candidate(
    "below",
    belowY,
    belowY + size.height <= safe.y + safe.h - TOOLBAR_GAP,
    start,
    obstacles,
  );
  const chosen = choose(above, below, previous) ??
    pinned(start, obstacles);
  return { side: chosen.side, x: Math.round(chosen.box.x), y: Math.round(chosen.box.y) };
}

/**
 * Whether the toolbar can slide in a straight line from the top left corner `from` to its place `to`
 * and stay off `selection`, as it is drawn, all the way (#4431), so a press on a block just selected
 * never meets the bar on its way in. It may pass where the connection dots are, which it leaves
 * before a hand can reach one. A path that ends over the selection, as a pinned bar's does, is not
 * clear; nor is one with a number that is not one.
 */
export function slidesClear(from: Point, to: Rect, selection: Rect): boolean {
  // The bar meets the selection exactly when its corner is inside it grown by the bar's size.
  const across = {
    start: from.x,
    end: to.x,
    low: selection.x - to.w,
    high: selection.x + selection.w,
  };
  const down = {
    start: from.y,
    end: to.y,
    low: selection.y - to.h,
    high: selection.y + selection.h,
  };
  // The shares of the way between which the corner is inside, narrowed by each axis in turn.
  let enters = 0;
  let leaves = 1;
  for (const { start, end, low, high } of [across, down]) {
    const travel = end - start;
    if (travel === 0) {
      if (start <= low || start >= high) return true;
      continue;
    }
    const first = (low - start) / travel;
    const second = (high - start) / travel;
    enters = Math.max(enters, Math.min(first, second));
    leaves = Math.min(leaves, Math.max(first, second));
  }
  return enters >= leaves;
}

/**
 * Where the toolbar starts to slide along its row from its place `from` to `to`, when its way is
 * over the selection because both places are, as a pinned bar's are (#4431): it may pass over what
 * it covers at one place or the other, where a press is the bar's already, and over nothing else.
 * So it starts where it was, or, wider than it was, as near to that as keeps it there: wider about
 * the same middle, it is at its place at once. Null when the places are not in one row or leave a
 * gap between them, where a press is the block's, and for a number that is not one.
 */
export function slideStartAlong(from: Rect, to: Rect): Point | null {
  if (from.y !== to.y) return null;
  const meets = Math.max(from.x, to.x) <= Math.min(from.x + from.w, to.x + to.w);
  if (!meets) return null;
  const right = Math.max(from.x + from.w, to.x + to.w);
  const x = Math.min(from.x, right - to.w);
  return Number.isFinite(x) ? { x, y: to.y } : null;
}

/**
 * The side to take of the two that may fit: the last side while it still fits; otherwise above,
 * unless below fits and covers fewer of the other blocks.
 */
function choose(
  above: Candidate,
  below: Candidate,
  previous: ToolbarSide | null,
): { readonly side: ToolbarSide; readonly box: Rect } | null {
  for (const kept of [above, below]) {
    if (kept.side === previous && kept.box !== null) return { side: kept.side, box: kept.box };
  }
  if (above.box !== null) return { side: "above", box: above.box };
  if (below.box !== null) return { side: "below", box: below.box };
  return null;
}

/**
 * The toolbar pinned inside the safe area over a selection too tall for either side: at its top,
 * or at its bottom when the top would cover the caret's line or chrome it cannot slide off, or
 * lowered under that chrome when the bottom is no better (#3976).
 */
function pinned(
  start: { readonly x: number; readonly size: Size; readonly safe: Rect },
  obstacles: PlacementObstacles,
): { readonly side: ToolbarSide; readonly box: Rect } {
  const { safe, size } = start;
  const top = candidate("pinned", safe.y + TOOLBAR_GAP, true, start, obstacles);
  if (top.box !== null) return { side: "pinned", box: top.box };
  const bottomY = Math.max(safe.y + TOOLBAR_GAP, safe.y + safe.h - TOOLBAR_GAP - size.height);
  const bottom = candidate("pinned", bottomY, true, start, obstacles);
  if (bottom.box !== null) return { side: "pinned", box: bottom.box };
  // A bar too wide to slide beside the chrome at the top, and chrome at the foot too: lowered
  // under the chrome it meets, so it never sits over a control (#3976).
  const topBox = { x: start.x, y: safe.y + TOOLBAR_GAP, w: size.width, h: size.height };
  const lowered = lowerBelowChrome(topBox, obstacles, safe);
  return { side: "pinned", box: lowered ?? topBox };
}

/**
 * The box moved clear of the floating chrome: slid sideways where there is room (as
 * `clearOfChrome` does), otherwise lowered to 8 pixels under the part it meets, and again for the
 * next one, staying inside the safe area and off the caret's line. Null when no place is clear.
 */
function lowerBelowChrome(box: Rect, obstacles: PlacementObstacles, safe: Rect): Rect | null {
  const floating = obstacles.chrome.filter((inset) =>
    inset.edge === "none" && usableRect(inset.rect)
  );
  const caret = obstacles.keepClear;
  const lowest = safe.y + safe.h - TOOLBAR_GAP;
  let placed = box;
  // Each part can lower the box once.
  for (let round = 0; round <= floating.length; round++) {
    const slid = clearOfChrome(placed, obstacles.chrome, safe);
    if (slid !== null) {
      const covers = caret !== null && usableRect(caret) && overlaps(slid, caret);
      return covers ? null : slid;
    }
    const hits = floating.filter((inset) => overlaps(placed, inset.rect));
    if (hits.length === 0) return placed;
    const bottom = Math.max(...hits.map((inset) => inset.rect.y + inset.rect.h));
    placed = { ...placed, y: bottom + TOOLBAR_GAP };
    if (placed.y + placed.h > lowest) return null;
  }
  return null;
}
