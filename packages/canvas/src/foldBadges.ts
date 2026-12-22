/**
 * @module
 * The count a folded block shows (#550, ADR-0139): a pill just under the middle of its bottom edge
 * reading `+3` for three blocks its fold puts away, as React Flow's expand and collapse example
 * marks a collapsed node. A press on it unfolds the block. It is drawn in screen pixels, the same
 * size at every zoom, in the padlock badge's colors, and only on a block wide enough on screen to
 * carry it.
 *
 * ```mermaid
 * flowchart TB
 *   BLOCK["Folded block"] --- PILL["+3"]
 *   PILL -->|"press"| UNFOLD["board.block.fold, folded false"]
 * ```
 */
import type { Camera, Rect } from "./camera.ts";
import { BLOCK_CHIP_HEIGHT } from "./blockChip.ts";

/**
 * A folded block on screen, where it is drawn, and how many blocks its fold puts away.
 */
export interface FoldBadge {
  readonly rect: Rect;
  readonly count: number;
}

/**
 * The colors and font a fold badge is drawn in, as CSS.
 */
export interface FoldBadgeLook {
  readonly fill: string;
  readonly edge: string;
  readonly ink: string;
  readonly font: string;
}

/**
 * A fold badge's height on screen, in pixels.
 */
export const FOLD_BADGE_HEIGHT = BLOCK_CHIP_HEIGHT;

/**
 * How far under its block's bottom edge a fold badge sits, in screen pixels.
 */
export const FOLD_BADGE_GAP = 4;

/**
 * The widest a figure of the badge's text is drawn, in pixels, and the room either side of the
 * text: the badge's width is worked out from its text without measuring it, so a press finds it
 * where it is drawn.
 */
const FIGURE_WIDTH = 7;
const SIDE_ROOM = 7;

/**
 * The largest count a badge spells out; a larger one reads as this with a plus after it.
 */
export const MOST_SHOWN = 9_999;

/**
 * What a fold badge reads for `count` blocks put away: `+3`, or `+9999+` past `MOST_SHOWN`. A
 * count that is no whole number above 0 reads as `+`, a fold that hides nothing now.
 */
export function foldBadgeText(count: number): string {
  if (!Number.isSafeInteger(count) || count <= 0) return "+";
  return count > MOST_SHOWN ? `+${MOST_SHOWN}+` : `+${count}`;
}

/**
 * Where a fold badge is drawn, in screen pixels: centered under the block's bottom edge,
 * `FOLD_BADGE_GAP` below it, as wide as its text.
 */
export function foldBadgeRect(badge: FoldBadge, camera: Camera): Rect {
  const width = foldBadgeText(badge.count).length * FIGURE_WIDTH + SIDE_ROOM * 2;
  const middle = (badge.rect.x + badge.rect.w / 2 - camera.x) * camera.zoom;
  const bottom = (badge.rect.y + badge.rect.h - camera.y) * camera.zoom;
  return {
    x: Math.round(middle - width / 2),
    y: Math.round(bottom + FOLD_BADGE_GAP),
    w: width,
    h: FOLD_BADGE_HEIGHT,
  };
}

/**
 * The badge of `badges` at screen point `screen`, the last drawn first, or undefined.
 */
export function foldBadgeAt<Badge extends FoldBadge>(
  badges: readonly Badge[],
  screen: { readonly x: number; readonly y: number },
  camera: Camera,
): Badge | undefined {
  if (!Number.isFinite(screen.x) || !Number.isFinite(screen.y)) return undefined;
  for (let at = badges.length - 1; at >= 0; at--) {
    const badge = badges[at];
    if (badge === undefined) continue;
    const box = foldBadgeRect(badge, camera);
    const inside = screen.x >= box.x && screen.x <= box.x + box.w && screen.y >= box.y &&
      screen.y <= box.y + box.h;
    if (inside) return badge;
  }
  return undefined;
}

/**
 * Draws each fold badge: a pill in the padlock's fill with an edge in the selection blue, and its
 * count in the padlock's ink.
 */
export function drawFoldBadges(
  context: CanvasRenderingContext2D,
  badges: readonly FoldBadge[],
  look: FoldBadgeLook,
  camera: Camera,
): void {
  if (badges.length === 0) return;
  context.lineWidth = 1;
  context.font = `600 11px ${look.font}`;
  context.textBaseline = "middle";
  context.textAlign = "center";
  for (const badge of badges) {
    const box = foldBadgeRect(badge, camera);
    context.beginPath();
    context.roundRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1, box.h / 2);
    context.fillStyle = look.fill;
    context.fill();
    context.strokeStyle = look.edge;
    context.stroke();
    context.fillStyle = look.ink;
    context.fillText(foldBadgeText(badge.count), box.x + box.w / 2, box.y + box.h / 2 + 0.5);
  }
  context.textAlign = "left";
}
