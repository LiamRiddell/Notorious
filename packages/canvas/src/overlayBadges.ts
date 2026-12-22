/**
 * @module
 * The overlay's badges (#136, #226): the padlock badge inside the top right corner of each block
 * locked in place, and the link badge inside the bottom right corner of each block that links
 * somewhere, each a disc of one size on screen at every zoom. A status chip sits inside its
 * block's corner, never outside its bounds (design philosophy, "Selection and hover"). The
 * overlay (`overlay.ts`) draws them in its colors.
 */
import type { Camera, Rect } from "./camera.ts";
import type { IconContext } from "./iconPicture.ts";
import { paintOverlayGlyph } from "./overlayGlyphs.ts";

/**
 * The calls of a 2D canvas the padlock badges are drawn with: the disc and its edge, and the icon.
 */
export type BadgeContext =
  & IconContext
  & Pick<CanvasRenderingContext2D, "lineWidth" | "strokeStyle" | "arc" | "stroke">;

/**
 * A badge's colors as CSS colors: its disc, the padlock's ink, and the link badge's edge and arrow.
 */
export interface BadgeColors {
  readonly fill: string;
  readonly ink: string;
  readonly edge: string;
}

/**
 * A badge's size on screen, in pixels, at every zoom (#136): `icon-lg`, a disc that holds its
 * glyph at `icon-xs` with room to spare (ADR-0473). The reference whiteboard draws no badge on a
 * locked block, so the pairing is the quick create dot's: a 20 disc, a 14 glyph.
 */
export const LOCK_BADGE_SIZE = 20;

/**
 * The glyph a badge holds, in pixels: `icon-xs`, painted from the icon table at its one weight.
 */
export const BADGE_GLYPH = 14;

/**
 * How far inside its block's corner a badge sits, in screen pixels: the kit's `space-1`.
 */
export const LOCK_BADGE_GAP = 4;

/**
 * The narrowest a locked block may be on screen and still carry a badge, in pixels: a smaller
 * one is a tile among thousands, which a badge each would bury.
 */
export const LOCK_BADGE_MIN_WIDTH = 24;

/**
 * The most badges one frame draws.
 */
export const MAX_LOCK_BADGES = 1_000;

/**
 * Where a locked block's badge is drawn, in screen pixels: a LOCK_BADGE_SIZE square inside the
 * block's top right corner, LOCK_BADGE_GAP from both its sides.
 */
export function lockBadgeRect(block: Rect, camera: Camera): Rect {
  const right = (block.x + block.w - camera.x) * camera.zoom;
  const top = (block.y - camera.y) * camera.zoom;
  return {
    x: Math.round(right - LOCK_BADGE_GAP - LOCK_BADGE_SIZE),
    y: Math.round(top + LOCK_BADGE_GAP),
    w: LOCK_BADGE_SIZE,
    h: LOCK_BADGE_SIZE,
  };
}

/**
 * Each block locked in place: a disc in the card's color with a one pixel edge, holding the
 * icon set's padlock in the edge's color, inside the block's top right corner.
 */
export function drawLockBadges(
  context: BadgeContext,
  badges: readonly Rect[],
  colors: BadgeColors,
  camera: Camera,
): void {
  if (badges.length === 0) return;
  context.lineWidth = 1;
  context.strokeStyle = colors.ink;
  for (const block of badges) {
    const box = lockBadgeRect(block, camera);
    const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    context.beginPath();
    context.arc(middle.x, middle.y, box.w / 2 - 0.5, 0, Math.PI * 2);
    context.fillStyle = colors.fill;
    context.fill();
    context.stroke();
    paintOverlayGlyph(context, "lock", {
      x: middle.x,
      y: middle.y,
      size: BADGE_GLYPH,
      color: colors.ink,
    });
  }
}

/**
 * Where a link badge is drawn on screen for a block (#226): the size of a padlock badge, inside
 * the block's bottom right corner, LOCK_BADGE_GAP from both its sides, so a block can carry both.
 */
export function linkBadgeRect(block: Rect, camera: Camera): Rect {
  const right = (block.x + block.w - camera.x) * camera.zoom;
  const bottom = (block.y + block.h - camera.y) * camera.zoom;
  return {
    x: Math.round(right - LOCK_BADGE_GAP - LOCK_BADGE_SIZE),
    y: Math.round(bottom - LOCK_BADGE_GAP - LOCK_BADGE_SIZE),
    w: LOCK_BADGE_SIZE,
    h: LOCK_BADGE_SIZE,
  };
}

/**
 * Link badges (#226): a disc in the padlock's colors with the icon set's arrow out of it, up
 * and to the right, as a link that leaves the block.
 */
export function drawLinkBadges(
  context: CanvasRenderingContext2D,
  badges: readonly Rect[],
  colors: BadgeColors,
  camera: Camera,
): void {
  if (badges.length === 0) return;
  context.lineWidth = 1;
  for (const block of badges) {
    const box = linkBadgeRect(block, camera);
    const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    context.beginPath();
    context.arc(middle.x, middle.y, box.w / 2 - 0.5, 0, Math.PI * 2);
    context.fillStyle = colors.fill;
    context.fill();
    context.strokeStyle = colors.edge;
    context.stroke();
    paintOverlayGlyph(context, "arrow-up-right", {
      x: middle.x,
      y: middle.y,
      size: BADGE_GLYPH,
      color: colors.edge,
    });
  }
}
